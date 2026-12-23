<?php
/**
 * Finds documents and properties by the names Markdown files use for
 * them, and gives those names. A collection the folder's owner can't open
 * goes by its UUID, which says nothing about it, and so do its properties:
 * the app lists it the same way, with an ID and no name.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\Sync\Identity;

final class Names {

	/**
	 * A post's title as stored, without the "Private:" WordPress shows.
	 * Empty for no post.
	 *
	 * @param int $post_id Post ID.
	 */
	public static function title( int $post_id ): string {
		return $post_id > 0 ? (string) get_post_field( 'post_title', $post_id, 'raw' ) : '';
	}

	/**
	 * A post's name in files: its title, or its UUID when it's a collection
	 * the folder's owner can't open, or one of its properties.
	 *
	 * @param int $post_id       Post ID.
	 * @param int $collection_id The collection it's a property of, if it is.
	 */
	public static function of( int $post_id, int $collection_id = 0 ): string {
		if ( $post_id <= 0 || Folder::can_read( $collection_id > 0 ? $collection_id : $post_id ) ) {
			return self::title( $post_id );
		}
		return (string) ( new Identity() )->ensure_post_uuid( $post_id );
	}

	/**
	 * The ID of the collection with a name (see `of()`), or 0.
	 *
	 * @param string $title Collection title, or UUID.
	 */
	public static function collection( string $title ): int {
		if ( '' === $title ) {
			return 0;
		}
		if ( '' !== Identity::sanitize_uuid( $title ) ) {
			$id = References::post( Identity::sanitize_uuid( $title ) );
			if ( $id > 0 && Document::is_collection( $id ) ) {
				return $id;
			}
		}
		foreach ( get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'title'       => $title,
				'numberposts' => -1,
				'fields'      => 'ids',
			)
		) as $id ) {
			// A name can't tell whether there's one the owner can't open.
			if ( Document::is_collection( (int) $id ) && Folder::can_read( (int) $id ) ) {
				return (int) $id;
			}
		}
		return 0;
	}

	/**
	 * The ID of a collection's property with a name, or 0.
	 *
	 * @param int    $collection_id Collection ID.
	 * @param string $name          Property name, or UUID.
	 */
	public static function field( int $collection_id, string $name ): int {
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			if ( self::of( $field_id, $collection_id ) === $name ) {
				return $field_id;
			}
		}
		return 0;
	}
}
