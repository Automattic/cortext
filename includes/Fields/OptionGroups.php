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
	 * Field meta with the group and icon each option had when the property
	 * stopped being a Status, by option value.
	 */
	public const PRIOR_META_KEY = 'prior_status_groups';

	/**
	 * Group ids in workflow order. The interface owns their names.
	 */
	public const IDS = array( 'todo', 'in_progress', 'done' );

	/**
	 * The icons each group offers, in display order. The shape tells the
	 * group (dashed ring, filling ring, filled circle) and the detail tells
	 * the nuance, so a Status reads at a glance whatever its options are
	 * called.
	 */
	public const ICONS = array(
		'todo'        => array( 'not_started' ),
		'in_progress' => array( 'started', 'in_progress', 'in_review', 'paused' ),
		'done'        => array( 'done', 'cancelled', 'duplicate', 'archived' ),
	);

	/**
	 * Puts every option of a Status in a group and orders the list by group,
	 * keeping the relative order inside each group. Options without a known
	 * group land in `todo`, and an icon that its group doesn't offer is
	 * dropped so the option shows the group's default. For a plain select,
	 * any `group` and `icon` keys are dropped.
	 *
	 * @param array<int,array<string,string>> $options   Normalized options.
	 * @param bool                            $is_status Whether the field is a Status.
	 * @return array<int,array<string,string>>
	 */
	public static function assign( array $options, bool $is_status ): array {
		if ( ! $is_status ) {
			return array_map(
				static function ( array $option ): array {
					unset( $option['group'], $option['icon'] );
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
			$option['group'] = $group;
			if ( isset( $option['icon'] ) && ! in_array( $option['icon'], self::ICONS[ $group ], true ) ) {
				unset( $option['icon'] );
			}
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
	 * Prefix of a filter value that stands for a whole group, as in
	 * `group:done`.
	 */
	public const FILTER_PREFIX = 'group:';

	/**
	 * Adds the current options of every group named in a Status filter.
	 *
	 * A saved filter names the group rather than its options, so it keeps
	 * matching when an option moves to another group or a new one is added.
	 * The group values stay in the list. A row never stores one, and they
	 * keep the list from going empty when a group has no options.
	 *
	 * @param int              $field_id Status field post ID.
	 * @param array<int,mixed> $values   Filter values.
	 * @return array<int,mixed>
	 */
	public static function expand_filter_values( int $field_id, array $values ): array {
		$groups = array();
		foreach ( $values as $value ) {
			if ( is_string( $value ) && str_starts_with( $value, self::FILTER_PREFIX ) ) {
				$groups[] = substr( $value, strlen( self::FILTER_PREFIX ) );
			}
		}
		if ( count( $groups ) === 0 ) {
			return $values;
		}

		$options = json_decode( (string) get_post_meta( $field_id, 'options', true ), true );
		foreach ( is_array( $options ) ? $options : array() as $option ) {
			if ( isset( $option['group'], $option['value'] ) && in_array( $option['group'], $groups, true ) ) {
				$values[] = (string) $option['value'];
			}
		}
		return $values;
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
