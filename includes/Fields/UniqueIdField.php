<?php
/**
 * The ID property: numbers rows as they join a collection, like `TASK-42`.
 *
 * Each ID property keeps its own counter in the `id_last` meta of the field
 * post, the last number it handed out, created with the property. Numbers only go up, so deleting rows
 * never frees one. The number is stored in the row's `field-<id>` meta, which
 * the field-value index, sorting and filtering read like any number. The
 * optional prefix lives in `id_prefix` and is only added when shown.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Fields;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\Relations;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Post;

final class UniqueIdField {

	public const TYPE = 'unique_id';

	public const PREFIX_META = 'id_prefix';

	public const LAST_META = 'id_last';

	/**
	 * While true, rows wait for their number.
	 *
	 * @var bool
	 */
	private static bool $waiting = false;

	public function register(): void {
		// After `TraitTaxonomy::append_new_member_to_order`, so a new row's
		// position is set before it gets its number.
		add_action( 'set_object_terms', array( $this, 'number_new_members' ), 20, 6 );
	}

	/**
	 * Gives rows that just joined a collection the next number of each of its
	 * ID properties. Rows that already have one keep it.
	 *
	 * @param int    $object_id  Document ID.
	 * @param array  $terms      Terms passed to wp_set_object_terms (unused).
	 * @param array  $tt_ids     Term taxonomy IDs after the write.
	 * @param string $taxonomy   Taxonomy slug.
	 * @param bool   $append     Whether terms were appended (unused).
	 * @param array  $old_tt_ids Term taxonomy IDs before the write.
	 */
	public function number_new_members( int $object_id, array $terms, array $tt_ids, string $taxonomy, bool $append, array $old_tt_ids ): void {
		unset( $terms, $append );
		if ( self::$waiting || TraitTaxonomy::TAXONOMY !== $taxonomy ) {
			return;
		}
		$added = array_map( 'intval', array_diff( $tt_ids, $old_tt_ids ) );
		if ( count( $added ) === 0 || Document::POST_TYPE !== get_post_type( $object_id ) ) {
			return;
		}

		foreach ( $added as $tt_id ) {
			$term = get_term_by( 'term_taxonomy_id', $tt_id, TraitTaxonomy::TAXONOMY );
			if ( ! $term instanceof \WP_Term ) {
				continue;
			}
			foreach ( self::field_ids_in( TraitTaxonomy::trait_id_for_term( (int) $term->term_id ) ) as $field_id ) {
				self::number_row( $object_id, $field_id );
			}
		}
	}

	/**
	 * Runs a callback in which rows get no numbers, because theirs may be
	 * about to come from elsewhere. Those still without one after that are
	 * for `number_row_in()` and `number_existing_rows()`.
	 *
	 * @template T
	 * @param callable():T $callback Callback.
	 * @return T
	 */
	public static function waiting( callable $callback ) {
		$was           = self::$waiting;
		self::$waiting = true;
		try {
			return $callback();
		} finally {
			self::$waiting = $was;
		}
	}

	/**
	 * Gives a row the next number of each ID property it has none of.
	 *
	 * @param int   $row_id         Row document ID.
	 * @param int[] $collection_ids Its collections.
	 */
	public static function number_row_in( int $row_id, array $collection_ids ): void {
		foreach ( $collection_ids as $collection_id ) {
			foreach ( self::field_ids_in( $collection_id ) as $field_id ) {
				self::number_row( $row_id, $field_id );
			}
		}
	}

	/**
	 * Gives a row the number it had elsewhere. The caller knows it's free.
	 *
	 * @param int $row_id   Row document ID.
	 * @param int $field_id ID property.
	 * @param int $number   Number.
	 */
	public static function restore_number( int $row_id, int $field_id, int $number ): void {
		update_post_meta( $row_id, Relations::meta_key( $field_id ), (string) $number );
		self::skip_to( $field_id, $number );
	}

	/**
	 * Has the property's next numbers come after one that's taken.
	 *
	 * @param int $field_id ID property.
	 * @param int $number   Number.
	 */
	public static function skip_to( int $field_id, int $number ): void {
		if ( (int) get_post_meta( $field_id, self::LAST_META, true ) < $number ) {
			update_post_meta( $field_id, self::LAST_META, (string) $number );
		}
	}

	/**
	 * Numbers every row of the collection that has no number yet, oldest
	 * first. Runs when an ID property is added, so existing rows get 1..N.
	 * Archived and trashed rows are numbered too: restoring them changes no
	 * membership, so nothing else would number them later.
	 *
	 * @param int   $collection_id Collection document ID.
	 * @param int   $field_id      ID property.
	 * @param int[] $except        Rows to leave without one.
	 */
	public static function number_existing_rows( int $collection_id, int $field_id, array $except = array() ): void {
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		if ( self::$waiting || $term_id < 1 ) {
			return;
		}

		$row_ids = array_map(
			'intval',
			get_posts(
				array(
					'post_type'        => Document::POST_TYPE,
					'post_status'      => array( 'publish', 'private', 'draft', 'pending', 'future', Documents::STATUS_ARCHIVED, Documents::STATUS_TRASH ),
					'posts_per_page'   => -1,
					'fields'           => 'ids',
					'orderby'          => array(
						'date' => 'ASC',
						'ID'   => 'ASC',
					),
					'suppress_filters' => false,
					'tax_query'        => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
						array(
							'taxonomy' => TraitTaxonomy::TAXONOMY,
							'field'    => 'term_id',
							'terms'    => $term_id,
						),
					),
				)
			)
		);

		update_meta_cache( 'post', $row_ids );
		$key     = Relations::meta_key( $field_id );
		$missing = array_values(
			array_filter(
				array_diff( $row_ids, $except ),
				static fn( int $row_id ): bool => '' === (string) get_post_meta( $row_id, $key, true )
			)
		);
		if ( count( $missing ) === 0 ) {
			return;
		}

		$number = self::reserve( $field_id, count( $missing ) );
		foreach ( $missing as $row_id ) {
			update_post_meta( $row_id, $key, (string) $number++ );
		}
	}

	/**
	 * Cleans a prefix: letters, digits and the usual separators, no dashes at
	 * the ends since one is added before the number.
	 *
	 * @param mixed $prefix Raw prefix.
	 */
	public static function sanitize_prefix( mixed $prefix ): string {
		$prefix = sanitize_text_field( is_scalar( $prefix ) ? (string) $prefix : '' );
		return trim( (string) preg_replace( '/[^\p{L}\p{N}_.-]+/u', '', $prefix ), '-' );
	}

	private static function number_row( int $row_id, int $field_id ): void {
		$key = Relations::meta_key( $field_id );
		if ( '' !== (string) get_post_meta( $row_id, $key, true ) ) {
			return;
		}
		update_post_meta( $row_id, $key, (string) self::reserve( $field_id, 1 ) );
	}

	/**
	 * Reserves the property's next `$count` numbers and returns the first.
	 *
	 * The counter only moves when it still holds the value just read, so two
	 * requests numbering rows at once can't get the same numbers; the loser
	 * reads again and retries. Plain SQL, so it works on MySQL and SQLite.
	 *
	 * @param int $field_id ID property.
	 * @param int $count    How many numbers to reserve.
	 */
	private static function reserve( int $field_id, int $count ): int {
		if ( self::is_wordbless_active() ) {
			return self::reserve_unlocked( $field_id, $count );
		}

		global $wpdb;
		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Compare-and-swap on the counter; the meta cache is cleared after.
		for ( $attempt = 0; $attempt < 50; $attempt++ ) {
			$last = $wpdb->get_var(
				$wpdb->prepare(
					"SELECT meta_value FROM {$wpdb->postmeta} WHERE post_id = %d AND meta_key = %s LIMIT 1",
					$field_id,
					self::LAST_META
				)
			);
			if ( null === $last ) {
				add_post_meta( $field_id, self::LAST_META, '0', true );
				continue;
			}
			$swapped = $wpdb->query(
				$wpdb->prepare(
					"UPDATE {$wpdb->postmeta} SET meta_value = %s WHERE post_id = %d AND meta_key = %s AND meta_value = %s",
					(string) ( (int) $last + $count ),
					$field_id,
					self::LAST_META,
					(string) $last
				)
			);
			if ( 1 === $swapped ) {
				wp_cache_delete( $field_id, 'post_meta' );
				return (int) $last + 1;
			}
		}
		// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching

		// Only reached if every attempt lost a race: better a rare duplicate
		// than no number at all.
		return self::reserve_unlocked( $field_id, $count );
	}

	/**
	 * Reads and bumps the counter through the meta API, without guarding
	 * against a request doing the same at the same time.
	 *
	 * @param int $field_id ID property.
	 * @param int $count    How many numbers to reserve.
	 */
	private static function reserve_unlocked( int $field_id, int $count ): int {
		$last = (int) get_post_meta( $field_id, self::LAST_META, true );
		update_post_meta( $field_id, self::LAST_META, (string) ( $last + $count ) );
		return $last + 1;
	}

	/**
	 * ID properties of a collection.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return int[]
	 */
	public static function field_ids_in( int $collection_id ): array {
		if ( $collection_id < 1 ) {
			return array();
		}
		return array_values(
			array_filter(
				Document::collection_field_ids( $collection_id ),
				static fn( int $field_id ): bool => self::TYPE === (string) get_post_meta( $field_id, 'type', true )
			)
		);
	}

	private static function is_wordbless_active(): bool {
		return defined( 'WP_REPAIRING' ) && WP_REPAIRING && class_exists( '\WorDBless\Posts' );
	}
}
