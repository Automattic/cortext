<?php
/**
 * Lists documents with who can see them on the web.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Post;
use WP_Query;
use WP_REST_Request;
use WP_REST_Response;

/**
 * `GET /cortext/v1/visibility`: every document the user can open, paged on the
 * server, each with how the web sees it:
 *
 * - `public`: the document itself is published.
 * - `through`: it isn't, but a published collection that shows every row
 *   lists it as a row.
 * - `private`: nobody outside Cortext sees it.
 */
final class VisibilityController {

	private const NAMESPACE = 'cortext/v1';

	public const VISIBILITY_VALUES = array( 'all', 'public', 'through', 'private' );

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/visibility',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'get_items' ),
				'permission_callback' => array( $this, 'can_read' ),
				'args'                => array(
					'visibility' => array(
						'type'    => 'string',
						'enum'    => self::VISIBILITY_VALUES,
						'default' => 'all',
					),
					'search'     => array(
						'type'    => 'string',
						'default' => '',
					),
					'page'       => array(
						'type'    => 'integer',
						'minimum' => 1,
						'default' => 1,
					),
					'per_page'   => array(
						'type'    => 'integer',
						'minimum' => 1,
						'maximum' => 100,
						'default' => 25,
					),
					'orderby'    => array(
						'type'    => 'string',
						'enum'    => array( 'modified', 'title' ),
						'default' => 'modified',
					),
					'order'      => array(
						'type'    => 'string',
						'enum'    => array( 'asc', 'desc' ),
						'default' => 'desc',
					),
				),
			)
		);
	}

	public function can_read(): bool {
		return current_user_can( Document::CAPABILITY );
	}

	public function get_items( WP_REST_Request $request ): WP_REST_Response {
		$args = array(
			'post_type'      => Document::POST_TYPE,
			'post_status'    => array( 'draft', 'private', 'publish' ),
			'posts_per_page' => (int) $request['per_page'],
			'paged'          => (int) $request['page'],
			'orderby'        => (string) $request['orderby'],
			'order'          => strtoupper( (string) $request['order'] ),
		);

		$search = trim( (string) $request['search'] );
		if ( '' !== $search ) {
			$args['s'] = $search;
		}

		// Same rule as the editor's lists: without `edit_others_posts`, only
		// the user's own documents.
		$post_type = get_post_type_object( Document::POST_TYPE );
		if ( ! current_user_can( $post_type->cap->edit_others_posts ) ) {
			$args['author__in'] = array( get_current_user_id() );
		}

		$args = $this->filter_by_visibility( $args, (string) $request['visibility'], $this->terms_of_collections_showing_every_row() );
		if ( null === $args ) {
			return $this->response( array(), 0, 0 );
		}

		$query = new WP_Query( $args );
		$items = array_map(
			fn( WP_Post $post ): array => $this->format_item( $post ),
			$query->posts
		);
		return $this->response( $items, (int) $query->found_posts, (int) $query->max_num_pages );
	}

	/**
	 * Narrows the query to one visibility. Returns null when no document can
	 * match it.
	 *
	 * @param array  $args       WP_Query arguments.
	 * @param string $visibility Requested visibility.
	 * @param int[]  $term_ids   Terms of the collections that show every row.
	 * @return array|null
	 */
	private function filter_by_visibility( array $args, string $visibility, array $term_ids ): ?array {
		if ( 'public' === $visibility ) {
			$args['post_status'] = array( 'publish' );
			return $args;
		}
		if ( 'all' === $visibility ) {
			return $args;
		}

		$args['post_status'] = array( 'draft', 'private' );
		if ( 'through' === $visibility ) {
			if ( count( $term_ids ) === 0 ) {
				return null;
			}
			$operator = 'IN';
		} else {
			if ( count( $term_ids ) === 0 ) {
				return $args;
			}
			$operator = 'NOT IN';
		}
		$args['tax_query'] = array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
			array(
				'taxonomy' => TraitTaxonomy::TAXONOMY,
				'field'    => 'term_id',
				'terms'    => $term_ids,
				'operator' => $operator,
			),
		);
		return $args;
	}

	/**
	 * Terms of the published collections that show every row.
	 *
	 * @return int[]
	 */
	private function terms_of_collections_showing_every_row(): array {
		$trait_ids = TraitTaxonomy::all_trait_ids();
		if ( count( $trait_ids ) === 0 ) {
			return array();
		}
		$published = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => 'publish',
				'post__in'       => $trait_ids,
				'posts_per_page' => -1,
				'fields'         => 'ids',
				'no_found_rows'  => true,
			)
		);
		$term_ids  = array();
		foreach ( $published as $collection_id ) {
			if ( ! Document::shows_only_published_rows( (int) $collection_id ) ) {
				$term_ids[] = TraitTaxonomy::term_id_for_trait( (int) $collection_id );
			}
		}
		return $term_ids;
	}

	/**
	 * One document as the overview shows it.
	 *
	 * @param WP_Post $post Document.
	 * @return array<string, mixed>
	 */
	private function format_item( WP_Post $post ): array {
		$through = 'publish' === $post->post_status ? array() : DocumentVisibilityController::public_through( $post );
		if ( 'publish' === $post->post_status ) {
			$visibility = 'public';
		} elseif ( count( $through ) > 0 ) {
			$visibility = 'through';
		} else {
			$visibility = 'private';
		}

		return array(
			'id'         => (int) $post->ID,
			'title'      => $post->post_title,
			'slug'       => $post->post_name,
			'type'       => Document::is_collection_post( $post ) ? 'collection' : 'document',
			'status'     => $post->post_status,
			'visibility' => $visibility,
			'through'    => $through,
			'link'       => 'publish' === $post->post_status ? (string) get_permalink( $post ) : '',
			'modified'   => mysql_to_rfc3339( $post->post_modified_gmt ),
			'icon'       => (string) get_post_meta( $post->ID, DocumentIdentity::META_KEY, true ),
		);
	}

	/**
	 * The page of documents with the totals DataViews pages by.
	 *
	 * @param array<int, array<string, mixed>> $items       Documents.
	 * @param int                              $total       Matching documents.
	 * @param int                              $total_pages Pages.
	 */
	private function response( array $items, int $total, int $total_pages ): WP_REST_Response {
		return new WP_REST_Response(
			array(
				'items'      => $items,
				'total'      => $total,
				'totalPages' => $total_pages,
			),
			200
		);
	}
}
