<?php
/**
 * Filter and sort SQL for the built-in row properties: Created, Last edited,
 * Created by and Last edited by.
 *
 * Their values live on the post row (`post_date_gmt`, `post_modified_gmt`,
 * `post_author`) or in the `_modified_by` meta, not in `field-<id>` meta, so
 * both the postmeta query path and the field-value index path build their
 * predicates here, against whichever posts table alias they use.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\FieldValues\DateTimeValue;
use Cortext\PostType\DocumentLastEditor;
use WP_Error;

final class RowsSystemFields {

	public const DATE_OPERATORS = array( 'is', 'on', 'before', 'after', 'beforeInc', 'afterInc', 'between' );

	public const PERSON_OPERATORS = array( 'is', 'isNot', 'isAny', 'isNone' );

	private const DATE_COLUMNS = array(
		'created_at'  => 'post_date_gmt',
		'modified_at' => 'post_modified_gmt',
	);

	private const PERSON_KEYS = array( 'created_by', 'modified_by' );

	/**
	 * Post columns that the title and the built-in dates sort and group by.
	 */
	public const ORDER_COLUMNS = array(
		'title'       => 'post_title',
		'created_at'  => 'post_date',
		'modified_at' => 'post_modified',
	);

	/**
	 * Row-query schema entries for the four built-in properties.
	 *
	 * @return array<string,array{id:int,key:string,type:string,sortable:bool,filterable:bool,operators:string[],system:bool}>
	 */
	public static function schema(): array {
		$schema = array();
		foreach ( array_keys( self::DATE_COLUMNS ) as $key ) {
			$schema[ $key ] = self::schema_entry( $key, 'datetime', self::DATE_OPERATORS );
		}
		foreach ( self::PERSON_KEYS as $key ) {
			$schema[ $key ] = self::schema_entry( $key, 'person', self::PERSON_OPERATORS );
		}
		return $schema;
	}

	public static function is_system_field( string $key ): bool {
		return isset( self::DATE_COLUMNS[ $key ] ) || in_array( $key, self::PERSON_KEYS, true );
	}

	public static function is_person_field( string $key ): bool {
		return in_array( $key, self::PERSON_KEYS, true );
	}

	/**
	 * Builds a prepared WHERE predicate for one filter on a built-in property.
	 *
	 * @param string $key      `created_at`, `modified_at`, `created_by` or `modified_by`.
	 * @param string $operator Filter operator, already checked against the schema.
	 * @param mixed  $value    Raw filter value.
	 * @param string $posts    Posts table name or alias.
	 */
	public static function where( string $key, string $operator, mixed $value, string $posts ): string|WP_Error {
		global $wpdb;

		if ( self::is_person_field( $key ) ) {
			$column = self::person_expression( $key, $posts );
			if ( 'is' === $operator || 'isNot' === $operator ) {
				$user_id = self::user_id_value( $value );
				if ( is_wp_error( $user_id ) ) {
					return $user_id;
				}
				$compare = 'is' === $operator ? '=' : '!=';
				// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
				return $wpdb->prepare( "{$column} {$compare} %d", $user_id );
			}

			$user_ids = self::user_id_values( $value );
			if ( is_wp_error( $user_ids ) ) {
				return $user_ids;
			}
			$compare = 'isAny' === $operator ? 'IN' : 'NOT IN';
			return "{$column} {$compare} (" . implode( ', ', $user_ids ) . ')';
		}

		$column = "{$posts}." . self::DATE_COLUMNS[ $key ];
		if ( 'between' === $operator ) {
			if ( ! is_array( $value ) || count( $value ) !== 2 ) {
				return self::invalid( __( 'Operator "between" requires exactly two values.', 'cortext' ) );
			}
			$range = is_scalar( $value[0] ) && is_scalar( $value[1] ) ? DateTimeValue::range( (string) $value[0], (string) $value[1] ) : null;
			if ( null === $range ) {
				return self::invalid( __( 'Datetime filter value must be parseable.', 'cortext' ) );
			}
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			return $wpdb->prepare( "{$column} BETWEEN %s AND %s", $range[0]->format( 'Y-m-d H:i:s' ), $range[1]->format( 'Y-m-d H:i:s' ) );
		}

		if ( 'is' === $operator || 'on' === $operator ) {
			$bounds = is_scalar( $value ) ? DateTimeValue::site_day_bounds( (string) $value ) : null;
			if ( null === $bounds ) {
				return self::invalid( __( 'Date filter value must be parseable.', 'cortext' ) );
			}
			// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			return $wpdb->prepare( "{$column} >= %s AND {$column} < %s", $bounds[0]->format( 'Y-m-d H:i:s' ), $bounds[1]->format( 'Y-m-d H:i:s' ) );
		}

		$date = self::gmt_datetime( $value );
		if ( is_wp_error( $date ) ) {
			return $date;
		}
		$compare = 'before' === $operator ? '<' : '>';
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return $wpdb->prepare( "{$column} {$compare} %s", $date );
	}

	/**
	 * ORDER BY term that sorts rows by the person's display name, without a
	 * tie-break so callers can chain more terms after it.
	 *
	 * @param string $key       `created_by` or `modified_by`.
	 * @param string $direction `ASC` or `DESC`.
	 * @param string $posts     Posts table name or alias.
	 */
	public static function person_orderby( string $key, string $direction, string $posts ): string {
		global $wpdb;

		$user_id = self::person_expression( $key, $posts );
		return "(SELECT cortext_sort_user.display_name FROM {$wpdb->users} AS cortext_sort_user WHERE cortext_sort_user.ID = {$user_id}) {$direction}";
	}

	/**
	 * SQL for the user ID behind a person property. Last edited by falls back
	 * to the author, matching `DocumentLastEditor::user_id()`.
	 *
	 * @param string $key   `created_by` or `modified_by`.
	 * @param string $posts Posts table name or alias.
	 */
	private static function person_expression( string $key, string $posts ): string {
		if ( 'created_by' === $key ) {
			return "{$posts}.post_author";
		}

		global $wpdb;

		$meta_key = DocumentLastEditor::META_KEY;
		return "COALESCE((SELECT CAST(cortext_editor.meta_value AS UNSIGNED) FROM {$wpdb->postmeta} AS cortext_editor WHERE cortext_editor.post_id = {$posts}.ID AND cortext_editor.meta_key = '{$meta_key}' LIMIT 1), {$posts}.post_author)";
	}

	/**
	 * Schema entry for one built-in property.
	 *
	 * @param string   $key       Property key.
	 * @param string   $type      Query type.
	 * @param string[] $operators Supported filter operators.
	 * @return array{id:int,key:string,type:string,sortable:bool,filterable:bool,operators:string[],system:bool}
	 */
	private static function schema_entry( string $key, string $type, array $operators ): array {
		return array(
			'id'         => 0,
			'key'        => $key,
			'type'       => $type,
			'sortable'   => true,
			'filterable' => true,
			'operators'  => $operators,
			'system'     => true,
		);
	}

	private static function user_id_value( mixed $value ): int|WP_Error {
		if ( ! is_numeric( $value ) || (int) $value < 1 ) {
			return self::invalid( __( 'Person filters need a user ID.', 'cortext' ) );
		}
		return (int) $value;
	}

	/**
	 * Normalizes a list of user IDs.
	 *
	 * @param mixed $value Raw filter value.
	 * @return int[]|WP_Error
	 */
	private static function user_id_values( mixed $value ): array|WP_Error {
		$ids = array();
		foreach ( is_array( $value ) ? $value : array( $value ) as $item ) {
			$id = self::user_id_value( $item );
			if ( is_wp_error( $id ) ) {
				return $id;
			}
			$ids[] = $id;
		}
		if ( count( $ids ) === 0 ) {
			return self::invalid( __( 'Person filters need a user ID.', 'cortext' ) );
		}
		return array_values( array_unique( $ids ) );
	}

	/**
	 * Returns the UTC `Y-m-d H:i:s` form of a filter value. Text without an
	 * offset is a time on the site's clock, like datetime properties.
	 *
	 * @param mixed $value Raw filter value.
	 */
	private static function gmt_datetime( mixed $value ): string|WP_Error {
		$moment = is_scalar( $value ) ? DateTimeValue::moment( (string) $value ) : null;
		if ( null === $moment ) {
			return self::invalid( __( 'Datetime filter value must be parseable.', 'cortext' ) );
		}
		return $moment->format( 'Y-m-d H:i:s' );
	}

	private static function invalid( string $message ): WP_Error {
		return new WP_Error( 'cortext_invalid_filter', $message, array( 'status' => 400 ) );
	}
}
