<?php
/**
 * REST endpoint behind "Move to…" and the Location line: where documents are
 * now, and the places they can go. Prototype.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use WP_Post;
use WP_Query;
use WP_REST_Request;

final class MovePlacesController {

	private const STATUSES = array( 'draft', 'private', 'publish' );

	private const LIMIT = 50;

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		$ids = array(
			'type'     => 'array',
			'items'    => array( 'type' => 'integer' ),
			'required' => true,
		);
		register_rest_route(
			'cortext/v1',
			'/document-locations',
			array(
				'methods'             => 'GET',
				'callback'            => fn( WP_REST_Request $request ): array => $this->locations( $request['ids'] ),
				'permission_callback' => array( $this, 'can_read' ),
				'args'                => array( 'ids' => $ids ),
			)
		);
		register_rest_route(
			'cortext/v1',
			'/move-places',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_places' ),
				'permission_callback' => array( $this, 'can_read' ),
				'args'                => array(
					'ids'         => $ids,
					'search'      => array(
						'type'    => 'string',
						'default' => '',
					),
					'collections' => array(
						'type'    => 'boolean',
						'default' => false,
					),
				),
			)
		);
	}

	public function can_read( WP_REST_Request $request ): bool {
		foreach ( $request['ids'] as $id ) {
			if ( Document::POST_TYPE !== get_post_type( $id ) || ! current_user_can( 'read_post', $id ) ) {
				return false;
			}
		}
		return array() !== $request['ids'];
	}

	/**
	 * Where each document is now.
	 *
	 * @param int[] $ids Document ids.
	 * @return array<int,array<string,mixed>>
	 */
	private function locations( array $ids ): array {
		return array_map(
			function ( int $id ): array {
				$post        = get_post( $id );
				$parent      = $post->post_parent > 0 ? get_post( $post->post_parent ) : null;
				$can_open    = $parent instanceof WP_Post && current_user_can( 'read_post', $parent->ID );
				$ancestors   = get_post_ancestors( $post );
				$collections = array_filter(
					( new Documents() )->find_traits_for_document( $post ),
					static fn( WP_Post $collection ): bool => current_user_can( 'read_post', $collection->ID )
						&& ( in_array( $collection->post_status, self::STATUSES, true ) || ! in_array( $post->post_status, self::STATUSES, true ) )
				);
				return array(
					'id'              => $id,
					'status'          => $post->post_status,
					'cortext_in_tree' => DocumentPlacement::is_in_tree( $id ),
					'parent'          => (int) $post->post_parent,
					'can_edit'        => current_user_can( 'edit_post', $id ),
					'is_collection'   => Document::is_collection_post( $post ),
					'parent_record'   => $can_open ? $this->record( $parent ) : null,
					'in_sidebar'      => DocumentPlacement::is_in_tree( array() === $ancestors ? $id : (int) end( $ancestors ) ),
					'collections'     => array_map( array( $this, 'record' ), array_values( $collections ) ),
				);
			},
			array_values( array_map( 'intval', $ids ) )
		);
	}

	/**
	 * Places the documents can go: any document in the sidebar except
	 * themselves, what's inside them, and the parent they all share.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>
	 */
	public function get_places( WP_REST_Request $request ): array {
		$locations = $this->locations( $request['ids'] );
		$moving    = array_column( $locations, 'id' );
		$parents   = array_unique( array_map( static fn( array $l ): int => $l['cortext_in_tree'] ? $l['parent'] : -1, $locations ) );
		$current   = 1 === count( $parents ) ? $parents[0] : -1;
		$search    = trim( $request['search'] );
		$places    = '' === $search
			? $this->walk( 0, array(), $moving, $current, $request['collections'] )
			: $this->search( $search, $moving, $current, $request['collections'] );

		return array(
			'locations' => $locations,
			'places'    => array_slice( $places, 0, self::LIMIT ),
			'has_more'  => count( $places ) > self::LIMIT,
		);
	}

	private function walk( int $parent_id, array $path, array $moving, int $current, bool $collections, int $found = 0 ): array {
		$places = array();
		foreach ( $this->query(
			array(
				'post_parent' => $parent_id,
				'orderby'     => array(
					'menu_order' => 'ASC',
					'ID'         => 'ASC',
				),
			)
		) as $post ) {
			if ( $found + count( $places ) > self::LIMIT ) {
				break;
			}
			if ( in_array( $post->ID, $moving, true ) ) {
				continue;
			}
			$can_read = current_user_can( 'read_post', $post->ID );
			if ( $can_read && $post->ID !== $current && ( $collections || ! Document::is_collection_post( $post ) ) ) {
				$places[] = $this->record( $post ) + array( 'path' => $path );
			}
			$title  = $can_read ? $this->title( $post ) : '…';
			$places = array_merge( $places, $this->walk( $post->ID, array( ...$path, $title ), $moving, $current, $collections, $found + count( $places ) ) );
		}
		return $places;
	}

	private function search( string $search, array $moving, int $current, bool $collections ): array {
		$places = array();
		foreach ( $this->query(
			array(
				's'              => $search,
				'search_columns' => array( 'post_title' ),
				'orderby'        => 'relevance',
			)
		) as $post ) {
			$ancestors = array_map( 'intval', get_post_ancestors( $post ) );
			if (
				$post->ID === $current
				|| array() !== array_intersect( array( $post->ID, ...$ancestors ), $moving )
				|| ( ! $collections && Document::is_collection_post( $post ) )
				|| ! current_user_can( 'read_post', $post->ID )
				// Inside a row that isn't in the sidebar, nothing shows there.
				|| ( array() !== $ancestors && ! DocumentPlacement::is_in_tree( end( $ancestors ) ) )
			) {
				continue;
			}
			$places[] = $this->record( $post ) + array(
				'path' => array_map(
					fn( int $id ): string => current_user_can( 'read_post', $id ) ? $this->title( get_post( $id ) ) : '…',
					array_reverse( $ancestors )
				),
			);
		}
		return $places;
	}

	/**
	 * Documents in the tree.
	 *
	 * @param array<string,mixed> $args Query arguments.
	 * @return WP_Post[]
	 */
	private function query( array $args ): array {
		return ( new WP_Query(
			$args + array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => self::STATUSES,
				'posts_per_page' => 200, // phpcs:ignore WordPress.WP.PostsPerPage.posts_per_page_posts_per_page
				'no_found_rows'  => true,
				'meta_query'     => array( DocumentPlacement::in_tree_meta_clause() ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
			)
		) )->posts;
	}

	private function title( WP_Post $post ): string {
		return '' !== trim( $post->post_title ) ? $post->post_title : __( 'Untitled', 'cortext' );
	}

	/**
	 * What the interface needs to show a document's icon and title.
	 *
	 * @param WP_Post $post Document.
	 * @return array<string,mixed>
	 */
	private function record( WP_Post $post ): array {
		return array(
			'id'                    => $post->ID,
			'title'                 => $this->title( $post ),
			'icon'                  => (string) get_post_meta( $post->ID, 'cortext_document_icon', true ),
			'cortext_defines_trait' => Document::is_collection_post( $post ),
		);
	}
}
