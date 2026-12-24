<?php
/**
 * Sorts a select by the order of its options.
 *
 * Selects sort and group in the order people gave their options, not
 * alphabetically. For a Status that means by workflow (To-do, then In
 * progress, then Done): `OptionGroups::assign()` keeps its options grouped,
 * so option order is group order first.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Fields;

defined( 'ABSPATH' ) || exit;

final class OptionOrder {

	/**
	 * Builds a `CASE` expression that turns a stored select value into its
	 * option position. Values that match no option rank after every option.
	 *
	 * @param string $column        SQL column holding the stored value.
	 * @param int    $field_id      Select field post ID.
	 * @param int    $prefix_length Compare only this many leading characters, for
	 *                              columns that store a truncated value. 0
	 *                              compares the full value.
	 * @return string|null Null when the field has no options, since there is
	 *                     no order to follow.
	 */
	public static function rank_sql( string $column, int $field_id, int $prefix_length = 0 ): ?string {
		global $wpdb;

		$values = self::values( $field_id );
		if ( count( $values ) === 0 ) {
			return null;
		}

		$whens = array();
		foreach ( $values as $position => $value ) {
			if ( $prefix_length > 0 ) {
				$value = mb_substr( $value, 0, $prefix_length, 'UTF-8' );
			}
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $column is a caller-built alias, the value is a placeholder.
			$whens[] = $wpdb->prepare( "WHEN {$column} = %s THEN %d", $value, $position );
		}

		return 'CASE ' . implode( ' ', $whens ) . ' ELSE ' . count( $values ) . ' END';
	}

	/**
	 * The option a row with several sorts by, as rank_sql() would find it:
	 * the earliest one. Values that match no option all give the same.
	 *
	 * @param string[] $stored   Stored values.
	 * @param int      $field_id Multiselect field post ID.
	 */
	public static function first( array $stored, int $field_id ): string {
		$values = self::values( $field_id );
		$stored = array_filter( $stored, 'strlen' );
		if ( count( $values ) === 0 ) {
			return count( $stored ) > 0 ? min( $stored ) : '';
		}
		return (string) ( array_values( array_intersect( $values, $stored ) )[0] ?? ( count( $stored ) > 0 ? count( $values ) : '' ) );
	}

	/**
	 * A property's option values, in order.
	 *
	 * @param int $field_id Select or multiselect field post ID.
	 * @return string[]
	 */
	private static function values( int $field_id ): array {
		$decoded = json_decode( (string) get_post_meta( $field_id, 'options', true ), true );
		return is_array( $decoded ) ? array_map( 'strval', array_column( $decoded, 'value' ) ) : array();
	}
}
