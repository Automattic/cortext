<?php
/**
 * Sub-items: a collection can name one of its relation properties as each
 * document's parent, which turns its table into a hierarchy.
 *
 * The parent property is a relation from the collection to itself that holds
 * one document; its reverse property lists the sub-items. Both are ordinary
 * relation properties, so the hierarchy belongs to the collection: a document
 * in two collections can have a different parent in each, or none.
 *
 * A listing asked for one level shows a document under its parent only when
 * the parent is listed too. A document whose parent is in Trash, while it is
 * not, shows at the top level.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Error;

final class SubItems {

	/** Collection meta: ID of the relation property that names each document's parent. */
	public const PARENT_FIELD_META = 'cortext_sub_items_field';

	/** How many levels a document can sit below a top-level one. */
	public const MAX_DEPTH = 10;

	/**
	 * Returns the collection's parent property, or 0 when it has no
	 * hierarchy. Removing the property from the collection turns it off.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	public static function parent_field_id( int $collection_id ): int {
		$field_id = (int) get_post_meta( $collection_id, self::PARENT_FIELD_META, true );
		return $field_id > 0 && in_array( $field_id, Document::collection_field_ids( $collection_id ), true )
			? $field_id
			: 0;
	}

	/**
	 * Returns the property that lists each document's sub-items: the reverse
	 * of the parent property.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	public static function children_field_id( int $collection_id ): int {
		$parent_field_id = self::parent_field_id( $collection_id );
		return $parent_field_id > 0
			? (int) get_post_meta( $parent_field_id, 'relation_reverse_field_id', true )
			: 0;
	}

	/**
	 * Makes a relation property the collection's parent property.
	 *
	 * @param int $collection_id   Collection document ID.
	 * @param int $parent_field_id Relation property that holds each document's parent.
	 */
	public static function turn_on( int $collection_id, int $parent_field_id ): void {
		update_post_meta( $collection_id, self::PARENT_FIELD_META, (string) $parent_field_id );
	}

	/**
	 * Describes the hierarchy for REST responses.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array{parent_field:string,children_field:string}|null Property keys, or null without a hierarchy.
	 */
	public static function definition( int $collection_id ): ?array {
		$parent_field_id = self::parent_field_id( $collection_id );
		if ( $parent_field_id < 1 ) {
			return null;
		}
		return array(
			'parent_field'   => Relations::meta_key( $parent_field_id ),
			'children_field' => Relations::meta_key( self::children_field_id( $collection_id ) ),
		);
	}

	/**
	 * Says why a document can't be created with these values: the parent it
	 * names is already at the deepest level, or it lists sub-items, which
	 * have to be moved under it once it exists. Returns null when it can.
	 *
	 * @param array<string,mixed> $meta Meta the new document is created with.
	 */
	public static function creation_error( array $meta ): ?WP_Error {
		foreach ( $meta as $key => $value ) {
			$field_id      = is_string( $key ) && str_starts_with( $key, 'field-' ) ? (int) substr( $key, 6 ) : 0;
			$collection_id = $field_id > 0 ? (int) get_post_meta( $field_id, 'related_collection_id', true ) : 0;
			$linked_ids    = $collection_id > 0 ? Relations::normalize_row_ids( $value ) : array();
			if ( count( $linked_ids ) === 0 ) {
				continue;
			}

			if ( self::children_field_id( $collection_id ) === $field_id ) {
				return new WP_Error(
					'cortext_sub_items_on_create',
					__( 'Couldn\'t create the document with sub-items: move them under it once it exists.', 'cortext' ),
					array( 'status' => 400 )
				);
			}

			$error = self::parent_field_id( $collection_id ) === $field_id
				? self::link_error( 0, $linked_ids[0], $field_id, self::children_field_id( $collection_id ) )
				: null;
			if ( $error instanceof WP_Error ) {
				return $error;
			}
		}

		return null;
	}

	/**
	 * Returns the documents a relation update would turn into sub-items from
	 * their parent's side: the ones added to a sub-items property. Empty for
	 * any other property.
	 *
	 * @param int   $field_id Relation property being written.
	 * @param int[] $desired  Document IDs the property will hold.
	 * @param int[] $current  Document IDs it holds now.
	 * @return int[]
	 */
	public static function sub_items_added_by( int $field_id, array $desired, array $current ): array {
		$collection_id = (int) get_post_meta( $field_id, 'related_collection_id', true );
		return $collection_id > 0 && self::children_field_id( $collection_id ) === $field_id
			? array_values( array_diff( $desired, $current ) )
			: array();
	}

	/**
	 * Says why a relation update would break the hierarchy: a document under
	 * itself or one of its sub-items, or nested too deep. Returns null for
	 * updates that are fine, and for relations that are not a hierarchy.
	 *
	 * @param int   $row_id     Document being edited.
	 * @param int   $field_id   Relation property being written.
	 * @param int   $reverse_id Its reverse property.
	 * @param int[] $desired    Document IDs the property will hold.
	 * @param int[] $current    Document IDs it holds now.
	 */
	public static function relation_update_error( int $row_id, int $field_id, int $reverse_id, array $desired, array $current ): ?WP_Error {
		$parent_field_id = self::parent_field_id( (int) get_post_meta( $field_id, 'related_collection_id', true ) );
		if ( $parent_field_id < 1 || ! in_array( $parent_field_id, array( $field_id, $reverse_id ), true ) ) {
			return null;
		}

		$children_field_id = $parent_field_id === $field_id ? $reverse_id : $field_id;
		foreach ( array_diff( $desired, $current ) as $other_id ) {
			// Writing the parent property makes the document the child;
			// writing the sub-items property makes it the parent.
			$error = $parent_field_id === $field_id
				? self::link_error( $row_id, (int) $other_id, $parent_field_id, $children_field_id )
				: self::link_error( (int) $other_id, $row_id, $parent_field_id, $children_field_id );
			if ( $error instanceof WP_Error ) {
				return $error;
			}
		}

		return null;
	}

	/**
	 * Checks one child and parent pair.
	 *
	 * @param int $child_id          Document that would become the sub-item, or 0 for one being created.
	 * @param int $parent_id         Document that would become its parent.
	 * @param int $parent_field_id   The collection's parent property.
	 * @param int $children_field_id The collection's sub-items property.
	 */
	private static function link_error( int $child_id, int $parent_id, int $parent_field_id, int $children_field_id ): ?WP_Error {
		// Walk up from the parent. Meeting the child on the way means the
		// parent is the child itself or one of its sub-items.
		$depth       = 0;
		$ancestor_id = $parent_id;
		$ancestors   = array();
		while ( $ancestor_id > 0 && ! isset( $ancestors[ $ancestor_id ] ) ) {
			if ( $ancestor_id === $child_id ) {
				return self::cycle_error();
			}
			$ancestors[ $ancestor_id ] = true;
			++$depth;
			$ancestor_id = Relations::relation_values( $ancestor_id, $parent_field_id )[0] ?? 0;
		}

		// Walk down from the child. A document moves with its sub-items, so
		// the cap applies to the deepest one. Meeting the parent or one of
		// its ancestors here is the same loop seen from the other side, which
		// the walk up misses while the other half of a link is unwritten.
		$height = 0;
		$level  = $child_id > 0 ? array( $child_id ) : array();
		while ( array() !== $level && $depth + $height <= self::MAX_DEPTH ) {
			update_meta_cache( 'post', $level );
			$next = array();
			foreach ( $level as $document_id ) {
				$next = array_merge( $next, Relations::relation_values( $document_id, $children_field_id ) );
			}
			if ( count( array_intersect_key( array_flip( $next ), $ancestors ) ) > 0 ) {
				return self::cycle_error();
			}
			if ( count( $next ) > 0 ) {
				++$height;
			}
			$level = $next;
		}

		if ( $depth + $height > self::MAX_DEPTH ) {
			return new WP_Error(
				'cortext_sub_item_too_deep',
				sprintf(
					/* translators: %d: Maximum number of nested sub-item levels. */
					__( 'Couldn\'t nest this document: sub-items can only go %d levels deep.', 'cortext' ),
					self::MAX_DEPTH
				),
				array( 'status' => 400 )
			);
		}

		return null;
	}

	private static function cycle_error(): WP_Error {
		return new WP_Error(
			'cortext_sub_item_cycle',
			__( 'Couldn\'t move this document: it can\'t go under itself or one of its sub-items.', 'cortext' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * SQL condition that keeps a collection listing to one level: its
	 * top-level documents, or the sub-items of `$parent_id`. Listings that
	 * don't ask for a level return every document.
	 *
	 * The top level holds every document without a listed parent: one with no
	 * parent, or with a parent whose status the listing does not show.
	 *
	 * @param string   $posts           Posts table name or alias used by the query.
	 * @param int      $parent_field_id The collection's parent property.
	 * @param int      $parent_id       Parent whose sub-items are listed, or 0 for the top level.
	 * @param string[] $statuses        Post statuses the listing shows.
	 */
	public static function level_where( string $posts, int $parent_field_id, int $parent_id, array $statuses ): string {
		global $wpdb;

		$meta_key = Relations::meta_key( $parent_field_id );

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Table names and the caller's alias; values go through prepare().
		if ( $parent_id > 0 ) {
			return $wpdb->prepare(
				"EXISTS ( SELECT 1 FROM {$wpdb->postmeta} AS sub_item_link WHERE sub_item_link.post_id = {$posts}.ID AND sub_item_link.meta_key = %s AND sub_item_link.meta_value = %s )",
				$meta_key,
				(string) $parent_id
			);
		}

		$status_placeholders = implode( ', ', array_fill( 0, count( $statuses ), '%s' ) );
		// phpcs:ignore WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- One placeholder per status.
		return $wpdb->prepare(
			"NOT EXISTS ( SELECT 1 FROM {$wpdb->postmeta} AS sub_item_link INNER JOIN {$wpdb->posts} AS sub_item_parent ON sub_item_parent.ID = sub_item_link.meta_value WHERE sub_item_link.post_id = {$posts}.ID AND sub_item_link.meta_key = %s AND sub_item_parent.post_status IN ( {$status_placeholders} ) )",
			array_merge( array( $meta_key ), array_values( $statuses ) )
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	}

	/**
	 * Finds the listed parent and the number of listed sub-items of each
	 * document on a page of a collection's table.
	 *
	 * @param int[]    $row_ids       Documents on the page.
	 * @param int      $collection_id Collection document ID.
	 * @param string[] $statuses      Post statuses the listing shows.
	 * @return array{parents:array<int,int>,child_counts:array<int,int>} Maps by document ID; documents without a parent or sub-items are left out.
	 */
	public static function hierarchy_for_rows( array $row_ids, int $collection_id, array $statuses ): array {
		$hierarchy       = array(
			'parents'      => array(),
			'child_counts' => array(),
		);
		$parent_field_id = self::parent_field_id( $collection_id );
		if ( $parent_field_id < 1 || count( $row_ids ) === 0 ) {
			return $hierarchy;
		}

		$children_field_id = self::children_field_id( $collection_id );
		$parent_of         = array();
		$children_of       = array();
		foreach ( $row_ids as $row_id ) {
			$parent_of[ $row_id ]   = Relations::relation_values( $row_id, $parent_field_id )[0] ?? 0;
			$children_of[ $row_id ] = Relations::relation_values( $row_id, $children_field_id );
		}

		// One query, IDs only, says which of the parents and sub-items the
		// page points at are listed.
		$linked_ids = array_values( array_unique( array_filter( array_merge( array_values( $parent_of ), ...array_values( $children_of ) ) ) ) );
		$listed     = count( $linked_ids ) === 0
			? array()
			: array_flip(
				get_posts(
					array(
						'post_type'      => Document::POST_TYPE,
						'post_status'    => $statuses,
						'post__in'       => $linked_ids,
						'posts_per_page' => -1,
						'fields'         => 'ids',
						'no_found_rows'  => true,
					)
				)
			);
		$is_listed  = static fn( int $id ): bool => isset( $listed[ $id ] );

		foreach ( $row_ids as $row_id ) {
			if ( $parent_of[ $row_id ] > 0 && $is_listed( $parent_of[ $row_id ] ) ) {
				$hierarchy['parents'][ $row_id ] = $parent_of[ $row_id ];
			}
			$count = count( array_filter( $children_of[ $row_id ], $is_listed ) );
			if ( $count > 0 ) {
				$hierarchy['child_counts'][ $row_id ] = $count;
			}
		}

		return $hierarchy;
	}

	/**
	 * Finds a document's sub-items in every collection it belongs to. Trash
	 * and archive take them along with their parent.
	 *
	 * @param int $document_id Parent document ID.
	 * @return int[]
	 */
	public static function child_ids( int $document_id ): array {
		$term_ids = wp_get_object_terms( $document_id, TraitTaxonomy::TAXONOMY, array( 'fields' => 'ids' ) );
		if ( ! is_array( $term_ids ) ) {
			return array();
		}

		$child_ids = array();
		foreach ( $term_ids as $term_id ) {
			$children_field_id = self::children_field_id( TraitTaxonomy::trait_id_for_term( (int) $term_id ) );
			if ( $children_field_id > 0 ) {
				$child_ids = array_merge( $child_ids, Relations::relation_values( $document_id, $children_field_id ) );
			}
		}

		return array_values( array_unique( $child_ids ) );
	}
}
