<?php
/**
 * Tests for dates that move with today.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\FieldValues\RelativeDate;
use DateTimeImmutable;
use WorDBless\BaseTestCase;

final class Test_Relative_Date extends BaseTestCase {

	/**
	 * The browser's test has the same table.
	 *
	 * @return array<string,string[]>
	 */
	public static function dates(): array {
		return array(
			'today'             => array( 'today', '2026-01-28', '2026-01-28' ),
			'yesterday'         => array( 'yesterday', '2026-01-27', '2026-01-27' ),
			'tomorrow'          => array( 'tomorrow', '2026-01-29', '2026-01-29' ),
			'this month'        => array( 'this_month', '2026-01-01', '2026-01-31' ),
			'this year'         => array( 'this_year', '2026-01-01', '2026-12-31' ),
			'past days'         => array( 'past_7_days', '2026-01-21', '2026-01-28' ),
			'next weeks'        => array( 'next_2_weeks', '2026-01-28', '2026-02-11' ),
			'next month'        => array( 'next_1_months', '2026-01-28', '2026-02-28' ),
			'past year'         => array( 'past_1_years', '2025-01-28', '2026-01-28' ),
			'some days ago'     => array( '3_days_ago', '2026-01-25', '2026-01-25' ),
			'a month from now'  => array( '1_months_from_now', '2026-02-28', '2026-02-28' ),
		);
	}

	/**
	 * @dataProvider dates
	 */
	public function test_reads_the_days( string $name, string $first, string $last ): void {
		$this->assertSame( array( $first, $last ), RelativeDate::days( "relative:{$name}", new DateTimeImmutable( '2026-01-28' ) ) );
	}

	public function test_stops_at_the_end_of_a_shorter_month(): void {
		$this->assertSame( array( '2026-02-28', '2026-02-28' ), RelativeDate::days( 'relative:1_months_from_now', new DateTimeImmutable( '2026-01-31' ) ) );
		$this->assertSame( array( '2023-02-28', '2023-02-28' ), RelativeDate::days( 'relative:1_years_ago', new DateTimeImmutable( '2024-02-29' ) ) );
	}

	public function test_starts_the_week_on_the_day_the_site_says(): void {
		$wednesday = new DateTimeImmutable( '2026-01-28' );
		update_option( 'start_of_week', 1 );
		$this->assertSame( array( '2026-01-26', '2026-02-01' ), RelativeDate::days( 'relative:this_week', $wednesday ) );
		update_option( 'start_of_week', 0 );
		$this->assertSame( array( '2026-01-25', '2026-01-31' ), RelativeDate::days( 'relative:this_week', $wednesday ) );
	}

	public function test_today_is_the_sites_day(): void {
		// Two zones a day apart at every moment.
		update_option( 'timezone_string', 'Pacific/Kiritimati' );
		$east = RelativeDate::days( 'relative:today' );
		update_option( 'timezone_string', 'Pacific/Midway' );
		$west = RelativeDate::days( 'relative:today' );
		update_option( 'timezone_string', '' );

		$this->assertGreaterThan( $west[0], $east[0] );
	}

	public function test_ignores_text_it_does_not_know(): void {
		$this->assertNull( RelativeDate::days( 'relative:someday' ) );
		$this->assertNull( RelativeDate::days( '2026-01-28' ) );
	}
}
