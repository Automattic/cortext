<?php
/**
 * Parses Cortext formula expressions into a small AST.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Formula;

// phpcs:disable Generic.Commenting.DocComment.MissingShort
// phpcs:disable Squiz.Commenting.FunctionComment.MissingParamTag,Squiz.Commenting.FunctionComment.ParamNameNoMatch,Squiz.Commenting.FunctionComment.IncorrectTypeHint,Squiz.Commenting.FunctionCommentThrowTag.Missing,Squiz.Commenting.FunctionComment.SpacingAfterParamType
// phpcs:disable WordPress.Security.EscapeOutput.ExceptionNotEscaped

final class Parser {

	/** @var array<int,array{type:string,value:mixed,pos:int}> */
	private array $tokens;

	private int $index = 0;

	private const TERNARY_PRECEDENCE = 2;

	private const UNARY_PRECEDENCE = 40;

	/**
	 * @param array<int,array{type:string,value:mixed,pos:int}> $tokens Formula tokens.
	 */
	public function __construct( array $tokens ) {
		$this->tokens = $tokens;
	}

	/**
	 * @return array<string,mixed>
	 * @throws FormulaParseError When the expression is invalid.
	 */
	public function parse(): array {
		$node = $this->parse_expression();
		if ( 'eof' !== $this->peek()['type'] ) {
			throw new FormulaParseError(
				'cortext_formula_unexpected_token',
				__( 'Remove the extra text after the formula ends.', 'cortext' )
			);
		}
		return $node;
	}

	/**
	 * @return array<string,mixed>
	 */
	private function parse_expression( int $min_precedence = 0 ): array {
		$left = $this->parse_unary();

		while ( true ) {
			if ( $this->check_punct( '?' ) ) {
				if ( self::TERNARY_PRECEDENCE < $min_precedence ) {
					break;
				}
				$this->advance();
				$then = $this->parse_expression();
				$this->consume_punct(
					':',
					__( 'Add the : that separates the two values after ?.', 'cortext' )
				);
				$else = $this->parse_expression( self::TERNARY_PRECEDENCE );
				$left = array(
					'node' => 'call',
					'name' => 'if',
					'args' => array( $left, $then, $else ),
				);
				continue;
			}

			$operator = $this->infix_operator( $this->peek() );
			if ( null === $operator ) {
				break;
			}

			$precedence = $this->precedence( $operator );
			if ( $precedence < $min_precedence ) {
				break;
			}

			$this->advance();
			// `^` groups to the right, so 2 ^ 3 ^ 2 is 2 ^ 9.
			$right = $this->parse_expression( '^' === $operator ? $precedence : $precedence + 1 );
			$left  = array(
				'node'     => 'binary',
				'operator' => $operator,
				'left'     => $left,
				'right'    => $right,
			);
		}

		return $left;
	}

	/**
	 * The binary operator a token stands for, if any. `and` and `or` are
	 * written as words too.
	 *
	 * @param array{type:string,value:mixed,pos:int} $token Formula token.
	 */
	private function infix_operator( array $token ): ?string {
		if ( 'operator' === $token['type'] && '!' !== $token['value'] ) {
			return (string) $token['value'];
		}
		if ( 'identifier' === $token['type'] ) {
			$word = strtolower( (string) $token['value'] );
			if ( 'and' === $word || 'or' === $word ) {
				return $word;
			}
		}
		return null;
	}

	/**
	 * @return array<string,mixed>
	 */
	private function parse_unary(): array {
		$token = $this->peek();

		if ( 'operator' === $token['type'] && '-' === $token['value'] ) {
			$this->advance();
			return array(
				'node'     => 'unary',
				'operator' => '-',
				// Binds looser than ^, so -2 ^ 2 is -4.
				'argument' => $this->parse_expression( $this->precedence( '^' ) ),
			);
		}

		if ( 'operator' === $token['type'] && '!' === $token['value'] ) {
			$this->advance();
			return array(
				'node'     => 'unary',
				'operator' => 'not',
				'argument' => $this->parse_expression( self::UNARY_PRECEDENCE ),
			);
		}

		if ( 'identifier' === $token['type'] && 'not' === strtolower( (string) $token['value'] ) ) {
			$this->advance();
			return array(
				'node'     => 'unary',
				'operator' => 'not',
				// Reads the comparison after it, so not a == b is not (a == b).
				'argument' => $this->parse_expression( $this->precedence( '==' ) ),
			);
		}

		return $this->parse_postfix( $this->parse_primary() );
	}

	/**
	 * Reads method calls after a value: `x.f(a)` is `f(x, a)`.
	 *
	 * @param array<string,mixed> $node Value the calls apply to.
	 * @return array<string,mixed>
	 */
	private function parse_postfix( array $node ): array {
		while ( $this->match_punct( '.' ) ) {
			$token = $this->advance();
			if ( 'identifier' !== $token['type'] || ! $this->check_punct( '(' ) ) {
				throw new FormulaParseError(
					'cortext_formula_unexpected_token',
					__( 'Add a function call after the dot, like .length().', 'cortext' )
				);
			}
			$this->advance();
			$node = array(
				'node' => 'call',
				'name' => strtolower( (string) $token['value'] ),
				'args' => array_merge( array( $node ), $this->parse_call_args() ),
			);
		}
		return $node;
	}

	/**
	 * Reads a call's arguments after its opening parenthesis.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	private function parse_call_args(): array {
		$args = array();
		if ( ! $this->check_punct( ')' ) ) {
			do {
				$args[] = $this->parse_expression();
			} while ( $this->match_punct( ',' ) );
		}
		$this->consume_punct(
			')',
			__( 'Add the closing parenthesis for this function.', 'cortext' )
		);
		return $args;
	}

	/**
	 * @return array<string,mixed>
	 */
	private function parse_primary(): array {
		$token = $this->advance();

		if ( 'number' === $token['type'] ) {
			return array(
				'node'  => 'literal',
				'type'  => 'number',
				'value' => $token['value'],
			);
		}

		if ( 'string' === $token['type'] ) {
			return array(
				'node'  => 'literal',
				'type'  => 'text',
				'value' => $token['value'],
			);
		}

		if ( 'identifier' === $token['type'] ) {
			$name  = (string) $token['value'];
			$lower = strtolower( $name );
			if ( 'true' === $lower || 'false' === $lower ) {
				return array(
					'node'  => 'literal',
					'type'  => 'checkbox',
					'value' => 'true' === $lower,
				);
			}

			if ( $this->match_punct( '(' ) ) {
				return array(
					'node' => 'call',
					'name' => $lower,
					'args' => $this->parse_call_args(),
				);
			}

			// A name a let() or lets() binds; the compiler checks it.
			return array(
				'node' => 'var',
				'name' => $name,
			);
		}

		if ( 'punct' === $token['type'] && '[' === $token['value'] ) {
			$items = array();
			if ( ! $this->check_punct( ']' ) ) {
				do {
					$items[] = $this->parse_expression();
				} while ( $this->match_punct( ',' ) );
			}
			$this->consume_punct(
				']',
				__( 'Add the closing bracket for this list.', 'cortext' )
			);
			return array(
				'node'  => 'list',
				'items' => $items,
			);
		}

		if ( 'punct' === $token['type'] && '(' === $token['value'] ) {
			$node = $this->parse_expression();
			$this->consume_punct(
				')',
				__( 'Add the closing parenthesis for this group.', 'cortext' )
			);
			return $node;
		}

		throw new FormulaParseError(
			'cortext_formula_unexpected_token',
			__( 'This formula has unexpected syntax.', 'cortext' )
		);
	}

	private function precedence( string $operator ): int {
		return match ( $operator ) {
			'or' => 4,
			'and' => 6,
			'=', '==', '!=', '>', '<', '>=', '<=' => 10,
			'+', '-' => 20,
			'*', '/', '%' => 30,
			'^' => 35,
			default => -1,
		};
	}

	/**
	 * @return array{type:string,value:mixed,pos:int}
	 */
	private function peek(): array {
		return $this->tokens[ $this->index ];
	}

	/**
	 * @return array{type:string,value:mixed,pos:int}
	 */
	private function advance(): array {
		return $this->tokens[ $this->index++ ];
	}

	private function match_punct( string $value ): bool {
		if ( $this->check_punct( $value ) ) {
			++$this->index;
			return true;
		}
		return false;
	}

	private function check_punct( string $value ): bool {
		$token = $this->peek();
		return 'punct' === $token['type'] && $token['value'] === $value;
	}

	private function consume_punct( string $value, string $message ): void {
		if ( ! $this->match_punct( $value ) ) {
			throw new FormulaParseError( 'cortext_formula_expected_token', $message );
		}
	}
}
