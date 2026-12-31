<?php
/**
 * Tests for Cortext\Fields\DateValue.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Fields\DateValue;
use WorDBless\BaseTestCase;

final class Test_Date_Value extends BaseTestCase {

	public function test_single_dates_keep_their_canonical_form(): void {
		$this->assertSame( '2026-03-01', DateValue::normalize( '2026-03-01', 'date' ) );
		$this->assertSame( '2026-03-01', DateValue::normalize( '2026-03-01T22:00:00-05:00', 'date' ) );
		$this->assertSame( '2026-03-01T10:00:00+00:00', DateValue::normalize( '2026-03-01T12:00:00+02:00', 'datetime' ) );
	}

	public function test_ranges_join_start_and_end_with_a_slash(): void {
		$this->assertSame( '2026-03-01/2026-06-30', DateValue::normalize( '2026-03-01/2026-06-30', 'date' ) );
		$this->assertSame(
			'2026-03-01T10:00:00+00:00/2026-03-02T08:30:00+00:00',
			DateValue::normalize( '2026-03-01T12:00:00+02:00/2026-03-02T08:30:00Z', 'datetime' )
		);
	}

	public function test_datetime_ends_without_an_offset_are_read_on_the_site_clock(): void {
		update_option( 'timezone_string', 'Europe/Madrid' );
		$range = DateValue::normalize( '2026-06-02T11:00:00/2026-06-02T13:30:00', 'datetime' );
		$mixed = DateValue::normalize( '2026-06-02T11:00:00/2026-06-02T13:30:00Z', 'datetime' );
		delete_option( 'timezone_string' );

		$this->assertSame( '2026-06-02T09:00:00+00:00/2026-06-02T11:30:00+00:00', $range );
		$this->assertSame( '2026-06-02T09:00:00+00:00/2026-06-02T13:30:00+00:00', $mixed );
	}

	public function test_reversed_ranges_are_swapped(): void {
		$this->assertSame( '2026-03-01/2026-06-30', DateValue::normalize( '2026-06-30/2026-03-01', 'date' ) );
	}

	public function test_an_end_equal_to_the_start_or_empty_collapses_to_a_single_date(): void {
		$this->assertSame( '2026-03-01', DateValue::normalize( '2026-03-01/2026-03-01', 'date' ) );
		$this->assertSame( '2026-03-01', DateValue::normalize( '2026-03-01/', 'date' ) );
		$this->assertSame( '2026-03-01', DateValue::normalize( '2026-03-01T09:00:00+00:00', 'date' ) );
	}

	public function test_an_unparseable_end_is_dropped(): void {
		$this->assertSame( '2026-03-01', DateValue::normalize( '2026-03-01/soon', 'date' ) );
	}

	public function test_slashes_in_non_iso_input_are_not_read_as_a_range(): void {
		$parts = DateValue::parse( '03/01/2026', 'date' );

		$this->assertSame( '2026-03-01', $parts['start'] );
		$this->assertNull( $parts['end'] );
	}

	public function test_empty_and_unparseable_values(): void {
		$this->assertNull( DateValue::parse( '', 'date' ) );
		$this->assertNull( DateValue::parse( array( '2026-03-01' ), 'date' ) );
		$this->assertNull( DateValue::parse( '2026-02-30', 'date' ) );
		$this->assertSame( '', DateValue::normalize( '', 'date' ) );
		$this->assertSame( 'not a date', DateValue::normalize( 'not a date', 'date' ) );
	}

	public function test_text_without_a_day_is_not_a_date(): void {
		foreach ( array( '0.00', '1.5', '-3', '+3', '10:30', '2026', 'may', 'Monday', 'today', '8/10', 'Dec 5' ) as $text ) {
			$this->assertNull( DateValue::parse( $text, 'date' ), $text );
			$this->assertNull( DateValue::parse( $text, 'datetime' ), $text );
			$this->assertSame( $text, DateValue::normalize( $text, 'date' ), $text );
		}
	}

	public function test_dates_written_in_other_ways_are_read(): void {
		foreach ( array( '05/12/2026', '2026/05/12', '12 May 2026', 'May 12, 2026', '12.5.2026', '05/12/26', '12 May 26', '12th May 2026', '10:30 12 May 2026' ) as $text ) {
			$this->assertSame( '2026-05-12', DateValue::start( $text, 'date' ), $text );
			$this->assertStringStartsWith( '2026-05-12T', DateValue::start( $text, 'datetime' ), $text );
		}
	}

	public function test_start_and_end_helpers(): void {
		$this->assertSame( '2026-03-01', DateValue::start( '2026-03-01/2026-06-30', 'date' ) );
		$this->assertSame( '2026-06-30', DateValue::end( '2026-03-01/2026-06-30', 'date' ) );
		$this->assertSame( '2026-03-01', DateValue::end( '2026-03-01', 'date' ) );
		$this->assertSame( '', DateValue::start( '', 'date' ) );
		$this->assertSame( '', DateValue::end( '', 'date' ) );
	}
}
