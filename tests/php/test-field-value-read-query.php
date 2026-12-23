<?php
/**
 * Tests for Cortext field-value index reads.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\FieldValues\FieldValueReadQuery;
use Cortext\PublicRows;
use Cortext\SubItems;
use Cortext\Rest\RowsSystemFields;
use WorDBless\BaseTestCase;

final class Test_Field_Value_Read_Query extends BaseTestCase {

	public function test_supports_indexed_field_filters(): void {
		$query  = new FieldValueReadQuery();
		$schema = $this->field_schema();

		$supported = array(
			array( 'field-101', 'is', 50 ),
			array( 'field-101', 'greaterThan', 50 ),
			array( 'field-101', 'lessThan', 50 ),
			array( 'field-101', 'between', array( 25, 75 ) ),
			array( 'field-102', 'is', 'alpha' ),
			array( 'field-102', 'isAny', array( 'alpha', 'beta' ) ),
			array( 'field-103', 'is', '2026-05-24' ),
			array( 'field-103', 'on', '2026-05-24' ),
			array( 'field-103', 'before', '2026-05-24' ),
			array( 'field-103', 'after', '2026-05-24' ),
			array( 'field-103', 'between', array( '2026-05-20', '2026-05-24' ) ),
			array( 'field-104', 'is', 'Acme' ),
			array( 'field-104', 'startsWith', 'Acme' ),
			array( 'field-104', 'isNotEmpty', null ),
			array( 'field-105', 'contains', 'alpha' ),
			array( 'field-105', 'isAny', array( 'alpha', 'beta' ) ),
			array( 'field-106', 'isChecked', null ),
		);

		foreach ( $supported as $case ) {
			list( $field, $operator, $value ) = $case;
			$filter                           = array(
				'field'    => $field,
				'operator' => $operator,
			);
			if ( null !== $value ) {
				$filter['value'] = $value;
			}

			$this->assertTrue(
				$query->supports_query( $schema, array( $filter ), null ),
				"Expected {$field} {$operator} to use the field-value index."
			);
		}
	}

	public function test_rejects_filter_operators_that_need_postmeta_semantics(): void {
		$query       = new FieldValueReadQuery();
		$schema      = $this->field_schema();
		$unsupported = array(
			array( 'field-101', 'isEmpty', null ),
			array( 'field-102', 'isNot', 'alpha' ),
			array( 'field-102', 'isNone', array( 'alpha', 'beta' ) ),
			array( 'field-103', 'isEmpty', null ),
			array( 'field-104', 'is', str_repeat( 'a', 192 ) ),
			array( 'field-104', 'contains', 'Acme' ),
			array( 'field-104', 'notContains', 'Acme' ),
			array( 'field-104', 'endsWith', 'Acme' ),
			array( 'field-104', 'isEmpty', null ),
			array( 'field-102', 'isAny', array( 'alpha', str_repeat( 'b', 192 ) ) ),
			array( 'field-105', 'notContains', 'alpha' ),
			array( 'field-105', 'isNone', array( 'alpha', 'beta' ) ),
			array( 'field-106', 'isUnchecked', null ),
		);

		foreach ( $unsupported as $case ) {
			list( $field, $operator, $value ) = $case;
			$filter                           = array(
				'field'    => $field,
				'operator' => $operator,
			);
			if ( null !== $value ) {
				$filter['value'] = $value;
			}

			$this->assertFalse(
				$query->supports_query( $schema, array( $filter ), null ),
				"Expected {$field} {$operator} to stay on the postmeta path."
			);
		}
	}

	public function test_supports_indexed_custom_sorts(): void {
		$query  = new FieldValueReadQuery();
		$schema = $this->field_schema();

		foreach ( array( 'field-101', 'field-102', 'field-103', 'field-106' ) as $field ) {
			$this->assertTrue(
				$query->supports_query(
					$schema,
					array(),
					array(
						'field'     => $field,
						'direction' => 'asc',
					)
				),
				"Expected {$field} sort to use the field-value index."
			);
		}
	}

	public function test_relation_sort_stays_on_the_postmeta_path(): void {
		// The index stores target IDs, not the titles the rows sort by.
		$this->assertFalse(
			( new FieldValueReadQuery() )->supports_query(
				$this->field_schema(),
				array(),
				array(
					'field'     => 'field-107',
					'direction' => 'asc',
				)
			)
		);
	}

	public function test_index_plan_can_scope_rows_to_published_status(): void {
		$query  = new FieldValueReadQuery();
		$schema = $this->field_schema();
		$method = new \ReflectionMethod( $query, 'build_plan' );
		$method->setAccessible( true );

		$plan = $method->invoke(
			$query,
			7,
			11,
			$schema,
			array(),
			array(
				'field'     => 'field-101',
				'direction' => 'asc',
			),
			'',
			false,
			array( 'publish' )
		);

		$this->assertIsArray( $plan );
		$this->assertSame( array( 'publish' ), $plan['statuses'] );
		$this->assertStringContainsString(
			"p.post_status IN ('publish')",
			implode( ' ', $plan['where'] )
		);
		$this->assertStringContainsString(
			"fv_sort_1.post_status IN ('publish')",
			implode( ' ', $plan['joins'] )
		);
	}

	public function test_index_plan_lists_one_level_when_asked_for_one(): void {
		$query  = new FieldValueReadQuery();
		$method = new \ReflectionMethod( $query, 'build_plan' );
		$method->setAccessible( true );
		$sort = array(
			'field'     => 'field-101',
			'direction' => 'asc',
		);

		$every_level = $method->invoke( $query, 7, 11, $this->field_schema(), array(), $sort, '', false, array( 'publish' ) );
		$top_level   = $method->invoke(
			$query,
			7,
			11,
			$this->field_schema(),
			array(),
			$sort,
			'',
			false,
			array( 'publish' ),
			null,
			array(
				'field_id'   => 12,
				'parent_ids' => array( 0 ),
			)
		);
		$sub_items   = $method->invoke(
			$query,
			7,
			11,
			$this->field_schema(),
			array(),
			$sort,
			'',
			false,
			array( 'publish' ),
			null,
			array(
				'field_id'   => 12,
				'parent_ids' => array( 23, 24 ),
			)
		);

		$this->assertStringNotContainsString( 'sub_item_link', implode( ' ', $every_level['where'] ) );
		$this->assertContains( SubItems::level_where( 'p', 12, array( 0 ), array( 'publish' ) ), $top_level['where'] );
		$this->assertContains( SubItems::level_where( 'p', 12, array( 23, 24 ), array( 'publish' ) ), $sub_items['where'] );
	}

	public function test_public_index_plan_leaves_out_rows_and_parents_without_a_title(): void {
		$query  = new FieldValueReadQuery();
		$method = new \ReflectionMethod( $query, 'build_plan' );
		$method->setAccessible( true );
		$level = array(
			'field_id'   => 12,
			'parent_ids' => array( 0 ),
		);
		$sort  = array(
			'field'     => 'field-101',
			'direction' => 'asc',
		);
		$args  = array( 7, 11, $this->field_schema(), array(), $sort, '', false, array( 'private', 'publish' ), null, $level );

		$editor = implode( ' ', $method->invoke( $query, ...$args )['where'] );
		$public = implode( ' ', $method->invoke( $query, ...array( ...$args, true ) )['where'] );

		$this->assertStringNotContainsString( 'post_title', $editor );
		$this->assertStringContainsString( PublicRows::ready_where( 'p' ), $public );
		$this->assertStringContainsString( PublicRows::ready_where( 'sub_item_parent' ), $public );
	}

	public function test_group_orders_before_the_sort(): void {
		$plan = $this->plan(
			array(
				'field'     => 'field-103',
				'direction' => 'desc',
			),
			array(
				'field'     => 'field-102',
				'direction' => 'asc',
			)
		);

		$this->assertIsArray( $plan );
		$this->assertStringContainsString( 'AS fv_group_2', implode( ' ', $plan['joins'] ) );
		$this->assertStringStartsWith(
			"CASE WHEN fv_group_2.row_id IS NULL OR fv_group_2.value_text = '' THEN 1 ELSE 0 END ASC, fv_group_2.value_text ASC, ",
			$plan['orderby']
		);
		$this->assertStringEndsWith( 'fv_sort_1.value_date DESC, p.ID ASC', $plan['orderby'] );
	}

	public function test_group_without_sort_keeps_the_default_order_as_the_tie_break(): void {
		$plan = $this->plan(
			null,
			array(
				'field'     => 'field-106',
				'direction' => 'desc',
			)
		);

		$this->assertIsArray( $plan );
		// The plan has no collection term here, so the default order is by ID.
		$this->assertSame(
			'CASE WHEN fv_group_1.value_number = 1 THEN 1 ELSE 0 END DESC, p.ID ASC',
			$plan['orderby']
		);
	}

	public function test_groups_the_index_cannot_order_stay_on_postmeta_path(): void {
		$query  = new FieldValueReadQuery();
		$schema = $this->field_schema();
		$sort   = array(
			'field'     => 'field-101',
			'direction' => 'asc',
		);

		foreach ( array( 'field-104', 'field-105' ) as $field ) {
			$this->assertFalse(
				$query->supports_query( $schema, array(), $sort, '', false, array( 'field' => $field ) ),
				"Expected a {$field} group to stay on the postmeta path."
			);
		}
		$this->assertTrue(
			$query->supports_query( $schema, array(), $sort, '', false, array( 'field' => 'title' ) )
		);
	}

	private function plan( ?array $sort, array $group ): ?array {
		$query  = new FieldValueReadQuery();
		$method = new \ReflectionMethod( $query, 'build_plan' );
		$method->setAccessible( true );

		return $method->invoke( $query, 7, 11, $this->field_schema(), array(), $sort, '', false, array( 'publish' ), $group );
	}

	public function test_a_failed_index_read_falls_back_instead_of_reading_as_no_rows(): void {
		global $wpdb;
		$plan = $this->plan(
			array(
				'field'     => 'field-103',
				'direction' => 'desc',
			),
			array(
				'field'     => 'field-102',
				'direction' => 'asc',
			)
		);
		$this->assertIsArray( $plan );
		// The count works, then the database fails the page of IDs, which
		// get_col() returns as an empty list.
		$answer = static function ( $results, string $sql ) use ( $wpdb ) {
			if ( str_starts_with( $sql, 'SELECT COUNT(DISTINCT p.ID)' ) ) {
				return array( (object) array( 'total' => '3' ) );
			}
			if ( str_starts_with( $sql, 'SELECT DISTINCT p.ID' ) ) {
				$wpdb->last_error = 'Query execution was interrupted';
			}
			return $results;
		};
		$method = new \ReflectionMethod( FieldValueReadQuery::class, 'run_plan_ids' );
		$method->setAccessible( true );

		add_filter( 'wordbless_wpdb_query_results', $answer, 10, 2 );
		try {
			$result = $method->invoke( new FieldValueReadQuery(), $plan, 1, 25 );
		} finally {
			remove_filter( 'wordbless_wpdb_query_results', $answer );
			$wpdb->last_error = '';
		}

		$this->assertNull( $result, 'A failure sends the read to the postmeta query, which reports it.' );
	}

	public function test_rejects_custom_text_sorts_that_need_full_values(): void {
		$query  = new FieldValueReadQuery();
		$schema = $this->field_schema();

		foreach ( array( 'field-104', 'field-105' ) as $field ) {
			$this->assertFalse(
				$query->supports_query(
					$schema,
					array(),
					array(
						'field'     => $field,
						'direction' => 'asc',
					)
				),
				"Expected {$field} sort to stay on the postmeta path."
			);
		}
	}

	public function test_keeps_search_include_or_and_negative_filters_on_postmeta_path(): void {
		$query  = new FieldValueReadQuery();
		$schema = $this->field_schema();
		$filter = array(
			array(
				'field'    => 'field-101',
				'operator' => 'greaterThan',
				'value'    => 50,
			),
		);

		$this->assertFalse( $query->supports_query( $schema, $filter, null, 'needle' ) );
		$this->assertFalse( $query->supports_query( $schema, $filter, null, '', true ) );

		$this->assertFalse(
			$query->supports_query(
				$schema,
				array(
					array(
						'relation' => 'OR',
						'filters'  => array(
							array(
								'field'    => 'field-101',
								'operator' => 'greaterThan',
								'value'    => 50,
							),
							array(
								'field'    => 'field-102',
								'operator' => 'is',
								'value'    => 'alpha',
							),
						),
					),
				),
				null
			)
		);

		$this->assertFalse(
			$query->supports_query(
				$schema,
				array(
					array(
						'field'    => 'field-102',
						'operator' => 'isNot',
						'value'    => 'alpha',
					),
				),
				null
			)
		);
	}

	public function test_avoids_text_contains_because_index_text_is_prefix_limited(): void {
		$query  = new FieldValueReadQuery();
		$schema = $this->field_schema();

		$this->assertTrue(
			$query->supports_query(
				$schema,
				array(
					array(
						'field'    => 'field-104',
						'operator' => 'startsWith',
						'value'    => 'Acme',
					),
				),
				null
			)
		);

		$this->assertFalse(
			$query->supports_query(
				$schema,
				array(
					array(
						'field'    => 'field-104',
						'operator' => 'contains',
						'value'    => 'Acme',
					),
				),
				null
			)
		);
	}

	public function test_exact_text_predicate_only_rejects_truncated_index_values(): void {
		$query  = new FieldValueReadQuery();
		$method = new \ReflectionMethod( $query, 'text_exact_predicate' );
		$method->setAccessible( true );

		$predicate = $method->invoke( $query, 'Cafe' );

		$this->assertSame(
			'fvf_PLACEHOLDER.value_text = %s AND fvf_PLACEHOLDER.value_text_length <= %d',
			$predicate['sql']
		);
		$this->assertSame( array( 'Cafe', 191 ), $predicate['args'] );
	}

	public function test_datetime_filters_use_the_site_clock(): void {
		update_option( 'timezone_string', 'Europe/Madrid' );
		$query  = new FieldValueReadQuery();
		$method = new \ReflectionMethod( $query, 'date_filter_predicate' );
		$method->setAccessible( true );

		$datetime_on = $method->invoke( $query, 'datetime', 'on', '2026-06-02' );
		$date_on     = $method->invoke( $query, 'date', 'on', '2026-06-02' );
		$after       = $method->invoke( $query, 'datetime', 'after', '2026-06-02T11:00:00' );
		delete_option( 'timezone_string' );

		$this->assertSame( array( '2026-06-01 22:00:00', '2026-06-02 22:00:00' ), $datetime_on['args'] );
		$this->assertSame( array( '2026-06-02 00:00:00', '2026-06-03 00:00:00' ), $date_on['args'] );
		$this->assertSame( array( '2026-06-02 09:00:00' ), $after['args'] );
	}

	public function test_title_only_queries_stay_on_postmeta_path_but_can_combine_with_indexed_sort(): void {
		$query  = new FieldValueReadQuery();
		$schema = $this->field_schema();
		$filter = array(
			array(
				'field'    => 'title',
				'operator' => 'startsWith',
				'value'    => 'Alpha',
			),
		);

		$this->assertFalse( $query->supports_query( $schema, $filter, null ) );
		$this->assertTrue(
			$query->supports_query(
				$schema,
				$filter,
				array(
					'field'     => 'field-103',
					'direction' => 'desc',
				)
			)
		);
	}

	public function test_built_in_filters_and_person_sort_combine_with_indexed_filters(): void {
		$query  = new FieldValueReadQuery();
		$schema = $this->field_schema() + RowsSystemFields::schema();
		$built  = array(
			array(
				'field'    => 'created_at',
				'operator' => 'after',
				'value'    => '2026-05-24',
			),
			array(
				'field'    => 'modified_by',
				'operator' => 'isAny',
				'value'    => array( 2 ),
			),
		);
		$sort   = array(
			'field'     => 'created_by',
			'direction' => 'asc',
		);

		$this->assertFalse( $query->supports_query( $schema, $built, $sort ) );
		$this->assertTrue(
			$query->supports_query(
				$schema,
				array_merge(
					$built,
					array(
						array(
							'field'    => 'field-101',
							'operator' => 'is',
							'value'    => 50,
						),
					)
				),
				$sort
			)
		);
	}

	public function test_date_day_and_between_filters_match_overlapping_ranges(): void {
		$query  = new FieldValueReadQuery();
		$method = new \ReflectionMethod( $query, 'date_filter_predicate' );
		$method->setAccessible( true );

		$between = $method->invoke( $query, 'date', 'between', array( '2026-05-24', '2026-05-18' ) );
		$this->assertSame( 'fvf_PLACEHOLDER.value_date_end >= %s AND fvf_PLACEHOLDER.value_date <= %s', $between['sql'] );
		$this->assertSame( array( '2026-05-18 00:00:00', '2026-05-24 00:00:00' ), $between['args'] );

		$on = $method->invoke( $query, 'date', 'on', '2026-05-24' );
		$this->assertSame( 'fvf_PLACEHOLDER.value_date_end >= %s AND fvf_PLACEHOLDER.value_date < %s', $on['sql'] );
		$this->assertSame( array( '2026-05-24 00:00:00', '2026-05-25 00:00:00' ), $on['args'] );

		$after = $method->invoke( $query, 'date', 'after', '2026-05-24' );
		$this->assertSame( 'fvf_PLACEHOLDER.value_date > %s', $after['sql'] );
	}

	private function field_schema(): array {
		return array(
			'title'     => array(
				'id'         => 0,
				'type'       => 'text',
				'filterable' => true,
				'sortable'   => true,
				'operators'  => array( 'is', 'isNot', 'contains', 'notContains', 'startsWith', 'endsWith', 'isEmpty', 'isNotEmpty' ),
			),
			'field-101' => array(
				'id'         => 101,
				'type'       => 'number',
				'filterable' => true,
				'sortable'   => true,
				'operators'  => array( 'is', 'greaterThan', 'lessThan', 'between', 'isEmpty' ),
			),
			'field-102' => array(
				'id'         => 102,
				'type'       => 'select',
				'filterable' => true,
				'sortable'   => true,
				'operators'  => array( 'is', 'isNot', 'isAny', 'isNone' ),
			),
			'field-103' => array(
				'id'         => 103,
				'type'       => 'date',
				'filterable' => true,
				'sortable'   => true,
				'operators'  => array( 'is', 'on', 'before', 'after', 'between', 'isEmpty' ),
			),
			'field-104' => array(
				'id'         => 104,
				'type'       => 'text',
				'filterable' => true,
				'sortable'   => true,
				'operators'  => array( 'is', 'isNot', 'contains', 'notContains', 'startsWith', 'endsWith', 'isEmpty', 'isNotEmpty' ),
			),
			'field-105' => array(
				'id'         => 105,
				'type'       => 'multiselect',
				'filterable' => true,
				'sortable'   => false,
				'operators'  => array( 'contains', 'notContains', 'isAny', 'isNone' ),
			),
			'field-106' => array(
				'id'         => 106,
				'type'       => 'checkbox',
				'filterable' => true,
				'sortable'   => true,
				'operators'  => array( 'isChecked', 'isUnchecked' ),
			),
			'field-107' => array(
				'id'         => 107,
				'type'       => 'relation',
				'filterable' => false,
				'sortable'   => true,
				'operators'  => array(),
			),
		);
	}
}
