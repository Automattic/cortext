<?php
/**
 * Tests for Cortext\Rest\PublishedViewFilters.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Fields\FieldTypeRegistry;
use Cortext\Rest\PublishedViewFilters;
use Cortext\Rest\RowsFilterQuery;
use WorDBless\BaseTestCase;

final class Test_Published_View_Filters extends BaseTestCase {

	/**
	 * Filters that don't say anything yet, or whose property is gone, hide
	 * nothing in the editor either.
	 *
	 * @dataProvider filters_that_hide_nothing
	 *
	 * @param array $filters Saved filters.
	 */
	public function test_leaves_out_filters_every_row_passes( array $filters ): void {
		$this->assertSame( array(), $this->prepare( $filters )['filters'] );
	}

	public static function filters_that_hide_nothing(): array {
		$gone   = self::filter( 'field-99', 'is', 'x' );
		$no_yet = self::filter( 'text', 'contains', null );
		return array(
			'deleted property'     => array( array( $gone ) ),
			'no value yet'         => array( array( $no_yet ) ),
			'empty list'           => array( array( self::filter( 'multiselect', 'isAny', array() ) ) ),
			'half a range'         => array( array( self::filter( 'date', 'between', array( '2026-01-01', '' ) ) ) ),
			'day without a date'   => array( array( self::filter( 'date', 'on', '' ) ) ),
			'group with none left' => array( array( self::group( 'AND', $gone, $no_yet ) ) ),
			'amount on a text'     => array( array( self::filter( 'text', 'greaterThan', 3 ) ) ),
		);
	}

	/**
	 * @testWith ["AND"]
	 *           ["OR"]
	 */
	public function test_keeps_the_rest_of_a_group( string $relation ): void {
		$kept  = self::filter( 'text', 'is', 'x' );
		$group = self::group( $relation, self::filter( 'field-99', 'is', 'x' ), $kept );

		$this->assertSame( array( $kept ), $this->prepare( array( $group ) )['filters'][0]['filters'] );
	}

	/**
	 * The way the editor reads some saved values.
	 *
	 * @dataProvider values_to_tidy
	 *
	 * @param array $saved    Saved filter.
	 * @param array $expected Operator and value the server gets.
	 */
	public function test_tidies_values_like_the_editor( array $saved, array $expected ): void {
		$filter = $this->prepare( array( $saved ) )['filters'][0];

		$this->assertSame( $expected, array( $filter['operator'], $filter['value'] ) );
	}

	public static function values_to_tidy(): array {
		return array(
			'checkbox is true'      => array( self::filter( 'checkbox', 'is', true ), array( 'isChecked', true ) ),
			'checkbox is false'     => array( self::filter( 'checkbox', 'is', false ), array( 'isUnchecked', false ) ),
			'checkbox is not true'  => array( self::filter( 'checkbox', 'isNot', 'true' ), array( 'isUnchecked', 'true' ) ),
			'number is empty'       => array( self::filter( 'number', 'is', '' ), array( 'isEmpty', '' ) ),
			'number over nothing'   => array( self::filter( 'number', 'greaterThan', '' ), array( 'greaterThan', 0 ) ),
			'one option in a list'  => array( self::filter( 'select', 'is', array( 'a' ) ), array( 'is', 'a' ) ),
			'list with a single id' => array( self::filter( 'multiselect', 'isAny', 'a' ), array( 'isAny', array( 'a' ) ) ),
		);
	}

	public function test_reads_a_converted_property_as_the_type_the_filter_was_made_for(): void {
		$prepared = $this->prepare( array( self::filter( 'number', 'isAny', array( '3', '4' ) ) ) );

		$read_as = $prepared['filters'][0]['field'];
		$this->assertSame( 'multiselect', $prepared['schema'][ $read_as ]['type'] );
		$this->assertSame( 'number', $prepared['schema'][ $read_as ]['key'] );
		$this->assertSame( 'number', $prepared['schema']['number']['type'] );
	}

	/**
	 * Dropping these would show rows the view leaves out.
	 *
	 * @dataProvider filters_to_refuse
	 *
	 * @param mixed $filters Saved filters.
	 */
	public function test_leaves_filters_it_does_not_know_for_the_server_to_refuse( mixed $filters ): void {
		$prepared = $this->prepare( $filters );

		$this->assertNotSame( array(), $prepared['filters'] );
		$this->assertWPError( ( new RowsFilterQuery( true ) )->compile_filters( $prepared['filters'], $prepared['schema'], 0 ) );
	}

	public static function filters_to_refuse(): array {
		return array(
			'operator nobody saves' => array( array( self::filter( 'text', 'noSuchOperator', 'x' ) ) ),
			'no operator'           => array( array( array( 'field' => 'text' ) ) ),
			'not a filter'          => array( array( 'text' ) ),
			'group without a list'  => array(
				array(
					array(
						'relation' => 'AND',
						'filters'  => 'x',
					),
				),
			),
			'text on a date'        => array( array( self::filter( 'date', 'greaterThan', 5 ) ) ),
			'over the limit'        => array( array_fill( 0, 26, self::filter( 'text', 'is', 'x' ) ) ),
		);
	}

	private function assertWPError( $actual ): void {
		$this->assertInstanceOf( \WP_Error::class, $actual );
	}

	private function prepare( mixed $filters ): array {
		$schema = array();
		foreach ( array( 'text', 'number', 'date', 'checkbox', 'select', 'multiselect' ) as $type ) {
			$schema[ $type ] = array(
				'key'        => $type,
				'type'       => $type,
				'filterable' => true,
				'sortable'   => true,
				'operators'  => FieldTypeRegistry::operators_for( $type ),
			);
		}
		return PublishedViewFilters::prepare( $filters, $schema );
	}

	private static function filter( string $field, string $operator, mixed $value ): array {
		return array(
			'field'    => $field,
			'operator' => $operator,
			'value'    => $value,
		);
	}

	private static function group( string $relation, array ...$filters ): array {
		return array(
			'relation' => $relation,
			'filters'  => $filters,
		);
	}
}
