<?php
/**
 * Server side of the "Collection" Query Loop variation.
 *
 * The variation is a `core/query` block with `postType: crtxt_document` and a
 * `cortextCollection` query arg holding the collection's document ID. Both the
 * public render (`query_loop_block_query_vars`) and the editor preview, which
 * passes extra query args on to `/wp/v2/crtxt_documents`, end up in
 * `scope_to_collection()`.
 *
 * Only published collections list anything. The check lives here, in the
 * query, so a page keeps working the same for every visitor and a collection
 * that goes back to private empties the loop instead of leaking its rows.
 *
 * Row status follows the Cortext read model, not WordPress's: a published
 * collection shows its `publish` and `private` rows, since rows are created
 * private and their visibility comes from the collection. Drafts stay out;
 * they are rows nobody has named yet. Private rows still answer 404 at their
 * own permalink, and core blocks link to it without checking, so
 * `remove_dead_links()` takes those links out for visitors who can't open
 * the row.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Frontend;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Block;
use WP_Post;
use WP_REST_Request;

final class CollectionQueryLoop {

	public const QUERY_ARG = 'cortextCollection';

	public const ROW_STATUSES = array( 'publish', 'private' );

	/**
	 * Links that only invite to open the document, so they go with their text.
	 */
	private const READ_MORE_CLASSES = '/\b(?:wp-block-read-more|wp-block-post-excerpt__more-link)\b/';

	public function register(): void {
		add_filter( 'query_loop_block_query_vars', array( $this, 'filter_block_query' ), 10, 2 );
		add_filter( 'rest_' . Document::POST_TYPE . '_query', array( $this, 'filter_rest_query' ), 10, 2 );
		add_filter( 'private_title_format', array( $this, 'private_title_format' ), 10, 2 );
		add_filter( 'render_block', array( $this, 'remove_dead_links' ), 10, 3 );
	}

	/**
	 * Scopes a Collection Query Loop to its collection's rows. One with no
	 * collection picked yet lists nothing.
	 *
	 * @param array<string,mixed> $query WP_Query args built from the block.
	 * @param WP_Block            $block Post Template block, carrying the `query` context.
	 * @return array<string,mixed>
	 */
	public function filter_block_query( array $query, WP_Block $block ): array {
		$block_query = $block->context['query'] ?? array();
		return array_key_exists( self::QUERY_ARG, $block_query )
			? self::scope_to_collection( $query, (int) $block_query[ self::QUERY_ARG ] )
			: $query;
	}

	/**
	 * Same scoping for the editor preview, which lists rows over REST.
	 *
	 * @param array<string,mixed> $args    WP_Query args built from the request.
	 * @param WP_REST_Request     $request REST request.
	 * @return array<string,mixed>
	 */
	public function filter_rest_query( array $args, WP_REST_Request $request ): array {
		$collection_id = $request->get_param( self::QUERY_ARG );
		return null === $collection_id ? $args : self::scope_to_collection( $args, (int) $collection_id );
	}

	/**
	 * Restricts query args to a published collection's rows, or to nothing
	 * when the ID isn't a published collection.
	 *
	 * @param array<string,mixed> $args          WP_Query args.
	 * @param int                 $collection_id Collection document ID.
	 * @return array<string,mixed>
	 */
	public static function scope_to_collection( array $args, int $collection_id ): array {
		$collection = get_post( $collection_id );
		if ( ! $collection instanceof WP_Post
			|| 'publish' !== $collection->post_status
			|| ! Document::is_collection_post( $collection ) ) {
			$args['post__in'] = array( 0 );
			return $args;
		}

		$args['post_type']   = Document::POST_TYPE;
		$args['post_status'] = self::ROW_STATUSES;
		$args['tax_query']   = array_merge( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- Same membership lookup the rows endpoint runs.
			$args['tax_query'] ?? array(),
			array(
				array(
					'taxonomy' => TraitTaxonomy::TAXONOMY,
					'field'    => 'slug',
					'terms'    => array( TraitTaxonomy::term_slug_for_trait( $collection_id ) ),
				),
			)
		);
		return $args;
	}

	/**
	 * Cortext documents are private by default, so `get_the_title()` would
	 * print "Private: " before most row titles. Their visibility comes from
	 * the collection, so the title shows as is.
	 *
	 * @param string       $format Title format.
	 * @param WP_Post|null $post   Post being titled.
	 */
	public function private_title_format( string $format, $post = null ): string {
		return $post instanceof WP_Post && Document::POST_TYPE === $post->post_type ? '%s' : $format;
	}

	/**
	 * Takes out a block's links to the document it shows when the visitor
	 * can't open that document. The title, image or date inside stays; a
	 * "Read more" goes whole.
	 *
	 * @param string              $content Block HTML.
	 * @param array<string,mixed> $parsed  Parsed block.
	 * @param WP_Block            $block   Block instance, carrying the row as `postId`.
	 */
	// phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundBeforeLastUsed
	public function remove_dead_links( string $content, array $parsed, WP_Block $block ): string {
		if ( empty( $block->context['postId'] ) || ! str_contains( $content, '<a ' ) ) {
			return $content;
		}
		$post = get_post( (int) $block->context['postId'] );
		if ( ! $post instanceof WP_Post
			|| Document::POST_TYPE !== $post->post_type
			|| is_post_publicly_viewable( $post )
			|| current_user_can( 'read_post', $post->ID ) ) {
			return $content;
		}

		$href = preg_quote( esc_url( (string) get_permalink( $post ) ), '~' );
		return (string) preg_replace_callback(
			'~(<a\s[^>]*\bhref="' . $href . '(?:#[^"]*)?"[^>]*>)(.*?)</a>~s',
			static fn( array $link ): string => preg_match( self::READ_MORE_CLASSES, $link[1] ) ? '' : $link[2],
			$content
		);
	}
}
