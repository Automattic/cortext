<?php
/**
 * Finds documents and properties by the names Markdown files use for
 * them, and gives those names.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;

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
	 * The ID of the collection with a title, or 0.
	 *
	 * @param string $title Collection title.
	 */
	public static function collection( string $title ): int {
		if ( '' === $title ) {
			return 0;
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
			if ( Document::is_collection( (int) $id ) ) {
				return (int) $id;
			}
		}
		return 0;
	}

	/**
	 * The ID of a collection's property with a name, or 0.
	 *
	 * @param int    $collection_id Collection ID.
	 * @param string $name          Property name.
	 */
	public static function field( int $collection_id, string $name ): int {
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			if ( self::title( $field_id ) === $name ) {
				return $field_id;
			}
		}
		return 0;
	}
}
