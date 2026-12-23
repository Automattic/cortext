<?php
/**
 * Evaluates compiled Cortext formula ASTs.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Formula;

// phpcs:disable Generic.Commenting.DocComment.MissingShort
// phpcs:disable Squiz.Commenting.FunctionComment.MissingParamTag,Squiz.Commenting.FunctionComment.ParamNameNoMatch,Squiz.Commenting.FunctionComment.IncorrectTypeHint,Squiz.Commenting.FunctionCommentThrowTag.Missing,Squiz.Commenting.FunctionComment.SpacingAfterParamType
// phpcs:disable WordPress.Security.EscapeOutput.ExceptionNotEscaped

use Cortext\Fields\DateValue;
use Cortext\FieldValues\DateTimeValue;
use Cortext\PostType\DocumentLastEditor;
use Cortext\Relations;
use Cortext\Rest\RowsController;
use WP_Post;

final class Evaluator {

	/**
	 * Reads rollups, which formulas read as the value they give.
	 *
	 * @var RowsController|null
	 */
	private ?RowsController $rows_controller = null;

	/**
	 * Values the `lets()` being evaluated bound, by name.
	 *
	 * @var array<string,array{value:mixed,type:string}>
	 */
	private array $scope = array();

	/**
	 * @param LiveValues|null $live Set for public reads, which calculate
	 *                              volatile formulas instead of reading what
	 *                              was stored, and read linked documents as
	 *                              the relation column shows them to the
	 *                              reader: none from a collection they can't
	 *                              list, and no draft or archived ones.
	 */
	public function __construct( private ?LiveValues $live = null ) {}

	/**
	 * @param array<string,mixed> $ast Compiled formula AST.
	 * @return array{value:mixed,type:string}
	 * @throws FormulaEvalError When evaluation fails.
	 */
	public function evaluate( array $ast, WP_Post $row ): array {
		return $this->evaluate_node( $ast, $row );
	}

	/**
	 * @param array<string,mixed> $node
	 * @return array{value:mixed,type:string}
	 */
	private function evaluate_node( array $node, WP_Post $row ): array {
		return match ( $node['node'] ?? '' ) {
			'literal' => array(
				'value' => $node['value'] ?? null,
				'type'  => (string) ( $node['type'] ?? 'text' ),
			),
			'prop' => $this->evaluate_prop( $node, $row ),
			'list' => array(
				'value' => array_map(
					fn( array $item ): mixed => $this->evaluate_node( $item, $row )['value'],
					array_values( (array) ( $node['items'] ?? array() ) )
				),
				'type'  => (string) ( $node['type'] ?? 'list:any' ),
			),
			'var' => $this->scope[ (string) ( $node['name'] ?? '' ) ] ?? array(
				'value' => null,
				'type'  => (string) ( $node['type'] ?? 'text' ),
			),
			'unary' => $this->evaluate_unary( $node, $row ),
			'binary' => $this->evaluate_binary( $node, $row ),
			'call' => $this->evaluate_call( $node, $row ),
			default => throw new FormulaEvalError(
				'cortext_formula_invalid_ast',
				__( 'Couldn\'t calculate this formula.', 'cortext' )
			),
		};
	}

	/**
	 * @param array<string,mixed> $node
	 * @return array{value:mixed,type:string}
	 */
	private function evaluate_prop( array $node, WP_Post $row ): array {
		$type = (string) ( $node['type'] ?? 'text' );
		if ( isset( $node['of'] ) ) {
			// A property of a document a relation links to. No document, like
			// first() of an empty relation, reads as empty: get_post( 0 )
			// would give the global post.
			$document_id = (int) $this->evaluate_node( (array) $node['of'], $row )['value'];
			$document    = $document_id > 0 ? get_post( $document_id ) : null;
			unset( $node['of'] );
			if ( $document instanceof WP_Post ) {
				return $this->evaluate_prop( $node, $document );
			}
			return array(
				'value' => Functions::is_list( $type ) ? array() : null,
				'type'  => $type,
			);
		}
		if ( 'system' === ( $node['source'] ?? '' ) ) {
			$key = (string) ( $node['key'] ?? '' );
			return array(
				'value' => match ( $key ) {
					'title' => $row->post_title,
					'created_at' => $this->format_gmt_date( $row->post_date_gmt ),
					'modified_at' => $this->format_gmt_date( $row->post_modified_gmt ),
					'created_by' => $this->display_name( (int) $row->post_author ),
					'modified_by' => $this->display_name( DocumentLastEditor::user_id( $row ) ),
					default => null,
				},
				'type'  => $type,
			);
		}

		$field_id = (int) ( $node['field_id'] ?? 0 );
		if ( $field_id < 1 ) {
			return array(
				'value' => null,
				'type'  => $type,
			);
		}
		if ( Functions::is_list( $type ) ) {
			return array(
				'value' => $this->list_field_values( $row->ID, $field_id, (string) ( $node['field_type'] ?? '' ) ),
				'type'  => $type,
			);
		}
		if ( 'rollup' === ( $node['field_type'] ?? '' ) ) {
			// Calculated when read, like the rollup shows it. A number or a
			// date: the compiler leaves out rollups with several values. A
			// formula in another collection isn't compiled again when the
			// rollup changes, so one that now gives a list reads as empty.
			$this->rows_controller ??= new RowsController();
			$value                   = $this->rows_controller->rollup_value( $row->ID, $field_id, null !== $this->live );
			if ( ! is_scalar( $value ) ) {
				$value = null;
			}
			return array(
				'value' => 'number' === $type && is_numeric( $value ) ? (float) $value : $value,
				'type'  => $type,
			);
		}
		$stored = null !== $this->live
			? $this->live->value( $row, $field_id )
			: get_post_meta( $row->ID, Relations::meta_key( $field_id ), true );
		if ( 'date' === $type || 'datetime' === $type ) {
			// A range reads as its start. `end` rides along for dateEnd().
			$parts = DateValue::parse( $stored, $type );
			return array(
				'value' => $parts['start'] ?? null,
				'type'  => $type,
				'end'   => $parts['end'] ?? null,
			);
		}
		return array(
			'value' => $this->typed_value( $stored, $type ),
			'type'  => $type,
		);
	}

	/**
	 * @param array<string,mixed> $node
	 * @return array{value:mixed,type:string}
	 */
	private function evaluate_unary( array $node, WP_Post $row ): array {
		$value = $this->evaluate_node( (array) $node['argument'], $row );
		if ( 'not' === ( $node['operator'] ?? '-' ) ) {
			return array(
				'value' => empty( $value['value'] ),
				'type'  => 'checkbox',
			);
		}
		if ( 'number' !== $value['type'] ) {
			throw new FormulaEvalError(
				'cortext_formula_type_mismatch',
				__( 'The minus sign can only be used with a number.', 'cortext' )
			);
		}
		return array(
			'value' => -1 * (float) ( $value['value'] ?? 0 ),
			'type'  => 'number',
		);
	}

	/**
	 * @param array<string,mixed> $node
	 * @return array{value:mixed,type:string}
	 */
	private function evaluate_binary( array $node, WP_Post $row ): array {
		$left     = $this->evaluate_node( (array) $node['left'], $row );
		$operator = (string) $node['operator'];

		// The right side only runs when it decides the result.
		if ( 'and' === $operator || 'or' === $operator ) {
			$value = ! empty( $left['value'] );
			if ( ( 'and' === $operator ) === $value ) {
				$value = ! empty( $this->evaluate_node( (array) $node['right'], $row )['value'] );
			}
			return array(
				'value' => $value,
				'type'  => 'checkbox',
			);
		}

		$right = $this->evaluate_node( (array) $node['right'], $row );

		if ( in_array( $operator, array( '=', '==', '!=', '>', '<', '>=', '<=' ), true ) ) {
			return array(
				'value' => $this->compare_values( $left, $right, $operator ),
				'type'  => 'checkbox',
			);
		}

		if ( '+' === $operator && ( 'text' === $left['type'] || 'text' === $right['type'] ) ) {
			return array(
				'value' => Functions::to_text( $left ) . Functions::to_text( $right ),
				'type'  => 'text',
			);
		}

		if ( 'number' !== $left['type'] || 'number' !== $right['type'] ) {
			throw new FormulaEvalError(
				'cortext_formula_type_mismatch',
				__( 'Math operators only work with numbers.', 'cortext' )
			);
		}

		$a = (float) ( $left['value'] ?? 0 );
		$b = (float) ( $right['value'] ?? 0 );
		if ( in_array( $operator, array( '/', '%' ), true ) && 0.0 === $b ) {
			throw new FormulaEvalError(
				'cortext_formula_divide_by_zero',
				__( 'You can\'t divide by zero.', 'cortext' )
			);
		}

		return array(
			'value' => match ( $operator ) {
				'+' => $a + $b,
				'-' => $a - $b,
				'*' => $a * $b,
				'/' => $a / $b,
				'%' => fmod( $a, $b ),
				'^' => Functions::finite( $a ** $b ),
				default => null,
			},
			'type'  => 'number',
		);
	}

	/**
	 * @param array<string,mixed> $node
	 * @return array{value:mixed,type:string}
	 */
	private function evaluate_call( array $node, WP_Post $row ): array {
		$name = (string) ( $node['name'] ?? '' );
		if ( 'if' === $name ) {
			return $this->evaluate_if_call( $node, $row );
		}
		if ( 'ifs' === $name ) {
			return $this->evaluate_ifs_call( $node, $row );
		}
		if ( 'lets' === $name ) {
			return $this->evaluate_lets_call( $node, $row );
		}
		if ( in_array( $name, array( 'map', 'filter', 'find', 'findindex', 'some', 'every' ), true ) ) {
			return $this->evaluate_item_call( $name, $node, $row );
		}
		if ( 'id' === $name ) {
			$args = (array) ( $node['args'] ?? array() );
			$id   = array() === $args ? $row->ID : (int) $this->evaluate_node( (array) $args[0], $row )['value'];
			return array(
				'value' => $id > 0 ? (string) $id : null,
				'type'  => 'text',
			);
		}

		$args   = array_map(
			fn( array $arg ): array => $this->evaluate_node( $arg, $row ),
			(array) $node['args']
		);
		$result = Functions::evaluate( (string) $node['name'], $args );
		// parseDate() of text that isn't written in the formula is typed as a
		// date and time, even when the text has no time.
		if ( 'datetime' === ( $node['type'] ?? '' ) && 'date' === $result['type'] && null !== $result['value'] ) {
			$result = array(
				'value' => DateTimeValue::normalize( (string) $result['value'] ),
				'type'  => 'datetime',
			);
		}
		return $result;
	}

	/**
	 * @param array<string,mixed> $node
	 * @return array{value:mixed,type:string}
	 */
	private function evaluate_if_call( array $node, WP_Post $row ): array {
		$args = array_values( (array) ( $node['args'] ?? array() ) );
		if ( 3 !== count( $args ) ) {
			throw new FormulaEvalError(
				'cortext_formula_invalid_arity',
				__( 'if() needs condition, then, and else values.', 'cortext' )
			);
		}

		$condition = $this->evaluate_node( (array) $args[0], $row );
		$branch    = ! empty( $condition['value'] ) ? $args[1] : $args[2];
		$result    = $this->evaluate_node( (array) $branch, $row );
		$type      = (string) ( $node['type'] ?? $result['type'] );

		$value = array(
			'value' => $result['value'] ?? null,
			'type'  => '' !== $type ? $type : (string) $result['type'],
		);
		// Keep a date range's end so dateEnd() still reads it through if().
		if ( isset( $result['end'] ) ) {
			$value['end'] = $result['end'];
		}
		return $value;
	}

	/**
	 * Runs the value of the first condition that's true, or the last value
	 * when none is.
	 *
	 * @param array<string,mixed> $node
	 * @return array{value:mixed,type:string}
	 */
	private function evaluate_ifs_call( array $node, WP_Post $row ): array {
		$args  = array_values( (array) ( $node['args'] ?? array() ) );
		$last  = count( $args ) - 1;
		$index = $last;
		for ( $i = 0; $i < $last; $i += 2 ) {
			if ( ! empty( $this->evaluate_node( (array) $args[ $i ], $row )['value'] ) ) {
				$index = $i + 1;
				break;
			}
		}
		return $this->evaluate_node( (array) $args[ $index ], $row );
	}

	/**
	 * Runs the second argument for each item of the list in the first, with
	 * the item as `current` and its position as `index`.
	 *
	 * @param array<string,mixed> $node
	 * @return array{value:mixed,type:string}
	 */
	private function evaluate_item_call( string $name, array $node, WP_Post $row ): array {
		$args      = array_values( (array) ( $node['args'] ?? array() ) );
		$list      = $this->evaluate_node( (array) $args[0], $row );
		$item_type = Functions::item_type( (string) $list['type'] );
		$type      = (string) ( $node['type'] ?? 'text' );
		$items     = is_array( $list['value'] ) ? array_values( $list['value'] ) : array();
		$outer     = $this->scope;
		$results   = array();
		try {
			foreach ( $items as $index => $item ) {
				$this->scope['current'] = array(
					'value' => $item,
					'type'  => $item_type,
				);
				$this->scope['index']   = array(
					'value' => (float) $index,
					'type'  => 'number',
				);
				$result                 = $this->evaluate_node( (array) $args[1], $row )['value'];
				if ( 'map' === $name ) {
					$results[] = $result;
					continue;
				}
				$matches = ! empty( $result );
				if ( $matches && in_array( $name, array( 'find', 'findindex', 'some' ), true ) ) {
					return array(
						'value' => match ( $name ) {
							'find' => $item,
							'findindex' => (float) $index,
							default => true,
						},
						'type'  => $type,
					);
				}
				if ( ! $matches && 'every' === $name ) {
					return array(
						'value' => false,
						'type'  => $type,
					);
				}
				if ( $matches ) {
					$results[] = $item;
				}
			}
		} finally {
			$this->scope = $outer;
		}

		return array(
			'value' => match ( $name ) {
				'map', 'filter' => $results,
				'findindex' => -1.0,
				'some' => false,
				'every' => true,
				default => null,
			},
			'type'  => $type,
		);
	}

	/**
	 * Binds each name to its value in turn, then runs the last argument.
	 *
	 * @param array<string,mixed> $node
	 * @return array{value:mixed,type:string}
	 */
	private function evaluate_lets_call( array $node, WP_Post $row ): array {
		$args  = array_values( (array) ( $node['args'] ?? array() ) );
		$last  = count( $args ) - 1;
		$outer = $this->scope;
		try {
			for ( $i = 0; $i < $last; $i += 2 ) {
				$this->scope[ (string) ( $args[ $i ]['name'] ?? '' ) ] = $this->evaluate_node( (array) $args[ $i + 1 ], $row );
			}
			return $this->evaluate_node( (array) $args[ $last ], $row );
		} finally {
			$this->scope = $outer;
		}
	}

	/**
	 * @param array{value:mixed,type:string} $left
	 * @param array{value:mixed,type:string} $right
	 */
	private function compare_values( array $left, array $right, string $operator ): bool {
		$a = $left['value'] ?? null;
		$b = $right['value'] ?? null;

		if ( in_array( $left['type'], array( 'date', 'datetime' ), true ) && in_array( $right['type'], array( 'date', 'datetime' ), true ) ) {
			$a = strtotime( (string) $a );
			$b = strtotime( (string) $b );
		}

		if ( 'number' === $left['type'] && 'number' === $right['type'] ) {
			$a = (float) $a;
			$b = (float) $b;
		}

		return match ( $operator ) {
			'=', '==' => $a == $b, // phpcs:ignore Universal.Operators.StrictComparisons.LooseEqual
			'!=' => $a != $b, // phpcs:ignore Universal.Operators.StrictComparisons.LooseNotEqual
			'>' => $a > $b,
			'<' => $a < $b,
			'>=' => $a >= $b,
			'<=' => $a <= $b,
			default => false,
		};
	}

	private function typed_value( mixed $value, string $type ): mixed {
		if ( '' === $value || null === $value ) {
			return 'checkbox' === $type ? false : null;
		}
		return match ( $type ) {
			'number' => is_numeric( $value ) ? (float) $value : null,
			'checkbox' => Relations::is_truthy( $value ),
			default => (string) $value,
		};
	}

	/**
	 * A multi-select's options, the file names of a files property, or the
	 * documents a relation links to, leaving out those in Trash, and for
	 * public reads the draft and archived ones too.
	 *
	 * @return array<int,string|int>
	 */
	private function list_field_values( int $row_id, int $field_id, string $field_type ): array {
		if ( 'relation' === $field_type ) {
			if ( null !== $this->live && ! self::can_read_collection( (int) get_post_meta( $field_id, 'related_collection_id', true ) ) ) {
				return array();
			}
			$ids = Relations::relation_values( $row_id, $field_id );
			// One query for the documents and one for their properties, which
			// current.prop() reads next.
			_prime_post_caches( $ids, false, true );
			$hidden = Relations::hidden_target_statuses( null !== $this->live );
			return array_values(
				array_filter(
					$ids,
					static function ( int $id ) use ( $hidden ): bool {
						$document = get_post( $id );
						return $document instanceof WP_Post && ! in_array( $document->post_status, $hidden, true );
					}
				)
			);
		}
		$values = array_values(
			array_filter(
				(array) get_post_meta( $row_id, Relations::meta_key( $field_id ), false ),
				static fn( mixed $value ): bool => '' !== $value && null !== $value
			)
		);
		if ( 'files' !== $field_type ) {
			return array_map( 'strval', $values );
		}
		return array_values(
			array_filter(
				array_map(
					static fn( mixed $id ): string => wp_basename( (string) get_attached_file( (int) $id ) ),
					$values
				)
			)
		);
	}

	/**
	 * Whether the reader may list the collection a relation links to, the
	 * rule the relation and rollup columns follow.
	 */
	private static function can_read_collection( int $collection_id ): bool {
		return $collection_id > 0
			&& ( is_post_publicly_viewable( $collection_id ) || current_user_can( 'read_post', $collection_id ) );
	}

	private function display_name( int $user_id ): string {
		$user = $user_id > 0 ? get_userdata( $user_id ) : false;
		return $user ? (string) $user->display_name : '';
	}

	private function format_gmt_date( ?string $mysql_gmt ): string {
		if ( ! $mysql_gmt || '0000-00-00 00:00:00' === $mysql_gmt ) {
			return '';
		}
		$timestamp = strtotime( $mysql_gmt . ' UTC' );
		return false === $timestamp ? '' : gmdate( DATE_RFC3339, $timestamp );
	}
}
