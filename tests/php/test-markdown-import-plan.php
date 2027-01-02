<?php
/**
 * Tests for what some Markdown files make: their tree and their properties.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Import\Markdown\EntryTypes;
use Cortext\Import\Markdown\Plan;
use Cortext\Markdown\FileReading;
use WorDBless\BaseTestCase;

final class Test_Markdown_Import_Plan extends BaseTestCase {

	/**
	 * Files and the documents they make, each after the one that holds it.
	 *
	 * @return array<string,array{string[],string[]}>
	 */
	public function trees(): array {
		return array(
			'a folder around everything'        => array(
				array( 'Vault/One.md', 'Vault/In/Two.md' ),
				array( 'In', 'One', 'In > Two' ),
			),
			'a file and its folder are one'     => array(
				array( 'Trips.md', 'Trips/Lisbon.md', 'Other.md' ),
				array( 'Other', 'Trips', 'Trips > Lisbon' ),
			),
			'whichever way accents are spelled' => array(
				array( "Cafe\u{301}.md", "Caf\u{e9}/Menu.md", 'Other.md' ),
				array( "Caf\u{e9}", 'Other', "Caf\u{e9} > Menu" ),
			),
			'folders with only files make none' => array(
				array( 'One.md', 'Two.md', 'images/a.png' ),
				array( 'One', 'Two' ),
			),
			'Bear bundles'                      => array(
				array( 'Trip.textbundle/text.md', 'Trip.textbundle/assets/a.png', 'In/Bread.textbundle/text.markdown' ),
				array( 'In', 'Trip', 'In > Bread' ),
			),
			'Mem'                               => array(
				array( 'notes/One.md', 'collections/Work.md', 'attachments/a.png' ),
				array( 'Work (collection)', 'One' ),
			),
			'Mem shape with something else'     => array(
				array( 'notes/One.md', 'collections/Work.md', 'more/Two.md' ),
				array( 'collections', 'more', 'notes', 'collections > Work', 'more > Two', 'notes > One' ),
			),
		);
	}

	/**
	 * Documents end up inside the ones that hold them.
	 *
	 * @dataProvider trees
	 *
	 * @param string[] $paths    Paths.
	 * @param string[] $expected Documents.
	 */
	public function test_folders_make_a_tree( array $paths, array $expected ): void {
		$plan = Plan::make( $paths, 'Export' );
		$made = array_map(
			static fn( array $node ): string => ( $node['parent'] >= 0 ? $plan->nodes[ $node['parent'] ]['title'] . ' > ' : '' ) . $node['title'] . ( $node['collection'] ? ' (collection)' : '' ),
			$plan->nodes
		);
		$this->assertSame( $expected, $made );
		$this->assertEquals( $plan->nodes, Plan::from_array( $plan->to_array() )->nodes );
	}

	public function test_a_link_finds_the_nearest_file_of_that_name(): void {
		$plan = Plan::make( array( 'A/Same.md', 'B/Same.md', 'B/From.md', 'Same.md', 'img/a.png' ), 'Export' );
		$path = static fn( string $from, string $name ): ?string => match ( ( $plan->find( $from, $name ) ?? array( '' ) )[0] ) {
			'node'  => $plan->nodes[ $plan->find( $from, $name )[1] ]['path'],
			'file'  => $plan->find( $from, $name )[1],
			default => null,
		};

		$this->assertSame( 'B/Same.md', $path( 'B/From.md', 'same' ) );
		$this->assertSame( 'A/Same.md', $path( 'B/From.md', '../A/Same.md' ) );
		$this->assertSame( 'A/Same.md', $path( 'B/From.md', 'A/Same' ) );
		$this->assertSame( 'img/a.png', $path( 'B/From.md', 'a.png' ) );
		$this->assertNull( $path( 'B/From.md', 'Missing' ) );
		$this->assertNull( $path( 'B/From.md', '../../../etc/passwd' ) );
		$this->assertSame( 'Same.md', $path( 'B/From.md', '/Same.md' ), 'From the top.' );
		$this->assertSame( 'A/Same.md', $path( 'B/From.md', '/A/Same.md' ) );
	}

	public function test_md_goes_before_markdown(): void {
		$plan = Plan::make( array( 'Two.markdown', 'Two.md', 'Two/In.md', 'A/From.md' ), 'Export' );
		$at   = static fn( int $index ): string => $plan->nodes[ $index ]['path'];

		$this->assertSame( 'Two.md', $at( $plan->find( 'A/From.md', 'Two' )[1] ) );
		$in = $plan->nodes[ array_search( 'Two/In.md', array_column( $plan->nodes, 'path' ), true ) ];
		$this->assertSame( 'Two.md', $at( $in['parent'] ), 'The page of the folder.' );
	}

	public function test_md_goes_before_markdown_by_name_too(): void {
		$plan = Plan::make( array( 'B/Two.markdown', 'B/Two.md', 'A/From.md' ), 'Export' );

		$this->assertSame( 'B/Two.md', $plan->nodes[ $plan->find( 'A/From.md', 'Two' )[1] ]['path'] );
	}

	/**
	 * Values of an entry, one per file, and the type they make.
	 *
	 * @return array<string,array{array,string}>
	 */
	public function values(): array {
		return array(
			'yes or no'             => array( array( true, false ), 'checkbox' ),
			'numbers'               => array( array( 4, 4.5 ), 'number' ),
			'a code with zeros'     => array( array( '007', '12' ), 'text' ),
			'days'                  => array( array( '2024-01-02', '2024-02-29' ), 'date' ),
			'a day that never was'  => array( array( '2024-02-30' ), 'text' ),
			'days and times'        => array( array( '2024-01-02', '2024-01-02T10:00' ), 'datetime' ),
			'addresses'             => array( array( 'https://example.com/a' ), 'url' ),
			'lists'                 => array( array( array( 'a', 'b' ), 'c' ), 'multiselect' ),
			'a few words, repeated' => array( array( 'reading', 'done', 'reading', 'done' ), 'select' ),
			'all different'         => array( array( 'a', 'b', 'c', 'd' ), 'text' ),
			'mixed'                 => array( array( true, 'maybe', 3 ), 'text' ),
		);
	}

	/**
	 * One value that doesn't fit makes it text.
	 *
	 * @dataProvider values
	 *
	 * @param array  $values Values.
	 * @param string $type   Type.
	 */
	public function test_a_property_takes_the_type_all_its_values_fit( array $values, string $type ): void {
		$types = new EntryTypes();
		foreach ( $values as $value ) {
			$types->add( array( 'entry' => $value ) );
		}
		$this->assertSame( array( $type ), array_column( $types->properties(), 'type' ) );
	}

	public function test_what_only_cortext_means_is_a_property_in_other_files(): void {
		$data = array(
			'title'      => 'The Hobbit',
			'author'     => 'Tolkien',
			'published'  => 1937,
			'aliases'    => array( 'Hobbit' ),
			'Created'    => 'long ago',
			'cssclasses' => 'wide',
		);
		$this->assertSame( array( 'author', 'published', 'aliases', 'Created' ), array_keys( EntryTypes::properties_in( $data ) ) );
		$this->assertSame( array( 'aliases', 'Created' ), array_keys( EntryTypes::properties_in( $data + array( 'cortext_id' => 'x' ) ) ) );
	}

	public function test_an_icon_can_be_a_bare_emoji(): void {
		$this->assertStringContainsString( '🧳', FileReading::icon( '🧳' ) );
		$this->assertSame( '', FileReading::icon( 'LiHome' ) );
		$this->assertSame( '', FileReading::icon( 12 ) );
	}
}
