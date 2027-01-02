<?php
/**
 * WP_Meta_Query extension for collection row filters.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use WP_Meta_Query;

final class RowsMetaQuery extends WP_Meta_Query {

	public const TITLE_KEY = '__cortext_title';

	/** Clause whose `value` is a prepared WHERE predicate on the posts table. */
	public const SQL_KEY = '__cortext_sql';

	/**
	 * Matches rows with no value for the key, or an empty one.
	 */
	public const IS_EMPTY = 'IS_EMPTY';

	private const STARTS_WITH   = 'STARTS_WITH';
	private const ENDS_WITH     = 'ENDS_WITH';
	private const NOT_EQUALS    = 'NOT_EQUALS';
	private const NOT_CONTAINS  = 'NOT_CONTAINS';
	private const NONE_IN       = 'NONE_IN';
	private const OVERLAPS      = 'OVERLAPS';
	private const STARTS_AFTER  = 'STARTS_AFTER';
	private const STARTS_BEFORE = 'STARTS_BEFORE';

	/**
	 * Whether the query has an OR. Joins on the post ID alone would then give
	 * every document a row per combination of its meta, so each condition
	 * reads its meta in a subquery instead.
	 *
	 * @var bool
	 */
	private bool $has_or = false;

	/**
	 * SQL for the whole query.
	 *
	 * @return array{join:string,where:string}
	 */
	protected function get_sql_clauses() {
		$this->has_or = self::has_or( $this->queries );
		return parent::get_sql_clauses();
	}

	/**
	 * A condition in its own subquery can't read a join another one made.
	 *
	 * @param array $clause       Query clause.
	 * @param array $parent_query Parent query of the clause.
	 * @return string|false
	 */
	protected function find_compatible_table_alias( $clause, $parent_query ) {
		return $this->has_or ? false : parent::find_compatible_table_alias( $clause, $parent_query );
	}

	private static function has_or( array $query ): bool {
		$children = array_filter( $query, 'is_array' );
		// Core names the relation of a single clause OR; it joins nothing.
		if ( count( $children ) > 1 && 'OR' === strtoupper( (string) ( $query['relation'] ?? '' ) ) ) {
			return true;
		}
		foreach ( $children as $child ) {
			if ( self::has_or( $child ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Whether a row's meta values match a compiled property clause, the way
	 * the clause's SQL would: text without case, numbers by value, a
	 * negative compare when no value matches its positive one.
	 *
	 * @param array    $clause Clause, or a group with `relation`, from RowsFilterQuery.
	 * @param string[] $values The row's values for the clause's key.
	 */
	public static function clause_matches( array $clause, array $values ): bool {
		if ( isset( $clause['relation'] ) ) {
			$children = array_filter( $clause, 'is_array' );
			$matches  = array_map( static fn( array $child ): bool => self::clause_matches( $child, $values ), $children );
			return 'OR' === strtoupper( (string) $clause['relation'] )
				? in_array( true, $matches, true )
				: ! in_array( false, $matches, true );
		}

		$compare = strtoupper( (string) ( $clause['compare'] ?? '=' ) );
		if ( 'NOT EXISTS' === $compare ) {
			return array() === $values;
		}
		if ( self::IS_EMPTY === $compare ) {
			return array() === $values || in_array( '', array_map( 'strval', $values ), true );
		}
		$positive = array(
			self::NOT_EQUALS   => '=',
			self::NOT_CONTAINS => 'LIKE',
			self::NONE_IN      => 'IN',
		);
		if ( isset( $positive[ $compare ] ) ) {
			return ! self::clause_matches( array( 'compare' => $positive[ $compare ] ) + $clause, $values );
		}

		$as_number = self::is_number( $clause );
		$target    = $clause['value'] ?? '';
		foreach ( $values as $value ) {
			$is_day = isset( $clause['days'] ) && 1 === preg_match( '#^\d{4}-\d{2}-\d{2}(/\d{4}-\d{2}-\d{2})?$#', (string) $value );
			if ( self::value_matches( $compare, (string) $value, $is_day ? $clause['days'] : $target, $as_number ) ) {
				return true;
			}
		}
		return false;
	}

	private static function value_matches( string $compare, string $value, mixed $target, bool $as_number ): bool {
		$range = is_array( $target ) ? array_values( $target ) : array();
		if ( $as_number ) {
			$number = (float) $value;
			return '' !== $value && match ( $compare ) {
				'=' => $number === (float) $target,
				'!=' => $number !== (float) $target,
				'>' => $number > (float) $target,
				'>=' => $number >= (float) $target,
				'<=' => $number <= (float) $target,
				'<' => $number < (float) $target,
				'BETWEEN' => $number >= (float) ( $range[0] ?? 0 ) && $number <= (float) ( $range[1] ?? 0 ),
				default => false,
			};
		}

		$text   = mb_strtolower( $value );
		$needle = is_array( $target ) ? '' : mb_strtolower( (string) $target );
		$start  = explode( '/', $value )[0];
		$end    = str_contains( $value, '/' ) ? substr( $value, strrpos( $value, '/' ) + 1 ) : $value;
		return match ( $compare ) {
			'=' => $text === $needle,
			'!=' => $text !== $needle,
			'>' => $text > $needle,
			'<' => $text < $needle,
			'LIKE' => str_contains( $text, $needle ),
			self::STARTS_WITH => str_starts_with( $text, $needle ),
			self::ENDS_WITH => str_ends_with( $text, $needle ),
			'IN' => in_array( $text, array_map( static fn( $item ): string => mb_strtolower( (string) $item ), $range ), true ),
			self::OVERLAPS => $start <= (string) ( $range[1] ?? '' ) && $end >= (string) ( $range[0] ?? '' ),
			self::STARTS_AFTER => $start > (string) $target,
			self::STARTS_BEFORE => '' !== $value && $value < (string) $target,
			default => false,
		};
	}

	/**
	 * Generates SQL for one first-order clause.
	 *
	 * @param array  $clause       Query clause passed by reference.
	 * @param array  $parent_query Parent query array.
	 * @param string $clause_key   Optional clause key.
	 * @return array{join:string[],where:string[]}
	 */
	public function get_sql_for_clause( &$clause, $parent_query, $clause_key = '' ) {
		$sql = $this->joined_sql_for_clause( $clause, $parent_query, $clause_key );
		if ( ! $this->has_or || count( $sql['join'] ) === 0 ) {
			return $sql;
		}

		$alias = (string) end( $this->table_aliases );
		$from  = $alias === $this->meta_table ? $alias : "{$this->meta_table} AS {$alias}";
		$where = implode( ' AND ', $sql['where'] );
		return array(
			'join'  => array(),
			'where' => array( "EXISTS (SELECT 1 FROM {$from} WHERE {$alias}.{$this->meta_id_column} = {$this->primary_table}.{$this->primary_id_column} AND {$where})" ),
		);
	}

	/**
	 * SQL for one first-order clause that joins the meta it reads.
	 *
	 * @param array      $clause       Query clause passed by reference.
	 * @param array      $parent_query Parent query array.
	 * @param string|int $clause_key Clause key.
	 * @return array{join:string[],where:string[]}
	 */
	private function joined_sql_for_clause( array &$clause, array $parent_query, string|int $clause_key ): array {
		$compare = strtoupper( trim( (string) ( $clause['compare'] ?? ( isset( $clause['value'] ) && is_array( $clause['value'] ) ? 'IN' : '=' ) ) ) );
		$key     = (string) ( $clause['key'] ?? '' );

		if ( self::TITLE_KEY === $key ) {
			return $this->title_clause_sql( $clause, $compare );
		}

		if ( self::SQL_KEY === $key ) {
			return array(
				'join'  => array(),
				'where' => array( (string) $clause['value'] ),
			);
		}

		if ( in_array( $compare, array( self::STARTS_WITH, self::ENDS_WITH ), true ) ) {
			return $this->positive_like_meta_clause_sql( $clause, $compare );
		}

		if ( self::OVERLAPS === $compare ) {
			return $this->overlaps_meta_clause_sql( $clause );
		}

		if ( self::STARTS_AFTER === $compare ) {
			return $this->starts_after_meta_clause_sql( $clause );
		}

		if ( self::STARTS_BEFORE === $compare ) {
			return $this->starts_before_meta_clause_sql( $clause );
		}

		if ( self::IS_EMPTY === $compare ) {
			return $this->empty_meta_clause_sql( $clause );
		}

		if ( in_array( $compare, array( self::NOT_EQUALS, self::NOT_CONTAINS, self::NONE_IN ), true ) ) {
			return $this->negative_meta_clause_sql( $clause, $compare );
		}

		$sql = parent::get_sql_for_clause( $clause, $parent_query, $clause_key );
		if ( self::is_number( $clause ) ) {
			// A cleared number would count as zero.
			$sql['where'][] = "{$clause['alias']}.meta_value <> ''";
		}
		return $sql;
	}

	private static function is_number( array $clause ): bool {
		return str_starts_with( strtoupper( (string) ( $clause['type'] ?? '' ) ), 'DECIMAL' );
	}

	/**
	 * Builds a post-title SQL clause.
	 *
	 * @param array  $clause Filter clause.
	 * @param string $compare Uppercase compare operator.
	 * @return array{join:string[],where:string[]}
	 */
	private function title_clause_sql( array $clause, string $compare ): array {
		global $wpdb;

		$value  = (string) ( $clause['value'] ?? '' );
		$column = "{$this->primary_table}.post_title";

		if ( '=' === $compare || '!=' === $compare ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			$where = $wpdb->prepare( "{$column} {$compare} %s", $value );
			return array(
				'join'  => array(),
				'where' => array( $where ),
			);
		}

		$like = match ( $compare ) {
			self::STARTS_WITH => $wpdb->esc_like( $value ) . '%',
			self::ENDS_WITH => '%' . $wpdb->esc_like( $value ),
			default => '%' . $wpdb->esc_like( $value ) . '%',
		};
		$operator = self::NOT_CONTAINS === $compare ? 'NOT LIKE' : 'LIKE';

		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$where = $wpdb->prepare( "{$column} {$operator} %s", $like );
		return array(
			'join'  => array(),
			'where' => array( $where ),
		);
	}

	/**
	 * Builds a one-sided meta LIKE SQL clause.
	 *
	 * @param array  $clause Filter clause.
	 * @param string $compare Uppercase compare operator.
	 * @return array{join:string[],where:string[]}
	 */
	private function positive_like_meta_clause_sql( array $clause, string $compare ): array {
		global $wpdb;

		$key   = (string) ( $clause['key'] ?? '' );
		$value = (string) ( $clause['value'] ?? '' );
		$alias = $this->next_table_alias();
		$like  = self::STARTS_WITH === $compare
			? $wpdb->esc_like( $value ) . '%'
			: '%' . $wpdb->esc_like( $value );

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$where = $wpdb->prepare(
			"( {$alias}.meta_key = %s AND {$alias}.meta_value LIKE %s )",
			$key,
			$like
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		return array(
			'join'  => array( $this->inner_join_for_alias( $alias ) ),
			'where' => array( $where ),
		);
	}

	/**
	 * Builds an "is empty" SQL clause: no row for the key, or a row with an
	 * empty value. Subqueries instead of a join on the post id alone, so
	 * several filters don't multiply each document's meta rows.
	 *
	 * @param array $clause Filter clause.
	 * @return array{join:string[],where:string[]}
	 */
	private function empty_meta_clause_sql( array $clause ): array {
		global $wpdb;

		$key   = (string) ( $clause['key'] ?? '' );
		$alias = $this->negative_subquery_alias();
		$match = "FROM {$this->meta_table} AS {$alias} WHERE {$alias}.{$this->meta_id_column} = {$this->primary_table}.{$this->primary_id_column} AND {$alias}.meta_key = %s";
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare
		$where = $wpdb->prepare(
			"( NOT EXISTS (SELECT 1 {$match}) OR EXISTS (SELECT 1 {$match} AND {$alias}.meta_value = '') )",
			$key,
			$key
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare

		return array(
			'join'  => array(),
			'where' => array( $where ),
		);
	}

	/**
	 * Builds a negative value SQL clause using NOT EXISTS.
	 *
	 * @param array  $clause Filter clause.
	 * @param string $compare Uppercase compare operator.
	 * @return array{join:string[],where:string[]}
	 */
	private function negative_meta_clause_sql( array $clause, string $compare ): array {
		global $wpdb;

		$key = (string) ( $clause['key'] ?? '' );
		if ( self::NONE_IN === $compare ) {
			$values = is_array( $clause['value'] ?? null ) ? array_values( $clause['value'] ) : array();
			$values = array_map( 'strval', $values );
			if ( count( $values ) === 0 ) {
				return array(
					'join'  => array(),
					'where' => array(),
				);
			}

			$placeholders = implode( ', ', array_fill( 0, count( $values ), '%s' ) );
			$alias        = $this->negative_subquery_alias();
			// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare
			$where = $wpdb->prepare(
				"NOT EXISTS (SELECT 1 FROM {$this->meta_table} AS {$alias} WHERE {$alias}.{$this->meta_id_column} = {$this->primary_table}.{$this->primary_id_column} AND {$alias}.meta_key = %s AND {$alias}.meta_value IN ({$placeholders}))",
				array_merge( array( $key ), $values )
			);
			// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare

			return array(
				'join'  => array(),
				'where' => array( $where ),
			);
		}

		$value      = (string) ( $clause['value'] ?? '' );
		$operator   = self::NOT_CONTAINS === $compare ? 'LIKE' : '=';
		$sql_value  = self::NOT_CONTAINS === $compare ? '%' . $wpdb->esc_like( $value ) . '%' : $value;
		$alias      = $this->negative_subquery_alias();
		$comparison = self::is_number( $clause )
			? "{$alias}.meta_value <> '' AND CAST({$alias}.meta_value AS DECIMAL(20,6)) = %f"
			: "{$alias}.meta_value {$operator} %s";

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare
		$where = $wpdb->prepare(
			"NOT EXISTS (SELECT 1 FROM {$this->meta_table} AS {$alias} WHERE {$alias}.{$this->meta_id_column} = {$this->primary_table}.{$this->primary_id_column} AND {$alias}.meta_key = %s AND {$comparison})",
			$key,
			$sql_value
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare

		return array(
			'join'  => array(),
			'where' => array( $where ),
		);
	}

	/**
	 * Matches date values that overlap an inclusive `[from, to]` range.
	 *
	 * A stored value is a single date or a `start/end` interval. `INSTR()`
	 * returns 0 when there is no slash, so the end of a single date is the
	 * whole value: a range that starts and ends on itself. SQLite, which the
	 * desktop app uses, has no `SUBSTRING_INDEX()`.
	 *
	 * @param array $clause Filter clause whose value is `[from, to]`.
	 * @return array{join:string[],where:string[]}
	 */
	private function overlaps_meta_clause_sql( array $clause ): array {
		global $wpdb;

		return $this->date_meta_clause_sql(
			$clause,
			static function ( string $column, mixed $value ) use ( $wpdb ): string {
				$range = is_array( $value ) ? array_values( $value ) : array( '', '' );
				$to    = (string) ( $range[1] ?? '' );
				// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
				return $wpdb->prepare(
					"( {$column} <= %s OR {$column} LIKE %s ) AND SUBSTR( {$column}, INSTR( {$column}, '/' ) + 1 ) >= %s",
					$to,
					$wpdb->esc_like( $to ) . '/%',
					(string) ( $range[0] ?? '' )
				);
				// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			}
		);
	}

	/**
	 * Matches date values whose start is after the given value. A plain `>`
	 * on the raw string would also match a range starting on that value,
	 * because `start/end` sorts after `start`.
	 *
	 * @param array $clause Filter clause.
	 * @return array{join:string[],where:string[]}
	 */
	private function starts_after_meta_clause_sql( array $clause ): array {
		global $wpdb;

		return $this->date_meta_clause_sql(
			$clause,
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			static fn( string $column, mixed $value ): string => $wpdb->prepare( "{$column} > %s AND {$column} NOT LIKE %s", (string) $value, $wpdb->esc_like( (string) $value ) . '/%' )
		);
	}

	/**
	 * Matches date values that start before the given value. Clearing a date
	 * leaves an empty value, which sorts before every date.
	 *
	 * @param array $clause Filter clause.
	 * @return array{join:string[],where:string[]}
	 */
	private function starts_before_meta_clause_sql( array $clause ): array {
		global $wpdb;

		return $this->date_meta_clause_sql(
			$clause,
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			static fn( string $column, mixed $value ): string => $wpdb->prepare( "{$column} < %s AND {$column} <> ''", (string) $value )
		);
	}

	/**
	 * Joins the stored dates of a clause. When the clause has `days`, stored
	 * days without a time are compared with those, and the rest with `value`.
	 *
	 * @param array                          $clause  Filter clause.
	 * @param callable(string,mixed): string $compare Gets the column and what to compare it with; returns prepared SQL.
	 * @return array{join:string[],where:string[]}
	 */
	private function date_meta_clause_sql( array $clause, callable $compare ): array {
		global $wpdb;

		$alias  = $this->next_table_alias();
		$column = "{$alias}.meta_value";
		$where  = $compare( $column, $clause['value'] ?? '' );
		if ( isset( $clause['days'] ) ) {
			$is_day = "( {$column} LIKE '____-__-__' OR {$column} LIKE '____-__-__/____-__-__' )";
			$where  = "( ( {$is_day} AND {$compare( $column, $clause['days'] )} ) OR ( NOT {$is_day} AND {$where} ) )";
		}

		return array(
			'join'  => array( $this->inner_join_for_alias( $alias ) ),
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			'where' => array( $wpdb->prepare( "( {$alias}.meta_key = %s AND ", (string) ( $clause['key'] ?? '' ) ) . "{$where} )" ),
		);
	}

	private function next_table_alias(): string {
		$index = count( $this->table_aliases );
		$alias = $index ? 'mt' . $index : $this->meta_table;

		$this->table_aliases[] = $alias;
		return $alias;
	}

	private function inner_join_for_alias( string $alias ): string {
		$join  = " INNER JOIN {$this->meta_table}";
		$join .= $alias === $this->meta_table ? '' : " AS {$alias}";
		$join .= " ON ( {$this->primary_table}.{$this->primary_id_column} = {$alias}.{$this->meta_id_column} )";

		return $join;
	}

	private function negative_subquery_alias(): string {
		return 'cortext_meta_not_' . count( $this->table_aliases );
	}
}
