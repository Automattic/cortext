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
use DateTimeImmutable;
use DateTimeZone;

// phpcs:disable Generic.Commenting.DocComment.MissingShort
// phpcs:disable Squiz.Commenting.FunctionComment.MissingParamTag,Squiz.Commenting.FunctionComment.ParamNameNoMatch,Squiz.Commenting.FunctionComment.IncorrectTypeHint,Squiz.Commenting.FunctionCommentThrowTag.Missing,Squiz.Commenting.FunctionComment.SpacingAfterParamType
// phpcs:disable WordPress.Security.EscapeOutput.ExceptionNotEscaped

final class Functions {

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
		'length'        => array( array( 'text' ), 1, 'number' ),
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
		'id'            => array( array(), 0, 'text' ),
		'minute'        => array( array( 'date' ), 1, 'number' ),
		'hour'          => array( array( 'date' ), 1, 'number' ),
		'day'           => array( array( 'date' ), 1, 'number' ),
		'date'          => array( array( 'date' ), 1, 'number' ),
		'week'          => array( array( 'date' ), 1, 'number' ),
		'month'         => array( array( 'date' ), 1, 'number' ),
		'year'          => array( array( 'date' ), 1, 'number' ),
		'timestamp'     => array( array( 'date' ), 1, 'number' ),
		'fromtimestamp' => array( array( 'number' ), 1, 'datetime' ),
	);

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

		return match ( $name ) {
			'concat' => array(
				'type'     => self::require_min_arity( $name, $arity, 1, 'text' ),
				'volatile' => $volatile,
			),
			'style', 'unstyle' => array(
				'type'     => self::require_all( $name, $args, 'text', 'text' ),
				'volatile' => $volatile,
			),
			'min', 'max', 'sum', 'mean', 'median' => array(
				'type'     => self::require_all( $name, $args, 'number', 'number' ),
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
			'concat' => array(
				'value' => implode( '', array_map( static fn( array $arg ): string => self::to_text( $arg ), $args ) ),
				'type'  => 'text',
			),
			'length' => array(
				'value' => mb_strlen( self::to_text( $args[0] ?? array( 'value' => '' ) ), 'UTF-8' ),
				'type'  => 'number',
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
				'value' => in_array( $args[0]['value'] ?? null, array( null, '', false, 0, 0.0 ), true ),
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
				'value' => self::aggregate( $name, array_values( array_filter( array_map( array( self::class, 'to_number' ), $args ), 'is_float' ) ) ),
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

	private static function type_matches( string $actual, string $expected ): bool {
		if ( $actual === $expected || 'any' === $expected ) {
			return true;
		}
		return 'date' === $expected && in_array( $actual, array( 'date', 'datetime' ), true );
	}

	/**
	 * @param array{value:mixed,type?:string} $arg
	 */
	private static function to_text( array $arg ): string {
		$value = $arg['value'] ?? '';
		if ( null === $value ) {
			return '';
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
