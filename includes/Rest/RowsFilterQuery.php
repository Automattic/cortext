<?php
/**
 * Query helpers for collection row sorting, filtering, and search.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\FieldTypeRegistry;
use Cortext\Fields\OptionGroups;
use Cortext\Fields\OptionOrder;
use Cortext\FieldValues\DateTimeValue;
use Cortext\FieldValues\PersonGuests;
use Cortext\FieldValues\RelativeDate;
use Cortext\Relations;
use DateTimeImmutable;
use WP_Error;

final class RowsFilterQuery {

	private const MAX_GROUP_DEPTH = 2;

	private const MAX_FILTER_LEAVES = 25;

	private const MAX_SEARCH_TERMS = 9;

	private const MAX_SORTS = 10;

	/** Stands for the reader in a filter on people. */
	public const ME = 'me';

	/** What ME becomes when nobody is logged in. No document matches it. */
	private const NOBODY = 'nobody';

	/**
	 * Field schema cache keyed by collection post ID.
	 *
	 * @var array<int,array<string,array{id:int,key:string,type:string,sortable:bool,filterable:bool,operators:string[],system?:bool}>>
	 */
	private array $schema_cache = array();

	/**
	 * Swaps a compiled filter clause for another, or returns null to keep it.
	 *
	 * @var (callable(string,array):?array)|null
	 */
	private $replace_clause = null;

	/**
	 * Whether a filter that can't be read fails them all.
	 *
	 * @var bool
	 */
	private bool $fails_on_unreadable = true;

	/**
	 * Starts a query for the app or for a published page.
	 *
	 * @param bool $public_view Whether it's for a public read.
	 * @param int  $view_author Who chose a public read's filters, 0 when that isn't known.
	 */
	public function __construct( private bool $public_view = false, private int $view_author = 0 ) {}

	/**
	 * Lets the caller swap the compiled clause of a property filter, for
	 * values the database doesn't hold.
	 *
	 * @param callable $replace Gets the field key and clause; returns the new clause or null.
	 */
	public function replace_clauses_with( callable $replace ): void {
		$this->replace_clause = $replace;
	}

	/**
	 * Has a filter that can't be read match no rows, instead of failing them
	 * all. A view can keep one from before its property changed type, and it
	 * has to open for someone to change it.
	 */
	public function match_nothing_for_unreadable_filters(): void {
		$this->fails_on_unreadable = false;
	}

	/**
	 * Builds a row-query field schema for one collection.
	 *
	 * @param int $collection_id Collection post ID.
	 * @return array<string,array{id:int,key:string,type:string,sortable:bool,filterable:bool,operators:string[],system?:bool}>
	 */
	public function field_schema_for( int $collection_id ): array {
		if ( isset( $this->schema_cache[ $collection_id ] ) ) {
			return $this->schema_cache[ $collection_id ];
		}

		$schema = array(
			'title'  => array(
				'id'         => 0,
				'key'        => 'title',
				'type'       => 'title',
				'sortable'   => true,
				'filterable' => true,
				'operators'  => FieldTypeRegistry::operators_for( 'text' ),
				'system'     => true,
			),
			'manual' => array(
				'id'         => 0,
				'key'        => 'manual',
				'type'       => 'manual',
				'sortable'   => true,
				'filterable' => false,
				'operators'  => array(),
				'system'     => true,
			),
		) + RowsSystemFields::schema();

		foreach ( get_post_meta( $collection_id, 'cortext_fields', false ) as $raw_field_id ) {
			$field_id = (int) $raw_field_id;
			if ( $field_id < 1 ) {
				continue;
			}
			$raw_type = (string) get_post_meta( $field_id, 'type', true );
			$type     = FieldTypeRegistry::effective_type_for_field( $field_id, $raw_type );
			$key      = "field-{$field_id}";

			$schema[ $key ] = array(
				'id'       => $field_id,
				'key'      => $key,
				'type'     => $type,
				'sortable' => FieldTypeRegistry::is_field_sortable( $field_id, $type ),
			);
			$filter_type    = FieldTypeRegistry::filter_type_for_field( $field_id, $type );
			if ( $filter_type !== $type ) {
				$schema[ $key ]['filter_type'] = $filter_type;
			}
			$schema[ $key ] += FieldTypeRegistry::filter_capabilities( $filter_type );
		}

		$this->schema_cache[ $collection_id ] = $schema;
		return $schema;
	}

	/**
	 * The sorts of a view or request, first to last. A sort names its field
	 * and direction, and `then` lists the ones that order the documents it
	 * leaves tied. The manual order has no ties, so nothing goes with it.
	 *
	 * @param mixed $sort Sort, as views save it and requests send it.
	 * @return array<int,array{field:string,direction:string}>
	 */
	public static function sort_list( mixed $sort ): array {
		if ( ! is_array( $sort ) || empty( $sort['field'] ) ) {
			return array();
		}

		$sorts = array();
		$then  = 'manual' !== $sort['field'] && is_array( $sort['then'] ?? null ) ? array_values( $sort['then'] ) : array();
		foreach ( array( $sort, ...$then ) as $index => $entry ) {
			$field = is_array( $entry ) && is_scalar( $entry['field'] ?? null ) ? (string) $entry['field'] : '';
			if ( '' === $field || isset( $sorts[ $field ] ) || ( $index > 0 && 'manual' === $field ) ) {
				continue;
			}
			$sorts[ $field ] = array(
				'field'     => $field,
				'direction' => 'desc' === ( $entry['direction'] ?? '' ) ? 'desc' : 'asc',
			);
		}
		return array_slice( array_values( $sorts ), 0, self::MAX_SORTS );
	}

	/**
	 * Puts a list of sorts back in the shape views save, or null for none.
	 *
	 * @param array<int,array{field:string,direction:string}> $sorts Sorts, first to last.
	 */
	public static function sort_from_list( array $sorts ): ?array {
		$first = array_shift( $sorts );
		if ( null === $first ) {
			return null;
		}
		return count( $sorts ) > 0 ? $first + array( 'then' => $sorts ) : $first;
	}

	/**
	 * Validates a sort request against the collection schema.
	 *
	 * @param mixed $sort          Sort request value.
	 * @param array $field_schema  Field schema from field_schema_for().
	 * @param int   $collection_id Collection post ID for errors.
	 * @return bool|WP_Error
	 */
	public function validate_sort( mixed $sort, array $field_schema, int $collection_id ): bool|WP_Error {
		foreach ( self::sort_list( $sort ) as $entry ) {
			$field = $entry['field'];
			if ( ! empty( $field_schema[ $field ]['sortable'] ) ) {
				continue;
			}
			return new WP_Error(
				'cortext_invalid_sort_field',
				sprintf(
					/* translators: 1: field key, 2: collection ID */
					__( 'Field "%1$s" cannot be used to sort collection %2$d.', 'cortext' ),
					$field,
					$collection_id
				),
				array( 'status' => 400 )
			);
		}

		return true;
	}

	/**
	 * Validates and compiles a filter tree into prepared JOIN/WHERE SQL.
	 *
	 * @param mixed $filters       REST filters param.
	 * @param array $field_schema  Field schema from field_schema_for().
	 * @param int   $collection_id Collection post ID for errors.
	 * @return array{join:string,where:string}|WP_Error SQL fragments, or empty strings.
	 */
	public function compile_filters( mixed $filters, array $field_schema, int $collection_id ): array|WP_Error {
		if ( ! is_array( $filters ) || count( $filters ) === 0 ) {
			return $this->empty_sql_clauses();
		}

		if ( $this->count_filter_leaves( $filters ) > self::MAX_FILTER_LEAVES ) {
			return new WP_Error(
				'cortext_too_many_filters',
				sprintf(
					/* translators: %d: maximum number of filters */
					__( 'Use %d filters or fewer.', 'cortext' ),
					self::MAX_FILTER_LEAVES
				),
				array( 'status' => 400 )
			);
		}

		$query = array( 'relation' => 'AND' );
		foreach ( $filters as $filter ) {
			$compiled = $this->compile_filter_node( $filter, $field_schema, $collection_id, 0 );
			if ( is_wp_error( $compiled ) ) {
				return $compiled;
			}
			if ( count( $compiled ) > 0 ) {
				$query[] = $compiled;
			}
		}

		if ( count( $query ) === 1 ) {
			return $this->empty_sql_clauses();
		}

		return $this->meta_query_sql( $query );
	}

	/**
	 * Turns what a filter says into what it means now: the group of a Status
	 * (`group:done`) into the options it holds, and a relative date
	 * (`relative:this_week`) into days. Run it before compiling, so every read
	 * path sees plain values. Anything malformed passes through for
	 * compile_filters() to reject.
	 *
	 * @param mixed $filters      Filter list from the request.
	 * @param array $field_schema Field schema from field_schema_for().
	 * @return mixed
	 */
	public function resolve_filters( mixed $filters, array $field_schema ): mixed {
		if ( ! is_array( $filters ) ) {
			return $filters;
		}
		if ( isset( $filters['filters'] ) ) {
			$filters['filters'] = $this->resolve_filters( $filters['filters'], $field_schema );
			return $filters;
		}
		if ( isset( $filters['field'] ) ) {
			$field = $field_schema[ (string) $filters['field'] ] ?? null;
			if (
				null !== $field
				&& 'select' === $field['type']
				&& in_array( $filters['operator'] ?? '', array( 'isAny', 'isNone' ), true )
				&& ( is_array( $filters['value'] ?? null ) || is_string( $filters['value'] ?? null ) )
				&& OptionGroups::is_status( (int) $field['id'] )
			) {
				$filters['value'] = OptionGroups::expand_filter_values( (int) $field['id'], (array) $filters['value'] );
			}
			return match ( null === $field ? '' : self::filter_type( $field ) ) {
				'date', 'datetime' => self::with_days( $filters, self::filter_type( $field ) ),
				'person' => $this->with_reader( $filters ),
				default => $filters,
			};
		}
		return array_map( fn( $filter ) => $this->resolve_filters( $filter, $field_schema ), $filters );
	}

	/**
	 * The type a filter reads a property as.
	 *
	 * @param array $field Field schema entry.
	 */
	public static function filter_type( array $field ): string {
		return $field['filter_type'] ?? $field['type'];
	}

	/**
	 * A date filter with the days its relative date means today, and "on or
	 * before" and "on or after" as the plain comparison next to them.
	 *
	 * @param array  $filter Filter on a date.
	 * @param string $type   `date` or `datetime`.
	 */
	private static function with_days( array $filter, string $type ): array {
		$operator = $filter['operator'] ?? '';
		$value    = $filter['value'] ?? null;
		$days     = null;
		if ( RelativeDate::is_relative( $value ) ) {
			$days = RelativeDate::days( $value );
		} elseif ( in_array( $operator, array( 'beforeInc', 'afterInc' ), true ) && is_string( $value ) ) {
			if ( 'datetime' === $type && 1 === preg_match( '/^\d{4}-\d{2}-\d{2}[T ]/', $value ) ) {
				$moment = DateTimeValue::moment( $value );
				return null === $moment ? $filter : array(
					'operator' => 'beforeInc' === $operator ? 'before' : 'after',
					'value'    => $moment->modify( 'beforeInc' === $operator ? '+1 second' : '-1 second' )->format( DATE_RFC3339 ),
				) + $filter;
			}
			if ( 1 === preg_match( '/^\d{4}-\d{2}-\d{2}/', $value, $match ) ) {
				$days = array( $match[0], $match[0] );
			}
		}
		if ( null === $days ) {
			return $filter;
		}

		$last_moment = static fn( string $day ): string => 'datetime' === $type ? "{$day}T23:59:59" : $day;
		return match ( $operator ) {
			'is', 'on' => array(
				'operator' => 'between',
				'value'    => array( $days[0], $last_moment( $days[1] ) ),
			) + $filter,
			'before' => array( 'value' => $days[0] ) + $filter,
			'after' => array( 'value' => $last_moment( $days[1] ) ) + $filter,
			'beforeInc' => array(
				'operator' => 'before',
				'value'    => self::next_to( $days[1], '+1 day' ),
			) + $filter,
			'afterInc' => array(
				'operator' => 'after',
				'value'    => $last_moment( self::next_to( $days[0], '-1 day' ) ),
			) + $filter,
			default => $filter,
		};
	}

	private static function next_to( string $day, string $step ): string {
		return ( new DateTimeImmutable( $day ) )->modify( $step )->format( 'Y-m-d' );
	}

	/**
	 * A person filter with the reader in the place of "Me". A visitor is
	 * nobody, so the filter leaves everything out, whichever way it asks.
	 *
	 * @param array $filter Filter on people.
	 */
	private function with_reader( array $filter ): array {
		$people = (array) ( $filter['value'] ?? null );
		if ( ! in_array( self::ME, $people, true ) ) {
			return $filter;
		}
		$user_id = $this->public_view ? 0 : get_current_user_id();
		if ( 0 === $user_id ) {
			return array( 'value' => self::NOBODY ) + $filter;
		}
		$people = array_map( static fn( $person ) => self::ME === $person ? $user_id : $person, $people );
		return array( 'value' => is_array( $filter['value'] ) ? $people : $people[0] ) + $filter;
	}

	/**
	 * Compiles split-term search across title plus text-like meta fields.
	 * Repeated terms count once, and only the first MAX_SEARCH_TERMS are used.
	 *
	 * @param string $search       Search string.
	 * @param array  $field_schema Field schema from field_schema_for().
	 * @return string SQL fragment without leading AND, or empty string.
	 */
	public function compile_search( string $search, array $field_schema ): string {
		$terms  = preg_split( '/\s+/', trim( $search ) );
		$terms  = is_array( $terms ) ? $terms : array();
		$unique = array();
		foreach ( $terms as $term ) {
			if ( '' !== $term ) {
				$unique[ strtolower( $term ) ] ??= $term;
			}
		}
		$terms = array_slice( array_values( $unique ), 0, self::MAX_SEARCH_TERMS );
		if ( count( $terms ) === 0 ) {
			return '';
		}

		$text_keys = array();
		foreach ( $field_schema as $field ) {
			if ( empty( $field['system'] ) && FieldTypeRegistry::is_text_like( $field['type'] ) ) {
				$text_keys[] = $field['key'];
			}
		}

		$parts = array();
		foreach ( $terms as $term ) {
			$parts[] = $this->search_term_sql( (string) $term, $text_keys );
		}
		return '( ' . implode( ' AND ', $parts ) . ' )';
	}

	/**
	 * Orders rows by the sorts, each breaking the ties of the ones before it.
	 *
	 * @param array $clauses      WP_Query SQL clauses.
	 * @param mixed $sort         Sort request value.
	 * @param array $field_schema Field schema from field_schema_for().
	 * @return array
	 */
	public function apply_sort_clauses( array $clauses, mixed $sort, array $field_schema ): array {
		global $wpdb;

		$terms = array();
		foreach ( self::sort_list( $sort ) as $index => $entry ) {
			$alias = 0 === $index ? 'cortext_sort_meta' : "cortext_sort_meta_{$index}";
			$order = $this->field_order_sql( $entry['field'], $this->direction( $entry ), $field_schema, $alias );
			if ( null === $order ) {
				continue;
			}
			$clauses['join'] = (string) ( $clauses['join'] ?? '' ) . $order['join'];
			$terms[]         = $order['orderby'];
		}
		if ( count( $terms ) > 0 ) {
			$clauses['orderby'] = implode( ', ', $terms ) . ", {$wpdb->posts}.ID ASC";
		}
		return $clauses;
	}

	/**
	 * Puts the grouped field ahead of every other ORDER BY term, so each group
	 * comes out in one run and pages continue it instead of starting over.
	 * Runs after the sort, manual and search steps, which it keeps as tie-breaks.
	 *
	 * @param array $clauses      WP_Query SQL clauses.
	 * @param mixed $group        Group request value, shaped like a sort.
	 * @param array $field_schema Field schema from field_schema_for().
	 * @return array
	 */
	public function apply_group_clauses( array $clauses, mixed $group, array $field_schema ): array {
		if ( ! is_array( $group ) || empty( $group['field'] ) ) {
			return $clauses;
		}

		$order = $this->field_order_sql( (string) $group['field'], $this->direction( $group ), $field_schema, 'cortext_group_meta' );
		if ( null === $order ) {
			return $clauses;
		}

		global $wpdb;

		$rest               = trim( (string) ( $clauses['orderby'] ?? '' ) );
		$clauses['join']    = (string) ( $clauses['join'] ?? '' ) . $order['join'];
		$clauses['orderby'] = $order['orderby'] . ', ' . ( '' === $rest ? "{$wpdb->posts}.ID ASC" : $rest );
		return $clauses;
	}

	/**
	 * ORDER BY terms for one field, without a tie-break. Empty values go last
	 * in both directions, and selects follow their option order.
	 *
	 * @param string $field_key    Field key.
	 * @param string $direction    `ASC` or `DESC`.
	 * @param array  $field_schema Field schema from field_schema_for().
	 * @param string $alias        Alias for the joined postmeta row.
	 * @return array{join:string,orderby:string}|null Null for fields this can't order by.
	 */
	private function field_order_sql( string $field_key, string $direction, array $field_schema, string $alias ): ?array {
		global $wpdb;

		$column = RowsSystemFields::ORDER_COLUMNS[ $field_key ] ?? null;
		if ( null !== $column ) {
			return array(
				'join'    => '',
				'orderby' => "{$wpdb->posts}.{$column} {$direction}",
			);
		}
		if ( RowsSystemFields::is_person_field( $field_key ) ) {
			return array(
				'join'    => '',
				'orderby' => RowsSystemFields::person_orderby( $field_key, $direction, $wpdb->posts ),
			);
		}
		if ( ! str_starts_with( $field_key, 'field-' ) || empty( $field_schema[ $field_key ] ) ) {
			return null;
		}

		$field = $field_schema[ $field_key ];
		if ( 'relation' === $field['type'] ) {
			$title = $this->relation_title_sql( $field_key );
			return array(
				'join'    => '',
				'orderby' => "CASE WHEN {$title} IS NULL THEN 1 ELSE 0 END ASC, {$title} {$direction}",
			);
		}
		if ( 'multiselect' === $field['type'] ) {
			$option = $this->first_option_sql( $field );
			return array(
				'join'    => '',
				'orderby' => "CASE WHEN {$option} IS NULL THEN 1 ELSE 0 END ASC, {$option} {$direction}",
			);
		}

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$join = $wpdb->prepare(
			" LEFT JOIN {$wpdb->postmeta} AS {$alias} ON ({$alias}.post_id = {$wpdb->posts}.ID AND {$alias}.meta_key = %s)",
			$field_key
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		if ( 'checkbox' === $field['type'] ) {
			return array(
				'join'    => $join,
				'orderby' => "CASE WHEN {$alias}.meta_value = '1' THEN 1 ELSE 0 END {$direction}",
			);
		}

		$empty_order = "CASE WHEN {$alias}.meta_id IS NULL OR {$alias}.meta_value = '' THEN 1 ELSE 0 END ASC";
		$value_expr  = 'number' === $field['type']
			? "CAST({$alias}.meta_value AS DECIMAL(20,6))"
			: "{$alias}.meta_value";
		$rank        = 'select' === $field['type'] ? OptionOrder::rank_sql( "{$alias}.meta_value", (int) $field['id'] ) : null;
		if ( null !== $rank ) {
			$value_expr = "{$rank} {$direction}, {$value_expr}";
		}

		return array(
			'join'    => $join,
			'orderby' => "{$empty_order}, {$value_expr} {$direction}",
		);
	}

	/**
	 * Subquery for the position of a row's first option, in the order of the
	 * property's options, like a select sorts.
	 *
	 * @param array $field Multiselect entry in the field schema.
	 */
	private function first_option_sql( array $field ): string {
		global $wpdb;

		$value = OptionOrder::rank_sql( 'cortext_sort_option.meta_value', (int) $field['id'] ) ?? 'cortext_sort_option.meta_value';
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- rank_sql() prepares its values.
		return "(SELECT MIN({$value}) FROM {$wpdb->postmeta} AS cortext_sort_option WHERE cortext_sort_option.post_id = {$wpdb->posts}.ID AND " . $wpdb->prepare( "cortext_sort_option.meta_key = %s AND cortext_sort_option.meta_value <> '')", $field['key'] );
	}

	/**
	 * Subquery for the title of a row's first relation chip: the earliest
	 * stored target the reader sees, which is the chip shown first.
	 * Untitled targets use the `#id` label the chip shows. LOWER() keeps the
	 * order case-insensitive on SQLite, which drops a column's NOCASE
	 * collation once the column is inside an expression.
	 *
	 * @param string $field_key Relation field meta key.
	 */
	private function relation_title_sql( string $field_key ): string {
		global $wpdb;

		$hidden       = Relations::hidden_target_statuses( $this->public_view );
		$placeholders = implode( ', ', array_fill( 0, count( $hidden ), '%s' ) );

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare,WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber
		return $wpdb->prepare(
			"(SELECT LOWER( COALESCE( NULLIF( cortext_rel_target.post_title, '' ), CONCAT( '#', cortext_rel_target.ID ) ) ) FROM {$wpdb->postmeta} AS cortext_rel_meta INNER JOIN {$wpdb->posts} AS cortext_rel_target ON cortext_rel_target.ID = CAST( cortext_rel_meta.meta_value AS UNSIGNED ) WHERE cortext_rel_meta.post_id = {$wpdb->posts}.ID AND cortext_rel_meta.meta_key = %s AND cortext_rel_target.post_status NOT IN ({$placeholders}) ORDER BY cortext_rel_meta.meta_id ASC LIMIT 1)",
			$field_key,
			...$hidden
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare,WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber
	}

	/**
	 * SQL direction of a sort or group request.
	 *
	 * @param array $order Sort or group request value.
	 */
	private function direction( array $order ): string {
		return ( $order['direction'] ?? 'asc' ) === 'desc' ? 'DESC' : 'ASC';
	}

	/**
	 * Orders rows by their manual position for the manual sort and as the
	 * default (no sort) order. Manual position is per collection, stored in the
	 * `term_order` column of the row's `crtxt_trait` relationship, so the join
	 * keys on the collection's own term taxonomy id and a row that belongs to
	 * several collections is ordered only by the listed one's position.
	 *
	 * A no-op for field/date/title sorts (they bring their own ORDER BY) and
	 * when no collection term scope is known.
	 *
	 * @param array    $clauses      WP_Query SQL clauses.
	 * @param mixed    $sort         Sort request value.
	 * @param int|null $order_tt_id Collection mirror term's term_taxonomy_id.
	 * @return array
	 */
	public function apply_manual_order_clauses( array $clauses, mixed $sort, ?int $order_tt_id ): array {
		if ( null === $order_tt_id || $order_tt_id < 1 ) {
			return $clauses;
		}
		$field = is_array( $sort ) ? (string) ( $sort['field'] ?? '' ) : '';
		if ( '' !== $field && 'manual' !== $field ) {
			return $clauses;
		}

		global $wpdb;

		$clauses            = $this->ensure_manual_order_join( $clauses, $order_tt_id );
		$clauses['orderby'] = "cortext_order.term_order ASC, {$wpdb->posts}.ID ASC";
		return $clauses;
	}

	/**
	 * Puts exact title matches first when the request is an unsorted search.
	 *
	 * The relation picker only reads the first page before deciding whether to
	 * show "Create row" for the typed title. Without this, a match on page 2+
	 * could still make the picker offer a duplicate. Richer ranking can wait.
	 *
	 * @param array    $clauses     WP_Query SQL clauses.
	 * @param mixed    $sort        Sort request value; when present, this method is a no-op.
	 * @param string   $search      Raw search term from the request.
	 * @param int|null $order_tt_id Collection mirror term's term_taxonomy_id, for the manual tie-break.
	 * @return array
	 */
	public function apply_search_order_clauses( array $clauses, mixed $sort, string $search, ?int $order_tt_id = null ): array {
		if ( is_array( $sort ) && ! empty( $sort['field'] ) ) {
			return $clauses;
		}

		$trimmed = trim( $search );
		if ( '' === $trimmed ) {
			return $clauses;
		}

		global $wpdb;

		if ( null !== $order_tt_id && $order_tt_id > 0 ) {
			$clauses   = $this->ensure_manual_order_join( $clauses, $order_tt_id );
			$tie_break = 'cortext_order.term_order ASC';
		} else {
			$tie_break = "{$wpdb->posts}.ID ASC";
		}

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$clauses['orderby'] = $wpdb->prepare(
			"CASE WHEN LOWER({$wpdb->posts}.post_title) = LOWER(%s) THEN 0 ELSE 1 END ASC, {$tie_break}, {$wpdb->posts}.ID ASC",
			$trimmed
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		return $clauses;
	}

	/**
	 * Adds the LEFT JOIN that exposes a row's manual position within one
	 * collection as `cortext_order.term_order`, unless it is already present. A
	 * private alias keeps it independent of WP's own tax_query join, so it stays
	 * correct for rows that belong to more than one collection. The guard keeps
	 * the join unique when both the manual-order and search-order steps want it
	 * for the same (unsorted) request.
	 *
	 * @param array $clauses     WP_Query SQL clauses.
	 * @param int   $order_tt_id Collection mirror term's term_taxonomy_id.
	 * @return array
	 */
	private function ensure_manual_order_join( array $clauses, int $order_tt_id ): array {
		$existing = (string) ( $clauses['join'] ?? '' );
		if ( str_contains( $existing, 'AS cortext_order ' ) ) {
			return $clauses;
		}

		global $wpdb;

		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$clauses['join'] = $existing . $wpdb->prepare(
			" LEFT JOIN {$wpdb->term_relationships} AS cortext_order ON ( cortext_order.object_id = {$wpdb->posts}.ID AND cortext_order.term_taxonomy_id = %d )",
			$order_tt_id
		);
		return $clauses;
	}

	/**
	 * Adds compiled filter JOINs and de-duplicates joined rows.
	 *
	 * WP_Query normally adds `GROUP BY posts.ID` when its own `meta_query`
	 * object introduces meta joins. RSM-1459 builds SQL through RowsMetaQuery
	 * and injects it as scoped clause filters, so we need to add the same
	 * de-duplication ourselves for multi-value meta filters.
	 *
	 * @param array  $clauses WP_Query SQL clauses.
	 * @param string $join    Compiled filter JOIN SQL.
	 * @return array
	 */
	public function apply_filter_join_clauses( array $clauses, string $join ): array {
		if ( '' === $join ) {
			return $clauses;
		}

		global $wpdb;

		$clauses['join'] = (string) ( $clauses['join'] ?? '' ) . $join;

		$post_id = "{$wpdb->posts}.ID";
		$groupby = trim( (string) ( $clauses['groupby'] ?? '' ) );
		if ( '' === $groupby ) {
			$clauses['groupby'] = $post_id;
		} elseif ( ! str_contains( $groupby, $post_id ) ) {
			$clauses['groupby'] = "{$groupby}, {$post_id}";
		}

		return $clauses;
	}

	/**
	 * Compiles one leaf or group node.
	 *
	 * @param mixed $node          Filter node.
	 * @param array $field_schema  Field schema from field_schema_for().
	 * @param int   $collection_id Collection post ID for errors.
	 * @param int   $depth         Group depth; top-level leaves are 0.
	 * @return array|WP_Error
	 */
	private function compile_filter_node( mixed $node, array $field_schema, int $collection_id, int $depth ): array|WP_Error {
		if ( ! is_array( $node ) ) {
			return $this->invalid_filter( __( 'Filter must be an object.', 'cortext' ) );
		}

		$is_group = isset( $node['relation'] ) || isset( $node['filters'] );
		$is_leaf  = isset( $node['field'] ) || isset( $node['operator'] );

		if ( $is_group && $is_leaf ) {
			return $this->invalid_filter( __( 'Filter cannot be both a group and a leaf.', 'cortext' ) );
		}

		if ( $is_group ) {
			return $this->compile_filter_group( $node, $field_schema, $collection_id, $depth );
		}

		if ( ! $is_leaf ) {
			return $this->invalid_filter( __( 'Filter must include a field and operator.', 'cortext' ) );
		}

		$compiled = $this->compile_filter_leaf( $node, $field_schema, $collection_id );
		return is_wp_error( $compiled ) && ! $this->fails_on_unreadable ? self::nothing_clause() : $compiled;
	}

	/**
	 * Counts the leaf filters in a filter list, including those inside groups.
	 *
	 * @param array $filters Filter list or group children.
	 * @return int
	 */
	private function count_filter_leaves( array $filters ): int {
		$count = 0;
		foreach ( $filters as $node ) {
			if ( is_array( $node ) && isset( $node['filters'] ) && is_array( $node['filters'] ) ) {
				$count += $this->count_filter_leaves( $node['filters'] );
			} else {
				++$count;
			}
		}
		return $count;
	}

	/**
	 * Compiles an AND/OR filter group.
	 *
	 * @param array $group         Filter group.
	 * @param array $field_schema  Field schema from field_schema_for().
	 * @param int   $collection_id Collection post ID for errors.
	 * @param int   $depth         Group depth.
	 * @return array|WP_Error
	 */
	private function compile_filter_group( array $group, array $field_schema, int $collection_id, int $depth ): array|WP_Error {
		if ( $depth > self::MAX_GROUP_DEPTH ) {
			return new WP_Error(
				'cortext_filter_depth_exceeded',
				__( 'Filter groups cannot be nested more than two levels deep.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$relation = strtoupper( (string) ( $group['relation'] ?? 'AND' ) );
		if ( ! in_array( $relation, array( 'AND', 'OR' ), true ) ) {
			return new WP_Error(
				'cortext_invalid_filter_relation',
				/* translators: AND and OR are canonical filter operators and must remain unchanged. */
				__( 'Filter group relation must be AND or OR.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		if ( ! isset( $group['filters'] ) || ! is_array( $group['filters'] ) || count( $group['filters'] ) === 0 ) {
			return $this->invalid_filter( __( 'Filter group must include child filters.', 'cortext' ) );
		}

		$query = array( 'relation' => $relation );
		foreach ( $group['filters'] as $child ) {
			$compiled = $this->compile_filter_node( $child, $field_schema, $collection_id, $depth + 1 );
			if ( is_wp_error( $compiled ) ) {
				return $compiled;
			}
			if ( count( $compiled ) > 0 ) {
				$query[] = $compiled;
			}
		}

		if ( count( $query ) === 1 ) {
			return array();
		}
		return $query;
	}

	/**
	 * Compiles one field/operator/value filter.
	 *
	 * @param array $filter        Filter leaf.
	 * @param array $field_schema  Field schema from field_schema_for().
	 * @param int   $collection_id Collection post ID for errors.
	 * @return array|WP_Error
	 */
	private function compile_filter_leaf( array $filter, array $field_schema, int $collection_id ): array|WP_Error {
		$field_key = isset( $filter['field'] ) ? (string) $filter['field'] : '';
		$operator  = isset( $filter['operator'] ) ? (string) $filter['operator'] : '';

		if ( '' === $field_key || '' === $operator ) {
			return $this->invalid_filter( __( 'Filter must include a field and operator.', 'cortext' ) );
		}

		if ( ! isset( $field_schema[ $field_key ] ) || ! $field_schema[ $field_key ]['filterable'] ) {
			return new WP_Error(
				'cortext_invalid_filter_field',
				sprintf(
					/* translators: 1: field key, 2: collection ID */
					__( 'Field "%1$s" cannot be used to filter collection %2$d.', 'cortext' ),
					$field_key,
					$collection_id
				),
				array( 'status' => 400 )
			);
		}

		$field     = $field_schema[ $field_key ];
		$field_key = $field['key'];
		$type      = self::filter_type( $field );
		$value     = $filter['value'] ?? null;
		if ( ! in_array( $operator, $field['operators'], true ) ) {
			return $this->invalid_filter_operator( $operator, $field_key );
		}
		if ( self::NOBODY === $value ) {
			return self::nothing_clause();
		}
		if ( 'title' === $field_key ) {
			return $this->title_filter_sql( $operator, $value );
		}
		if ( RowsSystemFields::is_system_field( $field_key ) ) {
			global $wpdb;
			$sql = RowsSystemFields::where( $field_key, $operator, $value, $wpdb->posts );
			if ( is_wp_error( $sql ) ) {
				return $sql;
			}
			return array(
				'key'   => RowsMetaQuery::SQL_KEY,
				'value' => $sql,
			);
		}

		$clause = match ( $type ) {
			'text', 'email', 'phone', 'url' => $this->text_filter_sql( $field_key, $operator, $value ),
			'number' => $this->number_filter_sql( $field_key, $operator, $value ),
			'date', 'datetime' => $this->date_filter_sql( $field_key, $type, $operator, $value ),
			'select' => $this->select_filter_sql( $field_key, $operator, $value ),
			'multiselect' => $this->multiselect_filter_sql( $field_key, $operator, $value ),
			'person' => $this->person_filter_sql( $field, $operator, $value ),
			'checkbox' => $this->checkbox_filter_sql( $field_key, $operator ),
			'relation' => $this->relation_filter_sql( $field, $operator, $value ),
			'files' => $this->emptiness_filter_sql( $field_key, $operator ),
			default => $this->invalid_filter_field_type(),
		};
		if ( null === $this->replace_clause || is_wp_error( $clause ) ) {
			return $clause;
		}
		return ( $this->replace_clause )( $field_key, $clause ) ?? $clause;
	}

	private function title_filter_sql( string $operator, mixed $value ): array|WP_Error {
		return match ( $operator ) {
			'is' => $this->title_clause( '=', $this->string_value( $value, $operator ) ),
			'isNot' => $this->title_clause( '!=', $this->string_value( $value, $operator ) ),
			'contains' => $this->title_clause( 'LIKE', $this->string_value( $value, $operator ) ),
			'notContains' => $this->title_clause( 'NOT_CONTAINS', $this->string_value( $value, $operator ) ),
			'startsWith' => $this->title_clause( 'STARTS_WITH', $this->string_value( $value, $operator ) ),
			'endsWith' => $this->title_clause( 'ENDS_WITH', $this->string_value( $value, $operator ) ),
			'isEmpty' => $this->title_clause( '=', '' ),
			'isNotEmpty' => $this->title_clause( '!=', '' ),
			default => $this->invalid_filter_operator( $operator, 'title' ),
		};
	}

	private function text_filter_sql( string $key, string $operator, mixed $value ): array|WP_Error {
		return match ( $operator ) {
			'is' => $this->meta_clause( $key, '=', $this->string_value( $value, $operator ) ),
			'isNot' => $this->meta_clause( $key, 'NOT_EQUALS', $this->string_value( $value, $operator ) ),
			'contains' => $this->meta_clause( $key, 'LIKE', $this->string_value( $value, $operator ) ),
			'notContains' => $this->meta_clause( $key, 'NOT_CONTAINS', $this->string_value( $value, $operator ) ),
			'startsWith' => $this->meta_clause( $key, 'STARTS_WITH', $this->string_value( $value, $operator ) ),
			'endsWith' => $this->meta_clause( $key, 'ENDS_WITH', $this->string_value( $value, $operator ) ),
			'isEmpty' => $this->empty_meta_clause( $key ),
			'isNotEmpty' => $this->meta_clause( $key, '!=', '' ),
			default => $this->invalid_filter_operator( $operator, $key ),
		};
	}

	private function emptiness_filter_sql( string $key, string $operator ): array|WP_Error {
		return match ( $operator ) {
			'isEmpty' => $this->empty_meta_clause( $key ),
			'isNotEmpty' => $this->meta_clause( $key, '!=', '' ),
			default => $this->invalid_filter_operator( $operator, $key ),
		};
	}

	/**
	 * People without an account count as people, though only the ones with
	 * one can be picked.
	 *
	 * @param array  $field    Field schema entry.
	 * @param string $operator Filter operator.
	 * @param mixed  $value    Raw filter value.
	 */
	private function person_filter_sql( array $field, string $operator, mixed $value ): array|WP_Error {
		// The people a rollup brings in are already values, guests included.
		if ( ! in_array( $operator, array( 'isEmpty', 'isNotEmpty' ), true ) || 'person' !== $field['type'] ) {
			return $this->multiselect_filter_sql( $field['key'], $operator, $value );
		}
		return array(
			'relation' => 'isEmpty' === $operator ? 'AND' : 'OR',
			$this->emptiness_filter_sql( $field['key'], $operator ),
			$this->emptiness_filter_sql( PersonGuests::key( (int) $field['id'] ), $operator ),
		);
	}

	/**
	 * Filters by linked documents, the ones in Trash left out as the app does.
	 *
	 * Whoever chose the filter has to be able to read the related collection,
	 * or it finds nothing, whichever way it asks. In the app that's the reader.
	 * On a published page it's the page's author, and a visitor sees the
	 * documents the author chose.
	 *
	 * @param array  $field    Field schema entry.
	 * @param string $operator Filter operator.
	 * @param mixed  $value    Raw filter value.
	 */
	private function relation_filter_sql( array $field, string $operator, mixed $value ): array|WP_Error {
		global $wpdb;

		if ( Relations::targets_hidden_collection( (int) $field['id'], $this->public_view ? $this->view_author : null ) ) {
			return self::nothing_clause();
		}

		$links = '';
		if ( in_array( $operator, array( 'isAny', 'isNone' ), true ) ) {
			$ids = $this->array_value( $value, $operator );
			if ( is_wp_error( $ids ) ) {
				return $ids;
			}
			$links = ' AND linked.ID IN (' . implode( ',', array_map( 'intval', $ids ) ) . ')';
		}
		$hidden = "'" . implode( "','", array_map( 'esc_sql', Relations::hidden_target_statuses( false ) ) ) . "'";
		$exists = in_array( $operator, array( 'isAny', 'isNotEmpty' ), true ) ? 'EXISTS' : 'NOT EXISTS';
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return array(
			'key'   => RowsMetaQuery::SQL_KEY,
			'value' => $wpdb->prepare(
				"{$exists} (SELECT 1 FROM {$wpdb->postmeta} AS link INNER JOIN {$wpdb->posts} AS linked ON linked.ID = CAST(link.meta_value AS UNSIGNED) WHERE link.post_id = {$wpdb->posts}.ID AND link.meta_key = %s AND linked.post_status NOT IN ({$hidden}){$links})",
				$field['key']
			),
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	}

	/**
	 * A clause no document matches.
	 */
	public static function nothing_clause(): array {
		return array(
			'key'   => RowsMetaQuery::SQL_KEY,
			'value' => '1 = 0',
		);
	}

	private function number_filter_sql( string $key, string $operator, mixed $value ): array|WP_Error {
		if ( 'isEmpty' === $operator || 'isNotEmpty' === $operator ) {
			return $this->emptiness_filter_sql( $key, $operator );
		}
		if ( 'between' === $operator ) {
			$range = $this->numeric_range_value( $value, $operator );
			if ( is_wp_error( $range ) ) {
				return $range;
			}
			return $this->meta_clause( $key, 'BETWEEN', $range, 'DECIMAL(20,6)' );
		}

		$number = $this->numeric_value( $value, $operator );
		if ( is_wp_error( $number ) ) {
			return $number;
		}

		return match ( $operator ) {
			'is' => $this->meta_clause( $key, '=', $number, 'DECIMAL(20,6)' ),
			'isNot' => $this->meta_clause( $key, 'NOT_EQUALS', $number, 'DECIMAL(20,6)' ),
			'greaterThan' => $this->meta_clause( $key, '>', $number, 'DECIMAL(20,6)' ),
			'greaterThanOrEqual' => $this->meta_clause( $key, '>=', $number, 'DECIMAL(20,6)' ),
			'lessThan' => $this->meta_clause( $key, '<', $number, 'DECIMAL(20,6)' ),
			'lessThanOrEqual' => $this->meta_clause( $key, '<=', $number, 'DECIMAL(20,6)' ),
			default => $this->invalid_filter_operator( $operator, $key ),
		};
	}

	/**
	 * `is`/`on` and `between` match values that overlap the requested day or
	 * range, so ranges count when any part of them falls inside. `before` and
	 * `after` compare the start, which is the stored string's prefix.
	 *
	 * @param string $key      Field meta key.
	 * @param string $type     `date` or `datetime`.
	 * @param string $operator Filter operator.
	 * @param mixed  $value    Raw filter value.
	 */
	private function date_filter_sql( string $key, string $type, string $operator, mixed $value ): array|WP_Error {
		if ( 'isEmpty' === $operator || 'isNotEmpty' === $operator ) {
			return $this->emptiness_filter_sql( $key, $operator );
		}
		if ( 'between' === $operator ) {
			$range = $this->date_range_value( $value, $type, $operator );
			if ( is_wp_error( $range ) ) {
				return $range;
			}
			return $this->date_clause( $key, $type, 'OVERLAPS', $range );
		}
		if ( ( 'on' === $operator || 'is' === $operator ) && 'datetime' === $type ) {
			$bounds = $this->site_day_bounds( $value, $operator );
			if ( is_wp_error( $bounds ) ) {
				return $bounds;
			}
			return $this->date_clause( $key, $type, 'OVERLAPS', $bounds );
		}
		if ( 'on' === $operator || 'is' === $operator ) {
			$day = $this->date_day_value( $value, $operator );
			if ( is_wp_error( $day ) ) {
				return $day;
			}
			return $this->meta_clause( $key, 'OVERLAPS', array( $day, $day ) );
		}

		$date = $this->date_compare_value( $value, $type, $operator );
		if ( is_wp_error( $date ) ) {
			return $date;
		}

		return match ( $operator ) {
			'before' => $this->date_clause( $key, $type, 'STARTS_BEFORE', $date ),
			'after' => $this->date_clause( $key, $type, 'STARTS_AFTER', $date ),
			default => $this->invalid_filter_operator( $operator, $key ),
		};
	}

	/**
	 * Clause that compares stored dates as text. A datetime property that used
	 * to be a date still holds days (`2026-03-10`), which start at midnight on
	 * the site's clock and can't be compared with moments in UTC, so its
	 * clause also carries the days to compare those with.
	 *
	 * @param string          $key     Field meta key.
	 * @param string          $type    `date` or `datetime`.
	 * @param string          $compare `OVERLAPS`, `STARTS_BEFORE` or `STARTS_AFTER`.
	 * @param string|string[] $value   Stored form of the date, or of `[from, to]`.
	 */
	private function date_clause( string $key, string $type, string $compare, string|array $value ): array|WP_Error {
		$clause = $this->meta_clause( $key, $compare, $value );
		if ( 'datetime' !== $type || is_wp_error( $clause ) ) {
			return $clause;
		}

		$day = static fn( string $moment, bool $round_up ): string => DateTimeValue::site_day( new DateTimeImmutable( $moment ), $round_up );

		$clause['days'] = is_array( $value )
			? array( $day( $value[0], true ), $day( $value[1], false ) )
			: $day( $value, 'STARTS_BEFORE' === $compare );
		return $clause;
	}

	private function select_filter_sql( string $key, string $operator, mixed $value ): array|WP_Error {
		return match ( $operator ) {
			'is' => $this->meta_clause( $key, '=', $this->string_value( $value, $operator ) ),
			'isNot' => $this->meta_clause( $key, 'NOT_EQUALS', $this->string_value( $value, $operator ) ),
			'isAny' => $this->meta_clause( $key, 'IN', $this->array_value( $value, $operator ) ),
			'isNone' => $this->meta_clause( $key, 'NONE_IN', $this->array_value( $value, $operator ) ),
			'isEmpty', 'isNotEmpty' => $this->emptiness_filter_sql( $key, $operator ),
			default => $this->invalid_filter_operator( $operator, $key ),
		};
	}

	private function multiselect_filter_sql( string $key, string $operator, mixed $value ): array|WP_Error {
		return match ( $operator ) {
			'contains' => $this->meta_clause( $key, '=', $this->string_value( $value, $operator ) ),
			'notContains' => $this->meta_clause( $key, 'NOT_EQUALS', $this->string_value( $value, $operator ) ),
			'isAny' => $this->meta_clause( $key, 'IN', $this->array_value( $value, $operator ) ),
			'isNone' => $this->meta_clause( $key, 'NONE_IN', $this->array_value( $value, $operator ) ),
			'isEmpty', 'isNotEmpty' => $this->emptiness_filter_sql( $key, $operator ),
			default => $this->invalid_filter_operator( $operator, $key ),
		};
	}

	private function checkbox_filter_sql( string $key, string $operator ): array|WP_Error {
		return match ( $operator ) {
			'isChecked' => $this->meta_clause( $key, '=', '1' ),
			'isUnchecked' => $this->empty_meta_clause( $key ),
			default => $this->invalid_filter_operator( $operator, $key ),
		};
	}

	private function title_clause( string $compare, string|WP_Error $value ): array|WP_Error {
		if ( is_wp_error( $value ) ) {
			return $value;
		}

		return array(
			'key'     => RowsMetaQuery::TITLE_KEY,
			'compare' => $compare,
			'value'   => $value,
		);
	}

	private function meta_clause( string $key, string $compare, mixed $value, string $type = 'CHAR' ): array|WP_Error {
		if ( is_wp_error( $value ) ) {
			return $value;
		}

		return array(
			'key'     => $key,
			'compare' => $compare,
			'value'   => $value,
			'type'    => $type,
		);
	}

	private function empty_meta_clause( string $key ): array {
		return array(
			'key'     => $key,
			'compare' => RowsMetaQuery::IS_EMPTY,
		);
	}

	/**
	 * Runs the compiled filter tree through RowsMetaQuery.
	 *
	 * @param array $query WP_Meta_Query-style query tree.
	 * @return array{join:string,where:string}
	 */
	private function meta_query_sql( array $query ): array {
		global $wpdb;

		$meta_query = new RowsMetaQuery( $query );
		$sql        = $meta_query->get_sql( 'post', $wpdb->posts, 'ID' );
		if ( ! is_array( $sql ) ) {
			return $this->empty_sql_clauses();
		}

		return array(
			'join'  => (string) ( $sql['join'] ?? '' ),
			'where' => preg_replace( '/^\s*AND\s+/i', '', (string) ( $sql['where'] ?? '' ) ) ?? '',
		);
	}

	/**
	 * Returns empty SQL clauses.
	 *
	 * @return array{join:string,where:string}
	 */
	private function empty_sql_clauses(): array {
		return array(
			'join'  => '',
			'where' => '',
		);
	}

	private function search_term_sql( string $term, array $text_keys ): string {
		global $wpdb;

		$like  = '%' . $wpdb->esc_like( $term ) . '%';
		$parts = array(
			$wpdb->prepare( "{$wpdb->posts}.post_title LIKE %s", $like ), // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		);

		if ( count( $text_keys ) > 0 ) {
			$parts[] = $this->meta_search_sql( $text_keys, $like );
		}

		return '( ' . implode( ' OR ', $parts ) . ' )';
	}

	/**
	 * Builds an `EXISTS` subquery for matching one of the given meta keys on
	 * the current post. Returns an empty string when there are no keys.
	 *
	 * The caller should pass a LIKE pattern that is already wrapped in `%` and
	 * escaped with `esc_like()`.
	 *
	 * @param string[] $keys Meta keys to scan, e.g. row text-like field keys.
	 * @param string   $like Prepared LIKE pattern, e.g. `%foo%`.
	 */
	public function meta_search_sql( array $keys, string $like ): string {
		if ( count( $keys ) === 0 ) {
			return '';
		}

		global $wpdb;

		$placeholders = implode( ', ', array_fill( 0, count( $keys ), '%s' ) );
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare
		$sql = $wpdb->prepare(
			"EXISTS (SELECT 1 FROM {$wpdb->postmeta} AS cortext_search_meta WHERE cortext_search_meta.post_id = {$wpdb->posts}.ID AND cortext_search_meta.meta_key IN ({$placeholders}) AND cortext_search_meta.meta_value LIKE %s)",
			array_merge( $keys, array( $like ) )
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare
		return $sql;
	}

	private function string_value( mixed $value, string $operator ): string|WP_Error {
		if ( is_array( $value ) || is_object( $value ) || null === $value ) {
			return $this->invalid_filter(
				sprintf(
					/* translators: %s: filter operator */
					__( 'Operator "%s" requires a scalar value.', 'cortext' ),
					$operator
				)
			);
		}
		return (string) $value;
	}

	private function array_value( mixed $value, string $operator ): array|WP_Error {
		$values = is_array( $value ) ? $value : array( $value );
		$values = array_values(
			array_filter(
				array_map(
					static fn( $item ) => is_scalar( $item ) ? (string) $item : '',
					$values
				),
				static fn( $item ) => '' !== $item
			)
		);

		if ( count( $values ) === 0 ) {
			return $this->invalid_filter(
				sprintf(
					/* translators: %s: filter operator */
					__( 'Operator "%s" requires at least one value.', 'cortext' ),
					$operator
				)
			);
		}
		return $values;
	}

	private function numeric_value( mixed $value, string $operator ): float|WP_Error {
		if ( ! is_numeric( $value ) ) {
			return $this->invalid_filter(
				sprintf(
					/* translators: %s: filter operator */
					__( 'Operator "%s" requires a numeric value.', 'cortext' ),
					$operator
				)
			);
		}
		return (float) $value;
	}

	/**
	 * Normalizes a two-number filter range.
	 *
	 * @param mixed  $value    Raw filter value.
	 * @param string $operator Filter operator.
	 * @return array{0:float,1:float}|WP_Error
	 */
	private function numeric_range_value( mixed $value, string $operator ): array|WP_Error {
		if ( ! is_array( $value ) || count( $value ) !== 2 ) {
			return $this->invalid_filter(
				sprintf(
					/* translators: %s: filter operator */
					__( 'Operator "%s" requires exactly two values.', 'cortext' ),
					$operator
				)
			);
		}
		$min = $this->numeric_value( $value[0], $operator );
		$max = $this->numeric_value( $value[1], $operator );
		if ( is_wp_error( $min ) ) {
			return $min;
		}
		if ( is_wp_error( $max ) ) {
			return $max;
		}
		return array( min( $min, $max ), max( $min, $max ) );
	}

	/**
	 * Normalizes a two-date filter range.
	 *
	 * @param mixed  $value    Raw filter value.
	 * @param string $type     Field type.
	 * @param string $operator Filter operator.
	 * @return array{0:string,1:string}|WP_Error
	 */
	private function date_range_value( mixed $value, string $type, string $operator ): array|WP_Error {
		if ( ! is_array( $value ) || count( $value ) !== 2 ) {
			return $this->invalid_filter(
				sprintf(
					/* translators: %s: filter operator */
					__( 'Operator "%s" requires exactly two values.', 'cortext' ),
					$operator
				)
			);
		}
		$start = $this->date_compare_value( $value[0], $type, $operator );
		$end   = $this->date_compare_value( $value[1], $type, $operator );
		if ( is_wp_error( $start ) ) {
			return $start;
		}
		if ( is_wp_error( $end ) ) {
			return $end;
		}
		if ( 'datetime' === $type ) {
			$range = DateTimeValue::range( (string) $value[0], (string) $value[1] );
			return array( $range[0]->format( DATE_RFC3339 ), $range[1]->format( DATE_RFC3339 ) );
		}
		return $start <= $end ? array( $start, $end ) : array( $end, $start );
	}

	private function date_day_value( mixed $value, string $operator ): string|WP_Error {
		$text = $this->string_value( $value, $operator );
		if ( is_wp_error( $text ) ) {
			return $text;
		}
		if ( preg_match( '/^(\d{4}-\d{2}-\d{2})/', $text, $matches ) ) {
			return $matches[1];
		}
		$timestamp = strtotime( $text );
		if ( false === $timestamp ) {
			return $this->invalid_filter( __( 'Date filter value must be parseable.', 'cortext' ) );
		}
		return gmdate( 'Y-m-d', $timestamp );
	}

	private function date_compare_value( mixed $value, string $type, string $operator ): string|WP_Error {
		$day = $this->date_day_value( $value, $operator );
		if ( is_wp_error( $day ) ) {
			return $day;
		}
		if ( 'date' === $type ) {
			return $day;
		}

		$text = $this->string_value( $value, $operator );
		if ( is_wp_error( $text ) ) {
			return $text;
		}
		return DateTimeValue::normalize( $text ) ?? $this->invalid_filter( __( 'Datetime filter value must be parseable.', 'cortext' ) );
	}

	/**
	 * Returns the stored values of the first and last second of the site's
	 * day of a datetime filter value, inclusive, for an overlap match.
	 *
	 * @param mixed  $value    Filter value.
	 * @param string $operator Filter operator.
	 * @return array{0:string,1:string}|WP_Error
	 */
	private function site_day_bounds( mixed $value, string $operator ): array|WP_Error {
		$text = $this->string_value( $value, $operator );
		if ( is_wp_error( $text ) ) {
			return $text;
		}
		$bounds = DateTimeValue::site_day_bounds( $text );
		if ( null === $bounds ) {
			return $this->invalid_filter( __( 'Datetime filter value must be parseable.', 'cortext' ) );
		}
		return array( $bounds[0]->format( DATE_RFC3339 ), $bounds[1]->modify( '-1 second' )->format( DATE_RFC3339 ) );
	}

	private function invalid_filter( string $message ): WP_Error {
		return new WP_Error(
			'cortext_invalid_filter',
			$message,
			array( 'status' => 400 )
		);
	}

	private function invalid_filter_operator( string $operator, string $field_key ): WP_Error {
		return new WP_Error(
			'cortext_invalid_filter_operator',
			sprintf(
				/* translators: 1: operator, 2: field key */
				__( 'Operator "%1$s" cannot be used to filter field "%2$s".', 'cortext' ),
				$operator,
				$field_key
			),
			array( 'status' => 400 )
		);
	}

	private function invalid_filter_field_type(): WP_Error {
		return new WP_Error(
			'cortext_invalid_filter_field',
			__( 'Unsupported filter field type.', 'cortext' ),
			array( 'status' => 400 )
		);
	}
}
