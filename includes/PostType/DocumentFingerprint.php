<?php
/**
 * Tells whether a copy of a document still matches the one that's stored.
 *
 * The app keeps the documents it has read, and shows them again without asking
 * for them. Taking the lock sends the fingerprint of that copy, and a document
 * that changed since comes back with the answer, before it can be edited.
 *
 * The modified date can't tell: writes that only touch properties, such as the
 * other side of a relation, leave it alone, imports set it to a past date, and
 * the sidebar updates it on copies whose content it didn't read.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use Cortext\Collections\ViewConfig;
use WP_Post;

final class DocumentFingerprint {

	/** Read-only REST field on documents, only for people who can edit them. */
	public const REST_FIELD = 'cortext_fingerprint';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_rest_field' ) );
	}

	public function register_rest_field(): void {
		register_rest_field(
			Document::POST_TYPE,
			self::REST_FIELD,
			array(
				'get_callback' => static function ( array $record ): string {
					$post = get_post( (int) $record['id'] );
					return $post instanceof WP_Post ? self::of( $post ) : '';
				},
				'schema'       => array(
					'description' => __( 'Changes whenever the document\'s text, title, cover or properties do.', 'cortext' ),
					'type'        => 'string',
					'context'     => array( 'edit' ),
					'readonly'    => true,
				),
			)
		);
	}

	/**
	 * The fingerprint of a document as it's stored now.
	 *
	 * @param WP_Post $post Document.
	 */
	public static function of( WP_Post $post ): string {
		// Protected keys hold bookkeeping, such as the lock itself. A
		// collection's views don't come with the document: they're saved apart,
		// with their own version, and the app saves them just by opening it.
		$meta = array_filter(
			(array) get_post_meta( $post->ID ),
			static fn( $key ): bool => ! str_starts_with( (string) $key, '_' ) && ViewConfig::META_KEY !== $key,
			ARRAY_FILTER_USE_KEY
		);
		ksort( $meta );

		return md5(
			(string) wp_json_encode(
				array(
					$post->post_title,
					$post->post_content,
					$post->post_status,
					$post->post_name,
					(int) $post->post_parent,
					(int) get_post_thumbnail_id( $post ),
					$meta,
				)
			)
		);
	}
}
