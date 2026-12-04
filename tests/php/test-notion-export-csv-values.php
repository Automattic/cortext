<?php
/**
 * Tests for reading the values Notion writes in a database's CSV export.
 * The values come from real exports.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Notion\Export\CsvValues;
use WorDBless\BaseTestCase;

final class Test_Notion_Export_Csv_Values extends BaseTestCase {

	public function test_dates_with_times_ranges_and_offsets(): void {
		$this->assertSame(
			array(
				'start' => '2026-11-01',
				'end'   => null,
			),
			CsvValues::date( 'November 1, 2026' )
		);
		$this->assertSame( '2027-02-01', CsvValues::date( 'Feb 1, 2027' )['start'] );
		$this->assertSame( '2027-02-01T14:00:00+01:00', CsvValues::date( 'February 1, 2027 2:00 PM (GMT+1)' )['start'] );
		$this->assertSame( '2026-06-01T04:30:00-03:00', CsvValues::date( 'June 1, 2026 4:30 AM (GMT-3)' )['start'] );
		$this->assertSame( '2026-11-20T12:40:00', CsvValues::date( 'November 20, 2026 12:40 PM' )['start'] );
		$this->assertSame(
			array(
				'start' => '2026-09-01',
				'end'   => '2026-12-15',
			),
			CsvValues::date( 'September 1, 2026 → December 15, 2026' )
		);
		$this->assertNull( CsvValues::date( 'Next week' ) );
	}

	public function test_numbers_lose_their_currency_and_separators(): void {
		$this->assertSame( 24000.0, CsvValues::number( '$24,000.00' ) );
		$this->assertSame( 15500.75, CsvValues::number( '$15,500.75' ) );
		$this->assertSame( 0.25, CsvValues::number( '25%' ) );
		$this->assertSame( 7.5, CsvValues::number( '7.5' ) );
		$this->assertNull( CsvValues::number( 'CTXPRJ-2' ) );
		$this->assertNull( CsvValues::number( '' ) );
	}

	public function test_number_formats_come_from_how_values_are_written(): void {
		$this->assertSame( 'dollar', CsvValues::number_format( array( '', '$9,000.00' ) ) );
		$this->assertSame( 'real', CsvValues::number_format( array( 'R$ 10,00' ) ) );
		$this->assertSame( 'percent', CsvValues::number_format( array( '50%' ) ) );
		$this->assertSame( 'number', CsvValues::number_format( array( '8' ) ) );
	}

	public function test_lists_keep_known_options_that_hold_commas(): void {
		$this->assertSame( array( 'client', 'web' ), CsvValues::items( 'client, web' ) );
		$this->assertSame( array( 'Ready, set', 'go' ), CsvValues::items( 'Ready, set, go', array( 'go', 'Ready, set' ) ) );
		$this->assertSame( array(), CsvValues::items( '' ) );
	}

	public function test_links_name_the_pages_they_point_to(): void {
		$this->assertSame(
			array(
				array(
					'title' => 'Website redesign',
					'path'  => 'Projects/Website redesign 41eb53d3f058813b8728d1d7059aa0c3.html',
					'id'    => '41eb53d3-f058-813b-8728-d1d7059aa0c3',
				),
				array(
					'title' => 'Mobile app beta',
					'path'  => 'Projects/Mobile app beta 41eb53d3f058811597bafcb473b8d722.html',
					'id'    => '41eb53d3-f058-8115-97ba-fcb473b8d722',
				),
			),
			CsvValues::links( 'Website redesign (Projects/Website%20redesign%2041eb53d3f058813b8728d1d7059aa0c3.html), Mobile app beta (Projects/Mobile%20app%20beta%2041eb53d3f058811597bafcb473b8d722.html)' )
		);
	}

	public function test_links_tell_a_titles_brackets_from_the_path(): void {
		$links = CsvValues::links( 'Launch (beta) (Tasks%20(2024)/Launch%20(beta)%2041eb53d3f058813b8728d1d7059aa0c3.html)' );

		$this->assertSame( 'Launch (beta)', $links[0]['title'] );
		$this->assertSame( 'Tasks (2024)/Launch (beta) 41eb53d3f058813b8728d1d7059aa0c3.html', $links[0]['path'] );
	}

	public function test_types_are_told_from_values_when_nothing_else_says(): void {
		$this->assertSame( 'checkbox', CsvValues::infer_type( array( 'Yes', 'No', '' ) ) );
		$this->assertSame( 'number', CsvValues::infer_type( array( '$1.00', '2' ) ) );
		$this->assertSame( 'date', CsvValues::infer_type( array( 'November 1, 2026' ) ) );
		$this->assertSame( 'url', CsvValues::infer_type( array( 'https://example.com' ) ) );
		$this->assertSame( 'email', CsvValues::infer_type( array( 'design@example.com' ) ) );
		$this->assertSame( 'files', CsvValues::infer_type( array( 'Projects/Internal%20wiki%20cleanup/project-brief.pdf, https://upload.wikimedia.org/a.png' ) ) );
		$this->assertSame( 'rich_text', CsvValues::infer_type( array( 'v1.2', 'Hunt & Thomas' ) ) );
		$this->assertSame( 'rich_text', CsvValues::infer_type( array( '' ) ) );
	}

	public function test_reads_a_csv_file_without_its_byte_order_mark(): void {
		$path = wp_tempnam( 'notion.csv' );
		file_put_contents( $path, "\xEF\xBB\xBFName,Tags\n\"Paused, for now\",\"client, web\"\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents

		$lines = CsvValues::read( $path );
		wp_delete_file( $path );

		$this->assertSame(
			array(
				array( 'Name', 'Tags' ),
				array( 'Paused, for now', 'client, web' ),
			),
			$lines
		);
	}
}
