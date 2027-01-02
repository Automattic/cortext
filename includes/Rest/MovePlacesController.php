<?php
/**
 * REST endpoint behind "Move to…": the sidebar's tree, a stretch of each
 * branch at a time, with where the document is now and where it can go.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Error;
use WP_Post;
use WP_Query;
use WP_REST_Request;

final class MovePlacesController {

	private const NAMESPACE = 'cortext/v1';

	/** Documents in each stretch of a branch, as in the sidebar. */
	private const PER_PAGE = 20;

	private const SEARCH_LIMIT = 50;

	/** Titles a search looks through for places the document can go. */
	private const SEARCH_CANDIDATES = 200;

	/**
	 * See `shown_collections()`.
	 *
	 * @var int[]|null
	 */
	private ?array $shown_collections = null;

	private int $moving_id = 0;

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/move-places',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_places' ),
				'permission_callback' => array( $this, 'can_move' ),
				'args'                => array(
					'id'     => array(
						'type'     => 'integer',
						'required' => true,
					),
					'parent' => array(
						'type'        => 'integer',
						'minimum'     => 0,
						'description' => __( 'Lists the documents inside this one, or the top level with 0.', 'cortext' ),
					),
					'offset' => array(
						'type'        => 'integer',
						'minimum'     => 0,
						'default'     => 0,
						'description' => __( 'Place in the branch to start from.', 'cortext' ),
					),
					'search' => array(
						'type'        => 'string',
						'description' => __( 'Lists the documents with this in their title, and the ones above them.', 'cortext' ),
					),
				),
			)
		);
	}

	/**
	 * Only someone who can edit a document can move it.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return bool|WP_Error
	 */
	public function can_move( WP_REST_Request $request ) {
		$id = (int) $request['id'];
		if ( Document::POST_TYPE !== get_post_type( $id ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}
		return current_user_can( 'edit_post', $id );
	}

	/**
	 * Answers with one stretch of a branch, the results of a search, or the
	 * branches that lead to the document that moves.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>
	 */
	public function get_places( WP_REST_Request $request ): array {
		// One page load can answer several requests with this same object.
		$this->shown_collections = null;

		$moving          = get_post( (int) $request['id'] );
		$this->moving_id = $moving->ID;
		$search          = trim( (string) $request['search'] );
		if ( '' !== $search ) {
			return $this->search( $search, $moving );
		}

		if ( null !== $request['parent'] ) {
			$parent_id = (int) $request['parent'];
			// Whoever can't get to a document in the tree can't list what's in it.
			$is_reachable = 0 === $parent_id || null !== $this->path_to( $parent_id );
			return array(
				'branches' => $is_reachable ? array( $this->branch( $parent_id, (int) $request['offset'] ) ) : array(),
			);
		}

		$path = $this->path_to( $moving->ID );
		if ( null === $path ) {
			return array(
				'path'     => null,
				'branches' => array( $this->branch( 0, 0 ) ),
			);
		}
		$branches  = array();
		$parent_id = 0;
		foreach ( array( ...$path, $moving->ID ) as $child_id ) {
			$branches[] = $this->branch( $parent_id, 0, $child_id );
			$parent_id  = $child_id;
		}
		return array(
			'path'     => $path,
			'branches' => $branches,
		);
	}

	/**
	 * A stretch of the documents inside another, in the sidebar's order.
	 *
	 * Their ids are all read, which is cheap, so a stretch can start
	 * anywhere; only the documents in it are loaded.
	 *
	 * @param int $parent_id Document they are in, 0 for the top level.
	 * @param int $offset    Place to start from.
	 * @param int $around_id Document the stretch has to include, instead of
	 *                       starting at `$offset`.
	 * @return array{parent: int, total: int, offset: int, documents: array<int,array<string,mixed>>}
	 */
	private function branch( int $parent_id, int $offset, int $around_id = 0 ): array {
		$ids = $this->query(
			array(
				'post_parent'                          => $parent_id,
				'posts_per_page'                       => -1,
				'orderby'                              => array(
					'menu_order' => 'ASC',
					'ID'         => 'ASC',
				),
				DocumentPlacement::TOP_LEVEL_QUERY_VAR => 0 === $parent_id,
			)
		);
		$ids = array_values( array_filter( $ids, array( $this, 'is_shown' ) ) );

		if ( $around_id > 0 ) {
			$index  = (int) array_search( $around_id, $ids, true );
			$offset = $index < self::PER_PAGE ? 0 : $index - intdiv( self::PER_PAGE, 2 );
		}
		return array(
			'parent'    => $parent_id,
			'total'     => count( $ids ),
			'offset'    => $offset,
			'documents' => $this->records( array_slice( $ids, $offset, self::PER_PAGE ) ),
		);
	}

	/**
	 * Places whose title matches, with the documents above them, so the tree
	 * can show each one where it is. The document that moves and what's inside
	 * it come too, after the rest: the picker tells why they can't be chosen.
	 *
	 * @param string  $search Search text.
	 * @param WP_Post $moving Document that moves.
	 * @return array{matches: int[], documents: array<int,array<string,mixed>>, has_more: bool}
	 */
	private function search( string $search, WP_Post $moving ): array {
		$ids      = $this->query(
			array(
				's'              => $search,
				'search_columns' => array( 'post_title' ),
				'posts_per_page' => self::SEARCH_CANDIDATES,
				'orderby'        => 'relevance',
			)
		);
		$has_more = self::SEARCH_CANDIDATES === count( $ids );
		$ids      = array_filter( $ids, static fn( int $id ): bool => ! TraitTaxonomy::is_trait_id( $id ) );
		_prime_post_caches( $ids, false, true );

		Documents::prime_parents( $ids );

		$places     = array();
		$with_moved = array();
		foreach ( $ids as $id ) {
			$path = $this->path_to( $id );
			if ( null === $path ) {
				continue;
			}
			$path[] = $id;
			if ( in_array( $moving->ID, $path, true ) ) {
				$with_moved[ $id ] = $path;
				continue;
			}
			$places[ $id ] = $path;
			if ( count( $places ) > self::SEARCH_LIMIT ) {
				break;
			}
		}
		$found    = $places + $with_moved;
		$has_more = $has_more || count( $found ) > self::SEARCH_LIMIT;
		$found    = array_slice( $found, 0, self::SEARCH_LIMIT, true );
		$matches  = array_keys( $found );
		$shown    = array_merge( array(), ...array_values( $found ) );

		return array(
			'matches'   => $matches,
			'documents' => $this->records( array_values( array_unique( $shown ) ) ),
			'has_more'  => $has_more,
		);
	}

	/**
	 * The documents above one, from the top level down, or null when the
	 * current user can't get to it through the sidebar: something above it is
	 * out of their sight, so nothing about it may be told.
	 *
	 * @param int $id Document id.
	 * @return int[]|null
	 */
	private function path_to( int $id ): ?array {
		$path = array();
		$post = get_post( $id );
		while ( $post instanceof WP_Post ) {
			if (
				Document::POST_TYPE !== $post->post_type
				|| ! Documents::is_live_status( $post->post_status )
				|| ! DocumentPlacement::is_in_tree( $post->ID )
				|| ! Documents::is_listed( $post )
				|| in_array( $post->ID, $path, true )
			) {
				return null;
			}
			array_unshift( $path, $post->ID );
			if ( $post->post_parent < 1 ) {
				return array_slice( $path, 0, -1 );
			}
			$post = get_post( $post->post_parent );
		}
		return null;
	}

	/**
	 * Ids of live documents in the page tree the current user gets in lists.
	 *
	 * @param array<string,mixed> $args Query arguments.
	 * @return int[]
	 */
	private function query( array $args ): array {
		$args += array(
			'post_type'     => Document::POST_TYPE,
			'post_status'   => Documents::DEFAULT_STATUSES,
			'fields'        => 'ids',
			'no_found_rows' => true,
			'meta_query'    => array( DocumentPlacement::in_tree_meta_clause() ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
		);
		if ( ! $this->lists_every_author() ) {
			$args['author'] = get_current_user_id();
		}
		return array_map( 'intval', ( new WP_Query( $args ) )->posts );
	}

	/**
	 * Whether the tree shows a document. Collections can't be chosen, so they
	 * only show when there are documents inside to get to, or when it's the
	 * one that moves.
	 *
	 * @param int $id Document id.
	 */
	private function is_shown( int $id ): bool {
		return $id === $this->moving_id || ! TraitTaxonomy::is_trait_id( $id ) || in_array( $id, $this->shown_collections(), true );
	}

	/**
	 * Collections with a document inside, right there or in a collection
	 * inside.
	 *
	 * @return int[]
	 */
	private function shown_collections(): array {
		if ( null === $this->shown_collections ) {
			$this->shown_collections = array();

			$ids = $this->with_documents_inside( TraitTaxonomy::all_trait_ids() );
			while ( array() !== $ids ) {
				$this->shown_collections = array_merge( $this->shown_collections, $ids );
				_prime_post_caches( $ids, false, false );
				$ids = array_diff(
					array_filter( array_unique( array_map( 'intval', array_map( 'wp_get_post_parent_id', $ids ) ) ), array( TraitTaxonomy::class, 'is_trait_id' ) ),
					$this->shown_collections
				);
			}
		}
		return $this->shown_collections;
	}

	/**
	 * The given documents that have others inside, without counting
	 * collections.
	 *
	 * @param int[] $ids Document ids.
	 * @return int[]
	 */
	private function with_documents_inside( array $ids ): array {
		if ( array() === $ids ) {
			return array();
		}
		global $wpdb;

		$list   = static fn( array $values ): string => implode( ',', array_map( 'intval', $values ) );
		$where  = 'post_parent IN (' . $list( $ids ) . ')';
		$traits = TraitTaxonomy::all_trait_ids();
		if ( array() !== $traits ) {
			$where .= ' AND ID NOT IN (' . $list( $traits ) . ')';
		}
		if ( ! $this->lists_every_author() ) {
			$where .= ' AND post_author = ' . get_current_user_id();
		}
		$statuses = "'" . implode( "','", Documents::DEFAULT_STATUSES ) . "'";
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Integers and constants. WP_Query would load every child.
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT post_parent FROM {$wpdb->posts} WHERE {$where} AND post_type = %s AND post_status IN ({$statuses})", Document::POST_TYPE ) ) );
	}

	private function lists_every_author(): bool {
		return current_user_can( get_post_type_object( Document::POST_TYPE )->cap->edit_others_posts );
	}

	/**
	 * What the tree shows of each document. One the current user can't read
	 * keeps its place as null, so the places after it stay right.
	 *
	 * @param int[] $ids Document ids.
	 * @return array<int,array<string,mixed>|null>
	 */
	private function records( array $ids ): array {
		_prime_post_caches( $ids, false, true );
		$holding = $this->with_documents_inside( $ids );
		foreach ( $this->shown_collections() as $collection_id ) {
			$holding[] = (int) wp_get_post_parent_id( $collection_id );
		}
		return array_map(
			static function ( int $id ) use ( $holding ): ?array {
				$post = get_post( $id );
				if ( ! $post instanceof WP_Post || ! current_user_can( 'read_post', $id ) ) {
					return null;
				}
				$is_collection = TraitTaxonomy::is_trait_id( $id );
				return array(
					'id'                    => $id,
					'parent'                => (int) $post->post_parent,
					'title'                 => $post->post_title,
					'icon'                  => (string) get_post_meta( $id, 'cortext_document_icon', true ),
					'cortext_defines_trait' => $is_collection,
					'has_children'          => in_array( $id, $holding, true ),
					'can_hold'              => ! $is_collection && current_user_can( 'edit_post', $id ),
				);
			},
			$ids
		);
	}
}
