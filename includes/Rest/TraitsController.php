<?php
/**
 * REST endpoint listing every trait with what it brings and how it connects.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Post;
use WP_Query;
use WP_REST_Response;

/**
 * Backs the Traits view. Each trait is a live collection the user can read,
 * with its number of properties, the traits it is a kind of, the traits its
 * Relation properties point at, and its document count. The two lists hold
 * ids of other traits in the same response, so the client can read the whole
 * thing as a graph.
 *
 * Counts come from the documents' term relationships rather than the term
 * `count` column, because core only counts published posts and rows are
 * usually drafts or private.
 */
final class TraitsController {

	private const NAMESPACE = 'cortext/v1';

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
		return current_user_can( Document::CAPABILITY );
	}

	public function get_traits(): WP_REST_Response {
		$collections = $this->readable_live_collections();
		if ( ! $collections ) {
			return new WP_REST_Response( array( 'traits' => array() ), 200 );
		}

		$terms   = $this->terms_by_trait( $collections );
		$counts  = self::is_wordbless_active()
			? $this->count_in_php( $terms )
			: $this->count_in_sql( $terms );
		$related = $this->related_traits( $collections );

		$traits = array();
		foreach ( $collections as $trait_id => $collection ) {
			$traits[] = $this->documents->format_collection_summary( $collection ) + array(
				'documents'  => $counts[ $trait_id ] ?? 0,
				'properties' => count( Document::collection_field_ids( $trait_id ) ),
				'kind_of'    => array_values(
					array_filter(
						TraitHierarchy::parents( $trait_id ),
						static fn( int $parent_id ): bool => isset( $collections[ $parent_id ] )
					)
				),
				'related'    => $related[ $trait_id ] ?? array(),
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
	 * Document counts per trait, from one grouped query over the term
	 * relationships. The work stays in the database, so memory doesn't grow
	 * with the number of documents.
	 *
	 * The `+` keeps SQLite from looking up every trait for each document: it
	 * can't use an index for that condition, so it reads each document's terms
	 * once. MySQL and MariaDB ignore it.
	 *
	 * @param array{term_ids: array<int,int>, term_taxonomy_ids: array<int,int>} $terms Trait terms.
	 * @return array<int,int> Trait id to document count.
	 */
	private function count_in_sql( array $terms ): array {
		$tt_to_trait = $terms['term_taxonomy_ids'];
		if ( ! $tt_to_trait ) {
			return array();
		}

		global $wpdb;
		$tt_ids        = array_keys( $tt_to_trait );
		$statuses      = Documents::DEFAULT_STATUSES;
		$tt_list       = implode( ',', array_fill( 0, count( $tt_ids ), '%d' ) );
		$status_list   = implode( ',', array_fill( 0, count( $statuses ), '%s' ) );
		$document_type = Document::POST_TYPE;

		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- One aggregate read; the IN lists are placeholders built above.
		$count_rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT tr.term_taxonomy_id AS tt, COUNT(*) AS documents
				FROM {$wpdb->term_relationships} tr
				INNER JOIN {$wpdb->posts} p ON p.ID = tr.object_id
				WHERE +tr.term_taxonomy_id IN ($tt_list)
				AND p.post_type = %s
				AND p.post_status IN ($status_list)
				GROUP BY tr.term_taxonomy_id",
				array_merge( $tt_ids, array( $document_type ), $statuses )
			)
		);
		// phpcs:enable

		$counts = array();
		foreach ( (array) $count_rows as $row ) {
			$counts[ $tt_to_trait[ (int) $row->tt ] ] = (int) $row->documents;
		}
		return $counts;
	}

	/**
	 * Same result as `count_in_sql()`, built from WordPress queries. Only
	 * WorDBless uses it: it has no database for the grouped query, and its
	 * in-memory term store serves these calls.
	 *
	 * @param array{term_ids: array<int,int>, term_taxonomy_ids: array<int,int>} $terms Trait terms.
	 * @return array<int,int> Trait id to document count.
	 */
	private function count_in_php( array $terms ): array {
		$term_to_trait = $terms['term_ids'];
		if ( ! $term_to_trait ) {
			return array();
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

		$counts = array();
		foreach ( is_wp_error( $relations ) ? array() : $relations as $term ) {
			$trait_id = $term_to_trait[ (int) $term->term_id ] ?? 0;
			if ( $trait_id > 0 ) {
				$counts[ $trait_id ] = ( $counts[ $trait_id ] ?? 0 ) + 1;
			}
		}
		return $counts;
	}

	/**
	 * The traits each collection's Relation properties point at, as
	 * `{id,properties}` entries: the other trait and the names of the
	 * properties that link to it. Every collection's properties load in one
	 * go. A relation to a collection that isn't listed is left out.
	 *
	 * @param array<int,WP_Post> $collections Collections keyed by id.
	 * @return array<int,array<int,array{id: int, properties: string[]}>> Entries keyed by trait id.
	 */
	private function related_traits( array $collections ): array {
		$field_ids = array();
		foreach ( array_keys( $collections ) as $trait_id ) {
			$field_ids[ $trait_id ] = Document::collection_field_ids( $trait_id );
		}
		$all_field_ids = array_unique( array_merge( ...array_values( $field_ids ) ) );
		if ( ! $all_field_ids ) {
			return array();
		}
		_prime_post_caches( $all_field_ids, false, true );

		$related = array();
		foreach ( $field_ids as $trait_id => $trait_field_ids ) {
			$properties = array();
			foreach ( $trait_field_ids as $field_id ) {
				$field = get_post( $field_id );
				if (
					! $field instanceof WP_Post
					|| Field::POST_TYPE !== $field->post_type
					|| 'relation' !== get_post_meta( $field_id, 'type', true )
				) {
					continue;
				}
				$target_id = (int) get_post_meta( $field_id, 'related_collection_id', true );
				if ( isset( $collections[ $target_id ] ) ) {
					$properties[ $target_id ][] = $field->post_title;
				}
			}
			foreach ( $properties as $target_id => $names ) {
				$related[ $trait_id ][] = array(
					'id'         => $target_id,
					'properties' => $names,
				);
			}
		}
		return $related;
	}

	private static function is_wordbless_active(): bool {
		return defined( 'WP_REPAIRING' ) && WP_REPAIRING && class_exists( '\WorDBless\Posts' );
	}
}
