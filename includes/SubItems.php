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

	/**
	 * Collection meta: ID of the relation property that names each document's
	 * parent. It stays while sub-items are off, so turning them on again
	 * finds the property and its values.
	 */
	public const PARENT_FIELD_META = 'cortext_sub_items_field';

	/** Collection meta: '1' while the collection has a parent property but sub-items are off. */
	public const OFF_META = 'cortext_sub_items_off';

	/** How many levels a document can sit below a top-level one. */
	public const MAX_DEPTH = 10;

	/**
	 * Returns the collection's parent property, or 0 when it has no
	 * hierarchy: sub-items are off, or the property is gone.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	public static function parent_field_id( int $collection_id ): int {
		return '1' === get_post_meta( $collection_id, self::OFF_META, true )
			? 0
			: self::saved_parent_field_id( $collection_id );
	}

	/**
	 * Returns the property that names each document's parent whether sub-items
	 * are on or off, or 0 when the collection has none. Its values have to
	 * stay a hierarchy while they are off, so they still work when turned on.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	private static function saved_parent_field_id( int $collection_id ): int {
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
		return self::reverse_field_id( self::parent_field_id( $collection_id ) );
	}

	private static function reverse_field_id( int $field_id ): int {
		return $field_id > 0 ? (int) get_post_meta( $field_id, 'relation_reverse_field_id', true ) : 0;
	}

	/**
	 * Makes a relation property the collection's parent property, and turns
	 * sub-items on.
	 *
	 * @param int $collection_id   Collection document ID.
	 * @param int $parent_field_id Relation property that holds each document's parent.
	 */
	public static function turn_on( int $collection_id, int $parent_field_id ): void {
		update_post_meta( $collection_id, self::PARENT_FIELD_META, (string) $parent_field_id );
		delete_post_meta( $collection_id, self::OFF_META );
	}

	/**
	 * Turns sub-items on again with the parent property the collection
	 * already has.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return bool False when it has none, so one has to be created first.
	 */
	public static function turn_on_again( int $collection_id ): bool {
		$parent_field_id = self::saved_parent_field_id( $collection_id );
		if ( $parent_field_id < 1 ) {
			return false;
		}
		self::turn_on( $collection_id, $parent_field_id );
		return true;
	}

	/**
	 * Turns sub-items off. The Parent and Sub-items properties stay in the
	 * collection as ordinary relations, with their values.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	public static function turn_off( int $collection_id ): void {
		if ( self::parent_field_id( $collection_id ) > 0 ) {
			update_post_meta( $collection_id, self::OFF_META, '1' );
		}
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
	 * Describes the collection's sub-items for its editors, whether they are
	 * on or off: the properties stay when they are off.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array{enabled:bool,parent_field:string,children_field:string}|null Null when the collection never had sub-items, or its parent property is gone.
	 */
	public static function settings( int $collection_id ): ?array {
		$parent_field_id = self::saved_parent_field_id( $collection_id );
		if ( $parent_field_id < 1 ) {
			return null;
		}
		return array(
			'enabled'        => self::parent_field_id( $collection_id ) > 0,
			'parent_field'   => Relations::meta_key( $parent_field_id ),
			'children_field' => Relations::meta_key( self::reverse_field_id( $parent_field_id ) ),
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

			$parent_field_id   = self::saved_parent_field_id( $collection_id );
			$children_field_id = self::reverse_field_id( $parent_field_id );
			if ( $children_field_id === $field_id ) {
				return new WP_Error(
					'cortext_sub_items_on_create',
					__( 'Couldn\'t create the document with sub-items: move them under it once it exists.', 'cortext' ),
					array( 'status' => 400 )
				);
			}

			$error = $parent_field_id === $field_id
				? self::link_error( 0, $linked_ids[0], $field_id, $children_field_id )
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
		return $collection_id > 0 && self::reverse_field_id( self::saved_parent_field_id( $collection_id ) ) === $field_id
			? array_values( array_diff( $desired, $current ) )
			: array();
	}

	/**
	 * Says why a relation update would break the hierarchy: a document under
	 * itself or one of its sub-items, or nested too deep. Returns null for
	 * updates that are fine, and for relations that are not a hierarchy.
	 *
	 * @param int        $row_id          Document being edited.
	 * @param int        $field_id        Relation property being written.
	 * @param int        $reverse_id      Its reverse property.
	 * @param int[]      $desired         Document IDs the property will hold.
	 * @param int[]      $current         Document IDs it holds now.
	 * @param int[]|null $reverse_desired Document IDs the reverse property will hold, when the same save changes both.
	 */
	public static function relation_update_error( int $row_id, int $field_id, int $reverse_id, array $desired, array $current, ?array $reverse_desired = null ): ?WP_Error {
		$parent_field_id = self::saved_parent_field_id( (int) get_post_meta( $field_id, 'related_collection_id', true ) );
		if ( $parent_field_id < 1 || ! in_array( $parent_field_id, array( $field_id, $reverse_id ), true ) ) {
			return null;
		}

		$children_field_id = $parent_field_id === $field_id ? $reverse_id : $field_id;
		$unwritten         = null === $reverse_desired ? array() : array( $row_id => array( $reverse_id => $reverse_desired ) );
		foreach ( array_diff( $desired, $current ) as $other_id ) {
			// Writing the parent property makes the document the child;
			// writing the sub-items property makes it the parent.
			$error = $parent_field_id === $field_id
				? self::link_error( $row_id, (int) $other_id, $parent_field_id, $children_field_id, $unwritten )
				: self::link_error( (int) $other_id, $row_id, $parent_field_id, $children_field_id, $unwritten );
			if ( $error instanceof WP_Error ) {
				return $error;
			}
		}

		return null;
	}

	/**
	 * Checks one child and parent pair.
	 *
	 * @param int   $child_id          Document that would become the sub-item, or 0 for one being created.
	 * @param int   $parent_id         Document that would become its parent.
	 * @param int   $parent_field_id   The collection's parent property.
	 * @param int   $children_field_id The collection's sub-items property.
	 * @param array $unwritten         Values the same save will write, as document ID => property ID => document IDs.
	 */
	private static function link_error( int $child_id, int $parent_id, int $parent_field_id, int $children_field_id, array $unwritten = array() ): ?WP_Error {
		$values = static fn( int $document_id, int $field_id ): array => $unwritten[ $document_id ][ $field_id ]
			?? Relations::relation_values( $document_id, $field_id );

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
			$ancestor_id = $values( $ancestor_id, $parent_field_id )[0] ?? 0;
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
				$next = array_merge( $next, $values( $document_id, $children_field_id ) );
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
	 * SQL condition that keeps a collection listing to what sits under some
	 * parents: the sub-items of each document, or the top level for 0.
	 * Listings that don't name any return every document. A parent the listing
	 * does not show has no sub-items in it.
	 *
	 * The top level holds every document without a listed parent: one with no
	 * parent, or with a parent the listing does not show.
	 *
	 * @param string   $posts           Posts table name or alias used by the query.
	 * @param int      $parent_field_id The collection's parent property.
	 * @param int[]    $parent_ids      Parents whose sub-items are listed, with 0 for the top level.
	 * @param string[] $statuses        Post statuses the listing shows.
	 * @param bool     $public_view     Whether the listing is for visitors, who don't get parents without a title.
	 */
	public static function level_where( string $posts, int $parent_field_id, array $parent_ids, array $statuses, bool $public_view = false ): string {
		global $wpdb;

		$document_ids        = array_filter( $parent_ids );
		$conditions          = array();
		$status_placeholders = implode( ', ', array_fill( 0, count( $statuses ), '%s' ) );
		$listed_parent       = "SELECT 1 FROM {$wpdb->postmeta} AS sub_item_link INNER JOIN {$wpdb->posts} AS sub_item_parent ON sub_item_parent.ID = sub_item_link.meta_value WHERE sub_item_link.post_id = {$posts}.ID AND sub_item_link.meta_key = %s AND sub_item_parent.post_status IN ( {$status_placeholders} )" . ( $public_view ? ' AND ' . PublicRows::ready_where( 'sub_item_parent' ) : '' );
		$values              = array_merge( array( Relations::meta_key( $parent_field_id ) ), array_values( $statuses ) );

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQL.NotPrepared -- Table names and the caller's alias; values go through prepare().
		// phpcs:disable WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare -- One placeholder per value.
		if ( count( $document_ids ) > 0 ) {
			$id_placeholders = implode( ', ', array_fill( 0, count( $document_ids ), '%s' ) );
			$conditions[]    = $wpdb->prepare(
				"EXISTS ( {$listed_parent} AND sub_item_link.meta_value IN ( {$id_placeholders} ) )",
				array_merge( $values, array_map( 'strval', array_values( $document_ids ) ) )
			);
		}

		if ( in_array( 0, $parent_ids, true ) ) {
			$conditions[] = $wpdb->prepare( "NOT EXISTS ( {$listed_parent} )", $values );
		}
		// phpcs:enable WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQL.NotPrepared

		return '( ' . implode( ' OR ', $conditions ) . ' )';
	}

	/**
	 * Finds the listed parent and the number of listed sub-items of each
	 * document on a page of a collection's table.
	 *
	 * @param int[]    $row_ids       Documents on the page.
	 * @param int      $collection_id Collection document ID.
	 * @param string[] $statuses      Post statuses the listing shows.
	 * @param bool     $public_view   Whether the listing is for visitors, who don't get rows without a title.
	 * @return array{parents:array<int,int>,child_counts:array<int,int>} Maps by document ID; documents without a parent or sub-items are left out.
	 */
	public static function hierarchy_for_rows( array $row_ids, int $collection_id, array $statuses, bool $public_view = false ): array {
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
						'post_type'           => Document::POST_TYPE,
						'post_status'         => $statuses,
						'post__in'            => $linked_ids,
						'posts_per_page'      => -1,
						'fields'              => 'ids',
						'no_found_rows'       => true,
						'suppress_filters'    => ! $public_view,
						PublicRows::QUERY_VAR => $public_view,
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
