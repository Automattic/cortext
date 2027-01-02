<?php
/**
 * Keeps a page that has an old copy of a document from saving it over what
 * changed since.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use stdClass;
use WP_Error;
use WP_Post;
use WP_REST_Request;

/**
 * Documents come with a short fingerprint of each of their parts, which the
 * app sends back with every save. A save is refused when a part it writes
 * isn't the one the app had seen, and the app asks which version to keep.
 *
 * It goes part by part so that saving a property doesn't make the text that's
 * being written old, nor the other way around. Requests that don't say what
 * they saw go through, and so do the parts they don't mention.
 */
final class SeenVersion {

	/** REST field on documents, and what a save sends back. */
	public const REST_FIELD = 'cortext_seen';

	/** What a save is refused with. */
	public const ERROR = 'cortext_document_changed';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_rest_field' ) );
		// Before `Document::prepare_meta_updates`, which writes relations and
		// takes people and files out of the request.
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( self::class, 'check' ), 9, 2 );
		add_filter( 'rest_pre_insert_' . Template::POST_TYPE, array( self::class, 'check' ), 9, 2 );
	}

	public function register_rest_field(): void {
		register_rest_field(
			array( Document::POST_TYPE, Template::POST_TYPE ),
			self::REST_FIELD,
			array(
				'get_callback' => static function ( array $record ): array {
					$post = get_post( (int) $record['id'] );
					return $post instanceof WP_Post ? self::of( $post ) : array();
				},
				'schema'       => array(
					'description' => __( 'Changes with each part of the document. A save that sends it back is refused when a part it writes changed since.', 'cortext' ),
					'type'        => 'object',
					'context'     => array( 'edit' ),
					'readonly'    => true,
				),
			)
		);
	}

	/**
	 * The fingerprint of each part of a document as it's stored now.
	 *
	 * @param WP_Post $post Document.
	 * @return array<string,string> By the part's name in REST. Properties and
	 *                              other meta go after `meta.`.
	 */
	public static function of( WP_Post $post ): array {
		$parts = array(
			'title'          => $post->post_title,
			'content'        => $post->post_content,
			'featured_media' => (int) get_post_thumbnail_id( $post ),
		);
		foreach ( (array) get_post_meta( $post->ID ) as $key => $values ) {
			// Protected keys hold bookkeeping, such as who has it open.
			if ( ! str_starts_with( (string) $key, '_' ) ) {
				$parts[ 'meta.' . $key ] = $values;
			}
		}
		return array_map( static fn( $part ): string => substr( md5( (string) wp_json_encode( $part ) ), 0, 10 ), $parts );
	}

	/**
	 * Refuses a save that writes a part changed since the app saw it.
	 *
	 * The controller of autosaves ignores errors, and saves over a draft. It
	 * gets the draft as it is instead.
	 *
	 * @param stdClass|WP_Error $prepared Prepared post.
	 * @param WP_REST_Request   $request  Request.
	 * @return stdClass|WP_Error
	 */
	public static function check( $prepared, WP_REST_Request $request ) {
		$seen = $request[ self::REST_FIELD ];
		$post = get_post( (int) $request['id'] );
		if ( is_wp_error( $prepared ) || ! is_array( $seen ) || ! $post instanceof WP_Post || ! self::is_old( $seen, $post, $prepared, $request ) ) {
			return $prepared;
		}
		if ( str_ends_with( $request->get_route(), '/autosaves' ) ) {
			if ( 'draft' === $post->post_status ) {
				$prepared->post_title   = $post->post_title;
				$prepared->post_content = $post->post_content;
			}
			return $prepared;
		}
		return new WP_Error(
			self::ERROR,
			__( 'This document changed somewhere else, so this wasn’t saved yet.', 'cortext' ),
			array( 'status' => 409 )
		);
	}

	/**
	 * Whether a part that a save writes changed since the app saw it. A part
	 * that already has the value being saved isn't old: it's a save that went
	 * through and is being sent again, or the same change made twice.
	 *
	 * @param array           $seen     What the app saw.
	 * @param WP_Post         $post     Document as it is.
	 * @param stdClass        $prepared Prepared post.
	 * @param WP_REST_Request $request  The save.
	 */
	private static function is_old( array $seen, WP_Post $post, stdClass $prepared, WP_REST_Request $request ): bool {
		$now     = self::of( $post );
		$changed = static fn( string $part ): bool => isset( $seen[ $part ] ) && ( $now[ $part ] ?? '' ) !== $seen[ $part ];

		if ( $changed( 'title' ) && isset( $prepared->post_title ) && $prepared->post_title !== $post->post_title ) {
			return true;
		}
		if ( $changed( 'content' ) && isset( $prepared->post_content ) && $prepared->post_content !== $post->post_content ) {
			return true;
		}
		if ( $changed( 'featured_media' ) && isset( $request['featured_media'] ) && (int) get_post_thumbnail_id( $post ) !== (int) $request['featured_media'] ) {
			return true;
		}
		foreach ( (array) $request['meta'] as $key => $value ) {
			if ( $changed( 'meta.' . $key ) && ! Document::is_server_meta( (string) $key ) && ! self::is_stored( $post->ID, (string) $key, $value ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Whether a property already has a value.
	 *
	 * @param int    $post_id Document id.
	 * @param string $key     Meta key.
	 * @param mixed  $value   Value as it comes in a request.
	 */
	private static function is_stored( int $post_id, string $key, $value ): bool {
		// Meta is stored as text, and a property without rows is an empty one.
		$text   = static fn( $item ): string => (string) wp_json_encode( map_deep( $item, 'strval' ) );
		$stored = get_post_meta( $post_id, $key, false );
		$single = $stored[0] ?? '';
		return $text( $value ) === $text( $stored )
			|| ( count( $stored ) < 2 && $text( $value ?? '' ) === $text( $single ) );
	}
}
