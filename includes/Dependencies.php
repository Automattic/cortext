<?php
/**
 * Dependencies: a collection can name one of its relation properties as the
 * documents each document waits on, which the timeline draws as arrows.
 *
 * The property is a relation from the collection to itself, "Blocked by"
 * by default; its reverse property, "Blocking", lists the documents that
 * wait on each one. Both are ordinary relation properties. A document is
 * blocked until the documents it waits on end: it should start after them.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;

final class Dependencies {

	/** Collection meta: `{ field }`, the relation property that lists what each document waits on. */
	public const META_KEY = 'cortext_dependencies';

	/**
	 * Returns the property that lists what each document waits on, or 0 when
	 * the collection has no dependencies. Removing the property from the
	 * collection, or pointing it at another collection, turns them off.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	public static function field_id( int $collection_id ): int {
		$setting  = get_post_meta( $collection_id, self::META_KEY, true );
		$field_id = is_array( $setting ) ? (int) ( $setting['field'] ?? 0 ) : 0;
		return $field_id > 0 && self::is_self_relation( $collection_id, $field_id ) ? $field_id : 0;
	}

	/**
	 * Says whether a property of the collection relates it to itself.
	 *
	 * @param int $collection_id Collection document ID.
	 * @param int $field_id      Property ID.
	 */
	public static function is_self_relation( int $collection_id, int $field_id ): bool {
		return in_array( $field_id, Document::collection_field_ids( $collection_id ), true )
			&& 'relation' === get_post_meta( $field_id, 'type', true )
			&& (int) get_post_meta( $field_id, 'related_collection_id', true ) === $collection_id;
	}

	/**
	 * Makes a relation property the collection's dependencies.
	 *
	 * @param int $collection_id Collection document ID.
	 * @param int $field_id      Relation property that lists what each document waits on.
	 */
	public static function turn_on( int $collection_id, int $field_id ): void {
		update_post_meta( $collection_id, self::META_KEY, array( 'field' => $field_id ) );
	}

	/**
	 * Keeps the meta to its shape. Whether the property relates the
	 * collection to itself is checked where it's read, by `field_id()`.
	 *
	 * @param mixed $value Raw meta value.
	 * @return array{field:int}|array{}
	 */
	public static function sanitize( mixed $value ): array {
		if ( is_object( $value ) ) {
			$value = (array) $value;
		}
		$field_id = is_array( $value ) ? absint( $value['field'] ?? 0 ) : 0;
		return $field_id > 0 ? array( 'field' => $field_id ) : array();
	}
}
