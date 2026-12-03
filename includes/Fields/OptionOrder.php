<?php
/**
 * Sorts a Status by the order of its options.
 *
 * A Status sorts by workflow (To-do, then In progress, then Done) rather
 * than alphabetically. `OptionGroups::assign()` keeps the options grouped,
 * so option order is group order first. Plain selects still sort by value.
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
	 */
	public static function rank_sql( string $column, int $field_id, int $prefix_length = 0 ): string {
		global $wpdb;

		$decoded = json_decode( (string) get_post_meta( $field_id, 'options', true ), true );
		$values  = is_array( $decoded ) ? array_column( $decoded, 'value' ) : array();
		if ( count( $values ) === 0 ) {
			return '0';
		}

		$whens = array();
		foreach ( array_values( $values ) as $position => $value ) {
			$value = (string) $value;
			if ( $prefix_length > 0 ) {
				$value = mb_substr( $value, 0, $prefix_length, 'UTF-8' );
			}
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- $column is a caller-built alias, the value is a placeholder.
			$whens[] = $wpdb->prepare( "WHEN {$column} = %s THEN %d", $value, $position );
		}

		return 'CASE ' . implode( ' ', $whens ) . ' ELSE ' . count( $values ) . ' END';
	}
}
