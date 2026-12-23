<?php
/**
 * Finds documents and properties by the names Markdown files use for
 * them, and gives those names. A collection the folder's owner can't open
 * goes by its UUID, which says nothing about it, and so do its properties:
 * the app lists it the same way, with an ID and no name.
 *
 * Collections can share a title. Then the name of each has its UUID after
 * it, `Tasks (7ab57363-…)`, so it says which one it is.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\Sync\Identity;
use Cortext\Taxonomy\TraitTaxonomy;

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
	 * The name in files of a collection or one of its properties: its title,
	 * with its UUID when the title doesn't say which collection it is, or
	 * only its UUID when the folder's owner can't open it.
	 *
	 * @param int $post_id       Post ID.
	 * @param int $collection_id The collection it's a property of, if it is.
	 */
	public static function of( int $post_id, int $collection_id = 0 ): string {
		$title = self::title( $post_id );
		if ( $post_id <= 0 ) {
			return $title;
		}
		if ( ! Folder::can_read( $collection_id > 0 ? $collection_id : $post_id ) ) {
			return (string) ( new Identity() )->ensure_post_uuid( $post_id );
		}
		return $collection_id > 0 || ! self::needs_uuid( $post_id, $title ) ? $title : self::with_uuid( $post_id );
	}

	/**
	 * A collection's name with its UUID, whether or not it needs it.
	 *
	 * @param int $collection_id Collection ID.
	 */
	public static function with_uuid( int $collection_id ): string {
		$title = self::title( $collection_id );
		$uuid  = (string) ( new Identity() )->ensure_post_uuid( $collection_id );
		return '' === $title ? $uuid : $title . ' (' . $uuid . ')';
	}

	/**
	 * Whether a collection's title doesn't say which one it is: another has
	 * it, there's none, or it reads as a name with a UUID.
	 *
	 * @param int    $collection_id Collection ID.
	 * @param string $title         Its title.
	 */
	private static function needs_uuid( int $collection_id, string $title ): bool {
		return '' === $title || '' !== self::uuid_in( $title ) || array() !== array_diff( self::titled( $title ), array( $collection_id ) );
	}

	/**
	 * Whether a name in a file could be more than one collection's.
	 *
	 * @param mixed $name Name.
	 */
	public static function is_vague( $name ): bool {
		return is_string( $name ) && '' === self::uuid_in( $name ) && count( self::titled( $name ) ) > 1;
	}

	/**
	 * The UUID a name is, or ends with in parentheses. Empty when it has none.
	 *
	 * @param string $name Name.
	 */
	private static function uuid_in( string $name ): string {
		return Identity::sanitize_uuid( preg_match( '/ \(([0-9a-f-]{36})\)$/iD', $name, $found ) ? $found[1] : $name );
	}

	/**
	 * The collections with a title that the folder's owner can open, but for
	 * those in the trash. A name can't tell whether there are others.
	 *
	 * @param string $title Title.
	 * @return int[]
	 */
	private static function titled( string $title ): array {
		global $wpdb;
		$ids = TraitTaxonomy::all_trait_ids();
		if ( array() === $ids ) {
			return array();
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared -- Integers, for each file written: among the collections, not every document.
		$found = $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE ID IN (" . implode( ',', $ids ) . ") AND post_title = %s AND post_status NOT IN ( 'trash', 'auto-draft' ) ORDER BY post_date DESC, ID DESC", $title ) );
		return array_values( array_filter( array_map( 'intval', $found ), array( Folder::class, 'can_read' ) ) );
	}

	/**
	 * The UUIDs of the collections that share their title with another.
	 *
	 * @return string[]
	 */
	public static function repeated(): array {
		global $wpdb;
		$ids = TraitTaxonomy::all_trait_ids();
		if ( count( $ids ) < 2 ) {
			return array();
		}
		$uuids = array();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared -- Integers.
		foreach ( $wpdb->get_col( "SELECT post_title FROM {$wpdb->posts} WHERE ID IN (" . implode( ',', $ids ) . ") AND post_title <> '' AND post_status NOT IN ( 'trash', 'auto-draft' ) GROUP BY post_title HAVING COUNT(*) > 1" ) as $title ) {
			$same = self::titled( (string) $title );
			foreach ( count( $same ) > 1 ? $same : array() as $id ) {
				$uuids[] = (string) ( new Identity() )->ensure_post_uuid( $id );
			}
		}
		sort( $uuids );
		return $uuids;
	}

	/**
	 * The ID of the collection with a name (see `of()`), or 0. A UUID finds
	 * its own or none: another with the title isn't the one it means.
	 *
	 * @param string $title  Collection title, UUID, or both.
	 * @param int[]  $prefer The ones to take first when several share it.
	 */
	public static function collection( string $title, array $prefer = array() ): int {
		if ( '' === $title ) {
			return 0;
		}
		$uuid = self::uuid_in( $title );
		$id   = '' === $uuid ? 0 : References::post( $uuid );
		if ( $id > 0 && Document::is_collection( $id ) ) {
			return $id;
		}
		$same = self::titled( $title );
		return array_values( array_intersect( $same, $prefer ) )[0] ?? $same[0] ?? 0;
	}

	/**
	 * The IDs of the collections a file names. Several can share a title: the
	 * ones the document is in already go first, each of them once.
	 *
	 * @param array<int,mixed> $titles  Collection titles, or UUIDs.
	 * @param int[]            $current Collections it's in.
	 * @return int[] In the same order, 0 for one that isn't there.
	 */
	public static function collections( array $titles, array $current ): array {
		$ids = array();
		foreach ( $titles as $title ) {
			$ids[] = is_scalar( $title ) ? self::collection( (string) $title, array_diff( $current, $ids ) ) : 0;
		}
		return $ids;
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
