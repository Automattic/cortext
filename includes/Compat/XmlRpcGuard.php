<?php
/**
 * Keeps XML-RPC away from Cortext documents, properties and templates.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Compat;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\PostType\Template;

/**
 * Cortext documents, properties and templates are written through Cortext,
 * where every rule about collections, parents and locks applies. XML-RPC
 * requests can't create, edit, publish or delete them, and the methods that need edit access
 * to read a post, like `wp.getPost`, leave them out too.
 */
final class XmlRpcGuard {

	private const POST_TYPES = array( Document::POST_TYPE, Field::POST_TYPE, Template::POST_TYPE );

	public function register(): void {
		if ( ! defined( 'XMLRPC_REQUEST' ) || ! XMLRPC_REQUEST ) {
			return;
		}
		// Last, so no later mapping (like a property following its
		// collection) replaces the refusal.
		add_filter( 'map_meta_cap', array( $this, 'refuse_writes' ), PHP_INT_MAX, 4 );
		add_action( 'xmlrpc_call', array( $this, 'refuse_new_posts' ), 10, 2 );
	}

	/**
	 * Edit, publish and delete checks on a Cortext post always fail.
	 *
	 * @param string[] $caps    Primitive caps core mapped so far.
	 * @param string   $cap     Meta capability being checked.
	 * @param int      $user_id User being checked.
	 * @param mixed[]  $args    Extra arguments; the first is the post ID.
	 * @return string[]
	 */
	public function refuse_writes( array $caps, string $cap, int $user_id, array $args ): array {
		unset( $user_id );
		if ( ! in_array( $cap, array( 'edit_post', 'delete_post', 'publish_post' ), true ) || ! isset( $args[0] ) ) {
			return $caps;
		}
		$post_type = get_post_type( (int) $args[0] );
		return in_array( $post_type, self::POST_TYPES, true ) ? array( 'do_not_allow' ) : $caps;
	}

	/**
	 * `wp.newPost` is the only method that can create a Cortext post type.
	 *
	 * @param string $method XML-RPC method name.
	 * @param mixed  $args   Method arguments.
	 */
	public function refuse_new_posts( string $method, $args ): void {
		if ( ! self::creates_cortext_post( $method, $args ) ) {
			return;
		}
		wp_die(
			esc_html__( 'Cortext documents, properties and templates can only be created in Cortext.', 'cortext' ),
			'',
			array( 'response' => 403 )
		);
	}

	/**
	 * Whether an XML-RPC call creates a Cortext document, property or template.
	 *
	 * @param string $method XML-RPC method name.
	 * @param mixed  $args   Method arguments.
	 */
	public static function creates_cortext_post( string $method, $args ): bool {
		if ( 'wp.newPost' !== $method || ! is_array( $args ) ) {
			return false;
		}
		$content = $args[3] ?? array();
		return is_array( $content ) && in_array( $content['post_type'] ?? '', self::POST_TYPES, true );
	}
}
