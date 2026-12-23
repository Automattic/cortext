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
use Cortext\PostType\Template;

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
		Template::POST_TYPE,
		'attachment',
	);

	public function register(): void {
		add_action( 'init', array( $this, 'register_meta' ), 20 );
		add_action( 'wp_insert_post', array( $this, 'stamp_post_uuid' ), 10, 3 );
		// Saving an attachment fires these instead of `wp_insert_post`.
		add_action( 'add_attachment', array( $this, 'stamp_new_post' ) );
		add_action( 'edit_attachment', array( $this, 'ensure_post_uuid' ) );
		add_filter( 'add_post_metadata', array( $this, 'refuse_second_uuid' ), 10, 3 );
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
							// Only people who can edit see it. Published
							// documents and media are public, and nothing
							// outside sync needs their UUID.
							'context'  => array( 'edit' ),
							'format'   => 'uuid',
							'readonly' => true,
						),
					),
					// Only sync writes it, never a person.
					'auth_callback'     => '__return_false',
					'sanitize_callback' => array( self::class, 'sanitize_uuid' ),
				)
			);
		}
	}

	/**
	 * Gives a syncable post a fresh UUID when it is created, and one to an older
	 * post that has none when it is next saved.
	 *
	 * @param int      $post_id Post ID.
	 * @param \WP_Post $post    Post object.
	 * @param bool     $update  Whether this was an update.
	 */
	public function stamp_post_uuid( int $post_id, \WP_Post $post, bool $update ): void {
		if ( ! self::supports_post_type( (string) $post->post_type ) ) {
			return;
		}

		if ( $update ) {
			$this->ensure_post_uuid( $post_id );
		} else {
			$this->stamp_new_post( $post_id );
		}
	}

	/**
	 * Gives a post that was just created its own UUID, replacing any value
	 * written while it was inserted, such as a copy of another post's meta.
	 * Code that gives a new post a known UUID writes it after the insert.
	 *
	 * @param int $post_id Post ID.
	 */
	public function stamp_new_post( int $post_id ): void {
		if ( count( get_post_meta( $post_id, self::META_KEY, false ) ) > 0 ) {
			delete_post_meta( $post_id, self::META_KEY );
		}
		add_post_meta( $post_id, self::META_KEY, wp_generate_uuid4() );
	}

	/**
	 * Keeps the UUID a post was stamped with. Duplicator plugins and importers
	 * that copy every meta key from another post would otherwise give the copy
	 * the source's UUID as a second value.
	 *
	 * @param null|bool $check     Whether to allow adding the value.
	 * @param int       $object_id Post ID.
	 * @param string    $meta_key  Meta key.
	 * @return null|bool False to refuse the value.
	 */
	public function refuse_second_uuid( $check, $object_id, $meta_key ) {
		if ( null !== $check || self::META_KEY !== $meta_key ) {
			return $check;
		}

		$post_type = get_post_type( (int) $object_id );
		if ( ! is_string( $post_type ) || ! self::supports_post_type( $post_type ) ) {
			return $check;
		}

		foreach ( get_post_meta( (int) $object_id, self::META_KEY, false ) as $value ) {
			if ( '' !== self::sanitize_uuid( $value ) ) {
				return false;
			}
		}

		return $check;
	}

	/**
	 * Removes sync identity from core post REST writes while keeping it readable.
	 *
	 * @param \stdClass|\WP_Error $prepared_post Prepared post data, or why an
	 *                                            earlier filter refused it.
	 * @param \WP_REST_Request    $request       REST request.
	 * @return \stdClass|\WP_Error
	 */
	public function strip_uuid_from_rest_request( $prepared_post, \WP_REST_Request $request ) {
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

		if ( count( $values ) > 0 ) {
			delete_post_meta( $post_id, self::META_KEY );
		}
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
