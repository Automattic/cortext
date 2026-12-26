<?php
/**
 * What the command palette's search can be narrowed by: who created a
 * document, the page or collection it's in, and when.
 *
 * Every answer covers only documents the current user can open, as
 * `Documents::list()` decides it. The lists of people and places come from
 * grouped queries that never load the documents counted.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Documents;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\Taxonomy\TraitTaxonomy;
use DateTimeImmutable;
use WP_Post;

final class SearchFilters {

	/** Days before today each period starts. */
	private const PERIODS = array(
		'today' => 0,
		'week'  => 6,
		'month' => 29,
		'year'  => 364,
	);

	public function __construct( private Documents $documents ) {}

	/**
	 * Names a period can have in a request.
	 *
	 * @return string[]
	 */
	public static function periods(): array {
		return array_keys( self::PERIODS );
	}

	/**
	 * When a period starts, at midnight in the site's time zone.
	 *
	 * @param string $period One of `periods()`.
	 */
	public static function start_of( string $period ): ?DateTimeImmutable {
		return isset( self::PERIODS[ $period ] )
			? current_datetime()->setTime( 0, 0 )->modify( '-' . self::PERIODS[ $period ] . ' days' )
			: null;
	}

	/**
	 * Whether the user can open documents someone else created. Runs on every
	 * load of Cortext, so it stops at the first one.
	 */
	public static function has_other_people(): bool {
		global $wpdb;

		if ( ! self::can_edit_others() ) {
			return false;
		}
		$statuses = self::quoted( Documents::DEFAULT_STATUSES );
		// Two ranges, so the index on type, status and author answers both.
		foreach ( array( '<', '>' ) as $operator ) {
			// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery
			$found = $wpdb->get_var(
				$wpdb->prepare(
					"SELECT ID FROM {$wpdb->posts} WHERE post_type = %s AND post_status IN ({$statuses}) AND post_author {$operator} %d LIMIT 1",
					Document::POST_TYPE,
					get_current_user_id()
				)
			);
			// phpcs:enable
			if ( null !== $found ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * The people who created documents the user can open, and the pages and
	 * collections that have some inside. The ones with most documents go first.
	 *
	 * @return array{people: array<int,array{id:int,name:string,is_you:bool}>, places: array<int,array<string,mixed>>}
	 */
	public function values(): array {
		$people_ids = $this->count_openable( 'posts.post_author', '' );
		cache_users( array_keys( $people_ids ) );

		$counts = $this->count_openable( 'posts.post_parent', '', 'posts.post_parent > 0' );
		foreach ( $this->count_openable( 'terms.slug', self::memberships_join() ) as $id => $count ) {
			$counts[ $id ] = ( $counts[ $id ] ?? 0 ) + $count;
		}
		arsort( $counts );
		_prime_post_caches( array_keys( $counts ) );
		_prime_post_caches( array_filter( array_map( 'wp_get_post_parent_id', array_keys( $counts ) ) ), false );

		$places = array();
		foreach ( array_keys( $counts ) as $id ) {
			$place = self::nameable( $id );
			if ( null !== $place ) {
				$places[] = $this->documents->format_document(
					$place,
					array(
						'include_parent_title' => true,
						'include_trait_flags'  => true,
					)
				);
			}
		}

		return array(
			'people' => array_values( array_filter( array_map( array( self::class, 'person' ), array_keys( $people_ids ) ) ) ),
			'places' => array_values( array_filter( $places ) ),
		);
	}

	/**
	 * Someone's name, or null when the account is gone.
	 *
	 * @param int $id User id.
	 * @return ?array{id:int,name:string,is_you:bool}
	 */
	public static function person( int $id ): ?array {
		$user = get_userdata( $id );
		return $user ? array(
			'id'     => $id,
			'name'   => $user->display_name,
			'is_you' => get_current_user_id() === $id,
		) : null;
	}

	/**
	 * SQL for the documents inside a page or collection, at any depth. It only
	 * goes down through documents the user can open, so it never tells that one
	 * is inside another they can't.
	 *
	 * @param int      $place_id Page or collection.
	 * @param string[] $statuses Statuses to go through.
	 */
	public function within_sql( int $place_id, array $statuses ): string {
		global $wpdb;

		if ( null === self::nameable( $place_id ) ) {
			return '1 = 0';
		}

		$containers = $this->containers( $statuses );
		$children   = array();
		foreach ( $containers as $id => $above ) {
			foreach ( $above as $above_id ) {
				$children[ $above_id ][] = $id;
			}
		}
		$inside = array( $place_id => true );
		$queue  = array( $place_id );
		while ( array() !== $queue ) {
			foreach ( $children[ array_shift( $queue ) ] ?? array() as $id ) {
				if ( ! isset( $inside[ $id ] ) ) {
					$inside[ $id ] = true;
					$queue[]       = $id;
				}
			}
		}

		$ids   = implode( ', ', array_keys( $inside ) );
		$slugs = self::quoted( array_map( array( TraitTaxonomy::class, 'term_slug_for_trait' ), array_keys( $inside ) ) );
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return $wpdb->prepare(
			"({$wpdb->posts}.ID <> %d AND ({$wpdb->posts}.post_parent IN ({$ids}) OR {$wpdb->posts}.ID IN (
				SELECT memberships.object_id FROM {$wpdb->term_relationships} AS memberships
				INNER JOIN {$wpdb->term_taxonomy} AS traits ON traits.term_taxonomy_id = memberships.term_taxonomy_id AND traits.taxonomy = %s
				INNER JOIN {$wpdb->terms} AS terms ON terms.term_id = traits.term_id
				WHERE terms.slug IN ({$slugs})
			)))",
			$place_id,
			TraitTaxonomy::TAXONOMY
		);
		// phpcs:enable
	}

	/**
	 * The openable documents that may have others inside, each with the page
	 * and the collections it's directly in.
	 *
	 * @param string[] $statuses Statuses to go through.
	 * @return array<int,int[]>
	 */
	private function containers( array $statuses ): array {
		global $wpdb;

		$in_statuses = self::quoted( $statuses );
		$mine        = self::can_edit_others() ? '' : $wpdb->prepare( ' AND posts.post_author = %d', get_current_user_id() );
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery
		$ids = $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT post_parent FROM {$wpdb->posts} WHERE post_type = %s AND post_parent > 0", Document::POST_TYPE ) );
		$ids = implode( ', ', array_unique( array( 0, ...array_map( 'intval', $ids ), ...TraitTaxonomy::all_trait_ids() ) ) );

		$rows = $wpdb->get_results(
			$wpdb->prepare( "SELECT posts.ID, posts.post_parent FROM {$wpdb->posts} AS posts WHERE posts.ID IN ({$ids}) AND posts.post_type = %s AND posts.post_status IN ({$in_statuses}){$mine}", Document::POST_TYPE )
		);

		$memberships = $wpdb->get_results(
			"SELECT posts.ID, terms.slug FROM {$wpdb->posts} AS posts" . self::memberships_join() . " WHERE posts.ID IN ({$ids})"
		);
		// phpcs:enable

		$above = array();
		foreach ( $rows as $row ) {
			$above[ (int) $row->ID ] = array( (int) $row->post_parent );
		}
		if ( ! Documents::can_edit_all() ) {
			// Lifecycle statuses read their capabilities from meta.
			_prime_post_caches( array_keys( $above ), false, true );
			$above = array_filter( $above, static fn( int $id ): bool => current_user_can( 'edit_post', $id ), ARRAY_FILTER_USE_KEY );
		}
		foreach ( $memberships as $membership ) {
			if ( isset( $above[ (int) $membership->ID ] ) ) {
				$above[ (int) $membership->ID ][] = TraitTaxonomy::trait_id_from_slug( $membership->slug );
			}
		}
		return $above;
	}

	/**
	 * Counts the live documents the user can open by a column. `edit_post` on
	 * these depends only on the document's status and on whether the user
	 * created it, so one of each kind answers for all of them.
	 *
	 * @param string $column Column to group by, holding ids.
	 * @param string $join   SQL to join its table.
	 * @param string $where  More conditions.
	 * @return array<int,int> Documents by id, most first.
	 */
	private function count_openable( string $column, string $join, string $where = '1 = 1' ): array {
		global $wpdb;

		$statuses = self::quoted( Documents::DEFAULT_STATUSES );
		$me       = get_current_user_id();
		if ( ! self::can_edit_others() ) {
			$where .= $wpdb->prepare( ' AND posts.post_author = %d', $me );
		}
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery
		$groups = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT {$column} AS id, posts.post_status, CASE WHEN posts.post_author = %d THEN 1 ELSE 0 END AS is_mine, COUNT(*) AS documents, MIN(posts.ID) AS example
				FROM {$wpdb->posts} AS posts{$join}
				WHERE posts.post_type = %s AND posts.post_status IN ({$statuses}) AND {$where}
				GROUP BY {$column}, posts.post_status, CASE WHEN posts.post_author = %d THEN 1 ELSE 0 END",
				$me,
				Document::POST_TYPE,
				$me
			)
		);
		// phpcs:enable

		$counts   = array();
		$can_open = array();
		foreach ( $groups as $group ) {
			$kind                = $group->post_status . $group->is_mine;
			$can_open[ $kind ] ??= Documents::can_edit_all() || current_user_can( 'edit_post', (int) $group->example );
			if ( $can_open[ $kind ] && (int) $group->id > 0 ) {
				$counts[ (int) $group->id ] = ( $counts[ (int) $group->id ] ?? 0 ) + (int) $group->documents;
			}
		}
		arsort( $counts );
		return $counts;
	}

	/**
	 * A live page or collection whose name the user may see.
	 *
	 * @param int $id Document id.
	 */
	private static function nameable( int $id ): ?WP_Post {
		$place = $id > 0 ? get_post( $id ) : null;
		return $place instanceof WP_Post
			&& Document::POST_TYPE === $place->post_type
			&& Documents::is_live_status( $place->post_status )
			&& current_user_can( 'read_post', $id )
			? $place
			: null;
	}

	private static function can_edit_others(): bool {
		return current_user_can( get_post_type_object( Document::POST_TYPE )->cap->edit_others_posts );
	}

	/** Joins each document, as `posts`, to its collections: the slug in `terms` is the collection's id. */
	private static function memberships_join(): string {
		global $wpdb;

		return $wpdb->prepare(
			" INNER JOIN {$wpdb->term_relationships} AS memberships ON memberships.object_id = posts.ID
			INNER JOIN {$wpdb->term_taxonomy} AS traits ON traits.term_taxonomy_id = memberships.term_taxonomy_id AND traits.taxonomy = %s
			INNER JOIN {$wpdb->terms} AS terms ON terms.term_id = traits.term_id",
			TraitTaxonomy::TAXONOMY
		);
	}

	/**
	 * Values for an SQL `IN`.
	 *
	 * @param string[] $values Values.
	 */
	private static function quoted( array $values ): string {
		return "'" . implode( "', '", array_map( 'esc_sql', $values ) ) . "'";
	}
}
