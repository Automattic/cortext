<?php
/**
 * The workflow groups of a Status property.
 *
 * A Status is a select whose options each belong to one of three fixed
 * groups: not started (`todo`), started (`in_progress`) and finished
 * (`done`). People add their own options inside each group ("Blocked",
 * "Cancelled", "Duplicate"), but the groups never change, so "done" means
 * the same thing in every collection. The field's `status_groups` meta marks
 * the select as a Status, and each option carries its group id in `group`.
 *
 * Options are kept in group order, and a Status sorts by option order, so
 * it sorts by group first.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Fields;

defined( 'ABSPATH' ) || exit;

final class OptionGroups {

	public const META_KEY = 'status_groups';

	/**
	 * Group ids in workflow order. The interface owns their names.
	 */
	public const IDS = array( 'todo', 'in_progress', 'done' );

	/**
	 * Puts every option of a Status in a group and orders the list by group,
	 * keeping the relative order inside each group. Options without a known
	 * group land in `todo`. For a plain select, any `group` key is dropped.
	 *
	 * @param array<int,array<string,string>> $options   Normalized options.
	 * @param bool                            $is_status Whether the field is a Status.
	 * @return array<int,array<string,string>>
	 */
	public static function assign( array $options, bool $is_status ): array {
		if ( ! $is_status ) {
			return array_map(
				static function ( array $option ): array {
					unset( $option['group'] );
					return $option;
				},
				$options
			);
		}

		$buckets = array_fill_keys( self::IDS, array() );
		foreach ( $options as $option ) {
			$group = isset( $option['group'] ) ? (string) $option['group'] : '';
			if ( ! isset( $buckets[ $group ] ) ) {
				$group = self::IDS[0];
			}
			$option['group']     = $group;
			$buckets[ $group ][] = $option;
		}
		return array_merge( ...array_values( $buckets ) );
	}

	/**
	 * Default-value meta for a new Status: its first option, the way a new
	 * task starts out not started.
	 *
	 * @param array<int,array<string,string>> $options Options in group order.
	 */
	public static function default_meta( array $options ): string {
		return (string) wp_json_encode(
			array(
				'mode'  => 'value',
				'value' => $options[0]['value'],
			)
		);
	}

	/**
	 * Whether a field is a Status.
	 *
	 * @param int $field_id Field post ID.
	 */
	public static function is_status( int $field_id ): bool {
		return (bool) get_post_meta( $field_id, self::META_KEY, true );
	}
}
