<?php
/**
 * Reads the "kind of" links between collections.
 *
 * A collection can be a kind of another one: Authors is a kind of People. The
 * link lives on the more specific collection, as `cortext_kind_of` post meta
 * holding the other collection's id.
 *
 * A document that carries a trait also carries every trait that one is a kind
 * of, as real `crtxt_trait` terms. `Documents::set_memberships()` keeps that
 * true on every write, so whatever reads memberships (tables, relations, the
 * field-value index, manual order) needs no knowledge of the links.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Taxonomy;

defined( 'ABSPATH' ) || exit;

final class TraitHierarchy {

	public const META_KEY = 'cortext_kind_of';

	/**
	 * Collections the given one is directly a kind of. A link to something
	 * that is no longer a collection is skipped, so it can't block a write.
	 *
	 * @param int $collection_id Collection document id.
	 * @return int[]
	 */
	public static function parents( int $collection_id ): array {
		return array_values(
			array_filter(
				array_map( 'intval', get_post_meta( $collection_id, self::META_KEY, false ) ),
				array( TraitTaxonomy::class, 'is_trait_id' )
			)
		);
	}

	/**
	 * Every collection the given one is a kind of, nearest first.
	 *
	 * @param int $collection_id Collection document id.
	 * @return int[]
	 */
	public static function ancestors( int $collection_id ): array {
		$ancestors = array();
		$queue     = self::parents( $collection_id );
		while ( array() !== $queue ) {
			$ancestor_id = array_shift( $queue );
			if ( isset( $ancestors[ $ancestor_id ] ) ) {
				continue;
			}
			$ancestors[ $ancestor_id ] = true;
			$queue                     = array_merge( $queue, self::parents( $ancestor_id ) );
		}
		return array_keys( $ancestors );
	}

	/**
	 * The given collections plus every collection they are a kind of: the
	 * full set of traits a document carrying them must have.
	 *
	 * @param int[] $collection_ids Collection document ids.
	 * @return int[]
	 */
	public static function closure( array $collection_ids ): array {
		$closure = array();
		foreach ( $collection_ids as $collection_id ) {
			$closure[ $collection_id ] = true;
			foreach ( self::ancestors( $collection_id ) as $ancestor_id ) {
				$closure[ $ancestor_id ] = true;
			}
		}
		return array_keys( $closure );
	}

	/**
	 * The traits a document carries that bring the given one along: those that
	 * are directly a kind of it. Empty when the document holds the trait in
	 * its own right.
	 *
	 * @param int   $collection_id  Collection document id.
	 * @param int[] $collection_ids Collections the document belongs to.
	 * @return int[]
	 */
	public static function implied_by( int $collection_id, array $collection_ids ): array {
		return array_values(
			array_filter(
				$collection_ids,
				static fn( int $carried_id ): bool => in_array( $collection_id, self::parents( $carried_id ), true )
			)
		);
	}

	/**
	 * Orders the traits a document carries from most specific to most
	 * general: a trait goes after every carried trait that is a kind of it.
	 * Traits that no other carried trait is a kind of come first, in the order
	 * they were given.
	 *
	 * @param int[] $collection_ids Collections a document belongs to.
	 * @return int[]
	 */
	public static function specific_first( array $collection_ids ): array {
		$kinds = array_fill_keys( $collection_ids, 0 );
		foreach ( $collection_ids as $collection_id ) {
			foreach ( self::ancestors( $collection_id ) as $ancestor_id ) {
				if ( isset( $kinds[ $ancestor_id ] ) ) {
					++$kinds[ $ancestor_id ];
				}
			}
		}

		usort(
			$collection_ids,
			static fn( int $a, int $b ): int => $kinds[ $a ] <=> $kinds[ $b ]
		);
		return $collection_ids;
	}

	/**
	 * Whether making one collection a kind of another would close a loop. A
	 * collection can't be a kind of itself, directly or through another one.
	 *
	 * @param int $collection_id Collection that would become more specific.
	 * @param int $parent_id     Collection it would be a kind of.
	 */
	public static function would_cycle( int $collection_id, int $parent_id ): bool {
		return $collection_id === $parent_id
			|| in_array( $collection_id, self::ancestors( $parent_id ), true );
	}

	/**
	 * Whether a collection is, through its stored links, a kind of itself.
	 * Reads every link from storage instead of this request's cache, so it
	 * sees links another request wrote after this one read them.
	 *
	 * @param int $collection_id Collection document id.
	 */
	public static function in_cycle( int $collection_id ): bool {
		$seen  = array();
		$queue = array( $collection_id );
		while ( array() !== $queue ) {
			$id = array_shift( $queue );
			wp_cache_delete( $id, 'post_meta' );
			foreach ( self::parents( $id ) as $parent_id ) {
				if ( $collection_id === $parent_id ) {
					return true;
				}
				if ( ! isset( $seen[ $parent_id ] ) ) {
					$seen[ $parent_id ] = true;
					$queue[]            = $parent_id;
				}
			}
		}
		return false;
	}

	/**
	 * Replaces the collections the given one is directly a kind of.
	 *
	 * @param int   $collection_id Collection document id.
	 * @param int[] $parent_ids    Collections it is a kind of.
	 */
	public static function set_parents( int $collection_id, array $parent_ids ): void {
		delete_post_meta( $collection_id, self::META_KEY );
		foreach ( $parent_ids as $parent_id ) {
			add_post_meta( $collection_id, self::META_KEY, $parent_id );
		}
	}

	/**
	 * Drops every link that points at a collection, for when that collection
	 * is deleted for good.
	 *
	 * @param int $collection_id Collection document id.
	 */
	public static function forget( int $collection_id ): void {
		delete_metadata( 'post', 0, self::META_KEY, $collection_id, true );
	}
}
