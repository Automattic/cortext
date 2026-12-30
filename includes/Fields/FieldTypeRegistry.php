<?php
/**
 * Per-type policy table for Cortext field types.
 *
 * Single source of truth for which capabilities each field type has —
 * whether it can be sorted or filtered, which filter operators it accepts,
 * whether it is included in full-text search, and how its values are typed
 * in WP postmeta. Consumers (`FieldsController`, `Document::register_field_meta`,
 * `RowsFilterQuery`) read from here instead of re-listing types in scattered
 * constants.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Fields;

defined( 'ABSPATH' ) || exit;

use Cortext\FieldValues\PlaceValue;
use Cortext\PostType\Field;

final class FieldTypeRegistry {

	private const TEXT_OPERATORS = array(
		'is',
		'isNot',
		'contains',
		'notContains',
		'startsWith',
		'endsWith',
		'isEmpty',
		'isNotEmpty',
	);

	private const NUMBER_OPERATORS = array(
		'is',
		'isNot',
		'greaterThan',
		'greaterThanOrEqual',
		'lessThan',
		'lessThanOrEqual',
		'between',
		'isEmpty',
		'isNotEmpty',
	);

	private const DATE_OPERATORS = array(
		'is',
		'on',
		'before',
		'after',
		'beforeInc',
		'afterInc',
		'between',
		'isEmpty',
		'isNotEmpty',
	);

	private const SELECT_OPERATORS = array(
		'is',
		'isNot',
		'isAny',
		'isNone',
		'isEmpty',
		'isNotEmpty',
	);

	private const MULTISELECT_OPERATORS = array(
		'contains',
		'notContains',
		'isAny',
		'isNone',
		'isEmpty',
		'isNotEmpty',
	);

	private const RELATION_OPERATORS = array(
		'isAny',
		'isNone',
		'isEmpty',
		'isNotEmpty',
	);

	private const FILES_OPERATORS = array(
		'isEmpty',
		'isNotEmpty',
	);

	private const CHECKBOX_OPERATORS = array(
		'isChecked',
		'isUnchecked',
	);

	/**
	 * Per-type policy. `wp_meta_type` matches the values accepted by
	 * `register_post_meta`'s `type` option ('string'|'number'|'integer'|'boolean').
	 */
	private const TYPES = array(
		'text'        => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => true,
			'wp_meta_type' => 'string',
			'operators'    => self::TEXT_OPERATORS,
		),
		'email'       => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => true,
			'wp_meta_type' => 'string',
			'operators'    => self::TEXT_OPERATORS,
		),
		'phone'       => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => true,
			'wp_meta_type' => 'string',
			'operators'    => self::TEXT_OPERATORS,
		),
		'url'         => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => true,
			'wp_meta_type' => 'string',
			'operators'    => self::TEXT_OPERATORS,
		),
		'place'       => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => true,
			'wp_meta_type' => 'string',
			'operators'    => self::TEXT_OPERATORS,
		),
		'number'      => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => false,
			'wp_meta_type' => 'number',
			'operators'    => self::NUMBER_OPERATORS,
		),
		'date'        => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => false,
			'wp_meta_type' => 'string',
			'operators'    => self::DATE_OPERATORS,
		),
		'datetime'    => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => false,
			'wp_meta_type' => 'string',
			'operators'    => self::DATE_OPERATORS,
		),
		'checkbox'    => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => false,
			'wp_meta_type' => 'boolean',
			'operators'    => self::CHECKBOX_OPERATORS,
		),
		'select'      => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => false,
			'wp_meta_type' => 'string',
			'operators'    => self::SELECT_OPERATORS,
		),
		'multiselect' => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => false,
			'wp_meta_type' => 'string',
			'operators'    => self::MULTISELECT_OPERATORS,
		),
		'relation'    => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => false,
			'wp_meta_type' => 'string',
			'operators'    => self::RELATION_OPERATORS,
		),
		'files'       => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => false,
			'wp_meta_type' => 'integer',
			'operators'    => self::FILES_OPERATORS,
		),
		'person'      => array(
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => false,
			'wp_meta_type' => 'integer',
			'operators'    => self::MULTISELECT_OPERATORS,
		),
		'rollup'      => array(
			'computed'     => true,
			'sortable'     => false,
			'filterable'   => false,
			'text_like'    => false,
			'wp_meta_type' => 'string',
			'operators'    => array(),
		),
		'formula'     => array(
			'computed'     => true,
			'sortable'     => false,
			'filterable'   => false,
			'text_like'    => false,
			'wp_meta_type' => 'string',
			'operators'    => array(),
		),
		'unique_id'   => array(
			'computed'     => true,
			'sortable'     => true,
			'filterable'   => true,
			'text_like'    => false,
			'wp_meta_type' => 'number',
			'operators'    => self::NUMBER_OPERATORS,
		),
	);

	/**
	 * Per-type policy. `wp_meta_type` matches the values accepted by
	 * `register_post_meta`'s `type` option ('string'|'number'|'integer'|'boolean').
	 *
	 * @return array<string,array{computed?:bool,sortable:bool,filterable:bool,text_like:bool,wp_meta_type:string,operators:string[]}>
	 */
	public static function all(): array {
		return self::TYPES;
	}

	/**
	 * Returns all known field type keys.
	 *
	 * @return string[]
	 */
	public static function types(): array {
		return array_keys( self::all() );
	}

	public static function exists( string $type ): bool {
		return isset( self::all()[ $type ] );
	}

	public static function is_sortable( string $type ): bool {
		return self::all()[ $type ]['sortable'] ?? false;
	}

	public static function is_filterable( string $type ): bool {
		return self::all()[ $type ]['filterable'] ?? false;
	}

	/**
	 * Whether Cortext fills the value in and people can't edit it: rollups,
	 * formulas and IDs.
	 *
	 * @param string $type Cortext field type.
	 */
	public static function is_computed( string $type ): bool {
		return self::all()[ $type ]['computed'] ?? false;
	}

	public static function is_text_like( string $type ): bool {
		return self::all()[ $type ]['text_like'] ?? false;
	}

	public static function wp_meta_type( string $type ): string {
		return self::all()[ $type ]['wp_meta_type'] ?? 'string';
	}

	/**
	 * Returns the client-facing filter operators supported by a field type.
	 *
	 * @param string $type Cortext field type.
	 * @return string[]
	 */
	public static function operators_for( string $type ): array {
		return self::all()[ $type ]['operators'] ?? array();
	}

	/**
	 * Returns the REST-safe query capabilities for a field type.
	 *
	 * @param string $type Cortext field type.
	 * @return array{sortable:bool,filterable:bool,operators:string[]}
	 */
	public static function capabilities_for( string $type ): array {
		return array(
			'sortable'   => self::is_sortable( $type ),
			'filterable' => self::is_filterable( $type ),
			'operators'  => self::operators_for( $type ),
		);
	}

	public static function effective_type_for_field( int $field_id, string $type = '' ): string {
		$field_type = '' !== $type ? $type : (string) get_post_meta( $field_id, 'type', true );
		if ( UniqueIdField::TYPE === $field_type ) {
			// Stored, queried and used in formulas as a plain number.
			return 'number';
		}
		if ( PlaceValue::TYPE === $field_type ) {
			// The place text is the value; coordinates live in their own key.
			return 'text';
		}
		if ( 'formula' !== $field_type ) {
			return $field_type;
		}
		$result_type = (string) get_post_meta( $field_id, 'formula_result_type', true );
		return self::exists( $result_type ) && 'formula' !== $result_type ? $result_type : 'text';
	}

	public static function capabilities_for_field( int $field_id, string $type = '' ): array {
		$effective_type = self::effective_type_for_field( $field_id, $type );
		return array( 'sortable' => self::is_field_sortable( $field_id, $effective_type ) )
			+ self::filter_capabilities( self::filter_type_for_field( $field_id, $effective_type ) );
	}

	/**
	 * Whether rows can sort by a property. A rollup can when it works out one
	 * value, such as a sum or a date, and not when it lists several.
	 *
	 * @param int    $field_id       Field post ID.
	 * @param string $effective_type Type from effective_type_for_field().
	 */
	public static function is_field_sortable( int $field_id, string $effective_type ): bool {
		return 'rollup' === $effective_type
			? ! in_array( (string) get_post_meta( $field_id, 'rollup_aggregator', true ), array( 'show_original', 'show_unique' ), true )
			: self::is_sortable( $effective_type );
	}

	/**
	 * Whether a type can be filtered, and the operators it takes.
	 *
	 * @param string $filter_type Type from filter_type_for_field().
	 * @return array{filterable:bool,operators:string[]}
	 */
	public static function filter_capabilities( string $filter_type ): array {
		return array_intersect_key( self::capabilities_for( $filter_type ), array_flip( array( 'filterable', 'operators' ) ) );
	}

	/**
	 * The type filters read a property as. A rollup reads as what it shows: a
	 * number, a date, or the values of the property it brings in, any of which
	 * can match.
	 *
	 * @param int    $field_id       Field post ID.
	 * @param string $effective_type Type from effective_type_for_field().
	 */
	public static function filter_type_for_field( int $field_id, string $effective_type ): string {
		if ( 'rollup' !== $effective_type ) {
			return $effective_type;
		}
		$aggregator = (string) get_post_meta( $field_id, 'rollup_aggregator', true );
		$is_dates   = in_array( $aggregator, array( 'earliest', 'latest', 'date_range' ), true );
		if ( ! $is_dates && ! in_array( $aggregator, array( 'show_original', 'show_unique' ), true ) ) {
			return 'number';
		}
		$target_id   = Field::rollup_target( $field_id );
		$target_type = is_int( $target_id ) && $target_id > 0 ? self::effective_type_for_field( $target_id ) : 'text';
		if ( $is_dates ) {
			return 'datetime' === $target_type ? 'datetime' : 'date';
		}
		return match ( $target_type ) {
			'select', 'relation' => 'multiselect',
			default => $target_type,
		};
	}

	public static function wp_meta_type_for_field( int $field_id, string $type = '' ): string {
		return self::wp_meta_type( self::effective_type_for_field( $field_id, $type ) );
	}
}
