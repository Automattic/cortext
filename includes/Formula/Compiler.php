<?php
/**
 * Compiles formula expressions into ID-resolved ASTs.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Formula;

// phpcs:disable Generic.Commenting.DocComment.MissingShort
// phpcs:disable Squiz.Commenting.FunctionComment.MissingParamTag,Squiz.Commenting.FunctionComment.ParamNameNoMatch,Squiz.Commenting.FunctionComment.IncorrectTypeHint,Squiz.Commenting.FunctionCommentThrowTag.Missing,Squiz.Commenting.FunctionComment.SpacingAfterParamType
// phpcs:disable WordPress.Security.EscapeOutput.ExceptionNotEscaped

use Cortext\Fields\FieldTypeRegistry;
use Cortext\MetaJson;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use WP_Post;

final class Compiler {

	private const MAX_AST_DEPTH = 64;
	private const MAX_AST_NODES = 512;

	/**
	 * Functions that are another name for an operator, like `add(a, b)`
	 * for `a + b`.
	 */
	private const OPERATOR_FUNCTIONS = array(
		'add'      => '+',
		'subtract' => '-',
		'multiply' => '*',
		'divide'   => '/',
		'mod'      => '%',
		'pow'      => '^',
		'equal'    => '==',
		'unequal'  => '!=',
		'and'      => 'and',
		'or'       => 'or',
	);

	/**
	 * Types of the names `let()` and `lets()` bind where the compiler is.
	 *
	 * @var array<string,string>
	 */
	private array $scope = array();

	/**
	 * Functions that run their second argument once for each item of the
	 * list in their first, which reads the item as `current` and its
	 * position as `index`.
	 */
	private const ITEM_FUNCTIONS = array( 'map', 'filter', 'find', 'findindex', 'some', 'every' );

	/**
	 * Property types a formula reads as a list of text.
	 */
	private const LIST_PROPERTY_TYPES = array( 'multiselect', 'files' );

	/**
	 * Fields of the collections relations link to, keyed like the type of
	 * the documents they hold (`page:<key>`), read the first time a formula
	 * asks for one of their properties.
	 *
	 * @var array<string,callable():array>
	 */
	private array $related_fields = array();

	/**
	 * Type of the entry a collection's fields get for its documents' title,
	 * keyed 0, when the collection gives the title another name.
	 */
	private const TITLE_TYPE = 'title';

	private const SYSTEM_PROPS = array(
		'Title'          => array(
			'key'  => 'title',
			'type' => 'text',
		),
		'Created'        => array(
			'key'  => 'created_at',
			'type' => 'datetime',
		),
		'Last edited'    => array(
			'key'  => 'modified_at',
			'type' => 'datetime',
		),
		'Created by'     => array(
			'key'  => 'created_by',
			'type' => 'text',
		),
		'Last edited by' => array(
			'key'  => 'modified_by',
			'type' => 'text',
		),
	);

	/**
	 * Whether formulas read `$name` as a built-in property, which a property
	 * of that name can't be read past.
	 *
	 * @param string $name Property name.
	 */
	public static function is_system_prop( string $name ): bool {
		return isset( self::SYSTEM_PROPS[ $name ] );
	}

	/**
	 * Stores the compiled formula metadata on a field post.
	 *
	 * @param int    $field_id   Formula field post ID.
	 * @param string $expression Formula expression text.
	 * @param array  $compiled   Compiled formula.
	 */
	public static function persist( int $field_id, string $expression, array $compiled ): void {
		update_post_meta( $field_id, 'expression', wp_slash( $expression ) );
		update_post_meta( $field_id, 'formula_result_type', $compiled['result_type'] );
		update_post_meta( $field_id, 'formula_ast', wp_slash( MetaJson::encode( $compiled['ast'] ) ) );
		update_post_meta( $field_id, 'formula_dep_field_ids', wp_slash( MetaJson::encode( $compiled['deps'] ) ) );
		update_post_meta( $field_id, 'formula_resolved_refs', wp_slash( MetaJson::encode( $compiled['refs'] ) ) );
		update_post_meta( $field_id, 'formula_is_volatile', ! empty( $compiled['volatile'] ) ? '1' : '0' );
	}

	/**
	 * Reads the references a formula resolved last time it was compiled, so a
	 * renamed property still resolves to the same field.
	 *
	 * @param int $field_id Formula field post ID.
	 * @return array<string,array<string,mixed>>
	 */
	public static function stored_refs( int $field_id ): array {
		$raw = (string) get_post_meta( $field_id, 'formula_resolved_refs', true );
		if ( '' === $raw ) {
			return array();
		}
		$decoded = json_decode( $raw, true );
		return is_array( $decoded ) ? $decoded : array();
	}

	/**
	 * @return array{ast:array<string,mixed>,deps:int[],result_type:string,volatile:bool,refs:array<string,array<string,mixed>>}
	 * @throws FormulaParseError When the expression is invalid.
	 */
	public function compile( string $expression, int $collection_id, int $self_field_id = 0, array $previous_refs = array(), array $formula_overrides = array() ): array {
		$compiled = $this->compile_with_fields( $expression, $this->collection_field_map( $collection_id, $formula_overrides ), $self_field_id, $previous_refs );
		$this->assert_no_cycle( $collection_id, $self_field_id, $compiled['deps'] );
		return $compiled;
	}

	/**
	 * Compiles a formula against fields given in the shape of
	 * `collection_field_map()`, which may not exist yet, like the ones an
	 * import preview expects to create. Cycles through stored formulas
	 * aren't checked, since there may be none to read.
	 *
	 * @param string $expression    Formula expression text.
	 * @param array  $field_map     Fields keyed by id; see `field_entry()`.
	 * @param int    $self_field_id The formula's own field id, if any.
	 * @param array  $previous_refs References resolved last time.
	 * @return array{ast:array<string,mixed>,deps:int[],result_type:string,volatile:bool,refs:array<string,array<string,mixed>>}
	 * @throws FormulaParseError When the expression is invalid.
	 */
	public function compile_with_fields( string $expression, array $field_map, int $self_field_id = 0, array $previous_refs = array() ): array {
		$tokens  = ( new Lexer() )->tokenize( $expression );
		$raw_ast = ( new Parser( $tokens ) )->parse();
		$this->assert_ast_limits( $raw_ast );
		$resolved = $this->resolve_node( $raw_ast, $field_map, $self_field_id, $previous_refs );
		if ( Functions::is_list( $resolved['type'] ) || Functions::is_page( $resolved['type'] ) ) {
			// A property shows one value, so a list ends up as its items in a
			// line, and a document as its title.
			$resolved['node'] = array(
				'node' => 'call',
				'name' => 'format',
				'args' => array( $resolved['node'] ),
				'type' => 'text',
			);
			$resolved['type'] = 'text';
		}

		return array(
			'ast'         => $resolved['node'],
			'deps'        => array_values( array_unique( array_map( 'intval', $resolved['deps'] ) ) ),
			'result_type' => (string) $resolved['type'],
			'volatile'    => ! empty( $resolved['volatile'] ),
			'refs'        => $resolved['refs'],
		);
	}

	/**
	 * One field as a formula reads it, for `compile_with_fields()`.
	 *
	 * @param int    $id          Field id.
	 * @param string $title       Field title, which `prop()` names.
	 * @param string $type        Field type.
	 * @param string $result_type Type of the values it holds: its own type,
	 *                            except for a formula's result.
	 * @param bool          $volatile       Whether it's a formula that changes with time.
	 * @param string        $related_key    For a relation, a key for the collection it links to.
	 * @param callable|null $related_fields For a relation, gives that collection's fields in this shape.
	 * @return array{id:int,title:string,type:string,result_type:string,volatile:bool,related_key:string,related_fields:callable|null}
	 */
	public static function field_entry( int $id, string $title, string $type, string $result_type, bool $volatile = false, string $related_key = '', ?callable $related_fields = null ): array {
		return array(
			'id'             => $id,
			'title'          => $title,
			'type'           => $type,
			'result_type'    => self::formula_result_type_for_reference( $result_type ),
			'volatile'       => $volatile,
			'related_key'    => $related_key,
			'related_fields' => $related_fields,
		);
	}

	/**
	 * A collection's fields as a formula reads them, with an entry keyed 0
	 * for the title when the collection gives it another name.
	 *
	 * @param int                                                $collection_id     Collection post ID.
	 * @param array<int,array{result_type:string,volatile:bool}> $formula_overrides Compiled formula metadata not yet persisted.
	 * @return array<int,array{id:int,title:string,type:string,result_type:string,volatile:bool}>
	 */
	public function collection_field_map( int $collection_id, array $formula_overrides = array() ): array {
		$map        = array();
		$title_name = (string) get_post_meta( $collection_id, Document::TITLE_NAME_META, true );
		if ( '' !== $title_name ) {
			$map[0] = self::field_entry( 0, $title_name, self::TITLE_TYPE, 'text' );
		}
		foreach ( Document::collection_field_ids( $collection_id ) as $raw_field_id ) {
			$field_id = (int) $raw_field_id;
			$field    = get_post( $field_id );
			if ( ! $field instanceof WP_Post || Field::POST_TYPE !== $field->post_type ) {
				continue;
			}
			$type        = (string) get_post_meta( $field_id, 'type', true );
			$result_type = 'rollup' === $type
				? self::rollup_result_type( (string) get_post_meta( $field_id, 'rollup_aggregator', true ), (string) get_post_meta( $field_id, 'rollup_target_type', true ), '' !== (string) get_post_meta( $field_id, 'rollup_invalid', true ) )
				: FieldTypeRegistry::effective_type_for_field( $field_id, $type );
			$volatile    = 'formula' === $type && $this->field_is_volatile( $field_id );
			if ( 'formula' === $type && isset( $formula_overrides[ $field_id ] ) ) {
				$result_type = (string) ( $formula_overrides[ $field_id ]['result_type'] ?? $result_type );
				$volatile    = ! empty( $formula_overrides[ $field_id ]['volatile'] );
			}
			$related_id       = 'relation' === $type ? (int) get_post_meta( $field_id, 'related_collection_id', true ) : 0;
			$map[ $field_id ] = self::field_entry(
				$field_id,
				$field->post_title,
				$type,
				$result_type,
				$volatile,
				$related_id > 0 ? (string) $related_id : '',
				$related_id > 0 ? fn(): array => $this->collection_field_map( $related_id ) : null
			);
		}
		return $map;
	}

	/**
	 * The type a formula reads a rollup as: a number for counts, shares and
	 * the number calculations, a date for the earliest or latest one.
	 * `rollup` for one that gives several values, like its related titles
	 * or a date range, or that needs a fix, which formulas can't read.
	 *
	 * @param string $aggregator  Rollup calculation; empty is a count.
	 * @param string $target_type Type of the property it reads.
	 * @param bool   $invalid     Whether the rollup needs a fix.
	 */
	public static function rollup_result_type( string $aggregator, string $target_type, bool $invalid = false ): string {
		if ( $invalid || in_array( $aggregator, array( 'show_original', 'show_unique', 'date_range' ), true ) ) {
			return 'rollup';
		}
		if ( in_array( $aggregator, array( 'earliest', 'latest' ), true ) ) {
			return 'datetime' === $target_type ? 'datetime' : 'date';
		}
		return 'number';
	}

	private static function formula_result_type_for_reference( string $type ): string {
		return match ( $type ) {
			'email', 'phone', 'url', 'select' => 'text',
			default => $type,
		};
	}

	/**
	 * @param array<string,mixed> $node Raw formula AST.
	 */
	private function assert_ast_limits( array $node ): void {
		$count = 0;
		$this->walk_ast_limits( $node, 0, $count );
	}

	/**
	 * @param array<string,mixed> $node Raw formula AST.
	 */
	private function walk_ast_limits( array $node, int $depth, int &$count ): void {
		if ( $depth > self::MAX_AST_DEPTH ) {
			throw new FormulaParseError(
				'cortext_formula_too_deep',
				__( 'This formula is nested too deeply.', 'cortext' )
			);
		}

		++$count;
		if ( $count > self::MAX_AST_NODES ) {
			throw new FormulaParseError(
				'cortext_formula_too_complex',
				__( 'This formula is too complex.', 'cortext' )
			);
		}

		foreach ( array( 'argument', 'left', 'right' ) as $child_key ) {
			if ( isset( $node[ $child_key ] ) && is_array( $node[ $child_key ] ) ) {
				$this->walk_ast_limits( (array) $node[ $child_key ], $depth + 1, $count );
			}
		}

		foreach ( array( 'args', 'items' ) as $children_key ) {
			foreach ( (array) ( $node[ $children_key ] ?? array() ) as $child ) {
				if ( is_array( $child ) ) {
					$this->walk_ast_limits( $child, $depth + 1, $count );
				}
			}
		}
	}

	/**
	 * @param array<string,mixed>                                                                $node
	 * @param array<int,array{id:int,title:string,type:string,result_type:string,volatile:bool}> $field_map
	 * @return array{node:array<string,mixed>,type:string,deps:int[],volatile:bool,refs:array<string,array<string,mixed>>}
	 */
	private function resolve_node( array $node, array $field_map, int $self_field_id, array $previous_refs ): array {
		return match ( $node['node'] ?? '' ) {
			'literal' => array(
				'node'     => $node,
				'type'     => (string) $node['type'],
				'deps'     => array(),
				'volatile' => false,
				'refs'     => array(),
			),
			'var' => $this->resolve_var( $node ),
			'list' => $this->resolve_list( $node, $field_map, $self_field_id, $previous_refs ),
			'unary' => $this->resolve_unary( $node, $field_map, $self_field_id, $previous_refs ),
			'binary' => $this->resolve_binary( $node, $field_map, $self_field_id, $previous_refs ),
			'call' => $this->resolve_call( $node, $field_map, $self_field_id, $previous_refs ),
			default => throw new FormulaParseError(
				'cortext_formula_invalid_ast',
				__( 'Couldn\'t read this formula.', 'cortext' )
			),
		};
	}

	/**
	 * @param array<string,mixed> $node
	 * @return array{node:array<string,mixed>,type:string,deps:int[],volatile:bool,refs:array<string,array<string,mixed>>}
	 */
	private function resolve_var( array $node ): array {
		$name = (string) ( $node['name'] ?? '' );
		if ( ! isset( $this->scope[ $name ] ) ) {
			throw new FormulaParseError(
				'cortext_formula_unknown_identifier',
				sprintf(
					/* translators: %s: unknown formula identifier. */
					__( 'Unknown name: %s', 'cortext' ),
					$name
				)
			);
		}
		$type = $this->scope[ $name ];
		return array(
			'node'     => array(
				'node' => 'var',
				'name' => $name,
				'type' => $type,
			),
			'type'     => $type,
			'deps'     => array(),
			'volatile' => false,
			'refs'     => array(),
		);
	}

	/**
	 * Resolves a list written out, like `[1, 2, 3]`. Its items share a type.
	 *
	 * @param array<string,mixed> $node
	 * @return array{node:array<string,mixed>,type:string,deps:int[],volatile:bool,refs:array<string,array<string,mixed>>}
	 */
	private function resolve_list( array $node, array $field_map, int $self_field_id, array $previous_refs ): array {
		$items = array_map(
			fn( array $item ): array => $this->resolve_node( $item, $field_map, $self_field_id, $previous_refs ),
			array_values( (array) ( $node['items'] ?? array() ) )
		);
		$types = array_values( array_unique( array_column( $items, 'type' ) ) );
		if ( count( $types ) > 1 ) {
			throw new FormulaParseError(
				'cortext_formula_mixed_list',
				__( 'Put values of one type in a list.', 'cortext' )
			);
		}
		$type = Functions::list_of( $types[0] ?? 'any' );
		return array(
			'node'     => array(
				'node'  => 'list',
				'items' => array_column( $items, 'node' ),
				'type'  => $type,
			),
			'type'     => $type,
			'deps'     => $this->merge_child_values( $items, 'deps' ),
			'volatile' => in_array( true, array_column( $items, 'volatile' ), true ),
			'refs'     => $this->merge_child_values( $items, 'refs' ),
		);
	}

	/**
	 * Resolves `map()`, `filter()`, `find()`, `findIndex()`, `some()` and
	 * `every()`, whose second argument reads each item as `current` and its
	 * position as `index`.
	 *
	 * @param array<int,array<string,mixed>> $args Raw arguments.
	 * @return array{node:array<string,mixed>,type:string,deps:int[],volatile:bool,refs:array<string,array<string,mixed>>}
	 */
	private function resolve_item_call( string $name, array $args, array $field_map, int $self_field_id, array $previous_refs ): array {
		if ( 2 !== count( $args ) ) {
			throw new FormulaParseError(
				'cortext_formula_invalid_arity',
				sprintf(
					/* translators: %s: formula function name, like map or filter, which must remain in English. */
					__( '%s() needs a list and a formula to run on each item.', 'cortext' ),
					$name
				)
			);
		}
		$list = $this->resolve_node( $args[0], $field_map, $self_field_id, $previous_refs );
		if ( ! Functions::is_list( $list['type'] ) ) {
			throw new FormulaParseError(
				'cortext_formula_type_mismatch',
				sprintf(
					/* translators: %s: formula function name, like map or filter, which must remain in English. */
					__( 'Value 1 in %s() must be a list.', 'cortext' ),
					$name
				)
			);
		}

		$outer       = $this->scope;
		$this->scope = array_merge(
			$this->scope,
			array(
				'current' => Functions::item_type( $list['type'] ),
				'index'   => 'number',
			)
		);
		try {
			$each = $this->resolve_node( $args[1], $field_map, $self_field_id, $previous_refs );
		} finally {
			$this->scope = $outer;
		}

		if ( 'map' !== $name && 'checkbox' !== $each['type'] ) {
			throw new FormulaParseError(
				'cortext_formula_type_mismatch',
				sprintf(
					/* translators: %s: formula function name, like filter, which must remain in English. */
					__( 'The condition in %s() must be true or false.', 'cortext' ),
					$name
				)
			);
		}

		$type = match ( $name ) {
			'map' => Functions::list_of( $each['type'] ),
			'filter' => $list['type'],
			'find' => Functions::item_type( $list['type'] ),
			'findindex' => 'number',
			default => 'checkbox',
		};
		$children = array( $list, $each );
		return array(
			'node'     => array(
				'node' => 'call',
				'name' => $name,
				'args' => array( $list['node'], $each['node'] ),
				'type' => $type,
			),
			'type'     => $type,
			'deps'     => $this->merge_child_values( $children, 'deps' ),
			'volatile' => $list['volatile'] || $each['volatile'],
			'refs'     => $this->merge_child_values( $children, 'refs' ),
		);
	}

	/**
	 * @param array<string,mixed> $node
	 * @return array{node:array<string,mixed>,type:string,deps:int[],volatile:bool,refs:array<string,array<string,mixed>>}
	 */
	private function resolve_unary( array $node, array $field_map, int $self_field_id, array $previous_refs ): array {
		$arg      = $this->resolve_node( (array) $node['argument'], $field_map, $self_field_id, $previous_refs );
		$operator = 'not' === ( $node['operator'] ?? '-' ) ? 'not' : '-';
		$type     = 'not' === $operator ? 'checkbox' : 'number';
		if ( $type !== $arg['type'] ) {
			throw new FormulaParseError(
				'cortext_formula_type_mismatch',
				'not' === $operator
					/* translators: not is a canonical formula operator and must remain in English. */
					? __( 'not can only be used with true or false.', 'cortext' )
					: __( 'The minus sign can only be used with a number.', 'cortext' )
			);
		}
		return array(
			'node'     => array(
				'node'     => 'unary',
				'operator' => $operator,
				'argument' => $arg['node'],
				'type'     => $type,
			),
			'type'     => $type,
			'deps'     => $arg['deps'],
			'volatile' => $arg['volatile'],
			'refs'     => $arg['refs'],
		);
	}

	/**
	 * @param array<string,mixed> $node
	 * @return array{node:array<string,mixed>,type:string,deps:int[],volatile:bool,refs:array<string,array<string,mixed>>}
	 */
	private function resolve_binary( array $node, array $field_map, int $self_field_id, array $previous_refs ): array {
		$left     = $this->resolve_node( (array) $node['left'], $field_map, $self_field_id, $previous_refs );
		$right    = $this->resolve_node( (array) $node['right'], $field_map, $self_field_id, $previous_refs );
		$operator = (string) $node['operator'];
		$type     = 'number';

		if ( in_array( $operator, array( '=', '==', '!=', '>', '<', '>=', '<=' ), true ) ) {
			if ( ! $this->comparable_types( $left['type'], $right['type'] ) ) {
				throw new FormulaParseError(
					'cortext_formula_type_mismatch',
					__( 'Compare values of the same kind.', 'cortext' )
				);
			}
			$type = 'checkbox';
		} elseif ( 'and' === $operator || 'or' === $operator ) {
			if ( 'checkbox' !== $left['type'] || 'checkbox' !== $right['type'] ) {
				throw new FormulaParseError(
					'cortext_formula_type_mismatch',
					/* translators: and and or are canonical formula operators and must remain in English. */
					__( 'and and or only work with true or false.', 'cortext' )
				);
			}
			$type = 'checkbox';
		} elseif ( '+' === $operator && ( 'text' === $left['type'] || 'text' === $right['type'] ) ) {
			$type = 'text';
		} elseif ( 'number' !== $left['type'] || 'number' !== $right['type'] ) {
			throw new FormulaParseError(
				'cortext_formula_type_mismatch',
				__( 'Math operators only work with numbers.', 'cortext' )
			);
		}

		return array(
			'node'     => array(
				'node'     => 'binary',
				'operator' => $operator,
				'left'     => $left['node'],
				'right'    => $right['node'],
				'type'     => $type,
			),
			'type'     => $type,
			'deps'     => array_merge( $left['deps'], $right['deps'] ),
			'volatile' => $left['volatile'] || $right['volatile'],
			'refs'     => array_merge( $left['refs'], $right['refs'] ),
		);
	}

	/**
	 * @param array<string,mixed> $node
	 * @return array{node:array<string,mixed>,type:string,deps:int[],volatile:bool,refs:array<string,array<string,mixed>>}
	 */
	private function resolve_call( array $node, array $field_map, int $self_field_id, array $previous_refs ): array {
		$name = (string) $node['name'];
		if ( in_array( $name, array( 'field', 'prop' ), true ) ) {
			return $this->resolve_prop( (array) $node['args'], $field_map, $self_field_id, $previous_refs );
		}
		if ( isset( self::OPERATOR_FUNCTIONS[ $name ] ) ) {
			$args = array_values( (array) $node['args'] );
			if ( 2 !== count( $args ) ) {
				throw new FormulaParseError(
					'cortext_formula_invalid_arity',
					sprintf(
						/* translators: 1: function name, 2: value count. */
						__( '%1$s() needs %2$d values.', 'cortext' ),
						$name,
						2
					)
				);
			}
			return $this->resolve_binary(
				array(
					'operator' => self::OPERATOR_FUNCTIONS[ $name ],
					'left'     => $args[0],
					'right'    => $args[1],
				),
				$field_map,
				$self_field_id,
				$previous_refs
			);
		}
		if ( in_array( $name, self::ITEM_FUNCTIONS, true ) ) {
			return $this->resolve_item_call( $name, array_values( (array) $node['args'] ), $field_map, $self_field_id, $previous_refs );
		}
		if ( 'let' === $name || 'lets' === $name ) {
			return $this->resolve_let( $name, array_values( (array) $node['args'] ), $field_map, $self_field_id, $previous_refs );
		}

		$args     = array_map(
			fn( array $arg ): array => $this->resolve_node( $arg, $field_map, $self_field_id, $previous_refs ),
			(array) $node['args']
		);
		$inferred = Functions::infer( $name, array_column( $args, 'node' ) );

		return array(
			'node'     => array(
				'node'     => 'call',
				'name'     => $name,
				'args'     => array_column( $args, 'node' ),
				'type'     => $inferred['type'],
				'volatile' => $inferred['volatile'],
			),
			'type'     => $inferred['type'],
			'deps'     => $this->merge_child_values( $args, 'deps' ),
			'volatile' => $inferred['volatile'] || in_array( true, array_column( $args, 'volatile' ), true ),
			'refs'     => $this->merge_child_values( $args, 'refs' ),
		);
	}

	/**
	 * Resolves `let(name, value, expression)` and
	 * `lets(name1, value1, name2, value2, ..., expression)`. Each value can
	 * use the names bound before it.
	 *
	 * @param array<int,array<string,mixed>> $args Raw arguments.
	 * @return array{node:array<string,mixed>,type:string,deps:int[],volatile:bool,refs:array<string,array<string,mixed>>}
	 */
	private function resolve_let( string $name, array $args, array $field_map, int $self_field_id, array $previous_refs ): array {
		$count = count( $args );
		if ( $count < 3 || 0 === $count % 2 || ( 'let' === $name && 3 !== $count ) ) {
			throw new FormulaParseError(
				'cortext_formula_invalid_arity',
				'let' === $name
					/* translators: let() is a canonical formula function name and must remain in English. */
					? __( 'let() needs a name, a value, and a formula that uses it.', 'cortext' )
					/* translators: lets() is a canonical formula function name and must remain in English. */
					: __( 'lets() needs pairs of names and values, then a formula that uses them.', 'cortext' )
			);
		}

		$outer    = $this->scope;
		$resolved = array();
		try {
			for ( $i = 0; $i < $count - 1; $i += 2 ) {
				$variable = (string) ( $args[ $i ]['name'] ?? '' );
				if ( 'var' !== ( $args[ $i ]['node'] ?? '' ) ) {
					throw new FormulaParseError(
						'cortext_formula_invalid_variable',
						sprintf(
							/* translators: %s: let() or lets(), canonical formula function names that must remain in English. */
							__( 'Name each value in %s() with a word, like x.', 'cortext' ),
							$name
						)
					);
				}
				$value                    = $this->resolve_node( $args[ $i + 1 ], $field_map, $self_field_id, $previous_refs );
				$this->scope[ $variable ] = $value['type'];
				$resolved[]               = array(
					'node'     => array(
						'node' => 'var',
						'name' => $variable,
						'type' => $value['type'],
					),
					'type'     => $value['type'],
					'deps'     => array(),
					'volatile' => false,
					'refs'     => array(),
				);
				$resolved[]               = $value;
			}
			$body = $this->resolve_node( $args[ $count - 1 ], $field_map, $self_field_id, $previous_refs );
		} finally {
			$this->scope = $outer;
		}
		$resolved[] = $body;

		return array(
			'node'     => array(
				'node' => 'call',
				'name' => 'lets',
				'args' => array_column( $resolved, 'node' ),
				'type' => $body['type'],
			),
			'type'     => $body['type'],
			'deps'     => $this->merge_child_values( $resolved, 'deps' ),
			'volatile' => in_array( true, array_column( $resolved, 'volatile' ), true ),
			'refs'     => $this->merge_child_values( $resolved, 'refs' ),
		);
	}

	/**
	 * @param array<int,array<string,mixed>> $args Resolved child expressions.
	 * @return array<int|string,mixed>
	 */
	private function merge_child_values( array $args, string $key ): array {
		$values = array();
		foreach ( $args as $arg ) {
			if ( isset( $arg[ $key ] ) && is_array( $arg[ $key ] ) ) {
				$values = array_merge( $values, $arg[ $key ] );
			}
		}
		return $values;
	}

	/**
	 * The system property `$name` reads: a built-in name, or the name the
	 * collection gives its documents' title. A property with that same name
	 * goes first, unless the formula already read the title through it.
	 *
	 * @param string                   $name     Name in the formula.
	 * @param array<int,array>         $fields   Fields of the collection; see `collection_field_map()`.
	 * @param array<string,mixed>|null $previous What the name resolved to last time.
	 * @return array{key:string,type:string}|null
	 */
	private static function system_prop( string $name, array $fields, ?array $previous ): ?array {
		if ( isset( self::SYSTEM_PROPS[ $name ] ) ) {
			return self::SYSTEM_PROPS[ $name ];
		}
		$title = self::SYSTEM_PROPS['Title'];
		if ( null !== $previous ) {
			if ( 'system' === ( $previous['source'] ?? '' ) ) {
				return $title;
			}
			if ( isset( $fields[ (int) ( $previous['id'] ?? 0 ) ] ) ) {
				return null;
			}
		}
		$named = array_filter( $fields, static fn( array $field ): bool => $field['title'] === $name );
		return array( 0 ) === array_keys( $named ) ? $title : null;
	}

	/**
	 * @param array<int,array<string,mixed>> $args
	 * @return array{node:array<string,mixed>,type:string,deps:int[],volatile:bool,refs:array<string,array<string,mixed>>}
	 */
	private function resolve_prop( array $args, array $field_map, int $self_field_id, array $previous_refs ): array {
		if ( 2 === count( $args ) ) {
			return $this->resolve_related_prop( $args, $field_map, $self_field_id, $previous_refs );
		}
		if ( 1 !== count( $args ) || 'literal' !== ( $args[0]['node'] ?? '' ) || 'text' !== ( $args[0]['type'] ?? '' ) ) {
			throw new FormulaParseError(
				'cortext_formula_invalid_prop',
				/* translators: field() and prop() are canonical formula function names and must remain in English. */
				__( 'Use a quoted property name, like prop("Price"). field("Price") works too.', 'cortext' )
			);
		}

		$name   = (string) $args[0]['value'];
		$system = self::system_prop( $name, $field_map, $previous_refs[ $name ] ?? null );
		if ( null !== $system ) {
			return array(
				'node'     => array(
					'node'   => 'prop',
					'source' => 'system',
					'key'    => $system['key'],
					'name'   => $name,
					'type'   => $system['type'],
				),
				'type'     => $system['type'],
				'deps'     => array(),
				'volatile' => false,
				'refs'     => array(
					$name => array(
						'source' => 'system',
						'key'    => $system['key'],
					),
				),
			);
		}

		unset( $field_map[0] );
		$matches = array();
		if ( isset( $previous_refs[ $name ] ) ) {
			$previous    = $previous_refs[ $name ];
			$previous_id = isset( $previous['id'] ) ? (int) $previous['id'] : 0;
			if ( isset( $field_map[ $previous_id ] ) ) {
				$matches = array( $field_map[ $previous_id ] );
			}
		}
		if ( count( $matches ) === 0 ) {
			$matches = array_values(
				array_filter(
					$field_map,
					static fn( array $field ): bool => $field['title'] === $name
				)
			);
		}

		if ( count( $matches ) === 0 ) {
			throw new FormulaParseError(
				'cortext_formula_unknown_prop',
				sprintf(
					/* translators: %s: referenced field name. */
					__( 'No property named “%s” was found.', 'cortext' ),
					$name
				)
			);
		}

		if ( count( $matches ) > 1 ) {
			throw new FormulaParseError(
				'cortext_formula_ambiguous_prop',
				sprintf(
					/* translators: %s: referenced field name. */
					__( 'More than one property is named “%s”. Rename one or use a unique property.', 'cortext' ),
					$name
				)
			);
		}

		$field    = $matches[0];
		$field_id = (int) $field['id'];
		if ( $field_id === $self_field_id ) {
			throw new FormulaParseError(
				'cortext_formula_self_reference',
				__( 'A formula can\'t use itself.', 'cortext' )
			);
		}
		$resolved = $this->field_prop( $field, $name );
		return array(
			'node'     => $resolved['node'],
			'type'     => $resolved['type'],
			'deps'     => array( $field_id ),
			'volatile' => $resolved['volatile'],
			'refs'     => array(
				$name => array(
					'source' => 'field',
					'id'     => $field_id,
				),
			),
		);
	}

	/**
	 * The prop node for a field, the type of its value, and whether it can
	 * change without its document changing, like a formula with `now()` or
	 * the documents a relation links to.
	 *
	 * @param array<string,mixed> $field Field entry; see `field_entry()`.
	 * @return array{node:array<string,mixed>,type:string,volatile:bool}
	 */
	private function field_prop( array $field, string $name ): array {
		$field_type = (string) $field['type'];
		if ( 'person' === $field_type || ( 'relation' === $field_type && '' === (string) ( $field['related_key'] ?? '' ) ) ) {
			throw new FormulaParseError(
				'cortext_formula_unsupported_target_type',
				__( 'For now, formulas can\'t use person properties.', 'cortext' )
			);
		}
		if ( 'rollup' === $field_type && 'rollup' === $field['result_type'] ) {
			throw new FormulaParseError(
				'cortext_formula_unsupported_target_type',
				__( 'For now, formulas can only use rollups that give one value, like a sum, a count or a date.', 'cortext' )
			);
		}

		$type = (string) $field['result_type'];
		// A rollup changes with the documents it reads, without this one
		// changing.
		$volatile = ( 'formula' === $field_type && ! empty( $field['volatile'] ) ) || 'rollup' === $field_type;
		if ( in_array( $field_type, self::LIST_PROPERTY_TYPES, true ) ) {
			$type = Functions::list_of( 'text' );
		} elseif ( 'relation' === $field_type ) {
			$type = Functions::list_of( 'page:' . $field['related_key'] );
			$this->related_fields[ 'page:' . $field['related_key'] ] = $field['related_fields'] ?? static fn(): array => array();
			// The linked documents change without this one changing.
			$volatile = true;
		}

		$node = array(
			'node'     => 'prop',
			'source'   => 'field',
			'field_id' => (int) $field['id'],
			'name'     => $name,
			'type'     => $type,
		);
		if ( $type !== $field['result_type'] || 'rollup' === $field_type ) {
			$node['field_type'] = $field_type;
		}
		return array(
			'node'     => $node,
			'type'     => $type,
			'volatile' => $volatile,
		);
	}

	/**
	 * Resolves `prop(document, "Name")`, written `current.prop("Name")`,
	 * which reads a property of a document a relation links to.
	 *
	 * @param array<int,array<string,mixed>> $args Raw arguments.
	 * @return array{node:array<string,mixed>,type:string,deps:int[],volatile:bool,refs:array<string,array<string,mixed>>}
	 */
	private function resolve_related_prop( array $args, array $field_map, int $self_field_id, array $previous_refs ): array {
		$document = $this->resolve_node( $args[0], $field_map, $self_field_id, $previous_refs );
		if ( ! Functions::is_page( $document['type'] ) || ! isset( $this->related_fields[ $document['type'] ] ) ) {
			throw new FormulaParseError(
				'cortext_formula_type_mismatch',
				/* translators: prop() and current are canonical formula names and must remain in English. */
				__( 'Read another document\'s property from a relation, like prop("Tasks").map(current.prop("Status")).', 'cortext' )
			);
		}
		if ( 'literal' !== ( $args[1]['node'] ?? '' ) || 'text' !== ( $args[1]['type'] ?? '' ) ) {
			throw new FormulaParseError(
				'cortext_formula_invalid_prop',
				/* translators: prop() is a canonical formula function name and must remain in English. */
				__( 'Use a quoted property name, like prop("Price"). field("Price") works too.', 'cortext' )
			);
		}

		$name   = (string) $args[1]['value'];
		$fields = ( $this->related_fields[ $document['type'] ] )();
		// Keyed apart from this collection's names, so a linked property
		// renamed since still resolves to the same field.
		$ref_key = $document['type'] . ':' . $name;
		$system  = self::system_prop( $name, $fields, $previous_refs[ $ref_key ] ?? null );
		if ( null !== $system ) {
			$refs     = array(
				$ref_key => array(
					'source' => 'system',
					'key'    => $system['key'],
				),
			);
			$resolved = array(
				'node'     => array(
					'node'   => 'prop',
					'source' => 'system',
					'key'    => $system['key'],
					'name'   => $name,
					'type'   => $system['type'],
				),
				'type'     => $system['type'],
				'volatile' => false,
			);
		} else {
			unset( $fields[0] );
			$matches     = array();
			$previous_id = (int) ( $previous_refs[ $ref_key ]['id'] ?? 0 );
			if ( isset( $fields[ $previous_id ] ) ) {
				$matches = array( $fields[ $previous_id ] );
			}
			if ( array() === $matches ) {
				$matches = array_values(
					array_filter(
						$fields,
						static fn( array $field ): bool => $field['title'] === $name
					)
				);
			}
			if ( 1 !== count( $matches ) ) {
				throw new FormulaParseError(
					count( $matches ) > 1 ? 'cortext_formula_ambiguous_prop' : 'cortext_formula_unknown_prop',
					sprintf(
						count( $matches ) > 1
							/* translators: %s: referenced field name. */
							? __( 'More than one property is named “%s”. Rename one or use a unique property.', 'cortext' )
							/* translators: %s: referenced field name. */
							: __( 'The linked documents have no property named “%s”.', 'cortext' ),
						$name
					)
				);
			}
			if ( (int) $matches[0]['id'] === $self_field_id ) {
				throw new FormulaParseError(
					'cortext_formula_self_reference',
					__( 'A formula can\'t use itself.', 'cortext' )
				);
			}
			$resolved = $this->field_prop( $matches[0], $name );
			$refs     = array(
				$ref_key => array(
					'source' => 'field',
					'id'     => (int) $matches[0]['id'],
				),
			);
		}

		$resolved['node']['of'] = $document['node'];
		return array(
			'node'     => $resolved['node'],
			'type'     => $resolved['type'],
			// The linked document's properties belong to its collection, so
			// they don't order this one's formulas.
			'deps'     => $document['deps'],
			'volatile' => $document['volatile'] || $resolved['volatile'],
			'refs'     => array_merge( $document['refs'], $refs ),
		);
	}

	private function comparable_types( string $left, string $right ): bool {
		if ( $left === $right ) {
			return true;
		}
		return in_array( $left, array( 'date', 'datetime' ), true ) && in_array( $right, array( 'date', 'datetime' ), true );
	}

	/**
	 * @param int[] $deps
	 */
	private function assert_no_cycle( int $collection_id, int $self_field_id, array $deps ): void {
		if ( $self_field_id < 1 ) {
			return;
		}

		$graph = array( $self_field_id => $deps );
		foreach ( Document::collection_field_ids( $collection_id ) as $raw_field_id ) {
			$field_id = (int) $raw_field_id;
			if ( $field_id < 1 || $field_id === $self_field_id || 'formula' !== (string) get_post_meta( $field_id, 'type', true ) ) {
				continue;
			}
			$graph[ $field_id ] = $this->stored_deps( $field_id );
		}

		$visiting = array();
		$visited  = array();
		$walk     = function ( int $field_id ) use ( &$walk, &$graph, &$visiting, &$visited, $self_field_id ): void {
			if ( isset( $visited[ $field_id ] ) ) {
				return;
			}
			if ( isset( $visiting[ $field_id ] ) ) {
				throw new FormulaParseError(
					'cortext_formula_cycle',
					__( 'These formula references loop back on themselves.', 'cortext' )
				);
			}
			$visiting[ $field_id ] = true;
			foreach ( $graph[ $field_id ] ?? array() as $dep_id ) {
				if ( (int) $dep_id === $self_field_id && $field_id !== $self_field_id ) {
					throw new FormulaParseError(
						'cortext_formula_cycle',
						__( 'These formula references loop back on themselves.', 'cortext' )
					);
				}
				if ( isset( $graph[ (int) $dep_id ] ) ) {
					$walk( (int) $dep_id );
				}
			}
			unset( $visiting[ $field_id ] );
			$visited[ $field_id ] = true;
		};

		$walk( $self_field_id );
	}

	/**
	 * @return int[]
	 */
	private function stored_deps( int $field_id ): array {
		$raw = (string) get_post_meta( $field_id, 'formula_dep_field_ids', true );
		if ( '' === $raw ) {
			return array();
		}
		$decoded = json_decode( $raw, true );
		if ( ! is_array( $decoded ) ) {
			return array();
		}
		return array_values( array_filter( array_map( 'intval', $decoded ) ) );
	}

	private function field_is_volatile( int $field_id ): bool {
		$value = get_post_meta( $field_id, 'formula_is_volatile', true );
		return true === $value || '1' === (string) $value;
	}
}
