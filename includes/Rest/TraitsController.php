<?php
/**
 * REST endpoint listing every trait with how many documents carry it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Post;
use WP_Query;
use WP_REST_Response;

/**
 * Backs the Traits view. Each trait is a live collection the user can read,
 * with its document count, its number of properties, the traits it shares
 * the most documents with, and the titles of the pages above it.
 *
 * Counts come from the documents' term relationships rather than the term
 * `count` column, because core only counts published posts and rows are
 * usually drafts or private.
 */
final class TraitsController {

	private const NAMESPACE = 'cortext/v1';

	// How many overlapping traits each entry lists.
	private const SHARED_LIMIT = 2;

	private Documents $documents;

	public function __construct( ?Documents $documents = null ) {
		$this->documents = $documents ?? new Documents();
	}

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/traits',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_traits' ),
					'permission_callback' => array( $this, 'can_read' ),
				),
			)
		);
	}

	public function can_read(): bool {
		return current_user_can( 'edit_posts' );
	}

	public function get_traits(): WP_REST_Response {
		$collections = $this->readable_live_collections();
		if ( ! $collections ) {
			return new WP_REST_Response( array( 'traits' => array() ), 200 );
		}

		$terms                   = $this->terms_by_trait( $collections );
		list( $counts, $shared ) = self::is_wordbless_active()
			? $this->aggregate_in_php( $terms )
			: $this->aggregate_in_sql( $terms );

		$this->prime_ancestors( $collections );

		$traits = array();
		foreach ( $collections as $trait_id => $collection ) {
			$traits[] = $this->format_trait(
				$collection,
				$counts[ $trait_id ] ?? 0,
				$shared[ $trait_id ] ?? array()
			);
		}

		return new WP_REST_Response( array( 'traits' => $traits ), 200 );
	}

	/**
	 * Live collections the current user can read, keyed by id. Trashed and
	 * archived collections keep their term, so they are filtered here. Posts
	 * and their meta (icon, fields) load in one go.
	 *
	 * @return array<int,WP_Post>
	 */
	private function readable_live_collections(): array {
		$ids = TraitTaxonomy::all_trait_ids();
		if ( ! $ids ) {
			return array();
		}
		_prime_post_caches( $ids, false, true );

		$collections = array();
		foreach ( $ids as $id ) {
			$post = get_post( $id );
			if (
				! $post instanceof WP_Post
				|| Document::POST_TYPE !== $post->post_type
				|| ! Documents::is_live_status( $post->post_status )
				|| ! current_user_can( 'read_post', $id )
			) {
				continue;
			}
			$collections[ $id ] = $post;
		}
		return $collections;
	}

	/**
	 * The listed collections' trait terms, from one term query.
	 *
	 * @param array<int,WP_Post> $collections Collections keyed by id.
	 * @return array{term_ids: array<int,int>, term_taxonomy_ids: array<int,int>} Term id and term taxonomy id to collection id.
	 */
	private function terms_by_trait( array $collections ): array {
		$terms = get_terms(
			array(
				'taxonomy'               => TraitTaxonomy::TAXONOMY,
				'hide_empty'             => false,
				'update_term_meta_cache' => false,
			)
		);

		$map = array(
			'term_ids'          => array(),
			'term_taxonomy_ids' => array(),
		);
		if ( is_wp_error( $terms ) ) {
			return $map;
		}
		foreach ( $terms as $term ) {
			$trait_id = TraitTaxonomy::trait_id_from_slug( (string) $term->slug );
			if ( isset( $collections[ $trait_id ] ) ) {
				$map['term_ids'][ (int) $term->term_id ]                   = $trait_id;
				$map['term_taxonomy_ids'][ (int) $term->term_taxonomy_id ] = $trait_id;
			}
		}
		return $map;
	}

	/**
	 * Document counts per trait and shared counts per pair of traits, from two
	 * grouped queries over the term relationships. The work stays in the
	 * database, so memory doesn't grow with the number of documents.
	 *
	 * @param array{term_ids: array<int,int>, term_taxonomy_ids: array<int,int>} $terms Trait terms.
	 * @return array{0: array<int,int>, 1: array<int,array<int,int>>} Counts, then shared counts.
	 */
	private function aggregate_in_sql( array $terms ): array {
		$tt_to_trait = $terms['term_taxonomy_ids'];
		if ( ! $tt_to_trait ) {
			return array( array(), array() );
		}

		global $wpdb;
		$tt_ids        = array_keys( $tt_to_trait );
		$statuses      = Documents::DEFAULT_STATUSES;
		$tt_list       = implode( ',', array_fill( 0, count( $tt_ids ), '%d' ) );
		$status_list   = implode( ',', array_fill( 0, count( $statuses ), '%s' ) );
		$document_type = Document::POST_TYPE;

		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- Two aggregate reads; the IN lists are placeholders built above.
		$count_rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT tr.term_taxonomy_id AS tt, COUNT(*) AS documents
				FROM {$wpdb->term_relationships} tr
				INNER JOIN {$wpdb->posts} p ON p.ID = tr.object_id
				WHERE tr.term_taxonomy_id IN ($tt_list)
				AND p.post_type = %s
				AND p.post_status IN ($status_list)
				GROUP BY tr.term_taxonomy_id",
				array_merge( $tt_ids, array( $document_type ), $statuses )
			)
		);
		$pair_rows  = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT a.term_taxonomy_id AS tt, b.term_taxonomy_id AS other_tt, COUNT(*) AS documents
				FROM {$wpdb->term_relationships} a
				INNER JOIN {$wpdb->term_relationships} b ON b.object_id = a.object_id AND b.term_taxonomy_id <> a.term_taxonomy_id
				INNER JOIN {$wpdb->posts} p ON p.ID = a.object_id
				WHERE a.term_taxonomy_id IN ($tt_list)
				AND b.term_taxonomy_id IN ($tt_list)
				AND p.post_type = %s
				AND p.post_status IN ($status_list)
				GROUP BY a.term_taxonomy_id, b.term_taxonomy_id",
				array_merge( $tt_ids, $tt_ids, array( $document_type ), $statuses )
			)
		);
		// phpcs:enable

		$counts = array();
		foreach ( (array) $count_rows as $row ) {
			$counts[ $tt_to_trait[ (int) $row->tt ] ] = (int) $row->documents;
		}
		$shared = array();
		foreach ( (array) $pair_rows as $row ) {
			$shared[ $tt_to_trait[ (int) $row->tt ] ][ $tt_to_trait[ (int) $row->other_tt ] ] = (int) $row->documents;
		}
		return array( $counts, $shared );
	}

	/**
	 * Same result as `aggregate_in_sql()`, built from WordPress queries. Only
	 * WorDBless uses it: it has no database for the grouped queries, and its
	 * in-memory term store serves these calls.
	 *
	 * @param array{term_ids: array<int,int>, term_taxonomy_ids: array<int,int>} $terms Trait terms.
	 * @return array{0: array<int,int>, 1: array<int,array<int,int>>} Counts, then shared counts.
	 */
	private function aggregate_in_php( array $terms ): array {
		$term_to_trait = $terms['term_ids'];
		if ( ! $term_to_trait ) {
			return array( array(), array() );
		}

		$query        = new WP_Query(
			array(
				'post_type'              => Document::POST_TYPE,
				'post_status'            => Documents::DEFAULT_STATUSES,
				'posts_per_page'         => -1,
				'fields'                 => 'ids',
				'no_found_rows'          => true,
				'update_post_meta_cache' => false,
				'update_post_term_cache' => false,
				// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- Test-only path.
				'tax_query'              => array(
					array(
						'taxonomy' => TraitTaxonomy::TAXONOMY,
						'field'    => 'term_id',
						'terms'    => array_keys( $term_to_trait ),
					),
				),
			)
		);
		$document_ids = array_map( 'intval', $query->posts );
		$relations    = $document_ids
			? wp_get_object_terms( $document_ids, TraitTaxonomy::TAXONOMY, array( 'fields' => 'all_with_object_id' ) )
			: array();

		$memberships = array();
		foreach ( is_wp_error( $relations ) ? array() : $relations as $term ) {
			$trait_id = $term_to_trait[ (int) $term->term_id ] ?? 0;
			if ( $trait_id > 0 ) {
				$memberships[ (int) $term->object_id ][ $trait_id ] = $trait_id;
			}
		}

		$counts = array();
		$shared = array();
		foreach ( $memberships as $trait_ids ) {
			foreach ( $trait_ids as $trait_id ) {
				$counts[ $trait_id ] = ( $counts[ $trait_id ] ?? 0 ) + 1;
				foreach ( $trait_ids as $other_id ) {
					if ( $other_id !== $trait_id ) {
						$shared[ $trait_id ][ $other_id ] = ( $shared[ $trait_id ][ $other_id ] ?? 0 ) + 1;
					}
				}
			}
		}
		return array( $counts, $shared );
	}

	/**
	 * Loads every page above the collections one level at a time, so building
	 * the ancestor titles doesn't query once per page.
	 *
	 * @param array<int,WP_Post> $collections Collections keyed by id.
	 */
	private function prime_ancestors( array $collections ): void {
		$pending = array_unique( array_filter( array_map( 'intval', wp_list_pluck( $collections, 'post_parent' ) ) ) );
		while ( $pending ) {
			_prime_post_caches( $pending, false, true );
			$next = array();
			foreach ( $pending as $parent_id ) {
				$parent = get_post( $parent_id );
				if ( $parent instanceof WP_Post && $parent->post_parent > 0 ) {
					$next[] = (int) $parent->post_parent;
				}
			}
			$pending = array_unique( $next );
		}
	}

	/**
	 * Shapes one trait for the response.
	 *
	 * @param WP_Post        $collection Collection document.
	 * @param int            $documents  Documents carrying the trait.
	 * @param array<int,int> $shared     Other trait id to shared document count.
	 * @return array<string,mixed>
	 */
	private function format_trait( WP_Post $collection, int $documents, array $shared ): array {
		arsort( $shared );
		$top = array();
		foreach ( array_slice( $shared, 0, self::SHARED_LIMIT, true ) as $other_id => $count ) {
			$top[] = array(
				'id'        => (int) $other_id,
				'documents' => (int) $count,
			);
		}

		return $this->documents->format_collection_summary( $collection ) + array(
			'documents'  => $documents,
			'properties' => count( Document::collection_field_ids( (int) $collection->ID ) ),
			'shared'     => $top,
			'ancestors'  => $this->ancestor_titles( $collection ),
		);
	}

	/**
	 * Titles of the pages above the collection, outermost first. Pages the
	 * user can't read are left out, as backlinks and memberships do.
	 *
	 * @param WP_Post $collection Collection document.
	 * @return string[]
	 */
	private function ancestor_titles( WP_Post $collection ): array {
		$titles = array();
		foreach ( array_reverse( get_post_ancestors( $collection ) ) as $ancestor_id ) {
			$ancestor = get_post( $ancestor_id );
			if ( $ancestor instanceof WP_Post && current_user_can( 'read_post', $ancestor_id ) ) {
				$titles[] = $this->documents->format_collection_summary( $ancestor )['title'];
			}
		}
		return $titles;
	}

	private static function is_wordbless_active(): bool {
		return defined( 'WP_REPAIRING' ) && WP_REPAIRING && class_exists( '\WorDBless\Posts' );
	}
}
