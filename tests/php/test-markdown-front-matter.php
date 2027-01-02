<?php
/**
 * Tests for Cortext\Markdown\FrontMatter.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Markdown\FrontMatter;
use WorDBless\BaseTestCase;

final class Test_Markdown_Front_Matter extends BaseTestCase {

	public function test_front_matter_round_trips_keys_and_types(): void {
		$data = array(
			'title'        => 'Abbey Road',
			'Track #'      => 2,
			'Year'         => '1969',
			'Done'         => true,
			'Genres'       => array( 'Rock', 'Pop' ),
			'Note'         => 'Has: a colon',
			'Empty'        => null,
			'icon'         => array(
				'type'  => 'emoji',
				'value' => '📚',
			),
			'Leading '     => 'yes',
			'Read?'        => false,
			'Year (Books)' => 'x',
			'true'         => 1,
		);

		$file = FrontMatter::compose( $data, "Body\n" );

		$this->assertStringContainsString( "\ntitle: Abbey Road\n", $file );
		$this->assertStringContainsString( "\n\"Track #\": 2\n", $file );
		$this->assertStringContainsString( "\nRead?: false\n", $file );
		$this->assertStringContainsString( "\nYear (Books): x\n", $file );
		$this->assertSame( array( $data, "Body\n" ), FrontMatter::split( $file ) );
	}

	public function test_front_matter_writes_one_line_per_record(): void {
		$data = array(
			'title'      => 'Books',
			'properties' => array(
				array(
					'name' => 'Year',
					'type' => 'number',
				),
				array(
					'name'    => 'Genre',
					'type'    => 'select',
					'options' => array( array( 'value' => 'Novel' ) ),
				),
			),
			'traits'     => array( 'Library' ),
		);

		$file = FrontMatter::compose( $data, '' );

		$this->assertStringContainsString( "\nproperties:\n  - {\"name\":\"Year\",\"type\":\"number\"}\n  - {", $file );
		$this->assertStringContainsString( "\ntraits: [\"Library\"]\n", $file );
		$this->assertSame( array( $data, '' ), FrontMatter::split( $file ) );
	}

	public function test_a_broken_list_line_stays_in_the_list(): void {
		list( $data ) = FrontMatter::split( "---\nproperties:\n  - {\"name\":\"A\",\"type\":\"text\"}\n  {\"name\":\"B\",\"type\":\"text\"}\n  - {\"name\":\"C\",\"type\":\"text\"}\n---\n" );

		$this->assertCount( 3, $data['properties'] );
		$this->assertSame( '{"name":"B","type":"text"}', $data['properties'][1] );

		list( $data ) = FrontMatter::split( "---\ntraits:\n- Books\n- Notes\n---\n" );
		$this->assertSame( array( 'Books', 'Notes' ), $data['traits'] );
	}

	/**
	 * Obsidian writes all the front matter again in its own style.
	 */
	public function test_front_matter_reads_blocks_and_text_over_several_lines(): void {
		$lines = array(
			'---',
			'title: Books',
			'Quoted: "It has a colon: and goes',
			'  on \\"there\\"',
			'',
			'  and there"',
			'Plain: one',
			'  two',
			'Kept: |-',
			'  if (',
			'    a: 1',
			'',
			'  )',
			'Folded: >-',
			'  one',
			'  two',
			'',
			'  three',
			'traits:',
			'  - Books',
			'  - "B: c"',
			'layout:',
			'  order:',
			'    - a',
			'    - b',
			'  wide: true',
			'properties:',
			'  - name: Kind',
			'    type: select',
			'    options:',
			'      - value: x',
			'        label: "X: y"',
			'      - value: "2"',
			'    number_format:',
			'      style: plain',
			'  - name: Sum',
			'    type: formula',
			'    formula: |-',
			'      1 +',
			'',
			'      # 2',
			'  # A comment.',
			'  - formula: |-',
			'      3 +',
			'      4',
			'  -',
			'',
			'  - 5',
			'tags: []',
			'---',
			'',
		);
		$data  = array(
			'title'      => 'Books',
			'Quoted'     => "It has a colon: and goes on \"there\"\nand there",
			'Plain'      => 'one two',
			'Kept'       => "if (\n  a: 1\n\n)",
			'Folded'     => "one two\nthree",
			'traits'     => array( 'Books', 'B: c' ),
			'layout'     => array(
				'order' => array( 'a', 'b' ),
				'wide'  => true,
			),
			'properties' => array(
				array(
					'name'          => 'Kind',
					'type'          => 'select',
					'options'       => array(
						array(
							'value' => 'x',
							'label' => 'X: y',
						),
						array( 'value' => '2' ),
					),
					'number_format' => array( 'style' => 'plain' ),
				),
				array(
					'name'    => 'Sum',
					'type'    => 'formula',
					'formula' => "1 +\n\n# 2",
				),
				array( 'formula' => "3 +\n4" ),
				null,
				5,
			),
			'tags'       => array(),
		);
		$file  = implode( "\n", $lines );
		$this->assertSame( array( $data, '' ), FrontMatter::split( $file ) );

		// The same values keep their lines, and a new one takes all of its own.
		$this->assertSame( $file, FrontMatter::merge( $file, $data, array(), '' ) );
		$data['Kept'] = 'New';
		$merged       = FrontMatter::merge( $file, $data, array(), '' );
		$this->assertStringContainsString( "\n  two\nKept: New\nFolded: >-\n", $merged );
	}

	public function test_front_matter_keeps_what_cortext_does_not_own(): void {
		$existing = "---\n# From Obsidian\ntags:\n  - reading\n  - fiction\ntitle:   Dune\nYear: 1965\nStatus: Reading\naliases: [Arrakis]\n---\n\nOld body.\n";
		$data     = array(
			'id'     => 'abc',
			'title'  => 'Dune',
			'Year'   => 1966,
			'Rating' => 5,
		);

		$merged = FrontMatter::merge( $existing, $data, array( 'id', 'title', 'Year', 'Status', 'Rating' ), "New body.\n" );

		$this->assertSame(
			"---\nid: abc\n# From Obsidian\ntags:\n  - reading\n  - fiction\ntitle:   Dune\nYear: 1966\nRating: 5\naliases: [Arrakis]\n---\n\nNew body.\n",
			$merged
		);
	}

	public function test_files_without_front_matter_are_all_body(): void {
		$this->assertSame( array( array(), "# Hi\n" ), FrontMatter::split( "# Hi\n" ) );
	}

	/**
	 * Obsidian writes text with quotes only where YAML 1.2 needs them, and
	 * reads nothing in a file with one line that isn't YAML.
	 *
	 * @dataProvider data_text_and_its_lines
	 *
	 * @param string $text    Text.
	 * @param string $written How Cortext writes it.
	 * @param string $there   How Obsidian does.
	 */
	public function test_front_matter_text_is_the_same_with_and_without_quotes( string $text, string $written, string $there ): void {
		$file = FrontMatter::compose( array( 'Note' => $text ), '' );

		$this->assertStringStartsWith( "---\nNote: $written\n---\n", $file );
		$this->assertSame( array( 'Note' => $text ), FrontMatter::split( $file )[0] );
		$this->assertSame( array( 'Note' => $text ), FrontMatter::split( "---\nNote: $there\n---\n" )[0] );
	}

	public function data_text_and_its_lines(): array {
		return array(
			'ends in a colon' => array( 'To do:', '"To do:"', '"To do:"' ),
			'colon and tab'   => array( "a:\tb", '"a:\tb"', '"a:\tb"' ),
			'no'              => array( 'No', '"No"', 'No' ),
			'yes'             => array( 'yes', '"yes"', 'yes' ),
			'on'              => array( 'On', '"On"', 'On' ),
			'true'            => array( 'true', '"true"', '"true"' ),
		);
	}

	public function test_front_matter_flags_can_be_typed_by_hand(): void {
		$data = FrontMatter::split( "---\narchived: yes\nfrozen: true\ndraft: Off\npublished: 2024-03-01\n---\n" )[0];

		$this->assertTrue( FrontMatter::flag( $data, 'archived' ) );
		$this->assertTrue( FrontMatter::flag( $data, 'frozen' ) );
		$this->assertFalse( FrontMatter::flag( $data, 'draft' ) );
		$this->assertNull( FrontMatter::flag( $data, 'published' ) );
		$this->assertNull( FrontMatter::flag( $data, 'default' ) );
	}

	public function test_front_matter_reads_lists_typed_by_hand(): void {
		$this->assertSame(
			array(
				array(
					'traits' => array( 'Books', 'Notes' ),
					'Read?'  => 'no',
				),
				'',
			),
			FrontMatter::split( "---\ntraits: [Books, Notes]\nRead?: no\n---\n" )
		);
	}

	/**
	 * Someone's `1.10` is a version, not 1.1.
	 *
	 * @dataProvider data_typed_values
	 *
	 * @param string $typed What someone types.
	 * @param mixed  $value What it reads as.
	 */
	public function test_front_matter_reads_values_as_typed( string $typed, $value ): void {
		$this->assertSame( array( 'Detail' => $value ), FrontMatter::split( "---\nDetail: $typed\n---\n" )[0] );
	}

	public function data_typed_values(): array {
		return array(
			'whole number'          => array( '12', 12 ),
			'decimals'              => array( '-7.5', -7.5 ),
			'ends in a zero'        => array( '1.10', '1.10' ),
			'exponent'              => array( '1e3', '1e3' ),
			'minus zero'            => array( '-0', '-0' ),
			'twenty digits'         => array( '12345678901234567890', '12345678901234567890' ),
			'numbers in a list'     => array( '[1.10, 2, "3.0", 4.5]', array( '1.10', 2, '3.0', 4.5 ) ),
			'numbers in a record'   => array(
				'{"a 1.0": 1.0, "b": "\\" 2.0"}',
				array(
					'a 1.0' => '1.0',
					'b'     => '" 2.0',
				),
			),
			'numbers and words'     => array( '[v1.10, 1.10]', array( 'v1.10', '1.10' ) ),
			'dates in a list'       => array( '[2026-12-31, 2027-01-01]', array( '2026-12-31', '2027-01-01' ) ),
			'commas in quotes'      => array( '["a, b", c]', array( 'a, b', 'c' ) ),
			'in single quotes'      => array( "['a, b', 'it''s', c]", array( 'a, b', "it's", 'c' ) ),
			'quotes with a quote'   => array( '["say \\"a, b\\"", c]', array( 'say "a, b"', 'c' ) ),
			'an apostrophe'         => array( "[it's, b, c's]", array( "it's", 'b', "c's" ) ),
			'a quote left open'     => array( '["a, b]', array( '"a', 'b' ) ),
			'a comma at the end'    => array( '[a, b, ]', array( 'a', 'b', null ) ),
			'nothing in a list'     => array( '[ ]', array() ),
			'nothing in one place'  => array( '[, a]', array( null, 'a' ) ),
			'accents in both kinds' => array( "[\"caf\u{e9}, t\u{e9}\", 'ol\u{e9}, a']", array( "caf\u{e9}, t\u{e9}", "ol\u{e9}, a" ) ),
		);
	}

	public function test_a_number_keeps_its_line_as_typed(): void {
		$file = "---\nPrice: 1.10\nVersion: 1.10\n---\n\nBody\n";

		$this->assertSame(
			$file,
			FrontMatter::merge(
				$file,
				array(
					'Price'   => 1.1,
					'Version' => '1.10',
				),
				array(),
				"Body\n"
			)
		);
		$this->assertStringContainsString( "\nVersion: \"1.1\"\n", FrontMatter::merge( $file, array( 'Version' => '1.1' ), array(), "Body\n" ) );
	}

	/**
	 * Deleting every property leaves the two separators.
	 */
	public function test_front_matter_with_nothing_in_it_is_not_body(): void {
		foreach ( array( "\n", "\r\n" ) as $end ) {
			$file = "---$end---$end{$end}Body";

			$this->assertSame( array( array(), 'Body' ), FrontMatter::split( $file ) );
			$this->assertSame( $file, FrontMatter::merge( $file, array(), array(), 'Body' ) );

			$merged = FrontMatter::merge(
				$file,
				array(
					'id'   => 'abc',
					'Year' => 1965,
				),
				array(),
				'Body'
			);
			$this->assertStringStartsWith( "---{$end}id: abc{$end}Year: 1965$end", $merged );
			$this->assertSame(
				array(
					array(
						'id'   => 'abc',
						'Year' => 1965,
					),
					'Body',
				),
				FrontMatter::split( $merged )
			);
		}
		$this->assertSame( array( array(), "---\n---\nBody" ), FrontMatter::split( FrontMatter::compose( array(), "---\n---\nBody" ) ) );
	}

	/**
	 * A separator on the first line looks like what opens front matter.
	 */
	public function test_a_body_that_starts_with_a_separator_stays_whole(): void {
		$body = "---\n\nPacking list: tent\n\n---\n\nSnacks\n";

		$this->assertSame( array( array(), $body ), FrontMatter::split( FrontMatter::compose( array(), $body ) ) );
		$this->assertSame( array( array(), $body ), FrontMatter::split( FrontMatter::merge( "Old\n", array(), array(), $body ) ) );
		$this->assertSame( array( array(), $body ), FrontMatter::split( FrontMatter::merge( "---\ntitle: Trip\n---\n\nOld\n", array(), array( 'title' ), $body ) ) );
	}

	public function test_long_front_matter_is_not_read_as_body(): void {
		$text = str_repeat( "One more line of the diary.\n", 50000 );
		$data = array(
			'Diary' => $text . 'The end.',
			'Year'  => 1969,
		);

		$this->assertTrue( array( $data, "Body\n" ) === FrontMatter::split( FrontMatter::compose( $data, "Body\n" ) ) );

		// As Obsidian writes it, over several lines.
		$there = "---\nDiary: \"One\n" . str_repeat( "  more line\n", 50000 ) . "  end\"\nYear: 1969\n---\n\nBody\n";
		$read  = FrontMatter::split( $there );
		$this->assertSame( 1969, $read[0]['Year'] );
		$this->assertTrue( 'One' . str_repeat( ' more line', 50000 ) . ' end' === $read[0]['Diary'] );
		$this->assertSame( "Body\n", $read[1] );
	}

	public function test_lists_inside_one_another_have_a_limit(): void {
		$lines = implode( '', array_map( static fn( int $depth ): string => str_repeat( ' ', $depth ) . "a:\n", range( 1, 1000 ) ) );
		$data  = FrontMatter::split( "---\ntitle: Dune\nx:\n{$lines}Year: 1965\n---\n" )[0];

		$this->assertSame( array( 'title', 'x', 'Year' ), array_keys( $data ) );
		$levels = 0;
		$value  = $data['x'];
		while ( is_array( $value ) ) {
			$value = $value['a'];
			++$levels;
		}
		$this->assertSame( 32, $levels );
		$this->assertStringStartsWith( "a:\n a:\n", $value );
	}

	public function test_front_matter_from_windows_is_read_and_kept(): void {
		$file = "\xEF\xBB\xBF---\r\ntitle: Caf\u{e9}\r\ntags:\r\n  - one\r\n---\r\n\r\nBody";

		$this->assertSame(
			array(
				array(
					'title' => "Caf\u{e9}",
					'tags'  => array( 'one' ),
				),
				'Body',
			),
			FrontMatter::split( $file )
		);
		$this->assertSame(
			str_replace( "tags:\r\n  - one", "Year: 1965\r\ntags:\r\n  - one", $file ),
			FrontMatter::merge(
				$file,
				array(
					'title' => "Caf\u{e9}",
					'Year'  => 1965,
				),
				array(),
				'Body'
			)
		);
	}

	/**
	 * Text from an app that saves in another encoding.
	 */
	public function test_a_file_that_is_not_utf_8_is_still_read(): void {
		$this->assertSame(
			array(
				array(
					'title' => "Caf\xE9",
					'Year'  => 1965,
				),
				"Body \xE9",
			),
			FrontMatter::split( "---\ntitle: Caf\xE9\nYear: 1965\n---\n\nBody \xE9" )
		);
	}
}
