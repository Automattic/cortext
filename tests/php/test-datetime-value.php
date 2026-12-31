<?php
/**
 * Tests for Cortext\FieldValues\DateTimeValue.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Fields\FieldDefaults;
use Cortext\FieldValues\DateTimeValue;
use WorDBless\BaseTestCase;

final class Test_DateTime_Value extends BaseTestCase {

	public function set_up(): void {
		parent::set_up();
		update_option( 'timezone_string', 'Europe/Madrid' );
	}

	public function tear_down(): void {
		delete_option( 'timezone_string' );
		parent::tear_down();
	}

	/**
	 * Stores each kind of datetime text as a UTC moment.
	 *
	 * @dataProvider values
	 *
	 * @param string      $input    Stored or submitted text.
	 * @param string|null $expected Normalized value.
	 */
	public function test_normalize( string $input, ?string $expected ): void {
		$this->assertSame( $expected, DateTimeValue::normalize( $input ) );
	}

	public static function values(): array {
		return array(
			'site time in summer'               => array( '2026-06-02T11:00:00', '2026-06-02T09:00:00+00:00' ),
			'site time in winter'               => array( '2026-01-15T11:00:00', '2026-01-15T10:00:00+00:00' ),
			'site time without seconds'         => array( '2026-06-02T11:00', '2026-06-02T09:00:00+00:00' ),
			'date only is site midnight'        => array( '2026-06-02', '2026-06-01T22:00:00+00:00' ),
			'UTC moment stays in UTC'           => array( '2026-06-02T10:00:00Z', '2026-06-02T10:00:00+00:00' ),
			'moment with an offset becomes UTC' => array( '2026-06-02T10:00:00+02:00', '2026-06-02T08:00:00+00:00' ),
			'compact offset becomes UTC'        => array( '2026-06-02T10:00:00-0300', '2026-06-02T13:00:00+00:00' ),
			'empty text'                        => array( '  ', null ),
			'text that is not a date'           => array( 'soon', null ),
		);
	}

	public function test_fixed_field_default_is_a_utc_moment(): void {
		$this->assertSame(
			array(
				'mode'  => 'value',
				'value' => '2026-06-02T09:00:00+00:00',
			),
			FieldDefaults::normalize(
				array(
					'mode'  => 'value',
					'value' => '2026-06-02T11:00:00',
				),
				'datetime'
			)
		);
	}

	public function test_site_day_bounds_use_the_site_day(): void {
		list( $start, $end ) = DateTimeValue::site_day_bounds( '2026-06-01T23:30:00Z' );

		$this->assertSame( '2026-06-01T22:00:00+00:00', $start->format( DATE_RFC3339 ) );
		$this->assertSame( '2026-06-02T22:00:00+00:00', $end->format( DATE_RFC3339 ) );
	}

	public function test_site_day_bounds_follow_clock_changes(): void {
		list( $start, $end ) = DateTimeValue::site_day_bounds( '2026-03-29' );

		$this->assertSame( '2026-03-28T23:00:00+00:00', $start->format( DATE_RFC3339 ) );
		$this->assertSame( '2026-03-29T22:00:00+00:00', $end->format( DATE_RFC3339 ) );
		$this->assertNull( DateTimeValue::site_day_bounds( 'soon' ) );
	}

	/**
	 * @dataProvider ranges
	 *
	 * @param string        $from     Filter value.
	 * @param string        $to       Filter value.
	 * @param string[]|null $expected Stored form of both ends.
	 */
	public function test_range_ends_with_the_last_day( string $from, string $to, ?array $expected ): void {
		$range = DateTimeValue::range( $from, $to );

		$this->assertSame( $expected, null === $range ? null : array_map( static fn( $moment ): string => $moment->format( DATE_RFC3339 ), $range ) );
	}

	public static function ranges(): array {
		return array(
			'days'                       => array( '2026-06-01', '2026-06-02', array( '2026-05-31T22:00:00+00:00', '2026-06-02T21:59:59+00:00' ) ),
			'days, last one first'       => array( '2026-06-02', '2026-06-01', array( '2026-05-31T22:00:00+00:00', '2026-06-02T21:59:59+00:00' ) ),
			'one day'                    => array( '2026-06-02', '2026-06-02', array( '2026-06-01T22:00:00+00:00', '2026-06-02T21:59:59+00:00' ) ),
			'to an hour'                 => array( '2026-06-02', '2026-06-02T11:00', array( '2026-06-01T22:00:00+00:00', '2026-06-02T09:00:00+00:00' ) ),
			'from an hour to its day'    => array( '2026-06-02T11:00', '2026-06-02', array( '2026-06-02T09:00:00+00:00', '2026-06-02T21:59:59+00:00' ) ),
			'day the clocks go forward'  => array( '2026-03-29', '2026-03-29', array( '2026-03-28T23:00:00+00:00', '2026-03-29T21:59:59+00:00' ) ),
			'day the clocks go back'     => array( '2026-10-25', '2026-10-25', array( '2026-10-24T22:00:00+00:00', '2026-10-25T22:59:59+00:00' ) ),
			'an end that is not a date'  => array( '2026-06-02', 'soon', null ),
			'a start that is not a date' => array( 'soon', '2026-06-02', null ),
		);
	}
}
