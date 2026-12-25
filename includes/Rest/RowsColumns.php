<?php
/**
 * Places the rows of a board in its columns, a part of each at a time.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\FieldTypeConverter;
use Cortext\Fields\OptionGroups;

/**
 * A board asks for the first cards of every column in one request, and for
 * more of one as someone scrolls it. Every column comes with its total.
 *
 * A column's key is `option:<value>`, `group:<id>` for a Status by its groups,
 * or `none` for the rows without a value. Only the ones with rows come: the
 * app adds the property's other options.
 */
final class RowsColumns {

	private const NO_VALUE = 'none';

	private const TYPES = array( 'select', 'multiselect' );

	/**
	 * Set up.
	 *
	 * @param array $field Entry in RowsFilterQuery::field_schema_for().
	 * @param array $asked The request's `columns`.
	 */
	private function __construct(
		private readonly array $field,
		private readonly array $asked
	) {}

	/**
	 * The request arg.
	 */
	public static function arg(): array {
		return array(
			'type'                 => 'object',
			'default'              => null,
			'additionalProperties' => false,
			'properties'           => array(
				// The property with a column for each option, and whether a
				// Status has them by group instead. A published view brings
				// its own.
				'field' => array( 'type' => 'string' ),
				'by'    => array(
					'type' => 'string',
					'enum' => array( 'option', 'group' ),
				),
				// Rows in each column.
				'size'  => array(
					'type'    => 'integer',
					'minimum' => 1,
					'maximum' => 100,
				),
				// One column, from its row number `from` on.
				'only'  => array( 'type' => 'string' ),
				'from'  => array(
					'type'    => 'integer',
					'minimum' => 0,
				),
				// Columns that already show more than `size`.
				'sizes' => array(
					'type'  => 'array',
					'items' => array(
						'type'                 => 'object',
						'additionalProperties' => false,
						'properties'           => array(
							'key'  => array( 'type' => 'string' ),
							'size' => array(
								'type'    => 'integer',
								'minimum' => 1,
								'maximum' => 2000,
							),
						),
					),
				),
				// Rows to bring even when their column's part doesn't reach
				// them, such as one just moved there.
				'keep'  => array(
					'type'     => 'array',
					'items'    => array( 'type' => 'integer' ),
					'maxItems' => 50,
				),
			),
		);
	}

	/**
	 * The columns a request asks for, or null when it asks for none or the
	 * property can't make them.
	 *
	 * @param mixed $asked  The request's `columns`.
	 * @param array $schema Field schema from RowsFilterQuery::field_schema_for().
	 */
	public static function from_request( mixed $asked, array $schema ): ?self {
		$field = is_array( $asked ) ? $schema[ $asked['field'] ?? '' ] ?? null : null;
		return in_array( $field['type'] ?? '', self::TYPES, true ) ? new self( $field, $asked ) : null;
	}

	/**
	 * The part of each column asked for.
	 *
	 * @param int[] $ids Every row of the view, in its order.
	 * @return array{ids:int[],columns:array<int,array{key:string,total:int,ids:int[],tail:int[]}>} The rows in those parts, in
	 *         the view's order, and the columns. A column's `tail` holds the rows to keep that go after its part.
	 */
	public function part( array $ids ): array {
		$rows_of = $this->rows_by_column( $ids );
		if ( isset( $this->asked['only'] ) ) {
			$rows_of = array( $this->asked['only'] => $rows_of[ $this->asked['only'] ] ?? array() );
		}
		$sizes   = array_column( $this->asked['sizes'] ?? array(), 'size', 'key' );
		$keep    = $this->asked['keep'] ?? array();
		$from    = isset( $this->asked['only'] ) ? $this->asked['from'] ?? 0 : 0;
		$columns = array();
		$shown   = array();
		foreach ( $rows_of as $key => $rows ) {
			$size = $sizes[ $key ] ?? $this->asked['size'] ?? 25;
			// A row to keep right after the part belongs to it.
			while ( in_array( $rows[ $from + $size ] ?? null, $keep, true ) ) {
				++$size;
			}
			$part      = array_slice( $rows, $from, $size );
			$tail      = array_values( array_intersect( array_slice( $rows, $from + $size ), $keep ) );
			$shown    += array_fill_keys( $part, true ) + array_fill_keys( $tail, true );
			$columns[] = array(
				'key'   => (string) $key,
				'total' => count( $rows ),
				'ids'   => $part,
				'tail'  => $tail,
			);
		}
		return array(
			'ids'     => array_values( array_filter( $ids, static fn( int $id ): bool => isset( $shown[ $id ] ) ) ),
			'columns' => $columns,
		);
	}

	/**
	 * Every row in the column of each value it has.
	 *
	 * @param int[] $ids Row IDs.
	 * @return array<string,int[]>
	 */
	private function rows_by_column( array $ids ): array {
		$group_of = 'group' === ( $this->asked['by'] ?? '' ) && OptionGroups::is_status( (int) $this->field['id'] );
		$options  = RowsGroups::options( (int) $this->field['id'] );
		$values   = array_map( 'strval', array_keys( $options ) );
		$stored   = RowsGroups::meta_values( $this->field['key'] );
		$rows_of  = array();
		foreach ( $ids as $id ) {
			$keys = array();
			foreach ( self::shown_values( $this->field['type'], $stored[ $id ] ?? array(), $values ) as $value ) {
				$group        = $options[ $value ]['group'] ?? null;
				$key          = $group_of && null !== $group
					? 'group:' . ( in_array( $group, OptionGroups::IDS, true ) ? $group : OptionGroups::IDS[0] )
					: "option:{$value}";
				$keys[ $key ] = true;
			}
			foreach ( count( $keys ) > 0 ? array_keys( $keys ) : array( self::NO_VALUE ) as $key ) {
				$rows_of[ $key ][] = $id;
			}
		}
		return $rows_of;
	}

	/**
	 * The options a row shows for the values it has stored. One that isn't an
	 * option anymore is left out, and so is text from before the property
	 * changed type, except for the options it names.
	 *
	 * @param string   $type    `select` or `multiselect`.
	 * @param string[] $stored  Stored values.
	 * @param string[] $options The property's options.
	 * @return string[]
	 */
	public static function shown_values( string $type, array $stored, array $options ): array {
		$is_single = 'select' === $type;
		$stored    = $is_single ? array( trim( $stored[0] ?? '' ) ) : $stored;
		$known     = count( $options ) > 0 ? array_intersect( $stored, $options ) : array_filter( $stored, static fn( string $value ): bool => '' !== $value );
		if ( count( $known ) > 0 || count( $stored ) !== 1 || 1 !== preg_match( '/[\n,;]/', $stored[0] ) ) {
			return array_values( $known );
		}
		$tokens = FieldTypeConverter::split_tokens( $stored[0] );
		return array_values( array_intersect( $is_single ? array_slice( $tokens, 0, 1 ) : $tokens, $options ) );
	}
}
