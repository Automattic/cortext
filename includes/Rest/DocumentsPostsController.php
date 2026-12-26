<?php
/**
 * Core posts controller for `crtxt_document` with per-document meta reads.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\PublishedOnPages;
use WP_Post;
use WP_REST_Posts_Controller;

/**
 * Same routes, schema and writes as `WP_REST_Posts_Controller`. The meta
 * object changes, so `meta` reads cost the document's own fields, and visitors
 * can't read a collection that has no address of its own.
 */
final class DocumentsPostsController extends WP_REST_Posts_Controller {

	/**
	 * Builds core's controller, then swaps in the per-document meta reads.
	 *
	 * @param string $post_type Post type.
	 */
	public function __construct( $post_type ) {
		parent::__construct( $post_type );
		$this->meta = new DocumentMetaFields( $this->post_type );
	}

	/**
	 * Core lets anyone read a published post without asking further.
	 *
	 * @param WP_Post $post Post.
	 */
	public function check_read_permission( $post ) {
		return parent::check_read_permission( $post )
			&& ( ! PublishedOnPages::is_only_on_pages( $post->ID ) || current_user_can( 'read_post', $post->ID ) );
	}
}
