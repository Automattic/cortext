<?php
/**
 * Swaps post IDs in block attributes and settings for UUIDs and back.
 *
 * A mention points at its document by ID (`data-crtxt-mention`), a
 * property in the text at its field (`data-crtxt-property`), a collection
 * view at its collection (`collectionId`) and
 * at properties by key (`field-12`) in its columns, sort, filters and
 * grouping; a collection's detail layout names properties the same way.
 * IDs change when documents are read back from their files, so files hold
 * UUIDs instead (`collectionId: "<uuid>"`, `field-<uuid>`), which turn back
 * into the IDs of the posts that have them. People go by login (see `Logins`).
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Frontend\PropertyRenderer;
use Cortext\Mention\Mention;
use Cortext\Sync\Identity;

final class References {

	/** Blocks whose attributes point at posts. */
	private const BLOCKS = array( 'cortext/data-view' );

	/** Attributes that name a document or a property. */
	private const ATTRIBUTES = '(?:' . Mention::ATTRIBUTE . '|' . PropertyRenderer::ATTRIBUTE . ')';

	private const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

	/** Goes before the UUID, or former ID, of a post that isn't here. */
	private const NOWHERE = 'missing-';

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
	 * The posts serialized blocks point at: mentioned documents,
	 * collections shown, and properties.
	 *
	 * @param string $content Serialized blocks.
	 * @return int[]
	 */
	public static function ids( string $content ): array {
		preg_match_all( '/' . self::ATTRIBUTES . '="(\d+)"|"collectionId":"?(\d+)|"field-(\d+)"/', $content, $found );
		return array_values( array_unique( array_map( 'intval', array_filter( array_merge( $found[1], $found[2], $found[3] ) ) ) ) );
	}

	/**
	 * A value with every `field-<id>` swapped for `field-<uuid>`, or back,
	 * in keys too, like the ones of column widths.
	 *
	 * @param mixed $value Value.
	 * @param bool  $out   Toward UUIDs.
	 * @return mixed
	 */
	public static function fields( $value, bool $out ) {
		if ( is_array( $value ) ) {
			$swapped = array();
			foreach ( $value as $key => $entry ) {
				$swapped[ self::fields( $key, $out ) ] = self::fields( $entry, $out );
			}
			return $swapped;
		}
		$pattern = $out ? '/^field-(\d+|' . self::NOWHERE . '.+)$/' : '/^field-(' . self::UUID . ')$/';
		if ( ! is_string( $value ) || ! preg_match( $pattern, $value, $match ) ) {
			return $value;
		}
		return 'field-' . ( $out ? self::name( $match[1] ) : self::find( $match[1] ) );
	}

	/**
	 * A collection reference swapped one way: an ID for its UUID, or a
	 * UUID for its ID.
	 *
	 * @param mixed $value Collection ID or UUID.
	 * @param bool  $out   Toward UUIDs.
	 * @return mixed
	 */
	private static function collection( $value, bool $out ) {
		if ( $out ) {
			// A view may have no collection chosen yet.
			return empty( $value ) ? $value : self::name( (string) $value );
		}
		$found = is_string( $value ) ? self::find( $value ) : $value;
		return is_string( $found ) && ctype_digit( $found ) ? (int) $found : $found;
	}

	/**
	 * Markup with the ID of each document or property it names swapped for
	 * its UUID, or back.
	 *
	 * @param string $content Serialized blocks.
	 * @param bool   $out     Toward UUIDs.
	 */
	private static function markup( string $content, bool $out ): string {
		return (string) preg_replace_callback(
			'/(' . self::ATTRIBUTES . ')="(' . ( $out ? '\d+|' . self::NOWHERE . '[\w-]+' : self::UUID ) . ')"/',
			static fn( array $found ): string => $found[1] . '="' . ( $out ? self::name( $found[2] ) : self::find( $found[2] ) ) . '"',
			$content
		);
	}

	/**
	 * What a file calls a post: its UUID. One deleted for good has none and
	 * its number says nothing outside this database, where it could be
	 * another post's.
	 *
	 * @param string $id Post ID, or what `find()` made of a UUID.
	 */
	private static function name( string $id ): string {
		if ( str_starts_with( $id, self::NOWHERE ) ) {
			$uuid = substr( $id, strlen( self::NOWHERE ) );
			return preg_match( '/^' . self::UUID . '$/', $uuid ) ? $uuid : $id;
		}
		return ( new Identity() )->ensure_post_uuid( (int) $id ) ?? self::NOWHERE . $id;
	}

	/**
	 * The ID of the post with a UUID. When it isn't here, something that
	 * keeps the UUID and doesn't read as a number: `(int) '3997e83a-…'` is
	 * another post.
	 *
	 * @param string $uuid UUID.
	 */
	private static function find( string $uuid ): string {
		if ( ! preg_match( '/^' . self::UUID . '$/', $uuid ) ) {
			return $uuid;
		}
		$id = self::post( $uuid );
		return $id > 0 ? (string) $id : self::NOWHERE . $uuid;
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
		$content = self::markup( $out ? Logins::out( $content ) : Logins::in( $content ), $out );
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
				$attrs = self::fields( $block['attrs'], $out );
				if ( isset( $attrs['collectionId'] ) ) {
					$attrs['collectionId'] = self::collection( $attrs['collectionId'], $out );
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
