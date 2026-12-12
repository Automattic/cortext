<?php
/**
 * Dependencies: a collection can name one of its relation properties as the
 * documents each document waits on, which the timeline draws as arrows.
 *
 * The property is a relation from the collection to itself, "Blocked by"
 * by default; its reverse property, "Blocking", lists the documents that
 * wait on each one. Both are ordinary relation properties. A document is
 * blocked until the documents it waits on end: it should start after them.
 * No document can wait on itself, directly or through others.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use WP_Error;

final class Dependencies {

	/**
	 * Collection meta: `{ field, shift }`. `field` is the relation property
	 * that lists what each document waits on; `shift` is what happens to the
	 * documents that wait on one when it moves on the timeline.
	 */
	public const META_KEY = 'cortext_dependencies';

	/**
	 * How the documents that wait on one move with it: pushed only as far as
	 * they need to start after it ends (the default), moved by as much to
	 * keep the time between them, or left where they are.
	 */
	public const SHIFT_MODES = array( 'overlap', 'keep_gap', 'none' );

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
	 * Says why a relation update would make documents wait on each other,
	 * directly or through others. Returns null for updates that are fine,
	 * and for relations that are not the collection's dependencies.
	 *
	 * @param int   $row_id     Document being edited.
	 * @param int   $field_id   Relation property being written.
	 * @param int   $reverse_id Its reverse property.
	 * @param int[] $desired    Document IDs the property will hold.
	 * @param int[] $current    Document IDs it holds now.
	 */
	public static function relation_update_error( int $row_id, int $field_id, int $reverse_id, array $desired, array $current ): ?WP_Error {
		$waits_on_id = self::field_id( (int) get_post_meta( $field_id, 'related_collection_id', true ) );
		if ( $waits_on_id < 1 || ! in_array( $waits_on_id, array( $field_id, $reverse_id ), true ) ) {
			return null;
		}

		$waited_by_id = $waits_on_id === $field_id ? $reverse_id : $field_id;
		foreach ( array_diff( $desired, $current ) as $other_id ) {
			// Writing "Blocked by" makes the document wait on the other one;
			// writing "Blocking" makes the other one wait on it.
			list( $blocked_id, $blocker_id ) = $waits_on_id === $field_id
				? array( $row_id, (int) $other_id )
				: array( (int) $other_id, $row_id );
			// The blocker can't already wait on the blocked document. A link
			// written in the same request may have only one of its halves
			// stored yet, so look from both sides.
			if (
				self::reaches( $blocker_id, $blocked_id, $waits_on_id ) ||
				self::reaches( $blocked_id, $blocker_id, $waited_by_id )
			) {
				return new WP_Error(
					'cortext_dependency_cycle',
					__( 'Couldn\'t link these documents: they would wait on each other.', 'cortext' ),
					array( 'status' => 400 )
				);
			}
		}

		return null;
	}

	/**
	 * Says whether following a relation from one document leads to another,
	 * or it is the same one.
	 *
	 * @param int $from_id  Document to start at.
	 * @param int $to_id    Document to look for.
	 * @param int $field_id Relation property to follow.
	 */
	private static function reaches( int $from_id, int $to_id, int $field_id ): bool {
		$queue   = array( $from_id );
		$visited = array();
		while ( array() !== $queue ) {
			$id = array_shift( $queue );
			if ( $id === $to_id ) {
				return true;
			}
			if ( isset( $visited[ $id ] ) ) {
				continue;
			}
			$visited[ $id ] = true;
			array_push( $queue, ...Relations::relation_values( $id, $field_id ) );
		}
		return false;
	}

	/**
	 * Keeps the meta to its shape. Whether the property relates the
	 * collection to itself is checked where it's read, by `field_id()`.
	 *
	 * @param mixed $value Raw meta value.
	 * @return array{field:int,shift?:string}|array{}
	 */
	public static function sanitize( mixed $value ): array {
		if ( is_object( $value ) ) {
			$value = (array) $value;
		}
		$field_id = is_array( $value ) ? absint( $value['field'] ?? 0 ) : 0;
		if ( $field_id < 1 ) {
			return array();
		}
		$setting = array( 'field' => $field_id );
		$shift   = $value['shift'] ?? '';
		if ( in_array( $shift, self::SHIFT_MODES, true ) && 'overlap' !== $shift ) {
			$setting['shift'] = $shift;
		}
		return $setting;
	}
}
