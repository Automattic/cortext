<?php
/**
 * Turns the filters a published view saved into ones the server can run.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\FieldTypeRegistry;

/**
 * Saved filters can be older than the properties they read: a property can be
 * deleted, or change type, after a view filtered by it. They can also lack a
 * value, when someone added a filter and didn't finish it. Neither the editor
 * nor published pages let those hide anything.
 *
 * Filters no version of Cortext saves stay as they are, for
 * RowsFilterQuery::compile_filters() to refuse.
 */
final class PublishedViewFilters {

	private const VALUELESS = array( 'isEmpty', 'isNotEmpty', 'isChecked', 'isUnchecked' );

	private const LISTS = array( 'isAny', 'isNone' );

	/** Text operators that also read the stored value of other types. */
	private const TEXT_OPERATORS = array(
		'select'   => array( 'contains', 'notContains', 'startsWith' ),
		'date'     => array( 'isNot', 'contains', 'notContains', 'startsWith', 'endsWith' ),
		'datetime' => array( 'isNot', 'contains', 'notContains', 'startsWith', 'endsWith' ),
	);

	/** Types whose stored value a list of options can match. */
	private const LIST_TYPES = array( 'text', 'email', 'phone', 'url', 'number', 'date', 'datetime' );

	/** Operators the editor has for some type, so a view can have them saved. */
	private const KNOWN_OPERATORS = array( 'is', 'isNot', 'contains', 'notContains', 'startsWith', 'endsWith', 'isEmpty', 'isNotEmpty', 'greaterThan', 'greaterThanOrEqual', 'lessThan', 'lessThanOrEqual', 'between', 'on', 'before', 'after', 'beforeInc', 'afterInc', 'isAny', 'isNone', 'isChecked', 'isUnchecked' );

	/**
	 * Field schema the filters compile against.
	 *
	 * @var array
	 */
	private array $schema;

	/**
	 * Whether a filter reads a property as another type.
	 *
	 * @var bool
	 */
	private bool $retypes = false;

	private function __construct( array $schema ) {
		$this->schema = $schema;
	}

	/**
	 * Prepares a view's saved filters.
	 *
	 * @param mixed $filters Saved filters.
	 * @param array $schema  Field schema from RowsFilterQuery::field_schema_for().
	 * @return array{filters:array,schema:array,retypes:bool} The filters, the
	 *         schema to compile them with, and whether it differs from the
	 *         collection's.
	 */
	public static function prepare( mixed $filters, array $schema ): array {
		$prepared = new self( $schema );
		$nodes    = array();
		foreach ( is_array( $filters ) ? $filters : array() as $filter ) {
			$node = $prepared->node( $filter );
			if ( null !== $node ) {
				$nodes[] = $node;
			}
		}
		return array(
			'filters' => $nodes,
			'schema'  => $prepared->schema,
			'retypes' => $prepared->retypes,
		);
	}

	/**
	 * A filter or group as the server takes it, or null when it asks nothing.
	 *
	 * @param mixed $node Saved filter or group.
	 */
	private function node( mixed $node ): mixed {
		if ( ! is_array( $node ) ) {
			return $node;
		}
		if ( ! isset( $node['relation'] ) && ! isset( $node['filters'] ) ) {
			return $this->leaf( $node );
		}
		if ( ! is_array( $node['filters'] ?? null ) ) {
			return $node;
		}

		$children = array_map( array( $this, 'node' ), array_values( $node['filters'] ) );
		$kept     = array_values( array_filter( $children, static fn( $child ): bool => null !== $child ) );
		return count( $kept ) === 0 ? null : array( 'filters' => $kept ) + $node;
	}

	private function leaf( array $filter ): ?array {
		$key      = is_string( $filter['field'] ?? null ) ? $filter['field'] : '';
		$operator = is_string( $filter['operator'] ?? null ) ? $filter['operator'] : '';
		if ( '' === $key || '' === $operator ) {
			return $filter;
		}
		$field = $this->schema[ $key ] ?? null;
		if ( null === $field ) {
			// The property is gone.
			return null;
		}
		if ( ! $field['filterable'] || ! in_array( $operator, self::KNOWN_OPERATORS, true ) ) {
			return $filter;
		}

		$type   = RowsFilterQuery::filter_type( $field );
		$filter = self::with_usable_value( $filter, $operator, $type );
		if ( null === $filter ) {
			return null;
		}
		$operator = $filter['operator'];
		if ( in_array( $operator, $field['operators'], true ) ) {
			return $filter;
		}

		// The operator belongs to the type the property had before.
		if ( in_array( $operator, self::LISTS, true ) && in_array( $type, self::LIST_TYPES, true ) ) {
			return $this->read_as( 'multiselect', $key, $filter );
		}
		if ( in_array( $operator, self::TEXT_OPERATORS[ $type ] ?? array(), true ) ) {
			return $this->read_as( 'text', $key, $filter );
		}
		// Days and amounts mean nothing to the other types, nor text to a
		// checkbox. A date can't stand for a number or a checkbox either, but
		// there the view showed no rows, so it fails instead of showing all.
		return in_array( $type, array( 'date', 'datetime' ), true ) || ( 'checkbox' === $type && in_array( $operator, array( 'is', 'isNot' ), true ) )
			? $filter
			: null;
	}

	/**
	 * Tidies up a filter's value, or returns null when it has none yet.
	 *
	 * @param array  $filter   Saved filter.
	 * @param string $operator Its operator.
	 * @param string $type     The property's type.
	 */
	private static function with_usable_value( array $filter, string $operator, string $type ): ?array {
		if ( in_array( $operator, self::VALUELESS, true ) ) {
			return $filter;
		}
		$value = $filter['value'] ?? null;
		if ( null === $value ) {
			return null;
		}

		if ( in_array( $operator, self::LISTS, true ) ) {
			$filter['value'] = (array) $value;
			return count( $filter['value'] ) === 0 ? null : $filter;
		}
		if ( 'between' === $operator ) {
			if ( ! is_array( $value ) || count( $value ) !== 2 || in_array( null, $value, true ) ) {
				return null;
			}
			if ( 'number' !== $type ) {
				return in_array( $value[0] ?? null, array( null, '' ), true ) || in_array( $value[1] ?? null, array( null, '' ), true ) ? null : $filter;
			}
			// An amount left empty counts as zero.
			$filter['value'] = array_map( static fn( $bound ) => '' === $bound ? 0 : $bound, $value );
			return $filter;
		}

		if ( 'select' === $type && is_array( $value ) && count( $value ) === 1 ) {
			$filter['value'] = reset( $value );
			return $filter;
		}
		if ( 'number' === $type && '' === $value ) {
			return match ( $operator ) {
				'is' => array( 'operator' => 'isEmpty' ) + $filter,
				'isNot' => array( 'operator' => 'isNotEmpty' ) + $filter,
				default => array( 'value' => 0 ) + $filter,
			};
		}
		if ( 'number' === $type && 'isNot' === $operator && ! is_numeric( $value ) ) {
			// From when the property was text, which no number is.
			return null;
		}
		if ( '' === $value && in_array( $type, array( 'date', 'datetime' ), true ) && in_array( $operator, array( 'is', 'on' ), true ) ) {
			return null;
		}
		if ( 'checkbox' === $type && in_array( $operator, array( 'is', 'isNot' ), true ) ) {
			$checked = '' === $value ? false : filter_var( $value, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE );
			if ( null !== $checked ) {
				return array( 'operator' => ( 'is' === $operator ) === $checked ? 'isChecked' : 'isUnchecked' ) + $filter;
			}
		}
		return $filter;
	}

	/**
	 * Compiles a filter as another type. Two filters that need the same
	 * property as different types can't both run, so the view fails.
	 *
	 * @param string $type   Type to read the property as.
	 * @param string $key    Property key.
	 * @param array  $filter Saved filter.
	 */
	private function read_as( string $type, string $key, array $filter ): array {
		$this->retypes        = true;
		$this->schema[ $key ] = array(
			'type'        => $type,
			'filter_type' => $type,
			'operators'   => FieldTypeRegistry::operators_for( $type ),
		) + $this->schema[ $key ];
		return $filter;
	}
}
