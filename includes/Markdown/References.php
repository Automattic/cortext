<?php
/**
 * Swaps post IDs in block attributes and settings for UUIDs and back.
 *
 * A mention points at its document by ID (`data-crtxt-mention`), a
 * collection view at its collection (`collectionId`) and
 * at properties by key (`field-12`) in its columns, sort, filters and
 * grouping; a collection's detail layout names properties the same way.
 * IDs change when documents are read back from their files, so files hold
 * UUIDs instead (`collectionId: "<uuid>"`, `field-<uuid>`), which turn back
 * into the IDs of the posts that have them.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Mention\Mention;
use Cortext\Sync\Identity;

final class References {

	/** Blocks whose attributes point at posts. */
	private const BLOCKS = array( 'cortext/data-view' );

	/**
	 * Serialized blocks with IDs swapped for UUIDs.
	 *
	 * @param string $content Serialized blocks.
	 */
	public static function out( string $content ): string {
		return self::content( $content, true );
	}

	/**
	 * Serialized blocks with UUIDs swapped back for IDs.
	 *
	 * @param string $content Serialized blocks.
	 */
	public static function in( string $content ): string {
		return self::content( $content, false );
	}

	/**
	 * A value with every `field-<id>` swapped for `field-<uuid>`, or back.
	 *
	 * @param mixed $value Value.
	 * @param bool  $out   Toward UUIDs.
	 * @return mixed
	 */
	public static function fields( $value, bool $out ) {
		if ( is_array( $value ) ) {
			return array_map( static fn( $entry ) => self::fields( $entry, $out ), $value );
		}
		if ( ! is_string( $value ) ) {
			return $value;
		}
		if ( $out && preg_match( '/^field-(\d+)$/', $value, $match ) ) {
			$uuid = (string) get_post_meta( (int) $match[1], Identity::META_KEY, true );
			return '' === $uuid ? $value : 'field-' . $uuid;
		}
		if ( ! $out && preg_match( '/^field-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/', $value, $match ) ) {
			$id = self::post( $match[1] );
			return $id > 0 ? 'field-' . $id : $value;
		}
		return $value;
	}

	/**
	 * A collection reference swapped one way: an ID for its UUID, or a
	 * UUID for its ID. One that can't be swapped stays.
	 *
	 * @param mixed $value Collection ID or UUID.
	 * @param bool  $out   Toward UUIDs.
	 * @return mixed
	 */
	private static function collection( $value, bool $out ) {
		if ( $out ) {
			$uuid = (string) get_post_meta( (int) $value, Identity::META_KEY, true );
			return '' === $uuid ? $value : $uuid;
		}
		$id = is_string( $value ) ? self::post( $value ) : 0;
		return $id > 0 ? $id : $value;
	}

	/**
	 * Markup with each mention's document ID swapped for its UUID, or back.
	 *
	 * @param string $content Serialized blocks.
	 * @param bool   $out     Toward UUIDs.
	 */
	private static function mentions( string $content, bool $out ): string {
		if ( ! str_contains( $content, Mention::ATTRIBUTE ) ) {
			return $content;
		}
		$pattern = $out ? '/' . Mention::ATTRIBUTE . '="(\d+)"/' : '/' . Mention::ATTRIBUTE . '="([0-9a-f]{8}-[0-9a-f-]{27})"/';
		return (string) preg_replace_callback(
			$pattern,
			static function ( array $found ) use ( $out ): string {
				$swapped = $out ? (string) get_post_meta( (int) $found[1], Identity::META_KEY, true ) : (string) self::post( $found[1] );
				return '' === $swapped || '0' === $swapped ? $found[0] : Mention::ATTRIBUTE . '="' . $swapped . '"';
			},
			$content
		);
	}

	/**
	 * The post with a UUID, or 0.
	 *
	 * @param string $uuid UUID.
	 */
	public static function post( string $uuid ): int {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- UUID lookup across post types.
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value = %s ORDER BY post_id LIMIT 1", Identity::META_KEY, $uuid ) );
	}

	/**
	 * Serialized blocks with references swapped one way.
	 *
	 * @param string $content Serialized blocks.
	 * @param bool   $out     Toward UUIDs.
	 */
	private static function content( string $content, bool $out ): string {
		$content = self::mentions( $content, $out );
		if ( ! str_contains( $content, '<!-- wp:cortext/' ) ) {
			return $content;
		}
		$blocks  = parse_blocks( $content );
		$changed = false;
		$blocks  = self::blocks( $blocks, $out, $changed );
		return $changed ? serialize_blocks( $blocks ) : $content;
	}

	/**
	 * Parsed blocks with references swapped one way.
	 *
	 * @param array<int,array<string,mixed>> $blocks  Parsed blocks.
	 * @param bool                           $out     Toward UUIDs.
	 * @param bool                           $changed Set when anything changed.
	 * @return array<int,array<string,mixed>>
	 */
	private static function blocks( array $blocks, bool $out, bool &$changed ): array {
		foreach ( $blocks as $index => $block ) {
			if ( in_array( $block['blockName'], self::BLOCKS, true ) ) {
				$attrs = $block['attrs'];
				if ( isset( $attrs['collectionId'] ) ) {
					$attrs['collectionId'] = self::collection( $attrs['collectionId'], $out );
				}
				if ( isset( $attrs['view'] ) ) {
					$attrs['view'] = self::fields( $attrs['view'], $out );
				}
				if ( $attrs !== $block['attrs'] ) {
					$blocks[ $index ]['attrs'] = $attrs;
					$changed                   = true;
				}
			}
			$blocks[ $index ]['innerBlocks'] = self::blocks( $block['innerBlocks'], $out, $changed );
		}
		return $blocks;
	}
}
