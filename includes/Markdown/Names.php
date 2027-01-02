<?php
/**
 * Finds collections by the names Markdown files use for them, and gives
 * those names.
 *
 * Collections can share a title. Then the name of each has its UUID after
 * it, `Tasks (7ab57363-…)`, so it says which one it is. A collection the
 * current user can't open goes by its UUID alone, which says nothing about
 * it.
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
	 *
	 * @param int $post_id Post ID.
	 */
	public static function title( int $post_id ): string {
		return (string) get_post_field( 'post_title', $post_id, 'raw' );
	}

	/**
	 * Whether files can say what a document is: the current user can open
	 * it.
	 *
	 * @param int $document_id Document ID.
	 */
	public static function can_read( int $document_id ): bool {
		return current_user_can( Document::CAPABILITY ) && current_user_can( 'read_post', $document_id );
	}

	/**
	 * A collection's name in files.
	 *
	 * @param int $collection_id Collection ID.
	 */
	public static function of( int $collection_id ): string {
		$uuid = (string) ( new Identity() )->ensure_post_uuid( $collection_id );
		if ( ! self::can_read( $collection_id ) ) {
			return $uuid;
		}
		$title = self::title( $collection_id );
		if ( '' === $title ) {
			return $uuid;
		}
		// Also when the title itself reads as a name with a UUID.
		$is_clear = '' === self::uuid_in( $title ) && array() === array_diff( self::titled( $title ), array( $collection_id ) );
		return $is_clear ? $title : $title . ' (' . $uuid . ')';
	}

	/**
	 * The IDs of the collections a file names, in the same order, with 0 for
	 * one that isn't there. Several can share a title: the ones the document
	 * is in go first, each of them once. A UUID finds its own or none.
	 *
	 * @param array $names   Names.
	 * @param int[] $current Collections the document is in.
	 * @return int[]
	 */
	public static function collections( array $names, array $current ): array {
		$ids = array();
		foreach ( $names as $name ) {
			$found = is_scalar( $name ) ? self::matches( (string) $name, $current ) : array();
			$ids[] = array_values( array_diff( array_intersect( $found, $current ), $ids ) )[0] ?? $found[0] ?? 0;
		}
		return $ids;
	}

	/**
	 * The collections a name can be, of the ones the current user can open
	 * and the ones the document is in.
	 *
	 * @param string $name    Name.
	 * @param int[]  $current Collections the document is in.
	 * @return int[]
	 */
	private static function matches( string $name, array $current ): array {
		$uuid = self::uuid_in( $name );
		if ( '' === $uuid ) {
			return self::titled( $name );
		}
		foreach ( TraitTaxonomy::all_trait_ids() as $id ) {
			if ( ( new Identity() )->ensure_post_uuid( $id ) === $uuid ) {
				return in_array( $id, $current, true ) || self::is_open( $id ) ? array( $id ) : array();
			}
		}
		return array();
	}

	/**
	 * The collections with a title that the current user can open, but for
	 * those in the trash. A name can't tell whether there are others.
	 *
	 * @param string $title Title.
	 * @return int[]
	 */
	private static function titled( string $title ): array {
		$ids = TraitTaxonomy::all_trait_ids();
		_prime_post_caches( $ids, false );
		return array_values( array_filter( $ids, static fn( int $id ): bool => '' !== $title && self::title( $id ) === $title && self::is_open( $id ) ) );
	}

	/**
	 * Whether a collection can be named by its title.
	 *
	 * @param int $id Collection ID.
	 */
	private static function is_open( int $id ): bool {
		return ! in_array( get_post_status( $id ), array( false, 'trash', 'auto-draft' ), true ) && self::can_read( $id );
	}

	/**
	 * The UUID a name is, or ends with in parentheses. Empty when it has none.
	 *
	 * @param string $name Name.
	 */
	private static function uuid_in( string $name ): string {
		return Identity::sanitize_uuid( preg_match( '/ \(([0-9a-f-]{36})\)$/iD', $name, $found ) ? $found[1] : $name );
	}
}
