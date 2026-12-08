<?php
/**
 * Tests for the formula language: operators, method calls, names and
 * functions, compiled and calculated on a row.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Formula\Compiler;
use Cortext\Formula\Evaluator;
use Cortext\Formula\FormulaEvalError;
use Cortext\Formula\FormulaParseError;
use Cortext\Formula\Materializer;
use WP_Post;
use WorDBless\BaseTestCase;

final class Test_Formula_Language extends BaseTestCase {

	private const NAME_FIELD = 9101;

	private const TAGS_FIELD = 9102;

	private const FILES_FIELD = 9103;

	private const PEOPLE_FIELD = 9104;

	private WP_Post $row;

	public function set_up(): void {
		parent::set_up();
		$this->row = get_post(
			wp_insert_post(
				array(
					'post_type'   => 'post',
					'post_status' => 'private',
					'post_title'  => 'Formula row',
				)
			)
		);
		update_post_meta( $this->row->ID, 'field-' . self::NAME_FIELD, ' Ada ' );
		foreach ( array( 'Poetry', 'Essays', 'Drama' ) as $tag ) {
			add_post_meta( $this->row->ID, 'field-' . self::TAGS_FIELD, $tag );
		}
	}

	public function tear_down(): void {
		delete_option( 'timezone_string' );
		parent::tear_down();
	}

	/**
	 * @dataProvider expressions
	 *
	 * @param string $expression Formula expression.
	 * @param mixed  $expected   Calculated value.
	 */
	public function test_expression_calculates( string $expression, mixed $expected ): void {
		$value = $this->calculate( $expression )['value'];
		if ( is_float( $expected ) ) {
			$this->assertEqualsWithDelta( $expected, $value, 1e-9, $expression );
			return;
		}
		$this->assertSame( $expected, $value, $expression );
	}

	public static function expressions(): array {
		return array(
			// Operators.
			'modulo'                     => array( '7 % 3', 1.0 ),
			'power groups to the right'  => array( '2 ^ 3 ^ 2', 512.0 ),
			'minus binds looser than ^'  => array( '-2 ^ 2', -4.0 ),
			'and'                        => array( 'true and false', false ),
			'&&'                         => array( 'true && true', true ),
			'or'                         => array( 'false or true', true ),
			'||'                         => array( 'false || false', false ),
			'and before or'              => array( 'true or true and false', true ),
			'not'                        => array( 'not true', false ),
			'!'                          => array( '!false', true ),
			'not reads the comparison'   => array( 'not 1 == 2', true ),
			'ternary'                    => array( '1 > 2 ? "a" : "b"', 'b' ),
			'nested ternary'             => array( 'false ? 1 : true ? 2 : 3', 2.0 ),
			'==='                        => array( '"a" === "a"', true ),
			'!=='                        => array( '1 !== 1', false ),
			'operator functions'         => array( 'add(1, multiply(2, 3))', 7.0 ),
			'equal'                      => array( 'equal("a", "b")', false ),
			'and()'                      => array( 'and(true, false)', false ),

			// Method calls and names.
			'method chain'               => array( '" hi ".trim().upper()', 'HI' ),
			'method on a number'         => array( '2.pow(3)', 8.0 ),
			'method on a property'       => array( 'prop("Name").trim().length()', 3 ),
			'let'                        => array( 'let(x, 3, x * x)', 9.0 ),
			'lets reads earlier names'   => array( 'lets(a, 2, b, a + 1, a * b)', 6.0 ),
			'id'                         => array( 'id() == id()', true ),

			// Text.
			'substring'                  => array( 'substring("Cortext", 0, 3)', 'Cor' ),
			'substring to the end'       => array( 'substring("Cortext", 4)', 'ext' ),
			'substring swaps positions'  => array( 'substring("Cortext", 3, 0)', 'Cor' ),
			'test'                       => array( 'test("abc123", "\\\\d+")', true ),
			'test without a match'       => array( '"abc".test("^b")', false ),
			'replace'                    => array( 'replace("a-b-c", "-", "+")', 'a+b-c' ),
			'replaceAll'                 => array( 'replaceAll("a-b-c", "-", "+")', 'a+b+c' ),
			'replaceAll with groups'     => array( 'replaceAll("2026-12-08", "(\\\\d+)-(\\\\d+)-(\\\\d+)", "$3/$2/$1")', '08/12/2026' ),
			'replace with the match'     => array( 'replace("cat", "a", "[$&]")', 'c[a]t' ),
			'repeat'                     => array( 'repeat("ab", 3)', 'ababab' ),
			'padStart'                   => array( 'padStart("7", 3, "0")', '007' ),
			'padEnd'                     => array( 'padEnd("ab", 5, "xy")', 'abxyx' ),
			'upper keeps accents'        => array( 'upper("café")', 'CAFÉ' ),
			'format'                     => array( 'format(true)', 'true' ),
			'style keeps the text'       => array( 'style("hi", "b", "red")', 'hi' ),
			'unstyle'                    => array( 'unstyle("hi")', 'hi' ),
			'toNumber of text'           => array( 'toNumber("42 apples")', 42.0 ),
			'toNumber of true'           => array( 'toNumber(true)', 1.0 ),
			'toNumber of no number'      => array( 'toNumber("none")', null ),
			'empty text'                 => array( 'empty("")', true ),
			'empty zero'                 => array( 'empty(0)', true ),
			'not empty'                  => array( 'empty("a")', false ),

			// Numbers.
			'round half up'              => array( 'round(2.5)', 3.0 ),
			'round negative half up'     => array( 'round(-2.5)', -2.0 ),
			'round to decimals'          => array( 'round(3.14159, 2)', 3.14 ),
			'round to hundreds'          => array( 'round(1234, -2)', 1200.0 ),
			'round to many decimals'     => array( 'round(1.25, 400)', 1.25 ),
			'round to many tens'         => array( 'round(1234, -400)', 0.0 ),
			'abs'                        => array( 'abs(-3)', 3.0 ),
			'ceil'                       => array( 'ceil(1.2)', 2.0 ),
			'floor'                      => array( 'floor(1.8)', 1.0 ),
			'sqrt'                       => array( 'sqrt(16)', 4.0 ),
			'sqrt of a negative'         => array( 'sqrt(-1)', null ),
			'cbrt of a negative'         => array( 'cbrt(-27)', -3.0 ),
			'exp and ln'                 => array( 'ln(exp(2))', 2.0 ),
			'ln of zero'                 => array( 'ln(0)', null ),
			'log10'                      => array( 'log10(1000)', 3.0 ),
			'log2'                       => array( 'log2(8)', 3.0 ),
			'sign'                       => array( 'sign(-5)', -1.0 ),
			'pi'                         => array( 'pi()', M_PI ),
			'e'                          => array( 'e()', M_E ),
			'min'                        => array( 'min(3, 1, 2)', 1.0 ),
			'max'                        => array( 'max(3, 1, 2)', 3.0 ),
			'sum'                        => array( 'sum(1, 2, 3)', 6.0 ),
			'mean'                       => array( 'mean(1, 2, 3, 4)', 2.5 ),
			'median of an odd count'     => array( 'median(3, 1, 2)', 2.0 ),
			'median of an even count'    => array( 'median(4, 1, 3, 2)', 2.5 ),

			// Conditions.
			'ifs picks the first match'  => array( 'ifs(false, 1, true, 2, 3)', 2.0 ),
			'ifs falls back'             => array( 'ifs(false, 1, false, 2, 3)', 3.0 ),
			'ifs runs only its value'    => array( 'ifs(true, 1, true, 1 / 0, 3)', 1.0 ),
			'and stops when it can'      => array( 'false and 1 / 0 == 1', false ),

			// Dates.
			'year'                       => array( 'year(parseDate("2026-03-15"))', 2026 ),
			'month'                      => array( 'month(parseDate("2026-03-15"))', 3 ),
			'date'                       => array( 'date(parseDate("2026-03-15"))', 15 ),
			'day counts from Monday'     => array( 'day(parseDate("2026-03-15"))', 7 ),
			'week'                       => array( 'week(parseDate("2026-03-15"))', 11 ),
			'month later on the 31st'    => array( 'dateAdd(parseDate("2026-01-31"), 1, "months")', '2026-02-28' ),
			'quarter earlier'            => array( 'dateSubtract(parseDate("2026-03-15"), 1, "quarters")', '2025-12-15' ),
			'weeks later'                => array( 'parseDate("2026-03-15").dateAdd(2, "weeks")', '2026-03-29' ),
			'hours later'                => array( 'dateAdd(parseDate("2026-03-15T10:00:00Z"), 3, "hours")', '2026-03-15T13:00:00+00:00' ),
			'quarters between'           => array( 'dateBetween(parseDate("2026-12-31"), parseDate("2026-01-01"), "quarters")', 3.0 ),
			'seconds between'            => array( 'dateBetween(parseDate("2026-01-01T00:01:00Z"), parseDate("2026-01-01T00:00:00Z"), "seconds")', 60.0 ),
			'formatDate tokens'          => array( 'formatDate(parseDate("2026-03-15"), "dddd, MMMM Do [of] YYYY")', 'Sunday, March 15th of 2026' ),
			'formatDate short tokens'    => array( 'formatDate(parseDate("2026-03-05"), "Q YY M/D ddd dd")', '1 26 3/5 Thu Th' ),
			'timestamp'                  => array( 'timestamp(parseDate("1970-01-02"))', 86400000 ),
			'fromTimestamp'              => array( 'fromTimestamp(86400000)', '1970-01-02T00:00:00+00:00' ),
			'dateRange end'              => array( 'dateEnd(dateRange(parseDate("2026-03-05"), parseDate("2026-03-01")))', '2026-03-05' ),
			'dateRange start'            => array( 'dateStart(dateRange(parseDate("2026-03-05"), parseDate("2026-03-01")))', '2026-03-01' ),
		);
	}

	/**
	 * @dataProvider list_expressions
	 *
	 * @param string $expression Formula expression.
	 * @param mixed  $expected   Calculated value.
	 */
	public function test_list_expression_calculates( string $expression, mixed $expected ): void {
		$this->test_expression_calculates( $expression, $expected );
	}

	public static function list_expressions(): array {
		return array(
			'multi-select'          => array( 'prop("Tags")', 'Poetry, Essays, Drama' ),
			'length'                => array( 'prop("Tags").length()', 3 ),
			'at'                    => array( 'prop("Tags").at(1)', 'Essays' ),
			'at from the end'       => array( 'prop("Tags").at(-1)', 'Drama' ),
			'first and last'        => array( 'prop("Tags").first() + prop("Tags").last()', 'PoetryDrama' ),
			'slice'                 => array( '[1, 2, 3, 4].slice(1, -1)', '2, 3' ),
			'sort'                  => array( 'prop("Tags").sort().join(" · ")', 'Drama · Essays · Poetry' ),
			'sort numbers'          => array( '[10, 9, 100].sort()', '9, 10, 100' ),
			'reverse'               => array( 'reverse([1, 2, 3])', '3, 2, 1' ),
			'unique'                => array( 'unique([1, 2, 1, 2])', '1, 2' ),
			'includes'              => array( 'prop("Tags").includes("Essays")', true ),
			'includes a number'     => array( '[1, 2].includes(3)', false ),
			'map with current'      => array( 'prop("Tags").map(current.lower()).join(", ")', 'poetry, essays, drama' ),
			'map with index'        => array( 'map([1, 2, 3], current + index)', '1, 3, 5' ),
			'filter'                => array( 'prop("Tags").filter(current.length() > 5).join("+")', 'Poetry+Essays' ),
			'find'                  => array( 'prop("Tags").find(current.contains("ss"))', 'Essays' ),
			'find nothing'          => array( 'prop("Tags").find(current == "Prose")', null ),
			'findIndex'             => array( 'prop("Tags").findIndex(current == "Drama")', 2.0 ),
			'findIndex nothing'     => array( 'prop("Tags").findIndex(current == "Prose")', -1.0 ),
			'some'                  => array( 'prop("Tags").some(current == "Drama")', true ),
			'every'                 => array( 'prop("Tags").every(current.length() > 5)', false ),
			'nested map and flat'   => array( '[1, 2].map([current, current * 10]).flat()', '1, 10, 2, 20' ),
			'concat lists'          => array( 'concat([1], [2, 3]).length()', 3 ),
			'empty list'            => array( 'empty([])', true ),
			'split'                 => array( 'split("a-b-c", "-").last()', 'c' ),
			'split into characters' => array( '"abc".split("").join(".")', 'a.b.c' ),
			'match'                 => array( 'match("a1b22c333", "\\\\d+").join(",")', '1,22,333' ),
			'sum of a list'         => array( 'sum([1, 2], 3)', 6.0 ),
			'max of a list'         => array( 'max([4, 8, 2])', 8.0 ),
			'let with a list'       => array( 'let(tags, prop("Tags"), tags.length() * 2)', 6.0 ),
			'list plus text'        => array( 'prop("Tags") + "!"', 'Poetry, Essays, Drama!' ),
		);
	}

	public function test_files_read_as_their_file_names(): void {
		$attachment = wp_insert_post(
			array(
				'post_type'   => 'attachment',
				'post_status' => 'inherit',
				'post_title'  => 'Cover',
			)
		);
		update_post_meta( $attachment, '_wp_attached_file', '2026/12/cover.png' );
		add_post_meta( $this->row->ID, 'field-' . self::FILES_FIELD, $attachment );

		$this->assertSame( 'cover.png', $this->calculate( 'prop("Files").first()' )['value'] );
	}

	public function test_a_formula_that_ends_in_a_list_shows_it_as_text(): void {
		$compiled = ( new Compiler() )->compile_with_fields( 'prop("Tags").sort()', $this->fields() );

		$this->assertSame( 'text', $compiled['result_type'] );
		$this->assertSame( 'Drama, Essays, Poetry', ( new Evaluator() )->evaluate( $compiled['ast'], $this->row )['value'] );
	}

	public function test_date_parts_read_the_site_clock(): void {
		update_option( 'timezone_string', 'Europe/Madrid' );

		$this->assertSame( 11, $this->calculate( 'hour(parseDate("2026-03-15T10:30:00Z"))' )['value'] );
		$this->assertSame( 30, $this->calculate( 'minute(parseDate("2026-03-15T10:30:00Z"))' )['value'] );
		$this->assertSame( '11:30', $this->calculate( 'formatDate(parseDate("2026-03-15T10:30:00Z"), "HH:mm")' )['value'] );
		// A date has no time zone, so its day doesn't move.
		$this->assertSame( '2026-03-15', $this->calculate( 'formatDate(parseDate("2026-03-15"), "YYYY-MM-DD")' )['value'] );
	}

	public function test_today_and_parse_date_are_typed_by_what_they_return(): void {
		$today = $this->calculate( 'today()' );
		$this->assertSame( wp_date( 'Y-m-d' ), $today['value'] );

		$compiler = new Compiler();
		$this->assertSame( 'date', $compiler->compile_with_fields( 'today()', $this->fields() )['result_type'] );
		$this->assertTrue( $compiler->compile_with_fields( 'today()', $this->fields() )['volatile'] );
		$this->assertSame( 'date', $compiler->compile_with_fields( 'parseDate("2026-03-15")', $this->fields() )['result_type'] );
		$this->assertSame( 'datetime', $compiler->compile_with_fields( 'parseDate("2026-03-15T10:00")', $this->fields() )['result_type'] );
		$this->assertSame( 'datetime', $compiler->compile_with_fields( 'dateAdd(now(), 1, "days")', $this->fields() )['result_type'] );
	}

	public function test_a_date_format_keeps_letters_moment_shows_as_is(): void {
		$this->assertSame( '2026-03-05T00', $this->calculate( 'formatDate(parseDate("2026-03-05"), "YYYY-MM-DDTHH")' )['value'] );
		$this->assertSame( 'on 5', $this->calculate( 'formatDate(parseDate("2026-03-05"), "on D")' )['value'] );
	}

	public function test_parse_date_of_a_property_gives_a_date_and_time(): void {
		update_option( 'timezone_string', 'America/New_York' );
		update_post_meta( $this->row->ID, 'field-' . self::NAME_FIELD, '2026-03-15' );

		$this->assertSame( '2026-03-15T04:00:00+00:00', $this->calculate( 'parseDate(prop("Name"))' )['value'] );
	}

	/**
	 * @dataProvider invalid_expressions
	 *
	 * @param string $expression Formula expression.
	 * @param string $code       Error code.
	 */
	public function test_invalid_expression_is_rejected( string $expression, string $code ): void {
		try {
			( new Compiler() )->compile_with_fields( $expression, $this->fields() );
			$this->fail( "{$expression} compiled." );
		} catch ( FormulaParseError $error ) {
			$this->assertSame( $code, $error->formula_code(), $expression );
		}
	}

	public static function invalid_expressions(): array {
		return array(
			'math on text'           => array( 'sqrt("a")', 'cortext_formula_type_mismatch' ),
			'unbound name'           => array( 'x + 1', 'cortext_formula_unknown_identifier' ),
			'name used outside let'  => array( 'let(x, 1, x) + x', 'cortext_formula_unknown_identifier' ),
			'let without a name'     => array( 'let(1, 2, 3)', 'cortext_formula_invalid_variable' ),
			'lets with a lone value' => array( 'lets(a, 1, b, 2)', 'cortext_formula_invalid_arity' ),
			'ifs without a fallback' => array( 'ifs(true, 1)', 'cortext_formula_invalid_arity' ),
			'ifs with mixed values'  => array( 'ifs(true, 1, "a")', 'cortext_formula_mixed_if' ),
			'not on a number'        => array( 'not 1', 'cortext_formula_type_mismatch' ),
			'and on a number'        => array( '1 and true', 'cortext_formula_type_mismatch' ),
			'operator function'      => array( 'add(1)', 'cortext_formula_invalid_arity' ),
			'dot without a call'     => array( '"a".length', 'cortext_formula_unexpected_token' ),
			'ternary without else'   => array( 'true ? 1', 'cortext_formula_expected_token' ),
			'too many values'        => array( 'round(1, 2, 3)', 'cortext_formula_invalid_arity' ),
			'unknown date token'     => array( 'formatDate(today(), "LL")', 'cortext_formula_unknown_date_token' ),
			'date ordinal month'     => array( 'formatDate(today(), "Mo")', 'cortext_formula_unknown_date_token' ),
			'day of the year'        => array( 'formatDate(today(), "DDD")', 'cortext_formula_unknown_date_token' ),
			'person property'        => array( 'prop("Owners")', 'cortext_formula_unsupported_target_type' ),
			'mixed list'             => array( '[1, "a"]', 'cortext_formula_mixed_list' ),
			'current outside a list' => array( 'current + 1', 'cortext_formula_unknown_identifier' ),
			'filter without a check' => array( '[1, 2].filter(current + 1)', 'cortext_formula_type_mismatch' ),
			'map on text'            => array( 'map("a", current)', 'cortext_formula_type_mismatch' ),
			'sum of text'            => array( 'sum(["a"])', 'cortext_formula_type_mismatch' ),
			'concat list and text'   => array( 'concat([1], "a")', 'cortext_formula_type_mismatch' ),
			'unclosed list'          => array( '[1, 2', 'cortext_formula_expected_token' ),
		);
	}

	/**
	 * @dataProvider failing_expressions
	 *
	 * @param string $expression Formula expression.
	 */
	public function test_expression_that_cant_be_calculated_throws( string $expression ): void {
		$this->expectException( FormulaEvalError::class );
		$this->calculate( $expression );
	}

	public static function failing_expressions(): array {
		return array(
			'invalid pattern'  => array( 'test("a", "(")' ),
			'text too long'    => array( 'repeat("a", 20000)' ),
			'unknown unit'     => array( 'dateAdd(today(), 1, "fortnights")' ),
			'modulo with zero' => array( '1 % 0' ),
			'huge repeat'      => array( 'repeat("abc", 9000000000000000000)' ),
			'huge date step'   => array( 'dateAdd(today(), 9000000000000000000, "years")' ),
		);
	}

	public function test_a_date_range_is_stored_like_a_date_property(): void {
		$field_id = wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'private',
				'post_title'  => 'Stay',
			)
		);
		$expression = 'dateRange(parseDate("2026-03-01"), parseDate("2026-03-05"))';
		Compiler::persist( $field_id, $expression, ( new Compiler() )->compile_with_fields( $expression, $this->fields() ) );

		$this->assertSame( '2026-03-01/2026-03-05', Materializer::formula_value( $this->row, $field_id ) );
	}

	/**
	 * Compiles and calculates an expression on the test row.
	 *
	 * @return array{value:mixed,type:string}
	 */
	private function calculate( string $expression ): array {
		$compiled = ( new Compiler() )->compile_with_fields( $expression, $this->fields() );
		return ( new Evaluator() )->evaluate( $compiled['ast'], $this->row );
	}

	/**
	 * @return array<int,array<string,mixed>>
	 */
	private function fields(): array {
		return array(
			self::NAME_FIELD   => Compiler::field_entry( self::NAME_FIELD, 'Name', 'text', 'text' ),
			self::TAGS_FIELD   => Compiler::field_entry( self::TAGS_FIELD, 'Tags', 'multiselect', 'multiselect' ),
			self::FILES_FIELD  => Compiler::field_entry( self::FILES_FIELD, 'Files', 'files', 'files' ),
			self::PEOPLE_FIELD => Compiler::field_entry( self::PEOPLE_FIELD, 'Owners', 'person', 'person' ),
		);
	}
}
