<?php
/**
 * Formula function typing and evaluation helpers.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Formula;

use Cortext\Fields\DateValue;
use Cortext\FieldValues\DateTimeValue;
use Cortext\Frontend\PrivateTitles;
use DateTimeImmutable;
use DateTimeZone;

// phpcs:disable Generic.Commenting.DocComment.MissingShort
// phpcs:disable Squiz.Commenting.FunctionComment.MissingParamTag,Squiz.Commenting.FunctionComment.ParamNameNoMatch,Squiz.Commenting.FunctionComment.IncorrectTypeHint,Squiz.Commenting.FunctionCommentThrowTag.Missing,Squiz.Commenting.FunctionComment.SpacingAfterParamType
// phpcs:disable WordPress.Security.EscapeOutput.ExceptionNotEscaped

final class Functions {

	/**
	 * Whether the formula being calculated goes on a published page.
	 *
	 * @var bool
	 */
	private static bool $is_public = false;

	/**
	 * Longest text `repeat()`, `padStart()` and `padEnd()` make.
	 */
	private const MAX_TEXT_LENGTH = 10000;

	/**
	 * Most decimals `round()` keeps, past which a float has no more digits.
	 */
	private const MAX_DECIMALS = 15;

	/**
	 * Most units `dateAdd()` and `dateSubtract()` move a date by.
	 */
	private const MAX_DATE_STEPS = 1000000;

	/**
	 * Functions with a fixed list of argument types: the types, how many of
	 * them are required, and the type returned. `any` takes a value of any
	 * type, and `date` a date or a date and time.
	 *
	 * @var array<string,array{0:string[],1:int,2:string}>
	 */
	private const SIGNATURES = array(
		'upper'         => array( array( 'text' ), 1, 'text' ),
		'lower'         => array( array( 'text' ), 1, 'text' ),
		'trim'          => array( array( 'text' ), 1, 'text' ),
		'contains'      => array( array( 'text', 'text' ), 2, 'checkbox' ),
		'test'          => array( array( 'text', 'text' ), 2, 'checkbox' ),
		'substring'     => array( array( 'text', 'number', 'number' ), 2, 'text' ),
		'replace'       => array( array( 'text', 'text', 'text' ), 3, 'text' ),
		'replaceall'    => array( array( 'text', 'text', 'text' ), 3, 'text' ),
		'repeat'        => array( array( 'text', 'number' ), 2, 'text' ),
		'padstart'      => array( array( 'text', 'number', 'text' ), 2, 'text' ),
		'padend'        => array( array( 'text', 'number', 'text' ), 2, 'text' ),
		'format'        => array( array( 'any' ), 1, 'text' ),
		'tonumber'      => array( array( 'any' ), 1, 'number' ),
		'empty'         => array( array( 'any' ), 1, 'checkbox' ),
		'abs'           => array( array( 'number' ), 1, 'number' ),
		'ceil'          => array( array( 'number' ), 1, 'number' ),
		'floor'         => array( array( 'number' ), 1, 'number' ),
		'round'         => array( array( 'number', 'number' ), 1, 'number' ),
		'sqrt'          => array( array( 'number' ), 1, 'number' ),
		'cbrt'          => array( array( 'number' ), 1, 'number' ),
		'exp'           => array( array( 'number' ), 1, 'number' ),
		'ln'            => array( array( 'number' ), 1, 'number' ),
		'log10'         => array( array( 'number' ), 1, 'number' ),
		'log2'          => array( array( 'number' ), 1, 'number' ),
		'sign'          => array( array( 'number' ), 1, 'number' ),
		'pi'            => array( array(), 0, 'number' ),
		'e'             => array( array(), 0, 'number' ),
		'id'            => array( array( 'page' ), 0, 'text' ),
		'minute'        => array( array( 'date' ), 1, 'number' ),
		'hour'          => array( array( 'date' ), 1, 'number' ),
		'day'           => array( array( 'date' ), 1, 'number' ),
		'date'          => array( array( 'date' ), 1, 'number' ),
		'week'          => array( array( 'date' ), 1, 'number' ),
		'month'         => array( array( 'date' ), 1, 'number' ),
		'year'          => array( array( 'date' ), 1, 'number' ),
		'timestamp'     => array( array( 'date' ), 1, 'number' ),
		'fromtimestamp' => array( array( 'number' ), 1, 'datetime' ),
		'split'         => array( array( 'text', 'text' ), 2, 'list:text' ),
		'match'         => array( array( 'text', 'text' ), 2, 'list:text' ),
		'join'          => array( array( 'list', 'text' ), 2, 'text' ),
		'includes'      => array( array( 'list', 'any' ), 2, 'checkbox' ),
	);

	/**
	 * List functions that return a list of the same type as the one they take.
	 */
	private const SAME_LIST_FUNCTIONS = array( 'sort', 'reverse', 'unique', 'slice' );

	/**
	 * List functions that return one of the list's items.
	 */
	private const ITEM_OF_LIST_FUNCTIONS = array( 'at', 'first', 'last' );

	/**
	 * Moment.js date tokens `formatDate()` reads, longest first, and text
	 * in square brackets, which it keeps as is.
	 */
	private const DATE_TOKENS = '/\[([^\]]*)\]|YYYY|YY|Y|Q|MMMM|MMM|MM|M|Do|DD|D|dddd|ddd|dd|d|HH|H|hh|h|mm|m|ss|s|A|a|ZZ|Z|X|x|WW|W/';

	/**
	 * Letters Moment.js reads as date tokens. Left over once the tokens
	 * `formatDate()` knows are taken out, they're tokens it doesn't.
	 */
	private const OTHER_DATE_TOKEN_LETTERS = 'MQDdEewWYygGAaHhkmsSZXxLlN';

	/**
	 * Moment.js tokens made of ones `formatDate()` reads: the day of the
	 * year and ordinals other than `Do`.
	 */
	private const OTHER_DATE_TOKENS = '/D{3,}|[MQWwd]o/';

	/**
	 * PHP date characters for the Moment.js tokens that have one.
	 */
	private const DATE_TOKEN_FORMATS = array(
		'YYYY' => 'Y',
		'Y'    => 'Y',
		'YY'   => 'y',
		'MMMM' => 'F',
		'MMM'  => 'M',
		'MM'   => 'm',
		'M'    => 'n',
		'Do'   => 'jS',
		'DD'   => 'd',
		'D'    => 'j',
		'dddd' => 'l',
		'ddd'  => 'D',
		'd'    => 'w',
		'HH'   => 'H',
		'H'    => 'G',
		'hh'   => 'h',
		'h'    => 'g',
		'mm'   => 'i',
		'ss'   => 's',
		'A'    => 'A',
		'a'    => 'a',
		'ZZ'   => 'O',
		'Z'    => 'P',
		'X'    => 'U',
		'WW'   => 'W',
	);

	/**
	 * @param array<int,array<string,mixed>> $args Resolved argument AST nodes.
	 * @return array{type:string,volatile:bool}
	 * @throws FormulaParseError When function usage is invalid.
	 */
	public static function infer( string $name, array $args ): array {
		$arity    = count( $args );
		$volatile = array_reduce(
			$args,
			static fn( bool $carry, array $arg ): bool => $carry || ! empty( $arg['volatile'] ),
			false
		);

		if ( isset( self::SIGNATURES[ $name ] ) ) {
			list( $types, $required, $return_type ) = self::SIGNATURES[ $name ];
			return array(
				'type'     => self::require_types( $name, $args, $types, $return_type, $required ),
				'volatile' => $volatile,
			);
		}

		if ( in_array( $name, self::SAME_LIST_FUNCTIONS, true ) || in_array( $name, self::ITEM_OF_LIST_FUNCTIONS, true ) ) {
			$list_type = (string) ( $args[0]['type'] ?? '' );
			$expected  = match ( $name ) {
				'at' => array( 'list', 'number' ),
				'slice' => array( 'list', 'number', 'number' ),
				default => array( 'list' ),
			};
			return array(
				'type'     => self::require_types(
					$name,
					$args,
					$expected,
					in_array( $name, self::SAME_LIST_FUNCTIONS, true ) ? $list_type : self::item_type( $list_type ),
					'slice' === $name ? 2 : null
				),
				'volatile' => $volatile,
			);
		}

		return match ( $name ) {
			'concat' => array(
				'type'     => self::infer_concat( $args ),
				'volatile' => $volatile,
			),
			'length' => array(
				'type'     => self::require_types( $name, $args, array( self::is_list( (string) ( $args[0]['type'] ?? '' ) ) ? 'list' : 'text' ), 'number' ),
				'volatile' => $volatile,
			),
			'flat' => array(
				'type'     => self::require_types( $name, $args, array( 'list' ), self::flat_type( (string) ( $args[0]['type'] ?? '' ) ) ),
				'volatile' => $volatile,
			),
			'style', 'unstyle' => array(
				'type'     => self::require_all( $name, $args, 'text', 'text' ),
				'volatile' => $volatile,
			),
			'min', 'max', 'sum', 'mean', 'median' => array(
				'type'     => self::require_all( $name, $args, 'numbers', 'number' ),
				'volatile' => $volatile,
			),
			'if' => self::infer_if( $args, $volatile ),
			'ifs' => self::infer_ifs( $args, $volatile ),
			'now' => array(
				'type'     => self::require_types( $name, $args, array(), 'datetime' ),
				'volatile' => true,
			),
			'today' => array(
				'type'     => self::require_types( $name, $args, array(), 'date' ),
				'volatile' => true,
			),
			'dateadd', 'datesubtract' => array(
				'type'     => self::require_types( $name, $args, array( 'date', 'number', 'text' ), (string) ( $args[0]['type'] ?? 'date' ) ),
				'volatile' => $volatile,
			),
			'daterange' => array(
				'type'     => self::require_types(
					$name,
					$args,
					array( 'date', 'date' ),
					'date' === ( $args[0]['type'] ?? '' ) && 'date' === ( $args[1]['type'] ?? '' ) ? 'date' : 'datetime'
				),
				'volatile' => $volatile,
			),
			'parsedate' => array(
				'type'     => self::require_types( $name, $args, array( 'text' ), self::parsed_date_type( $args[0] ?? array() ) ),
				'volatile' => $volatile,
			),
			'datebetween' => array(
				'type'     => self::require_date_between( $args ),
				'volatile' => $volatile,
			),
			'formatdate' => array(
				'type'     => self::require_format_date( $args ),
				'volatile' => $volatile,
			),
			'datestart', 'dateend' => array(
				'type'     => self::require_date_edge( $name, $args ),
				'volatile' => $volatile,
			),
			default => throw new FormulaParseError(
				'cortext_formula_unknown_function',
				sprintf(
					/* translators: %s: formula function name. */
					__( 'Unknown function: %s', 'cortext' ),
					$name
				)
			),
		};
	}

	/**
	 * @param array<int,array{value:mixed,type:string}> $args Runtime values.
	 * @return array{value:mixed,type:string}
	 * @throws FormulaEvalError When evaluation fails.
	 */
	public static function evaluate( string $name, array $args ): array {
		$text   = static fn( int $index ): string => self::to_text( $args[ $index ] ?? array( 'value' => '' ) );
		$number = static fn( int $index ): ?float => self::to_number( $args[ $index ] ?? array( 'value' => null ) );

		return match ( $name ) {
			'concat' => self::concat( $args ),
			'length' => array(
				'value' => is_array( $args[0]['value'] ?? null ) ? count( $args[0]['value'] ) : mb_strlen( $text( 0 ), 'UTF-8' ),
				'type'  => 'number',
			),
			'at', 'first', 'last' => array(
				'value' => self::item_at(
					self::items( $args[0] ?? array() ),
					match ( $name ) {
					'first' => 0,
					'last' => -1,
					default => (int) $number( 1 ),
					}
				),
				'type'  => self::item_type( (string) ( $args[0]['type'] ?? '' ) ),
			),
			'slice' => array(
				'value' => self::slice( self::items( $args[0] ?? array() ), (int) $number( 1 ), isset( $args[2] ) ? (int) $number( 2 ) : null ),
				'type'  => (string) ( $args[0]['type'] ?? '' ),
			),
			'sort' => array(
				'value' => self::sorted( self::items( $args[0] ?? array() ) ),
				'type'  => (string) ( $args[0]['type'] ?? '' ),
			),
			'reverse' => array(
				'value' => array_reverse( self::items( $args[0] ?? array() ) ),
				'type'  => (string) ( $args[0]['type'] ?? '' ),
			),
			'unique' => array(
				'value' => self::unique( self::items( $args[0] ?? array() ) ),
				'type'  => (string) ( $args[0]['type'] ?? '' ),
			),
			'flat' => array(
				'value' => array_merge( array(), ...array_map( static fn( mixed $item ): array => is_array( $item ) ? $item : array( $item ), self::items( $args[0] ?? array() ) ) ),
				'type'  => self::flat_type( (string) ( $args[0]['type'] ?? '' ) ),
			),
			'join' => array(
				'value' => implode( $text( 1 ), self::item_texts( $args[0] ?? array() ) ),
				'type'  => 'text',
			),
			'includes' => array(
				'value' => array() !== array_filter( self::items( $args[0] ?? array() ), static fn( mixed $item ): bool => self::same_value( $item, $args[1]['value'] ?? null ) ),
				'type'  => 'checkbox',
			),
			'split' => array(
				'value' => self::split( $text( 0 ), $text( 1 ) ),
				'type'  => 'list:text',
			),
			'match' => array(
				'value' => self::regex(
					static function ( string $pattern ) use ( $text ): array|false {
						return false === preg_match_all( $pattern, $text( 0 ), $matches ) ? false : $matches[0];
					},
					$text( 1 )
				),
				'type'  => 'list:text',
			),
			'upper' => array(
				'value' => mb_strtoupper( $text( 0 ), 'UTF-8' ),
				'type'  => 'text',
			),
			'lower' => array(
				'value' => mb_strtolower( $text( 0 ), 'UTF-8' ),
				'type'  => 'text',
			),
			'trim' => array(
				'value' => (string) preg_replace( '/^\s+|\s+$/u', '', $text( 0 ) ),
				'type'  => 'text',
			),
			'substring' => array(
				'value' => self::substring( $text( 0 ), $number( 1 ), isset( $args[2] ) ? $number( 2 ) : null ),
				'type'  => 'text',
			),
			'test' => array(
				'value' => 1 === self::regex( static fn( string $pattern ): int|false => preg_match( $pattern, $text( 0 ) ), $text( 1 ) ),
				'type'  => 'checkbox',
			),
			'replace', 'replaceall' => array(
				'value' => self::regex(
					static fn( string $pattern ): ?string => preg_replace(
						$pattern,
						str_replace( '$&', '$0', $text( 2 ) ),
						$text( 0 ),
						'replace' === $name ? 1 : -1
					),
					$text( 1 )
				),
				'type'  => 'text',
			),
			'repeat' => array(
				'value' => self::repeat( $text( 0 ), self::whole( $number( 1 ), self::MAX_TEXT_LENGTH ) ),
				'type'  => 'text',
			),
			'padstart', 'padend' => array(
				'value' => self::pad( $text( 0 ), self::whole( $number( 1 ), self::MAX_TEXT_LENGTH ), isset( $args[2] ) ? $text( 2 ) : ' ', 'padstart' === $name ),
				'type'  => 'text',
			),
			'style', 'unstyle', 'format' => array(
				'value' => $text( 0 ),
				'type'  => 'text',
			),
			'tonumber' => array(
				'value' => self::text_to_number( $args[0] ?? array( 'value' => null ) ),
				'type'  => 'number',
			),
			'empty' => array(
				'value' => in_array( $args[0]['value'] ?? null, array( null, '', false, 0, 0.0, array() ), true ),
				'type'  => 'checkbox',
			),
			'abs', 'ceil', 'floor', 'sqrt', 'cbrt', 'exp', 'ln', 'log10', 'log2', 'sign' => array(
				'value' => self::math( $name, $number( 0 ) ),
				'type'  => 'number',
			),
			'round' => array(
				'value' => self::round( $number( 0 ), (int) max( -self::MAX_DECIMALS, min( self::MAX_DECIMALS, $number( 1 ) ?? 0 ) ) ),
				'type'  => 'number',
			),
			'pi' => array(
				'value' => M_PI,
				'type'  => 'number',
			),
			'e' => array(
				'value' => M_E,
				'type'  => 'number',
			),
			'min', 'max', 'sum', 'mean', 'median' => array(
				'value' => self::aggregate( $name, self::numbers( $args ) ),
				'type'  => 'number',
			),
			'today' => array(
				'value' => wp_date( 'Y-m-d' ),
				'type'  => 'date',
			),
			'minute', 'hour', 'day', 'date', 'week', 'month', 'year' => array(
				'value' => self::date_part( $name, $args[0] ?? array() ),
				'type'  => 'number',
			),
			'timestamp' => array(
				'value' => self::timestamp( $args[0] ?? array() ),
				'type'  => 'number',
			),
			'fromtimestamp' => array(
				'value' => null === $number( 0 ) ? null : gmdate( DATE_RFC3339, (int) floor( $number( 0 ) / 1000 ) ),
				'type'  => 'datetime',
			),
			'parsedate' => self::parse_date( $text( 0 ) ),
			'dateadd', 'datesubtract' => array(
				'value' => self::date_add( $args[0] ?? array(), ( 'datesubtract' === $name ? -1 : 1 ) * self::whole( $number( 1 ), self::MAX_DATE_STEPS ), $text( 2 ) ),
				'type'  => (string) ( $args[0]['type'] ?? 'date' ),
			),
			'daterange' => self::date_range( $args[0] ?? array(), $args[1] ?? array() ),
			'contains' => array(
				'value' => str_contains(
					self::to_text( $args[0] ?? array( 'value' => '' ) ),
					self::to_text( $args[1] ?? array( 'value' => '' ) )
				),
				'type'  => 'checkbox',
			),
			'if' => self::evaluate_if( $args ),
			'now' => array(
				'value' => gmdate( DATE_RFC3339 ),
				'type'  => 'datetime',
			),
			'datebetween' => array(
				'value' => self::date_between( $args ),
				'type'  => 'number',
			),
			'formatdate' => array(
				'value' => self::format_date( $args ),
				'type'  => 'text',
			),
			'datestart' => array(
				'value' => $args[0]['value'] ?? null,
				'type'  => (string) ( $args[0]['type'] ?? 'date' ),
			),
			'dateend' => array(
				'value' => $args[0]['end'] ?? $args[0]['value'] ?? null,
				'type'  => (string) ( $args[0]['type'] ?? 'date' ),
			),
			default => throw new FormulaEvalError(
				'cortext_formula_unknown_function',
				__( 'This formula calls an unknown function.', 'cortext' )
			),
		};
	}

	private static function require_min_arity( string $name, int $actual, int $minimum, string $return_type ): string {
		if ( $actual < $minimum ) {
			$message = 1 === $minimum
				? sprintf(
					/* translators: %s: function name. */
					__( '%s() needs at least one value.', 'cortext' ),
					$name
				)
				: sprintf(
					/* translators: 1: function name, 2: minimum value count. */
					__( '%1$s() needs at least %2$d values.', 'cortext' ),
					$name,
					$minimum
				);

			throw new FormulaParseError(
				'cortext_formula_invalid_arity',
				$message
			);
		}
		return $return_type;
	}

	/**
	 * @param array<int,array<string,mixed>> $args
	 * @param string[]                       $expected
	 */
	private static function require_types( string $name, array $args, array $expected, string $return_type, ?int $required = null ): string {
		$required = $required ?? count( $expected );
		if ( count( $args ) < $required || count( $args ) > count( $expected ) ) {
			$expected_count = $required;
			$message        = match ( $expected_count ) {
				0 => sprintf(
					/* translators: %s: function name. */
					__( '%s() doesn\'t take any values.', 'cortext' ),
					$name
				),
				1 => sprintf(
					/* translators: %s: function name. */
					__( '%s() needs one value.', 'cortext' ),
					$name
				),
				default => sprintf(
					/* translators: 1: function name, 2: value count. */
					__( '%1$s() needs %2$d values.', 'cortext' ),
					$name,
					$expected_count
				),
			};

			throw new FormulaParseError(
				'cortext_formula_invalid_arity',
				$message
			);
		}

		foreach ( $args as $index => $arg ) {
			$type = $expected[ $index ];
			if ( ! self::type_matches( (string) $arg['type'], $type ) ) {
				throw new FormulaParseError(
					'cortext_formula_type_mismatch',
					sprintf(
						/* translators: 1: function name, 2: argument number, 3: localized expected value type. */
						__( 'Value %2$d in %1$s() must be %3$s.', 'cortext' ),
						$name,
						$index + 1,
						self::display_type_label( $type )
					)
				);
			}
		}

		return $return_type;
	}

	/**
	 * Types a function that takes one or more values of one type.
	 *
	 * @param array<int,array<string,mixed>> $args
	 */
	private static function require_all( string $name, array $args, string $type, string $return_type ): string {
		self::require_min_arity( $name, count( $args ), 1, $return_type );
		return self::require_types( $name, $args, array_fill( 0, count( $args ), $type ), $return_type );
	}

	/**
	 * Localizes an internal value type for display without changing formula data.
	 */
	private static function display_type_label( string $type ): string {
		return match ( $type ) {
			'text' => _x( 'text', 'formula value type', 'cortext' ),
			'number' => _x( 'a number', 'formula value type', 'cortext' ),
			'checkbox' => _x( 'true or false', 'formula value type', 'cortext' ),
			'date' => _x( 'a date', 'formula value type', 'cortext' ),
			'list' => _x( 'a list', 'formula value type', 'cortext' ),
			'numbers' => _x( 'a number or a list of numbers', 'formula value type', 'cortext' ),
			default => $type,
		};
	}

	/**
	 * @param array<int,array<string,mixed>> $args
	 * @return array{type:string,volatile:bool}
	 */
	private static function infer_if( array $args, bool $volatile ): array {
		if ( 3 !== count( $args ) ) {
			throw new FormulaParseError(
				'cortext_formula_invalid_arity',
				/* translators: if() is a canonical formula function name and must remain in English. */
				__( 'if() needs condition, then, and else values.', 'cortext' )
			);
		}
		if ( ! self::type_matches( (string) $args[0]['type'], 'checkbox' ) ) {
			throw new FormulaParseError(
				'cortext_formula_type_mismatch',
				/* translators: if() is a canonical formula function name and must remain in English. */
				__( 'The if() condition must be true or false.', 'cortext' )
			);
		}
		if ( $args[1]['type'] !== $args[2]['type'] ) {
			throw new FormulaParseError(
				'cortext_formula_mixed_if',
				/* translators: if() and v0 are canonical formula identifiers and must remain unchanged. */
				__( 'The then and else values in if() must use the same type in v0.', 'cortext' )
			);
		}
		return array(
			'type'     => (string) $args[1]['type'],
			'volatile' => $volatile,
		);
	}

	/**
	 * Types `ifs(condition1, value1, condition2, value2, ..., otherwise)`.
	 *
	 * @param array<int,array<string,mixed>> $args
	 * @return array{type:string,volatile:bool}
	 */
	private static function infer_ifs( array $args, bool $volatile ): array {
		$count = count( $args );
		if ( $count < 3 || 0 === $count % 2 ) {
			throw new FormulaParseError(
				'cortext_formula_invalid_arity',
				/* translators: ifs() is a canonical formula function name and must remain in English. */
				__( 'ifs() needs pairs of conditions and values, then a value for when none is true.', 'cortext' )
			);
		}
		$type = (string) $args[ $count - 1 ]['type'];
		for ( $i = 0; $i < $count - 1; $i += 2 ) {
			if ( ! self::type_matches( (string) $args[ $i ]['type'], 'checkbox' ) ) {
				throw new FormulaParseError(
					'cortext_formula_type_mismatch',
					/* translators: ifs() is a canonical formula function name and must remain in English. */
					__( 'Each ifs() condition must be true or false.', 'cortext' )
				);
			}
			if ( $args[ $i + 1 ]['type'] !== $type ) {
				throw new FormulaParseError(
					'cortext_formula_mixed_if',
					/* translators: ifs() and v0 are canonical formula identifiers and must remain unchanged. */
					__( 'The values in ifs() must use the same type in v0.', 'cortext' )
				);
			}
		}
		return array(
			'type'     => $type,
			'volatile' => $volatile,
		);
	}

	/**
	 * What `parseDate()` returns: a date for quoted text without a time,
	 * and a date and time otherwise.
	 *
	 * @param array<string,mixed> $arg Resolved argument node.
	 */
	private static function parsed_date_type( array $arg ): string {
		return 'literal' === ( $arg['node'] ?? '' ) && preg_match( '/^\s*\d{4}-\d{2}-\d{2}\s*$/', (string) ( $arg['value'] ?? '' ) )
			? 'date'
			: 'datetime';
	}

	/**
	 * @param array<int,array<string,mixed>> $args
	 */
	private static function require_date_between( array $args ): string {
		if ( 3 !== count( $args ) ) {
			throw new FormulaParseError(
				'cortext_formula_invalid_arity',
				/* translators: dateBetween() is a canonical formula function name and must remain in English. */
				__( 'dateBetween() needs two dates and a unit.', 'cortext' )
			);
		}
		if ( ! self::type_matches( (string) $args[0]['type'], 'date' ) || ! self::type_matches( (string) $args[1]['type'], 'date' ) ) {
			throw new FormulaParseError(
				'cortext_formula_type_mismatch',
				/* translators: dateBetween() is a canonical formula function name and must remain in English. */
				__( 'dateBetween() needs two dates.', 'cortext' )
			);
		}
		if ( 'text' !== $args[2]['type'] ) {
			throw new FormulaParseError(
				'cortext_formula_type_mismatch',
				/* translators: dateBetween() and "days" are canonical formula identifiers and must remain in English. */
				__( 'The dateBetween() unit must be text, like "days".', 'cortext' )
			);
		}
		return 'number';
	}

	/**
	 * @param array<int,array<string,mixed>> $args
	 */
	private static function require_format_date( array $args ): string {
		if ( 2 !== count( $args ) ) {
			throw new FormulaParseError(
				'cortext_formula_invalid_arity',
				/* translators: formatDate() is a canonical formula function name and must remain in English. */
				__( 'formatDate() needs a date and a format.', 'cortext' )
			);
		}
		if ( ! self::type_matches( (string) $args[0]['type'], 'date' ) || 'text' !== $args[1]['type'] ) {
			throw new FormulaParseError(
				'cortext_formula_type_mismatch',
				/* translators: formatDate() is a canonical formula function name and must remain in English. */
				__( 'formatDate() needs a date and a text format.', 'cortext' )
			);
		}
		// Other Moment.js tokens, like LL or Mo, would print as something
		// else, so a written format can only use the ones read here.
		if ( 'literal' === ( $args[1]['node'] ?? '' ) ) {
			$format = (string) preg_replace( '/\[[^\]]*\]/', '', (string) $args[1]['value'] );
			$rest   = (string) preg_replace( self::DATE_TOKENS, '', $format );
			if (
				preg_match( self::OTHER_DATE_TOKENS, $format, $matches )
				|| preg_match( '/[' . self::OTHER_DATE_TOKEN_LETTERS . ']/', $rest, $matches )
			) {
				throw new FormulaParseError(
					'cortext_formula_unknown_date_token',
					sprintf(
						/* translators: 1: formatDate(), a canonical formula function name that must remain in English, 2: a letter in the date format. */
						__( '%1$s can\'t read “%2$s” in a date format. Put text in [brackets] to show it as is.', 'cortext' ),
						'formatDate()',
						$matches[0]
					)
				);
			}
		}
		return 'text';
	}

	/**
	 * Types dateStart() and dateEnd(), which take one date and keep its type. A single
	 * date is its own start and end.
	 *
	 * @param array<int,array<string,mixed>> $args
	 */
	private static function require_date_edge( string $name, array $args ): string {
		$function = 'datestart' === $name ? 'dateStart' : 'dateEnd';
		if ( 1 !== count( $args ) || ! self::type_matches( (string) $args[0]['type'], 'date' ) ) {
			throw new FormulaParseError(
				'cortext_formula_type_mismatch',
				sprintf(
					/* translators: %s: formula function name, dateStart() or dateEnd(), which must remain in English. */
					__( '%s() needs one date.', 'cortext' ),
					$function
				)
			);
		}
		return (string) $args[0]['type'];
	}

	/**
	 * Whether a value of type `$actual` can go where `$expected` is asked
	 * for. `list` takes any list, `numbers` a number or a list of numbers,
	 * and a list written empty, `[]`, goes for any list.
	 */
	private static function type_matches( string $actual, string $expected ): bool {
		if ( $actual === $expected || 'any' === $expected ) {
			return true;
		}
		if ( 'list' === $expected || ( self::is_list( $expected ) && self::list_of( 'any' ) === $actual ) ) {
			return self::is_list( $actual );
		}
		if ( 'page' === $expected ) {
			return self::is_page( $actual );
		}
		if ( 'numbers' === $expected ) {
			return in_array( $actual, array( 'number', self::list_of( 'number' ), self::list_of( 'any' ) ), true );
		}
		return 'date' === $expected && in_array( $actual, array( 'date', 'datetime' ), true );
	}

	/**
	 * Whether a value type is a list, like `list:text`.
	 */
	public static function is_list( string $type ): bool {
		return str_starts_with( $type, 'list:' );
	}

	/**
	 * Whether a value type is a document a relation links to, like
	 * `page:12` for one in the collection with id 12.
	 */
	public static function is_page( string $type ): bool {
		return 'page' === $type || str_starts_with( $type, 'page:' );
	}

	/**
	 * The type of a list of `$type` values.
	 */
	public static function list_of( string $type ): string {
		return 'list:' . $type;
	}

	/**
	 * The type of the items in a list type.
	 */
	public static function item_type( string $list_type ): string {
		return self::is_list( $list_type ) ? substr( $list_type, strlen( 'list:' ) ) : 'any';
	}

	/**
	 * What `flat()` returns: the items of the inner lists, or the list as it
	 * is when its items aren't lists.
	 */
	private static function flat_type( string $list_type ): string {
		$item = self::item_type( $list_type );
		return self::is_list( $item ) ? $item : $list_type;
	}

	/**
	 * Types `concat()`: lists joined into one list, or any other values
	 * joined into text.
	 *
	 * @param array<int,array<string,mixed>> $args
	 */
	private static function infer_concat( array $args ): string {
		self::require_min_arity( 'concat', count( $args ), 1, 'text' );
		$types = array_map( static fn( array $arg ): string => (string) $arg['type'], $args );
		$lists = array_filter( $types, array( self::class, 'is_list' ) );
		if ( array() === $lists ) {
			return 'text';
		}
		$items = array_values( array_unique( array_diff( array_map( array( self::class, 'item_type' ), $lists ), array( 'any' ) ) ) );
		if ( count( $lists ) !== count( $types ) || count( $items ) > 1 ) {
			throw new FormulaParseError(
				'cortext_formula_type_mismatch',
				/* translators: concat() is a canonical formula function name and must remain in English. */
				__( 'concat() joins lists of one type, or values into text.', 'cortext' )
			);
		}
		return self::list_of( $items[0] ?? 'any' );
	}

	/**
	 * @param array<int,array{value:mixed,type:string}> $args
	 * @return array{value:mixed,type:string}
	 */
	private static function concat( array $args ): array {
		if ( array() !== $args && self::is_list( (string) ( $args[0]['type'] ?? '' ) ) ) {
			return array(
				'value' => array_merge( array(), ...array_map( array( self::class, 'items' ), $args ) ),
				'type'  => (string) $args[0]['type'],
			);
		}
		return array(
			'value' => implode( '', array_map( static fn( array $arg ): string => self::to_text( $arg ), $args ) ),
			'type'  => 'text',
		);
	}

	/**
	 * The items of a list value.
	 *
	 * @param array<string,mixed> $arg Runtime value.
	 * @return array<int,mixed>
	 */
	private static function items( array $arg ): array {
		return is_array( $arg['value'] ?? null ) ? array_values( $arg['value'] ) : array();
	}

	/**
	 * Numbers from arguments that are numbers or lists of them.
	 *
	 * @param array<int,array{value:mixed,type:string}> $args
	 * @return float[]
	 */
	private static function numbers( array $args ): array {
		$numbers = array();
		foreach ( $args as $arg ) {
			$values = is_array( $arg['value'] ?? null ) ? $arg['value'] : array( $arg['value'] ?? null );
			foreach ( $values as $value ) {
				$number = self::to_number( array( 'value' => $value ) );
				if ( null !== $number ) {
					$numbers[] = $number;
				}
			}
		}
		return $numbers;
	}

	/**
	 * The item at a position, counting from the end when it's negative.
	 *
	 * @param array<int,mixed> $items
	 */
	private static function item_at( array $items, int $position ): mixed {
		return $items[ $position < 0 ? count( $items ) + $position : $position ] ?? null;
	}

	/**
	 * Items from `start` up to `end`, which is left out. As in JavaScript,
	 * negative positions count from the end.
	 *
	 * @param array<int,mixed> $items
	 * @return array<int,mixed>
	 */
	private static function slice( array $items, int $start, ?int $end ): array {
		$count = count( $items );
		$from  = $start < 0 ? max( 0, $count + $start ) : min( $start, $count );
		$until = null === $end ? $count : ( $end < 0 ? max( 0, $count + $end ) : min( $end, $count ) );
		return array_slice( $items, $from, max( 0, $until - $from ) );
	}

	/**
	 * @param array<int,mixed> $items
	 * @return array<int,mixed>
	 */
	private static function sorted( array $items ): array {
		usort(
			$items,
			static fn( mixed $a, mixed $b ): int => is_numeric( $a ) && is_numeric( $b )
				? (float) $a <=> (float) $b
				: strnatcasecmp( self::to_text( array( 'value' => $a ) ), self::to_text( array( 'value' => $b ) ) )
		);
		return $items;
	}

	/**
	 * @param array<int,mixed> $items
	 * @return array<int,mixed>
	 */
	private static function unique( array $items ): array {
		$unique = array();
		foreach ( $items as $item ) {
			if ( array() === array_filter( $unique, static fn( mixed $kept ): bool => self::same_value( $kept, $item ) ) ) {
				$unique[] = $item;
			}
		}
		return $unique;
	}

	/**
	 * Whether two values are equal, with numbers compared as numbers.
	 */
	private static function same_value( mixed $a, mixed $b ): bool {
		if ( is_numeric( $a ) && is_numeric( $b ) ) {
			return (float) $a === (float) $b;
		}
		return $a === $b;
	}

	/**
	 * Text split at each separator, or into characters with an empty one.
	 *
	 * @return string[]
	 */
	private static function split( string $text, string $separator ): array {
		if ( '' === $text ) {
			return array();
		}
		return '' === $separator ? mb_str_split( $text, 1, 'UTF-8' ) : explode( $separator, $text );
	}

	/**
	 * The items of a list value as text.
	 *
	 * @param array<string,mixed> $arg Runtime list.
	 * @return string[]
	 */
	private static function item_texts( array $arg ): array {
		$type = self::item_type( (string) ( $arg['type'] ?? '' ) );
		return array_map(
			static fn( mixed $item ): string => self::to_text(
				array(
					'value' => $item,
					'type'  => $type,
				)
			),
			self::items( $arg )
		);
	}

	/**
	 * Runs a calculation, for a published page or not.
	 *
	 * @template T
	 * @param bool         $is_public Whether what it gives goes on a published page.
	 * @param callable():T $calculate Calculates the formula.
	 * @return T
	 */
	public static function for_reader( bool $is_public, callable $calculate ): mixed {
		$previous        = self::$is_public;
		self::$is_public = $is_public;
		try {
			return $calculate();
		} finally {
			self::$is_public = $previous;
		}
	}

	/**
	 * The title of a document a relation links to, as the reader can see it.
	 *
	 * @param \WP_Post $document Linked document.
	 */
	public static function linked_title( \WP_Post $document ): string {
		return self::$is_public && PrivateTitles::is_hidden( $document ) ? PrivateTitles::label() : $document->post_title;
	}

	/**
	 * A value as text. A document is its title.
	 *
	 * @param array{value:mixed,type?:string} $arg
	 */
	public static function to_text( array $arg ): string {
		$value = $arg['value'] ?? '';
		if ( null === $value ) {
			return '';
		}
		if ( is_array( $value ) ) {
			return implode( ', ', self::item_texts( $arg ) );
		}
		if ( self::is_page( (string) ( $arg['type'] ?? '' ) ) ) {
			$document = get_post( (int) $value );
			return $document instanceof \WP_Post ? self::linked_title( $document ) : '';
		}
		if ( is_bool( $value ) ) {
			return $value ? 'true' : 'false';
		}
		return (string) $value;
	}

	/**
	 * @param array<int,array{value:mixed,type:string}> $args
	 * @return array{value:mixed,type:string}
	 */
	private static function evaluate_if( array $args ): array {
		$condition = ! empty( $args[0]['value'] );
		return $condition ? $args[1] : $args[2];
	}

	/**
	 * @param array<int,array{value:mixed,type:string}> $args
	 */
	private static function date_between( array $args ): ?float {
		$a = strtotime( (string) ( $args[0]['value'] ?? '' ) );
		$b = strtotime( (string) ( $args[1]['value'] ?? '' ) );
		if ( false === $a || false === $b ) {
			return null;
		}
		$unit    = strtolower( trim( (string) ( $args[2]['value'] ?? 'days' ) ) );
		$seconds = $a - $b;
		if ( in_array( $unit, array( 'months', 'month', 'quarters', 'quarter', 'years', 'year' ), true ) ) {
			return self::calendar_date_difference( $a, $b, $unit );
		}
		$sign     = $seconds < 0 ? -1 : 1;
		$distance = abs( $seconds );
		return $sign * match ( $unit ) {
			'milliseconds', 'millisecond' => $distance * 1000,
			'seconds', 'second' => $distance,
			'minutes', 'minute' => floor( $distance / MINUTE_IN_SECONDS ),
			'hours', 'hour' => floor( $distance / HOUR_IN_SECONDS ),
			'weeks', 'week' => floor( $distance / WEEK_IN_SECONDS ),
			default => floor( $distance / DAY_IN_SECONDS ),
		};
	}

	private static function calendar_date_difference( int $a, int $b, string $unit ): int {
		$sign  = $a >= $b ? 1 : -1;
		$start = ( new \DateTimeImmutable( '@' . min( $a, $b ) ) )->setTimezone( new \DateTimeZone( 'UTC' ) );
		$end   = ( new \DateTimeImmutable( '@' . max( $a, $b ) ) )->setTimezone( new \DateTimeZone( 'UTC' ) );
		$diff  = $start->diff( $end );

		$months = ( $diff->y * 12 ) + $diff->m;
		if ( in_array( $unit, array( 'years', 'year' ), true ) ) {
			return $sign * $diff->y;
		}
		if ( in_array( $unit, array( 'quarters', 'quarter' ), true ) ) {
			return $sign * intdiv( $months, 3 );
		}
		return $sign * $months;
	}

	/**
	 * Formats a date with Moment.js tokens, on the site's clock for a date
	 * and time.
	 *
	 * @param array<int,array{value:mixed,type:string}> $args
	 */
	private static function format_date( array $args ): string {
		$moment = self::moment( $args[0] ?? array() );
		if ( null === $moment ) {
			return '';
		}
		$timestamp = $moment->getTimestamp();
		$zone      = $moment->getTimezone();
		return (string) preg_replace_callback(
			self::DATE_TOKENS,
			static function ( array $matches ) use ( $moment, $timestamp, $zone ): string {
				$token = $matches[0];
				if ( str_starts_with( $token, '[' ) ) {
					return $matches[1] ?? '';
				}
				if ( isset( self::DATE_TOKEN_FORMATS[ $token ] ) ) {
					return (string) wp_date( self::DATE_TOKEN_FORMATS[ $token ], $timestamp, $zone );
				}
				return match ( $token ) {
					'Q' => (string) intdiv( (int) $moment->format( 'n' ) + 2, 3 ),
					'dd' => mb_substr( (string) wp_date( 'D', $timestamp, $zone ), 0, 2, 'UTF-8' ),
					'm' => (string) (int) $moment->format( 'i' ),
					's' => (string) (int) $moment->format( 's' ),
					'x' => (string) ( $timestamp * 1000 ),
					'W' => (string) (int) $moment->format( 'W' ),
					default => $token,
				};
			},
			self::to_text( $args[1] ?? array( 'value' => 'YYYY-MM-DD' ) )
		);
	}

	/**
	 * A date as a moment: midnight UTC for a date, which has no time zone,
	 * and the site's clock for a date and time.
	 *
	 * @param array<string,mixed> $arg Runtime value.
	 */
	private static function moment( array $arg ): ?DateTimeImmutable {
		$value = trim( (string) ( $arg['value'] ?? '' ) );
		if ( '' === $value ) {
			return null;
		}
		if ( 'date' === ( $arg['type'] ?? '' ) ) {
			return preg_match( '/^\d{4}-\d{2}-\d{2}/', $value, $matches )
				? new DateTimeImmutable( $matches[0], new DateTimeZone( 'UTC' ) )
				: null;
		}
		return DateTimeValue::moment( $value )?->setTimezone( wp_timezone() );
	}

	/**
	 * The stored form of a moment for a date or a date and time.
	 */
	private static function stored_date( DateTimeImmutable $moment, string $type ): string {
		return 'date' === $type
			? $moment->format( 'Y-m-d' )
			: $moment->setTimezone( new DateTimeZone( 'UTC' ) )->format( DATE_RFC3339 );
	}

	/**
	 * @param array<string,mixed> $arg Runtime value.
	 */
	private static function date_part( string $part, array $arg ): ?int {
		$moment = self::moment( $arg );
		if ( null === $moment ) {
			return null;
		}
		return (int) $moment->format(
			match ( $part ) {
				'minute' => 'i',
				'hour' => 'G',
				// 1 for Monday to 7 for Sunday.
				'day' => 'N',
				'date' => 'j',
				'week' => 'W',
				'month' => 'n',
				default => 'Y',
			}
		);
	}

	/**
	 * Milliseconds since 1970.
	 *
	 * @param array<string,mixed> $arg Runtime value.
	 */
	private static function timestamp( array $arg ): ?int {
		$moment = self::moment( $arg );
		return null === $moment ? null : $moment->getTimestamp() * 1000;
	}

	/**
	 * @return array{value:mixed,type:string}
	 */
	private static function parse_date( string $text ): array {
		$text = trim( $text );
		if ( preg_match( '/^\d{4}-\d{2}-\d{2}$/', $text ) ) {
			return array(
				'value' => DateValue::start( $text, 'date' ),
				'type'  => 'date',
			);
		}
		return array(
			'value' => '' === $text ? null : DateTimeValue::normalize( $text ),
			'type'  => 'datetime',
		);
	}

	/**
	 * Adds a number of units to a date. A month later than January 31 is the
	 * last day of February.
	 *
	 * @param array<string,mixed> $arg Runtime date.
	 */
	private static function date_add( array $arg, int $amount, string $unit ): ?string {
		$moment = self::moment( $arg );
		if ( null === $moment ) {
			return null;
		}
		$unit = rtrim( strtolower( trim( $unit ) ), 's' );
		$sum  = match ( $unit ) {
			'year' => self::add_months( $moment, 12 * $amount ),
			'quarter' => self::add_months( $moment, 3 * $amount ),
			'month' => self::add_months( $moment, $amount ),
			'week' => $moment->modify( sprintf( '%+d days', 7 * $amount ) ),
			'day' => $moment->modify( sprintf( '%+d days', $amount ) ),
			'hour' => $moment->setTimestamp( $moment->getTimestamp() + $amount * HOUR_IN_SECONDS ),
			'minute' => $moment->setTimestamp( $moment->getTimestamp() + $amount * MINUTE_IN_SECONDS ),
			default => throw new FormulaEvalError(
				'cortext_formula_invalid_unit',
				__( 'Use a unit like "days" or "months".', 'cortext' )
			),
		};
		return self::stored_date( $sum, (string) ( $arg['type'] ?? 'date' ) );
	}

	private static function add_months( DateTimeImmutable $moment, int $months ): DateTimeImmutable {
		$first = $moment->modify( 'first day of this month' )->modify( sprintf( '%+d months', $months ) );
		return $first->setDate(
			(int) $first->format( 'Y' ),
			(int) $first->format( 'n' ),
			min( (int) $moment->format( 'j' ), (int) $first->format( 't' ) )
		);
	}

	/**
	 * A range from two dates, a date and time when either has one.
	 *
	 * @param array<string,mixed> $start Runtime start.
	 * @param array<string,mixed> $end   Runtime end.
	 * @return array{value:mixed,type:string,end:mixed}
	 */
	private static function date_range( array $start, array $end ): array {
		$type  = 'date' === ( $start['type'] ?? '' ) && 'date' === ( $end['type'] ?? '' ) ? 'date' : 'datetime';
		$from  = self::moment( $start );
		$until = self::moment( $end );
		if ( null === $from || null === $until ) {
			return array(
				'value' => null,
				'type'  => $type,
				'end'   => null,
			);
		}
		if ( $until < $from ) {
			list( $from, $until ) = array( $until, $from );
		}
		return array(
			'value' => self::stored_date( $from, $type ),
			'type'  => $type,
			'end'   => self::stored_date( $until, $type ),
		);
	}

	/**
	 * A number, or null for an empty value.
	 *
	 * @param array{value:mixed,type?:string} $arg
	 */
	private static function to_number( array $arg ): ?float {
		$value = $arg['value'] ?? null;
		if ( null === $value || '' === $value ) {
			return null;
		}
		return is_numeric( $value ) ? (float) $value : null;
	}

	/**
	 * `toNumber()`: the number text starts with, 1 or 0 for true or false,
	 * and milliseconds since 1970 for a date.
	 *
	 * @param array{value:mixed,type?:string} $arg
	 */
	private static function text_to_number( array $arg ): ?float {
		$type  = (string) ( $arg['type'] ?? 'text' );
		$value = $arg['value'] ?? null;
		if ( 'date' === $type || 'datetime' === $type ) {
			$timestamp = self::timestamp( $arg );
			return null === $timestamp ? null : (float) $timestamp;
		}
		if ( 'checkbox' === $type ) {
			return $value ? 1.0 : 0.0;
		}
		if ( is_numeric( $value ) ) {
			return (float) $value;
		}
		return preg_match( '/^\s*[-+]?(?:\d+\.?\d*|\.\d+)/', (string) $value, $matches ) ? (float) $matches[0] : null;
	}

	/**
	 * A number, or null when the math has no answer, like the square root of
	 * a negative number.
	 */
	public static function finite( float $value ): ?float {
		return is_finite( $value ) ? $value : null;
	}

	private static function math( string $name, ?float $value ): ?float {
		if ( null === $value ) {
			return null;
		}
		if ( in_array( $name, array( 'ln', 'log10', 'log2' ), true ) && $value <= 0 ) {
			return null;
		}
		return self::finite(
			match ( $name ) {
				'abs' => abs( $value ),
				'ceil' => ceil( $value ),
				'floor' => floor( $value ),
				'sqrt' => sqrt( $value ),
				'cbrt' => ( $value < 0 ? -1 : 1 ) * abs( $value ) ** ( 1 / 3 ),
				'exp' => exp( $value ),
				'ln' => log( $value ),
				'log10' => log10( $value ),
				'log2' => log( $value, 2 ),
				default => (float) ( $value <=> 0 ),
			}
		);
	}

	/**
	 * A number as a whole number for a count, a length or a step, which can
	 * come from a property, so a huge one stops the formula instead of the
	 * request.
	 *
	 * @throws FormulaEvalError When the number is beyond the limit.
	 */
	private static function whole( ?float $number, int $limit ): int {
		if ( null === $number ) {
			return 0;
		}
		if ( abs( $number ) > $limit ) {
			throw new FormulaEvalError(
				'cortext_formula_number_too_large',
				__( 'This number is too large here.', 'cortext' )
			);
		}
		return (int) $number;
	}

	/**
	 * Rounds halves up: 2.5 is 3 and -2.5 is -2. Negative
	 * decimals round to tens, hundreds and so on.
	 */
	private static function round( ?float $value, int $decimals ): ?float {
		if ( null === $value ) {
			return null;
		}
		$factor = 10 ** $decimals;
		return self::finite( floor( $value * $factor + 0.5 ) / $factor );
	}

	/**
	 * @param float[] $values
	 */
	private static function aggregate( string $name, array $values ): ?float {
		if ( array() === $values ) {
			return 'sum' === $name ? 0.0 : null;
		}
		sort( $values );
		$count  = count( $values );
		$middle = intdiv( $count, 2 );
		return match ( $name ) {
			'min' => $values[0],
			'max' => $values[ $count - 1 ],
			'sum' => array_sum( $values ),
			'mean' => array_sum( $values ) / $count,
			default => 0 === $count % 2 ? ( $values[ $middle - 1 ] + $values[ $middle ] ) / 2 : $values[ $middle ],
		};
	}

	/**
	 * Characters `start` up to `end`, which is left out. As in JavaScript,
	 * positions past either end stop there, and swapped positions are put
	 * back in order.
	 */
	private static function substring( string $text, ?float $start, ?float $end ): string {
		$length = mb_strlen( $text, 'UTF-8' );
		$from   = max( 0, min( $length, (int) $start ) );
		$until  = null === $end ? $length : max( 0, min( $length, (int) $end ) );
		if ( $from > $until ) {
			list( $from, $until ) = array( $until, $from );
		}
		return mb_substr( $text, $from, $until - $from, 'UTF-8' );
	}

	/**
	 * Runs a regular expression written as in JavaScript.
	 *
	 * @param callable(string):mixed $run     Receives the PHP pattern.
	 * @param string                 $pattern Pattern without delimiters.
	 * @throws FormulaEvalError When the pattern is invalid.
	 */
	private static function regex( callable $run, string $pattern ): mixed {
		$delimited = '~' . preg_replace( '/(?<!\\\\)~/', '\\~', $pattern ) . '~u';
		// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_set_error_handler -- An invalid pattern warns before preg_* returns false.
		set_error_handler( static fn(): bool => true );
		try {
			$result = $run( $delimited );
		} finally {
			restore_error_handler();
		}
		if ( false === $result || null === $result || PREG_NO_ERROR !== preg_last_error() ) {
			throw new FormulaEvalError(
				'cortext_formula_invalid_pattern',
				__( 'This pattern isn\'t a valid regular expression.', 'cortext' )
			);
		}
		return $result;
	}

	private static function repeat( string $text, int $count ): string {
		$count = max( 0, $count );
		self::assert_text_length( mb_strlen( $text, 'UTF-8' ) * $count );
		return str_repeat( $text, $count );
	}

	/**
	 * Pads text to a length with another text, as JavaScript's `padStart()`
	 * and `padEnd()` do.
	 */
	private static function pad( string $text, int $length, string $padding, bool $at_start ): string {
		$fill = $length - mb_strlen( $text, 'UTF-8' );
		if ( $fill <= 0 || '' === $padding ) {
			return $text;
		}
		self::assert_text_length( $length );
		$pad = mb_substr( str_repeat( $padding, (int) ceil( $fill / mb_strlen( $padding, 'UTF-8' ) ) ), 0, $fill, 'UTF-8' );
		return $at_start ? $pad . $text : $text . $pad;
	}

	private static function assert_text_length( int $length ): void {
		if ( $length > self::MAX_TEXT_LENGTH ) {
			throw new FormulaEvalError(
				'cortext_formula_text_too_long',
				__( 'This text would be too long.', 'cortext' )
			);
		}
	}
}
