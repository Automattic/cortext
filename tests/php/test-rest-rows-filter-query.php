<?php
/**
 * Tests for Cortext\Rest\RowsFilterQuery.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Fields\FieldTypeRegistry;
use Cortext\Fields\OptionOrder;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Rest\RowsFilterQuery;
use Cortext\Rest\RowsMetaQuery;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;

final class Test_Rest_Rows_Filter_Query extends BaseTestCase {

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new Field() )->register_post_type();
	}

	public function test_field_schema_caches_collection_fields(): void {
		$collection_id = $this->create_collection_with_slug( 'Cache', 'rows-cache' );
		$field_id      = $this->create_collection_field( $collection_id, 'Label', 'text' );
		$query         = new RowsFilterQuery();

		$first = $query->field_schema_for( $collection_id );
		update_post_meta( $field_id, 'type', 'number' );
		$second = $query->field_schema_for( $collection_id );

		$this->assertSame( 'text', $first[ "field-{$field_id}" ]['type'] );
		$this->assertSame( 'text', $second[ "field-{$field_id}" ]['type'] );
	}

	public function test_compiles_supported_operators_by_field_type(): void {
		$collection_id = $this->create_collection_with_slug( 'Operators', 'rows-operators' );
		$field_ids     = array(
			'text'        => $this->create_collection_field( $collection_id, 'Text', 'text' ),
			'email'       => $this->create_collection_field( $collection_id, 'Email', 'email' ),
			'phone'       => $this->create_collection_field( $collection_id, 'Phone', 'phone' ),
			'url'         => $this->create_collection_field( $collection_id, 'URL', 'url' ),
			'place'       => $this->create_collection_field( $collection_id, 'Place', 'place' ),
			'number'      => $this->create_collection_field( $collection_id, 'Number', 'number' ),
			'date'        => $this->create_collection_field( $collection_id, 'Date', 'date' ),
			'datetime'    => $this->create_collection_field( $collection_id, 'Datetime', 'datetime' ),
			'select'      => $this->create_collection_field( $collection_id, 'Select', 'select' ),
			'multiselect' => $this->create_collection_field( $collection_id, 'Multi', 'multiselect' ),
			'checkbox'    => $this->create_collection_field( $collection_id, 'Done', 'checkbox' ),
			'person'      => $this->create_collection_field( $collection_id, 'Owner', 'person' ),
			'relation'    => $this->create_collection_field( $collection_id, 'Client', 'relation' ),
			'files'       => $this->create_collection_field( $collection_id, 'Files', 'files' ),
		);
		$query         = new RowsFilterQuery();
		$field_schema  = $query->field_schema_for( $collection_id );

		$cases = array( array( 'title', 'text', 'title' ) );
		foreach ( $field_ids as $type => $field_id ) {
			$cases[] = array( "field-{$field_id}", $type, "field-{$field_id}" );
		}

		foreach ( $cases as $case ) {
			list( $field_key, $type, $label ) = $case;
			foreach ( FieldTypeRegistry::operators_for( $type ) as $operator ) {
				$result = $query->compile_filters(
					$query->resolve_filters(
						array(
							array(
								'field'    => $field_key,
								'operator' => $operator,
								'value'    => $this->value_for_operator( $type, $operator ),
							),
						),
						$field_schema
					),
					$field_schema,
					$collection_id
				);
				$this->assertFalse( is_wp_error( $result ), "{$label} {$operator} should compile." );
				$this->assertIsArray( $result );
				$this->assertNotSame( '', $result['where'] );
			}
		}
	}

	public function test_replaced_clauses_match_values_as_their_sql_does(): void {
		$collection_id = $this->create_collection_with_slug( 'Live', 'rows-live-match' );
		$keys          = array();
		foreach ( array( 'text', 'number', 'date', 'datetime', 'checkbox' ) as $type ) {
			$keys[ $type ] = 'field-' . $this->create_collection_field( $collection_id, ucfirst( $type ), $type );
		}
		$query  = new RowsFilterQuery();
		$schema = $query->field_schema_for( $collection_id );
		$clause = null;
		$query->replace_clauses_with(
			static function ( string $key, array $compiled ) use ( &$clause ): array {
				$clause = $compiled;
				return array(
					'key'   => RowsMetaQuery::SQL_KEY,
					'value' => '1 = 1',
				);
			}
		);

		// Type, operator, filter value, then each row's stored values and whether the SQL keeps it.
		$cases = array(
			array( 'number', 'is', 10, array( array( array( '10' ), true ), array( array( '11' ), false ), array( array(), false ) ) ),
			array( 'number', 'greaterThan', 7, array( array( array( '10' ), true ), array( array( '5' ), false ), array( array(), false ) ) ),
			array( 'number', 'lessThan', 7, array( array( array( '5' ), true ), array( array( '7' ), false ) ) ),
			array( 'number', 'between', array( 10, 5 ), array( array( array( '10' ), true ), array( array( '11' ), false ) ) ),
			array( 'number', 'isEmpty', null, array( array( array(), true ), array( array( '' ), true ), array( array( '0' ), false ) ) ),
			array( 'text', 'is', 'Alpha', array( array( array( 'alpha' ), true ), array( array( 'Alphabet' ), false ) ) ),
			array( 'text', 'isNot', 'Alpha', array( array( array( 'Beta' ), true ), array( array(), true ), array( array( 'ALPHA' ), false ) ) ),
			array( 'text', 'contains', 'LPH', array( array( array( 'Alpha' ), true ), array( array( 'Beta' ), false ) ) ),
			array( 'text', 'notContains', 'lph', array( array( array( 'Beta' ), true ), array( array(), true ), array( array( 'Alpha' ), false ) ) ),
			array( 'text', 'startsWith', 'al', array( array( array( 'Alpha' ), true ), array( array( 'Pal' ), false ) ) ),
			array( 'text', 'endsWith', 'HA', array( array( array( 'Alpha' ), true ), array( array( 'Hat' ), false ) ) ),
			array( 'text', 'isNotEmpty', null, array( array( array( 'x' ), true ), array( array(), false ) ) ),
			array( 'date', 'on', '2026-06-02', array( array( array( '2026-06-02' ), true ), array( array( '2026-06-01/2026-06-03' ), true ), array( array( '2026-06-03' ), false ) ) ),
			array( 'date', 'before', '2026-06-02', array( array( array( '2026-06-01' ), true ), array( array( '2026-06-02' ), false ), array( array( '' ), false ) ) ),
			array( 'date', 'after', '2026-06-02', array( array( array( '2026-06-03' ), true ), array( array( '2026-06-02/2026-06-05' ), false ) ) ),
			array( 'date', 'between', array( '2026-06-01', '2026-06-02' ), array( array( array( '2026-06-02' ), true ), array( array( '2026-06-03' ), false ) ) ),
			array( 'datetime', 'on', '2026-06-02', array( array( array( '2026-06-02T10:00:00+00:00' ), true ), array( array( '2026-06-03T00:00:00+00:00' ), false ) ) ),
			array( 'checkbox', 'isChecked', null, array( array( array( '1' ), true ), array( array( '' ), false ) ) ),
			array( 'checkbox', 'isUnchecked', null, array( array( array(), true ), array( array( '' ), true ), array( array( '1' ), false ) ) ),
		);
		foreach ( $cases as list( $type, $operator, $value, $rows ) ) {
			$compiled = $query->compile_filters(
				array(
					array(
						'field'    => $keys[ $type ],
						'operator' => $operator,
						'value'    => $value,
					),
				),
				$schema,
				$collection_id
			);
			$this->assertStringContainsString( '1 = 1', $compiled['where'], "{$type} {$operator}" );
			foreach ( $rows as list( $values, $expected ) ) {
				$this->assertSame( $expected, RowsMetaQuery::clause_matches( $clause, $values ), "{$type} {$operator} " . wp_json_encode( $values ) );
			}
		}
	}

	public function test_datetime_filters_use_the_site_clock(): void {
		update_option( 'timezone_string', 'Europe/Madrid' );
		$collection_id = $this->create_collection_with_slug( 'Clock', 'rows-clock' );
		$datetime_key  = 'field-' . $this->create_collection_field( $collection_id, 'Due', 'datetime' );
		$date_key      = 'field-' . $this->create_collection_field( $collection_id, 'Day', 'date' );
		$query         = new RowsFilterQuery();
		$field_schema  = $query->field_schema_for( $collection_id );
		$compile       = static fn( string $key, string $operator, string $value ) => $query->compile_filters(
			array(
				array(
					'field'    => $key,
					'operator' => $operator,
					'value'    => $value,
				),
			),
			$field_schema,
			$collection_id
		);

		$datetime_on = $compile( $datetime_key, 'on', '2026-06-02' );
		$date_on     = $compile( $date_key, 'on', '2026-06-02' );
		$after       = $compile( $datetime_key, 'after', '2026-06-02T11:00:00' );
		delete_option( 'timezone_string' );

		$this->assertStringContainsString( "'2026-06-01T22:00:00+00:00'", $datetime_on['where'] );
		$this->assertStringContainsString( "'2026-06-02T21:59:59+00:00'", $datetime_on['where'] );
		$this->assertStringContainsString( "( wp_postmeta.meta_value <= '2026-06-02' OR wp_postmeta.meta_value LIKE '2026-06-02/", $date_on['where'] );
		$this->assertStringContainsString( "'2026-06-02T09:00:00+00:00'", $after['where'] );
	}

	/**
	 * Formulas that change over time are matched in PHP, with the same clause.
	 */
	public function test_datetime_filters_match_days_without_a_time(): void {
		update_option( 'timezone_string', 'America/New_York' );
		$collection_id = $this->create_collection_with_slug( 'Days', 'rows-days' );
		$key           = 'field-' . $this->create_collection_field( $collection_id, 'Due', 'datetime' );
		$query         = new RowsFilterQuery();
		$clause        = null;
		$query->replace_clauses_with(
			static function ( string $field_key, array $compiled ) use ( &$clause ): ?array {
				$clause = $compiled;
				return null;
			}
		);
		$matches = array();
		foreach ( array( 'on', 'before', 'after' ) as $operator ) {
			$query->compile_filters(
				array(
					array(
						'field'    => $key,
						'operator' => $operator,
						'value'    => '2026-03-10',
					),
				),
				$query->field_schema_for( $collection_id ),
				$collection_id
			);
			$matches[ $operator ] = array_values(
				array_filter(
					array( '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-10/2026-03-12', '2026-03-11T03:30:00+00:00' ),
					static fn( string $value ): bool => RowsMetaQuery::clause_matches( $clause, array( $value ) )
				)
			);
		}
		delete_option( 'timezone_string' );

		$this->assertSame(
			array(
				'on'     => array( '2026-03-10', '2026-03-10/2026-03-12', '2026-03-11T03:30:00+00:00' ),
				'before' => array( '2026-03-09' ),
				'after'  => array( '2026-03-11', '2026-03-11T03:30:00+00:00' ),
			),
			$matches
		);
	}

	public function test_rejects_unsupported_filter_operator(): void {
		$collection_id = $this->create_collection_with_slug( 'Bad op', 'rows-bad-op' );
		$field_id      = $this->create_collection_field( $collection_id, 'Number', 'number' );
		$query         = new RowsFilterQuery();

		$result = $query->compile_filters(
			array(
				array(
					'field'    => "field-{$field_id}",
					'operator' => 'contains',
					'value'    => '10',
				),
			),
			$query->field_schema_for( $collection_id ),
			$collection_id
		);

		$this->assertTrue( is_wp_error( $result ) );
		$this->assertSame( 'cortext_invalid_filter_operator', $result->get_error_code() );
	}

	public function test_empty_and_not_empty_compile_expected_meta_sql(): void {
		$collection_id = $this->create_collection_with_slug( 'Empty', 'rows-empty' );
		$field_id      = $this->create_collection_field( $collection_id, 'Text', 'text' );
		$query         = new RowsFilterQuery();
		$field_schema  = $query->field_schema_for( $collection_id );
		$field_key     = "field-{$field_id}";

		$empty = $query->compile_filters(
			array(
				array(
					'field'    => $field_key,
					'operator' => 'isEmpty',
				),
			),
			$field_schema,
			$collection_id
		);
		$this->assertFalse( is_wp_error( $empty ) );
		$this->assertSame( '', trim( $empty['join'] ) );
		$this->assertStringContainsString( 'NOT EXISTS (SELECT 1', $empty['where'] );
		$this->assertStringContainsString( 'OR EXISTS (SELECT 1', $empty['where'] );
		$this->assertStringContainsString( "meta_value = ''", $empty['where'] );
		$this->assertSame( 2, substr_count( $empty['where'], "meta_key = '{$field_key}'" ) );
		$this->assertSame( 2, substr_count( $empty['where'], 'post_id = ' . $GLOBALS['wpdb']->posts . '.ID' ) );

		$not_empty = $query->compile_filters(
			array(
				array(
					'field'    => $field_key,
					'operator' => 'isNotEmpty',
				),
			),
			$field_schema,
			$collection_id
		);
		$this->assertFalse( is_wp_error( $not_empty ) );
		$this->assertStringContainsString( "meta_value != ''", $not_empty['where'] );
	}

	public function test_or_groups_do_not_join_so_documents_without_meta_can_match(): void {
		$collection_id = $this->create_collection_with_slug( 'Or', 'rows-or-empty' );
		$a             = 'field-' . $this->create_collection_field( $collection_id, 'A', 'text' );
		$b             = 'field-' . $this->create_collection_field( $collection_id, 'B', 'text' );
		$query         = new RowsFilterQuery();
		$field_schema  = $query->field_schema_for( $collection_id );
		$compile       = static fn( string $relation ) => $query->compile_filters(
			array(
				array(
					'relation' => $relation,
					'filters'  => array(
						array(
							'field'    => $a,
							'operator' => 'isEmpty',
						),
						array(
							'field'    => $b,
							'operator' => 'is',
							'value'    => 'x',
						),
					),
				),
			),
			$field_schema,
			$collection_id
		);

		// Under OR a join would drop documents that have no meta at all, or
		// multiply the rows to look at.
		$or = $compile( 'OR' );
		$this->assertSame( '', trim( $or['join'] ) );
		$this->assertStringContainsString( 'EXISTS', $or['where'] );

		// Under AND, B has to match anyway, so the join stays INNER.
		$and = $compile( 'AND' );
		$this->assertStringContainsString( 'INNER JOIN', $and['join'] );
	}

	public function test_title_filter_compiles_against_post_title(): void {
		$collection_id = $this->create_collection_with_slug( 'Title', 'rows-title-filter' );
		$query         = new RowsFilterQuery();

		$result = $query->compile_filters(
			array(
				array(
					'field'    => 'title',
					'operator' => 'startsWith',
					'value'    => 'Alpha',
				),
			),
			$query->field_schema_for( $collection_id ),
			$collection_id
		);

		$this->assertFalse( is_wp_error( $result ) );
		$this->assertStringContainsString( 'post_title LIKE', $result['where'] );
	}

	public function test_title_filter_compiles_inside_or_group(): void {
		$collection_id = $this->create_collection_with_slug( 'Title OR', 'rows-title-or' );
		$field_id      = $this->create_collection_field( $collection_id, 'Text', 'text' );
		$query         = new RowsFilterQuery();

		$result = $query->compile_filters(
			array(
				array(
					'relation' => 'OR',
					'filters'  => array(
						array(
							'field'    => 'title',
							'operator' => 'startsWith',
							'value'    => 'Alpha',
						),
						array(
							'field'    => "field-{$field_id}",
							'operator' => 'is',
							'value'    => 'blue',
						),
					),
				),
			),
			$query->field_schema_for( $collection_id ),
			$collection_id
		);

		$this->assertFalse( is_wp_error( $result ) );
		$this->assertStringContainsString( 'post_title LIKE', $result['where'] );
		$this->assertStringContainsString( ' OR ', $result['where'] );
	}

	public function test_date_filter_values_must_be_parseable(): void {
		$collection_id = $this->create_collection_with_slug( 'Dates', 'rows-date-validation' );
		$field_id      = $this->create_collection_field( $collection_id, 'Due', 'date' );
		$query         = new RowsFilterQuery();

		$result = $query->compile_filters(
			array(
				array(
					'field'    => "field-{$field_id}",
					'operator' => 'before',
					'value'    => 'not a date',
				),
			),
			$query->field_schema_for( $collection_id ),
			$collection_id
		);

		$this->assertTrue( is_wp_error( $result ) );
		$this->assertSame( 'cortext_invalid_filter', $result->get_error_code() );
	}

	public function test_date_between_and_on_compile_to_overlap_on_postmeta(): void {
		$collection_id = $this->create_collection_with_slug( 'Trips', 'rows-date-overlap' );
		$date_id       = $this->create_collection_field( $collection_id, 'When', 'date' );
		$datetime_id   = $this->create_collection_field( $collection_id, 'Slot', 'datetime' );
		$query         = new RowsFilterQuery();
		$schema        = $query->field_schema_for( $collection_id );

		$compile = fn( string $field, string $operator, mixed $value ) => $query->compile_filters(
			array(
				array(
					'field'    => $field,
					'operator' => $operator,
					'value'    => $value,
				),
			),
			$schema,
			$collection_id
		);

		// A range from last week to next week overlaps this week.
		$between = $compile( "field-{$date_id}", 'between', array( '2026-05-24', '2026-05-18' ) );
		$this->assertStringContainsString( "( wp_postmeta.meta_value <= '2026-05-24' OR wp_postmeta.meta_value LIKE '2026-05-24/", $between['where'] );
		$this->assertStringContainsString( "SUBSTR( wp_postmeta.meta_value, INSTR( wp_postmeta.meta_value, '/' ) + 1 ) >= '2026-05-18'", $between['where'] );

		$on = $compile( "field-{$datetime_id}", 'on', '2026-05-20' );
		$this->assertStringContainsString( "<= '2026-05-20T23:59:59+00:00'", $on['where'] );
		$this->assertStringContainsString( ">= '2026-05-20T00:00:00+00:00'", $on['where'] );

		$after = $compile( "field-{$date_id}", 'after', '2026-05-20' );
		$this->assertStringContainsString( "wp_postmeta.meta_value > '2026-05-20' AND wp_postmeta.meta_value NOT LIKE '2026-05-20/", $after['where'] );
	}

	public function test_group_nesting_allows_two_nested_levels_and_rejects_third(): void {
		$collection_id = $this->create_collection_with_slug( 'Groups', 'rows-groups' );
		$field_id      = $this->create_collection_field( $collection_id, 'Text', 'text' );
		$query         = new RowsFilterQuery();
		$field_schema  = $query->field_schema_for( $collection_id );
		$leaf          = array(
			'field'    => "field-{$field_id}",
			'operator' => 'is',
			'value'    => 'alpha',
		);

		$allowed = $query->compile_filters(
			array(
				array(
					'relation' => 'AND',
					'filters'  => array(
						array(
							'relation' => 'OR',
							'filters'  => array(
								array(
									'relation' => 'AND',
									'filters'  => array( $leaf ),
								),
							),
						),
					),
				),
			),
			$field_schema,
			$collection_id
		);
		$this->assertFalse( is_wp_error( $allowed ) );

		$too_deep = $query->compile_filters(
			array(
				array(
					'relation' => 'AND',
					'filters'  => array(
						array(
							'relation' => 'OR',
							'filters'  => array(
								array(
									'relation' => 'AND',
									'filters'  => array(
										array(
											'relation' => 'OR',
											'filters'  => array( $leaf ),
										),
									),
								),
							),
						),
					),
				),
			),
			$field_schema,
			$collection_id
		);
		$this->assertTrue( is_wp_error( $too_deep ) );
		$this->assertSame( 'cortext_filter_depth_exceeded', $too_deep->get_error_code() );
	}

	public function test_search_splits_terms_with_and_semantics_and_includes_text_meta(): void {
		$collection_id = $this->create_collection_with_slug( 'Search', 'rows-search' );
		$field_id      = $this->create_collection_field( $collection_id, 'Notes', 'text' );
		$place_id      = $this->create_collection_field( $collection_id, 'Office', 'place' );
		$query         = new RowsFilterQuery();

		$sql = $query->compile_search( 'alpha beta', $query->field_schema_for( $collection_id ) );

		$this->assertSame( 2, substr_count( $sql, 'post_title LIKE' ) );
		$this->assertStringContainsString( ' AND ', $sql );
		$this->assertStringContainsString( "field-{$field_id}", $sql );
		$this->assertStringContainsString( "field-{$place_id}", $sql );
	}

	public function test_search_uses_the_first_nine_distinct_terms(): void {
		$collection_id = $this->create_collection_with_slug( 'Search cap', 'rows-search-cap' );
		$query         = new RowsFilterQuery();
		$field_schema  = $query->field_schema_for( $collection_id );

		$terms = array();
		for ( $i = 0; $i < 1500; $i++ ) {
			$terms[] = "term{$i}";
		}
		$sql = $query->compile_search( implode( ' ', $terms ), $field_schema );

		$this->assertSame( 9, substr_count( $sql, 'post_title LIKE' ) );
		$this->assertStringContainsString( 'term8', $sql );
		$this->assertStringNotContainsString( 'term9', $sql );
	}

	public function test_search_counts_repeated_terms_once_whatever_their_case(): void {
		$collection_id = $this->create_collection_with_slug( 'Search dedupe', 'rows-search-dedupe' );
		$query         = new RowsFilterQuery();

		$sql = $query->compile_search(
			str_repeat( 'Alpha alpha ALPHA ', 500 ) . 'beta',
			$query->field_schema_for( $collection_id )
		);

		$this->assertSame( 2, substr_count( $sql, 'post_title LIKE' ) );
		$this->assertStringContainsString( 'Alpha', $sql );
		$this->assertStringContainsString( 'beta', $sql );
	}

	public function test_filters_allow_up_to_25_leaves(): void {
		$collection_id = $this->create_collection_with_slug( 'Filter cap', 'rows-filter-cap' );
		$field_id      = $this->create_collection_field( $collection_id, 'Label', 'text' );
		$query         = new RowsFilterQuery();

		$result = $query->compile_filters(
			$this->empty_filters( "field-{$field_id}", 25 ),
			$query->field_schema_for( $collection_id ),
			$collection_id
		);

		$this->assertFalse( is_wp_error( $result ) );
		// Each empty check joins postmeta twice; the query has to stay well
		// under MySQL's 61-table join limit with sort and group joins added.
		$this->assertLessThanOrEqual( 50, substr_count( $result['join'], 'JOIN' ) );
	}

	public function test_filters_reject_more_than_25_leaves(): void {
		$collection_id = $this->create_collection_with_slug( 'Filter over cap', 'rows-filter-over-cap' );
		$field_id      = $this->create_collection_field( $collection_id, 'Label', 'text' );
		$query         = new RowsFilterQuery();
		$field_schema  = $query->field_schema_for( $collection_id );
		$leaves        = $this->empty_filters( "field-{$field_id}", 13 );

		$flat = $query->compile_filters( $this->empty_filters( "field-{$field_id}", 26 ), $field_schema, $collection_id );
		$this->assertTrue( is_wp_error( $flat ) );
		$this->assertSame( 'cortext_too_many_filters', $flat->get_error_code() );
		$this->assertSame( 400, $flat->get_error_data()['status'] );

		$nested = $query->compile_filters(
			array(
				array(
					'relation' => 'OR',
					'filters'  => array(
						array(
							'relation' => 'AND',
							'filters'  => $leaves,
						),
						array(
							'relation' => 'AND',
							'filters'  => $leaves,
						),
					),
				),
			),
			$field_schema,
			$collection_id
		);
		$this->assertTrue( is_wp_error( $nested ) );
		$this->assertSame( 'cortext_too_many_filters', $nested->get_error_code() );
	}

	public function test_empty_filters_compile_without_joins_for_every_type(): void {
		$collection_id = $this->create_collection_with_slug( 'Empty types', 'rows-empty-types' );
		$operators     = array(
			'text'     => 'isEmpty',
			'number'   => 'isEmpty',
			'date'     => 'isEmpty',
			'checkbox' => 'isUnchecked',
		);
		$filters       = array();
		for ( $i = 0; $i < 25; $i++ ) {
			$type      = array_keys( $operators )[ $i % 4 ];
			$field_id  = $this->create_collection_field( $collection_id, "{$type} {$i}", $type );
			$filters[] = array(
				'field'    => "field-{$field_id}",
				'operator' => $operators[ $type ],
			);
		}
		$query = new RowsFilterQuery();

		$compiled = $query->compile_filters( $filters, $query->field_schema_for( $collection_id ), $collection_id );

		$this->assertFalse( is_wp_error( $compiled ) );
		$this->assertSame( '', trim( $compiled['join'] ) );
		$this->assertSame( 25, substr_count( $compiled['where'], 'NOT EXISTS (SELECT 1' ) );
	}

	private function empty_filters( string $field_key, int $count ): array {
		return array_fill(
			0,
			$count,
			array(
				'field'    => $field_key,
				'operator' => 'isEmpty',
			)
		);
	}

	public function test_filter_join_clauses_group_by_post_id_to_avoid_duplicate_rows(): void {
		global $wpdb;

		$query = new RowsFilterQuery();

		$clauses = $query->apply_filter_join_clauses(
			array(
				'join'    => ' INNER JOIN existing_table ON 1 = 1',
				'groupby' => '',
			),
			' INNER JOIN wp_postmeta AS mt1 ON mt1.post_id = wp_posts.ID'
		);

		$this->assertStringContainsString( 'existing_table', $clauses['join'] );
		$this->assertStringContainsString( 'wp_postmeta AS mt1', $clauses['join'] );
		$this->assertSame( "{$wpdb->posts}.ID", $clauses['groupby'] );
	}

	public function test_filter_join_clauses_preserve_existing_group_by(): void {
		global $wpdb;

		$query = new RowsFilterQuery();

		$clauses = $query->apply_filter_join_clauses(
			array(
				'join'    => '',
				'groupby' => 'custom_column',
			),
			' INNER JOIN wp_postmeta AS mt1 ON mt1.post_id = wp_posts.ID'
		);

		$this->assertSame( "custom_column, {$wpdb->posts}.ID", $clauses['groupby'] );

		$unchanged = $query->apply_filter_join_clauses(
			$clauses,
			' INNER JOIN wp_postmeta AS mt2 ON mt2.post_id = wp_posts.ID'
		);
		$this->assertSame( "custom_column, {$wpdb->posts}.ID", $unchanged['groupby'] );
	}

	public function test_rejects_rollup_sort(): void {
		$collection_id = $this->create_collection_with_slug( 'Rollup sort', 'rows-roll-sort' );
		$field_id      = $this->create_collection_field( $collection_id, 'Rollup', 'rollup' );
		$query         = new RowsFilterQuery();

		$result = $query->validate_sort(
			array(
				'field'     => "field-{$field_id}",
				'direction' => 'asc',
			),
			$query->field_schema_for( $collection_id ),
			$collection_id
		);

		$this->assertTrue( is_wp_error( $result ) );
		$this->assertSame( 'cortext_invalid_sort_field', $result->get_error_code() );
	}

	public function test_search_order_is_a_no_op_when_search_is_empty(): void {
		$query   = new RowsFilterQuery();
		$clauses = array( 'orderby' => 'wp_posts.post_date ASC' );

		$this->assertSame(
			$clauses,
			$query->apply_search_order_clauses( $clauses, null, '' )
		);
		$this->assertSame(
			$clauses,
			$query->apply_search_order_clauses( $clauses, null, '   ' )
		);
	}

	public function test_status_sort_follows_option_order(): void {
		global $wpdb;
		$collection_id = $this->create_collection_with_slug( 'Option order', 'rows-option-order' );
		$field_id      = $this->create_select_with_options( $collection_id );
		update_post_meta( $field_id, 'status_groups', '1' );

		$this->assertStringContainsString(
			"CASE WHEN cortext_sort_meta.meta_value = 'zeta' THEN 0 WHEN cortext_sort_meta.meta_value = 'alpha' THEN 1 ELSE 2 END DESC, cortext_sort_meta.meta_value DESC, {$wpdb->posts}.ID ASC",
			$this->sort_desc_orderby( $collection_id, $field_id )
		);
	}

	public function test_status_rank_cuts_long_values_by_characters_like_the_index(): void {
		$collection_id = $this->create_collection_with_slug( 'Long values', 'rows-long-values' );
		$field_id      = $this->create_collection_field( $collection_id, 'Stage', 'select' );
		$long          = str_repeat( 'é', 150 );
		update_post_meta(
			$field_id,
			'options',
			wp_slash(
				(string) wp_json_encode(
					array(
						array(
							'value' => $long,
							'label' => 'Long',
						),
					),
					JSON_UNESCAPED_UNICODE
				)
			)
		);

		$this->assertStringContainsString( "'" . str_repeat( 'é', 100 ) . "'", OptionOrder::rank_sql( 'v', $field_id, 100 ) );
	}

	public function test_plain_select_sort_follows_option_order(): void {
		global $wpdb;
		$collection_id = $this->create_collection_with_slug( 'Plain order', 'rows-plain-order' );
		$field_id      = $this->create_select_with_options( $collection_id );

		$this->assertStringEndsWith(
			"CASE WHEN cortext_sort_meta.meta_value = 'zeta' THEN 0 WHEN cortext_sort_meta.meta_value = 'alpha' THEN 1 ELSE 2 END DESC, cortext_sort_meta.meta_value DESC, {$wpdb->posts}.ID ASC",
			$this->sort_desc_orderby( $collection_id, $field_id )
		);
	}

	public function test_select_without_options_sorts_by_stored_value(): void {
		global $wpdb;
		$collection_id = $this->create_collection_with_slug( 'No options', 'rows-no-options' );
		$field_id      = $this->create_collection_field( $collection_id, 'Phase', 'select' );

		$this->assertSame( null, OptionOrder::rank_sql( 'v', $field_id ) );
		$this->assertStringEndsWith(
			"END ASC, cortext_sort_meta.meta_value DESC, {$wpdb->posts}.ID ASC",
			$this->sort_desc_orderby( $collection_id, $field_id )
		);
	}

	public function test_group_orders_by_option_order_before_the_sort(): void {
		global $wpdb;
		$collection_id = $this->create_collection_with_slug( 'Grouped', 'rows-grouped' );
		$select_id     = $this->create_select_with_options( $collection_id );
		$date_id       = $this->create_collection_field( $collection_id, 'Due', 'date' );
		$query         = new RowsFilterQuery();
		$schema        = $query->field_schema_for( $collection_id );

		$clauses = $query->apply_sort_clauses(
			array(
				'join'    => '',
				'orderby' => '',
			),
			array(
				'field'     => "field-{$date_id}",
				'direction' => 'asc',
			),
			$schema
		);
		$clauses = $query->apply_group_clauses(
			$clauses,
			array(
				'field'     => "field-{$select_id}",
				'direction' => 'asc',
			),
			$schema
		);

		$this->assertStringContainsString( 'AS cortext_sort_meta', $clauses['join'] );
		$this->assertStringContainsString( 'AS cortext_group_meta', $clauses['join'] );
		$this->assertStringStartsWith(
			"CASE WHEN cortext_group_meta.meta_id IS NULL OR cortext_group_meta.meta_value = '' THEN 1 ELSE 0 END ASC, CASE WHEN cortext_group_meta.meta_value = 'zeta' THEN 0 WHEN cortext_group_meta.meta_value = 'alpha' THEN 1 ELSE 2 END ASC, cortext_group_meta.meta_value ASC, ",
			$clauses['orderby']
		);
		$this->assertStringEndsWith(
			"cortext_sort_meta.meta_value ASC, {$wpdb->posts}.ID ASC",
			$clauses['orderby']
		);
	}

	public function test_group_keeps_manual_order_as_the_tie_break(): void {
		$query = new RowsFilterQuery();

		$clauses = $query->apply_group_clauses(
			array(
				'join'    => '',
				'orderby' => 'cortext_order.term_order ASC, wp_posts.ID ASC',
			),
			array(
				'field'     => 'title',
				'direction' => 'desc',
			),
			array()
		);

		$this->assertSame( 'wp_posts.post_title DESC, cortext_order.term_order ASC, wp_posts.ID ASC', $clauses['orderby'] );
	}

	public function test_group_without_other_order_ties_on_id(): void {
		$query = new RowsFilterQuery();

		$clauses = $query->apply_group_clauses(
			array(
				'join'    => '',
				'orderby' => '',
			),
			array( 'field' => 'created_at' ),
			array()
		);

		$this->assertSame( 'wp_posts.post_date ASC, wp_posts.ID ASC', $clauses['orderby'] );
	}

	public function test_group_is_a_no_op_without_a_field(): void {
		$query   = new RowsFilterQuery();
		$clauses = array( 'orderby' => 'wp_posts.ID ASC' );

		$this->assertSame( $clauses, $query->apply_group_clauses( $clauses, null, array() ) );
	}

	public function test_status_group_filter_adds_the_options_in_that_group(): void {
		$collection_id = $this->create_collection_with_slug( 'Status groups', 'rows-status-groups' );
		$field_id      = $this->create_status_field( $collection_id );
		$query         = new RowsFilterQuery();
		$key           = "field-{$field_id}";

		$expanded = $query->resolve_filters(
			array(
				array(
					'field'    => $key,
					'operator' => 'isNone',
					'value'    => array( 'group:done', 'blocked' ),
				),
				array(
					'relation' => 'OR',
					'filters'  => array(
						array(
							'field'    => $key,
							'operator' => 'isAny',
							'value'    => 'group:todo',
						),
					),
				),
			),
			$query->field_schema_for( $collection_id )
		);

		$this->assertSame( array( 'group:done', 'blocked', 'shipped', 'cancelled' ), $expanded[0]['value'] );
		$this->assertSame( array( 'group:todo', 'backlog' ), $expanded[1]['filters'][0]['value'] );
	}

	public function test_status_group_filter_follows_options_that_move(): void {
		$collection_id = $this->create_collection_with_slug( 'Moving options', 'rows-status-moves' );
		$field_id      = $this->create_status_field( $collection_id );
		$query         = new RowsFilterQuery();
		$filters       = array(
			array(
				'field'    => "field-{$field_id}",
				'operator' => 'isAny',
				'value'    => array( 'group:done' ),
			),
		);

		$options             = json_decode( (string) get_post_meta( $field_id, 'options', true ), true );
		$options[1]['group'] = 'done';
		update_post_meta( $field_id, 'options', (string) wp_json_encode( $options ) );

		$expanded = $query->resolve_filters( $filters, $query->field_schema_for( $collection_id ) );
		$this->assertContains( 'blocked', $expanded[0]['value'] );
	}

	public function test_empty_status_group_keeps_the_group_value_in_the_compiled_filter(): void {
		$collection_id = $this->create_collection_with_slug( 'Empty group', 'rows-status-empty' );
		$field_id      = $this->create_status_field( $collection_id );
		$options       = json_decode( (string) get_post_meta( $field_id, 'options', true ), true );
		update_post_meta(
			$field_id,
			'options',
			(string) wp_json_encode( array_values( array_filter( $options, static fn( $option ) => 'in_progress' !== $option['group'] ) ) )
		);
		$query        = new RowsFilterQuery();
		$field_schema = $query->field_schema_for( $collection_id );
		$filters      = $query->resolve_filters(
			array(
				array(
					'field'    => "field-{$field_id}",
					'operator' => 'isAny',
					'value'    => array( 'group:in_progress' ),
				),
			),
			$field_schema
		);

		$sql = $query->compile_filters( $filters, $field_schema, $collection_id );

		$this->assertSame( array( 'group:in_progress' ), $filters[0]['value'] );
		$this->assertIsArray( $sql );
		$this->assertStringContainsString( "'group:in_progress'", $sql['where'] );
	}

	public function test_plain_select_keeps_group_values_as_they_are(): void {
		$collection_id = $this->create_collection_with_slug( 'Plain group', 'rows-plain-group' );
		$field_id      = $this->create_status_field( $collection_id );
		delete_post_meta( $field_id, 'status_groups' );
		$query   = new RowsFilterQuery();
		$filters = array(
			array(
				'field'    => "field-{$field_id}",
				'operator' => 'isAny',
				'value'    => array( 'group:done' ),
			),
		);

		$this->assertSame( $filters, $query->resolve_filters( $filters, $query->field_schema_for( $collection_id ) ) );
	}

	private function create_status_field( int $collection_id ): int {
		$field_id = $this->create_collection_field( $collection_id, 'Status', 'select' );
		update_post_meta( $field_id, 'status_groups', '1' );
		$options = array();
		foreach (
			array(
				'backlog'   => 'todo',
				'blocked'   => 'in_progress',
				'shipped'   => 'done',
				'cancelled' => 'done',
			) as $value => $group
		) {
			$options[] = array(
				'value' => $value,
				'label' => ucfirst( $value ),
				'group' => $group,
			);
		}
		update_post_meta( $field_id, 'options', (string) wp_json_encode( $options ) );
		return $field_id;
	}

	public function test_person_sort_uses_each_rows_first_name_once(): void {
		global $wpdb;
		$collection_id = $this->create_collection_with_slug( 'Person order', 'rows-person-order' );
		$field_id      = $this->create_collection_field( $collection_id, 'Owner', 'person' );

		$orderby = $this->sort_desc_orderby( $collection_id, $field_id );

		$this->assertStringContainsString( 'MIN(cortext_sort_user.display_name)', $orderby );
		$this->assertStringContainsString( "meta_key = 'field-{$field_id}'", $orderby );
		$this->assertStringContainsString( 'IS NULL THEN 1 ELSE 0 END ASC', $orderby );
		$this->assertStringEndsWith( "DESC, {$wpdb->posts}.ID ASC", $orderby );
	}

	private function create_select_with_options( int $collection_id ): int {
		$field_id = $this->create_collection_field( $collection_id, 'Stage', 'select' );
		update_post_meta(
			$field_id,
			'options',
			(string) wp_json_encode(
				array(
					array(
						'value' => 'zeta',
						'label' => 'Zeta',
					),
					array(
						'value' => 'alpha',
						'label' => 'Alpha',
					),
				)
			)
		);
		return $field_id;
	}

	private function sort_desc_orderby( int $collection_id, int $field_id ): string {
		$query = new RowsFilterQuery();
		return $query->apply_sort_clauses(
			array(
				'join'    => '',
				'orderby' => '',
			),
			array(
				'field'     => "field-{$field_id}",
				'direction' => 'desc',
			),
			$query->field_schema_for( $collection_id )
		)['orderby'];
	}

	public function test_search_order_is_a_no_op_when_explicit_sort_is_present(): void {
		$query   = new RowsFilterQuery();
		$clauses = array( 'orderby' => 'wp_posts.post_date ASC' );
		$sort    = array(
			'field'     => 'title',
			'direction' => 'asc',
		);

		$this->assertSame(
			$clauses,
			$query->apply_search_order_clauses( $clauses, $sort, 'alpha' )
		);
	}

	public function test_search_order_prepends_exact_title_match_when_search_non_empty(): void {
		$query   = new RowsFilterQuery();
		$clauses = array(
			'join'    => '',
			'orderby' => 'wp_posts.post_date ASC',
		);

		$result = $query->apply_search_order_clauses( $clauses, null, '  Alpha  ' );

		$this->assertStringContainsString( 'CASE WHEN LOWER(', $result['orderby'] );
		$this->assertStringContainsString( ".post_title) = LOWER('Alpha')", $result['orderby'] );
		// Without a collection term scope, the tie-break falls back to ID order
		// and no manual-order join is added.
		$this->assertStringContainsString( '.ID ASC', $result['orderby'] );
		$this->assertStringNotContainsString( 'cortext_order', $result['orderby'] );
		$this->assertStringNotContainsString( 'cortext_order', (string) $result['join'] );
	}

	public function test_search_order_ties_on_manual_position_when_scoped(): void {
		$query   = new RowsFilterQuery();
		$clauses = array(
			'join'    => '',
			'orderby' => 'wp_posts.post_date ASC',
		);

		$result = $query->apply_search_order_clauses( $clauses, null, 'Alpha', 42 );

		$this->assertStringContainsString( 'cortext_order.term_order ASC', $result['orderby'] );
		$this->assertStringContainsString( 'cortext_order', (string) $result['join'] );
		$this->assertStringContainsString( 'term_taxonomy_id', (string) $result['join'] );
	}

	public function test_manual_order_clause_orders_by_term_order_when_scoped(): void {
		$query  = new RowsFilterQuery();
		$result = $query->apply_manual_order_clauses(
			array(
				'join'    => '',
				'orderby' => 'wp_posts.post_date ASC',
			),
			array(
				'field'     => 'manual',
				'direction' => 'asc',
			),
			42
		);

		$this->assertStringContainsString( 'cortext_order.term_order ASC', $result['orderby'] );
		$this->assertStringContainsString( 'cortext_order', (string) $result['join'] );
	}

	public function test_manual_order_clause_is_a_no_op_for_field_sorts(): void {
		$query   = new RowsFilterQuery();
		$clauses = array(
			'join'    => '',
			'orderby' => 'wp_posts.post_date ASC',
		);

		$this->assertSame(
			$clauses,
			$query->apply_manual_order_clauses( $clauses, array( 'field' => 'field-7' ), 42 )
		);
	}

	public function test_manual_order_clause_is_a_no_op_without_scope(): void {
		$query   = new RowsFilterQuery();
		$clauses = array(
			'join'    => '',
			'orderby' => 'wp_posts.post_date ASC',
		);

		$this->assertSame(
			$clauses,
			$query->apply_manual_order_clauses( $clauses, null, null )
		);
	}

	public function test_built_in_dates_filter_on_post_columns(): void {
		$collection_id = $this->create_collection_with_slug( 'Built-in dates', 'rows-built-in-dates' );
		$query         = new RowsFilterQuery();

		$result = $query->compile_filters(
			array(
				array(
					'field'    => 'created_at',
					'operator' => 'before',
					'value'    => '2026-11-20T10:00:00Z',
				),
				array(
					'field'    => 'modified_at',
					'operator' => 'on',
					'value'    => '2026-11-21',
				),
			),
			$query->field_schema_for( $collection_id ),
			$collection_id
		);

		$this->assertFalse( is_wp_error( $result ) );
		$this->assertStringContainsString( "post_date_gmt < '2026-11-20 10:00:00'", $result['where'] );
		$this->assertStringContainsString( "post_modified_gmt >= '2026-11-21 00:00:00'", $result['where'] );
		$this->assertStringContainsString( "post_modified_gmt < '2026-11-22 00:00:00'", $result['where'] );
	}

	public function test_built_in_people_filter_by_user_id(): void {
		$collection_id = $this->create_collection_with_slug( 'Built-in people', 'rows-built-in-people' );
		$query         = new RowsFilterQuery();

		$result = $query->compile_filters(
			array(
				array(
					'field'    => 'created_by',
					'operator' => 'is',
					'value'    => '7',
				),
				array(
					'field'    => 'modified_by',
					'operator' => 'isNone',
					'value'    => array( 3, 5 ),
				),
			),
			$query->field_schema_for( $collection_id ),
			$collection_id
		);

		$this->assertFalse( is_wp_error( $result ) );
		$this->assertStringContainsString( 'post_author = 7', $result['where'] );
		$this->assertStringContainsString( "meta_key = '_modified_by'", $result['where'] );
		$this->assertStringContainsString( 'NOT IN (3, 5)', $result['where'] );
	}

	public function test_built_in_people_filter_rejects_names(): void {
		$collection_id = $this->create_collection_with_slug( 'Built-in names', 'rows-built-in-names' );
		$query         = new RowsFilterQuery();

		$result = $query->compile_filters(
			array(
				array(
					'field'    => 'created_by',
					'operator' => 'is',
					'value'    => 'Ada',
				),
			),
			$query->field_schema_for( $collection_id ),
			$collection_id
		);

		$this->assertTrue( is_wp_error( $result ) );
		$this->assertSame( 'cortext_invalid_filter', $result->get_error_code() );
	}

	public function test_built_in_people_sort_by_display_name(): void {
		$collection_id = $this->create_collection_with_slug( 'Built-in sort', 'rows-built-in-sort' );
		$query         = new RowsFilterQuery();
		$schema        = $query->field_schema_for( $collection_id );
		$sort          = array(
			'field'     => 'modified_by',
			'direction' => 'desc',
		);

		$this->assertTrue( $query->validate_sort( $sort, $schema, $collection_id ) );

		$clauses = $query->apply_sort_clauses(
			array(
				'join'    => '',
				'orderby' => '',
			),
			$sort,
			$schema
		);

		$this->assertStringContainsString( 'display_name FROM', $clauses['orderby'] );
		$this->assertStringContainsString( ') DESC', $clauses['orderby'] );
	}

	public function test_relation_sorts_by_its_first_visible_chip_title(): void {
		global $wpdb;

		$collection_id = $this->create_collection_with_slug( 'Relation sort', 'rows-relation-sort' );
		$field_key     = 'field-' . $this->create_collection_field( $collection_id, 'Related', 'relation' );
		$query         = new RowsFilterQuery();
		$schema        = $query->field_schema_for( $collection_id );
		$sort          = array(
			'field'     => $field_key,
			'direction' => 'desc',
		);

		$this->assertTrue( $query->validate_sort( $sort, $schema, $collection_id ) );

		$clauses = $query->apply_sort_clauses(
			array(
				'join'    => '',
				'orderby' => '',
			),
			$sort,
			$schema
		);

		$this->assertSame( '', $clauses['join'] );
		$this->assertStringStartsWith( 'CASE WHEN (SELECT LOWER( COALESCE( NULLIF( cortext_rel_target.post_title, \'\' ), CONCAT( \'#\', cortext_rel_target.ID ) ) )', $clauses['orderby'] );
		$this->assertStringContainsString( "cortext_rel_meta.meta_key = '{$field_key}'", $clauses['orderby'] );
		$this->assertStringContainsString( "cortext_rel_target.post_status NOT IN ('trash') ORDER BY cortext_rel_meta.meta_id ASC LIMIT 1) IS NULL THEN 1 ELSE 0 END ASC", $clauses['orderby'] );
		$this->assertStringEndsWith( "LIMIT 1) DESC, {$wpdb->posts}.ID ASC", $clauses['orderby'] );

		// Visitors don't see these rows, so those don't set the order.
		$public = ( new RowsFilterQuery( true ) )->apply_sort_clauses(
			array(
				'join'    => '',
				'orderby' => '',
			),
			$sort,
			$schema
		);
		$this->assertStringContainsString( "cortext_rel_target.post_status NOT IN ('trash', 'draft', 'pending', 'future', 'crtxt_archived')", $public['orderby'] );
	}

	private function create_collection_with_slug( string $title, string $slug ): int {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'post_name'   => $slug,
			)
		);
		return $collection_id;
	}

	private function create_collection_field( int $collection_id, string $title, string $type ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'meta_input'  => array( 'type' => $type ),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );

		return $field_id;
	}

	private function value_for_operator( string $type, string $operator ): mixed {
		if ( in_array( $operator, array( 'isEmpty', 'isNotEmpty', 'isChecked', 'isUnchecked' ), true ) ) {
			return null;
		}
		if ( 'between' === $operator ) {
			if ( 'number' === $type ) {
				return array( 2, 10 );
			}
			return 'datetime' === $type
				? array( '2026-05-01T00:00:00+00:00', '2026-05-31T23:59:59+00:00' )
				: array( '2026-05-01', '2026-05-31' );
		}
		if ( in_array( $operator, array( 'isAny', 'isNone' ), true ) ) {
			return array( 'alpha', 'beta' );
		}
		if ( 'number' === $type ) {
			return 10;
		}
		if ( 'datetime' === $type ) {
			return '2026-05-11T12:30:00+00:00';
		}
		if ( 'date' === $type ) {
			return '2026-05-11';
		}
		return 'alpha';
	}
}
