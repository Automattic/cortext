<?php
/**
 * Stable cross-instance identity for Cortext sync entities.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sync;

use Cortext\PostType\Document;
use Cortext\PostType\Field;

defined( 'ABSPATH' ) || exit;

final class Identity {

	public const META_KEY = 'cortext_uuid';

	/**
	 * Post types that participate in Cortext sync identity. Attachments are
	 * included so media referenced by synced documents (icons, covers, inline
	 * images) carries a stable cross-instance UUID.
	 *
	 * @var string[]
	 */
	private const POST_TYPES = array(
		Document::POST_TYPE,
		Field::POST_TYPE,
		'attachment',
	);

	public function register(): void {
		add_action( 'init', array( $this, 'register_meta' ), 20 );
		add_action( 'wp_insert_post', array( $this, 'stamp_post_uuid' ), 10, 3 );
		// Attachments are inserted through `add_attachment` rather than the
		// generic post insert path, so stamp them there too. `ensure_post_uuid`
		// is idempotent, so the overlap with `wp_insert_post` is harmless.
		add_action( 'add_attachment', array( $this, 'ensure_post_uuid' ) );
		foreach ( self::POST_TYPES as $post_type ) {
			add_filter( 'rest_pre_insert_' . $post_type, array( $this, 'strip_uuid_from_rest_request' ), 10, 2 );
		}
	}

	public function register_meta(): void {
		foreach ( self::POST_TYPES as $post_type ) {
			register_post_meta(
				$post_type,
				self::META_KEY,
				array(
					'type'              => 'string',
					'single'            => true,
					'show_in_rest'      => array(
						'schema' => array(
							'type'     => 'string',
							'context'  => array( 'view', 'edit' ),
							'format'   => 'uuid',
							'readonly' => true,
						),
					),
					'auth_callback'     => static function (): bool {
						return current_user_can( 'edit_posts' );
					},
					'sanitize_callback' => array( self::class, 'sanitize_uuid' ),
				)
			);
		}
	}

	/**
	 * Ensures syncable posts have one UUID when they are created or next saved.
	 *
	 * @param int      $post_id Post ID.
	 * @param \WP_Post $post    Post object.
	 * @param bool     $update  Whether this was an update.
	 */
	public function stamp_post_uuid( int $post_id, \WP_Post $post, bool $update ): void {
		unset( $update );

		if ( ! self::supports_post_type( (string) $post->post_type ) ) {
			return;
		}

		$this->ensure_post_uuid( $post_id );
	}

	/**
	 * Removes sync identity from core post REST writes while keeping it readable.
	 *
	 * @param \stdClass        $prepared_post Prepared post data.
	 * @param \WP_REST_Request $request       REST request.
	 * @return \stdClass
	 */
	public function strip_uuid_from_rest_request( \stdClass $prepared_post, \WP_REST_Request $request ): \stdClass {
		$meta = $request->get_param( 'meta' );
		if ( ! is_array( $meta ) || ! array_key_exists( self::META_KEY, $meta ) ) {
			return $prepared_post;
		}

		unset( $meta[ self::META_KEY ] );
		$request->set_param( 'meta', $meta );

		return $prepared_post;
	}

	public function ensure_post_uuid( int $post_id ): ?string {
		$post_type = get_post_type( $post_id );
		if ( ! is_string( $post_type ) || ! self::supports_post_type( $post_type ) ) {
			return null;
		}

		$values = get_post_meta( $post_id, self::META_KEY, false );
		$uuid   = '';
		foreach ( $values as $value ) {
			$sanitized = self::sanitize_uuid( $value );
			if ( '' !== $sanitized ) {
				$uuid = $sanitized;
				break;
			}
		}

		if ( '' === $uuid ) {
			$uuid = wp_generate_uuid4();
		}

		$stored_uuid = reset( $values );
		if ( 1 === count( $values ) && is_string( $stored_uuid ) && $stored_uuid === $uuid ) {
			return $uuid;
		}

		delete_post_meta( $post_id, self::META_KEY );
		add_post_meta( $post_id, self::META_KEY, $uuid, true );

		return $uuid;
	}

	/**
	 * Sanitizes a sync UUID.
	 *
	 * @param mixed $value Raw UUID value.
	 */
	public static function sanitize_uuid( $value ): string {
		if ( ! is_string( $value ) ) {
			return '';
		}

		$value = strtolower( trim( $value ) );
		if ( 1 === preg_match( '/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/', $value ) ) {
			return $value;
		}

		return '';
	}

	private static function supports_post_type( string $post_type ): bool {
		return in_array( $post_type, self::POST_TYPES, true );
	}
}
