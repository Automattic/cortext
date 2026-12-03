<?php
/**
 * Opens document permalinks in the app on desktop.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Frontend;

defined( 'ABSPATH' ) || exit;

use Cortext\Admin\Screen;
use Cortext\PostType\Document;
use Cortext\Runtime\Features;
use WP_Post;

/**
 * Desktop has no public pages, but links in content still point at document
 * permalinks: the link picker and the Notion import write them. Following one
 * lands on the document in the app instead.
 */
final class DesktopDocumentLinks {

	public function register(): void {
		if ( ! ( new Features() )->is_desktop() ) {
			return;
		}
		add_action( 'template_redirect', array( $this, 'redirect_to_app' ) );
	}

	public function redirect_to_app(): void {
		if ( '' === (string) get_query_var( Document::POST_TYPE ) ) {
			return;
		}
		// A link to a deleted document opens the app, not a 404 page with no
		// way back.
		$post = is_singular( Document::POST_TYPE ) ? get_queried_object() : null;
		wp_safe_redirect( self::app_url( $post instanceof WP_Post ? $post : null ) );
		exit;
	}

	/**
	 * The app route for a document, in the shape the router reads: the slug,
	 * then the ID it resolves by. Without a document, the app's home.
	 *
	 * @param WP_Post|null $post Document.
	 */
	public static function app_url( ?WP_Post $post ): string {
		$args = array( 'page' => Screen::MENU_SLUG );
		if ( null !== $post ) {
			$path      = '' === $post->post_name ? (string) $post->ID : $post->post_name . '-' . $post->ID;
			$args['p'] = rawurlencode( '/' . $path );
		}
		return add_query_arg( $args, admin_url( 'admin.php' ) );
	}
}
