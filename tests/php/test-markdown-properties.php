<?php
/**
 * Tests for Cortext\Markdown\Properties and Cortext\Markdown\Names.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\FieldValues\PlaceValue;
use Cortext\Markdown\FrontMatter;
use Cortext\Markdown\Names;
use Cortext\Markdown\Properties;
use Cortext\Markdown\Uploads;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Field;
use Cortext\Sync\Identity;
use Cortext\Taxonomy\TraitTaxonomy;
use ReflectionProperty;
use WorDBless\BaseTestCase;

final class Test_Markdown_Properties extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private int $admin;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new DocumentIdentity() )->register();
		$traits = new TraitTaxonomy();
		$traits->register_taxonomy();
		add_action( 'added_post_meta', array( $traits, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $traits, 'sync_term_on_meta_change' ), 10, 4 );
		( new Field() )->register_post_type();
		( new Identity() )->register();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->admin = $this->create_user( 'administrator', 'ana' );
		wp_set_current_user( $this->admin );
	}

	public function tear_down(): void {
		$this->uploads( array() );
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	/**
	 * Checks each type both ways.
	 *
	 * @dataProvider data_values
	 *
	 * @param string $type   Property type.
	 * @param mixed  $stored Value as stored.
	 * @param mixed  $entry  Its entry.
	 */
	public function test_a_value_reads_back_as_it_was( string $type, $stored, $entry ): void {
		$field = $this->field( 'Detail', $type );
		$row   = $this->row( 'Dune', $this->collection( 'Books', $field ) );
		foreach ( (array) $stored as $value ) {
			add_post_meta( $row, "field-$field", $value );
		}

		$entries = $this->entries( $row );

		$this->assertSame( $entry, $entries['Detail'] ?? null );
		$this->assertUnchanged( $row );
	}

	public function data_values(): array {
		return array(
			'text'                => array( 'text', 'Frank Herbert', 'Frank Herbert' ),
			'text with lines'     => array( 'text', "One\n\n  two: # 3\n", "One\n\n  two: # 3\n" ),
			'text like a number'  => array( 'text', '007', '007' ),
			'text like a word'    => array( 'text', 'true', 'true' ),
			'text like a list'    => array( 'text', '[a, b]', '[a, b]' ),
			'email'               => array( 'email', 'ana@example.org', 'ana@example.org' ),
			'phone'               => array( 'phone', '+34 600 000 000', '+34 600 000 000' ),
			'web address'         => array( 'url', 'https://example.org/?a=1#b', 'https://example.org/?a=1#b' ),
			'whole number'        => array( 'number', '1965', 1965 ),
			'zero'                => array( 'number', '0', 0 ),
			'decimals'            => array( 'number', '-0.1', -0.1 ),
			'very large number'   => array( 'number', '9007199254740993', 9007199254740993 ),
			'number that is text' => array( 'number', 'about ten', 'about ten' ),
			'date'                => array( 'date', '2026-12-31', '2026-12-31' ),
			'date and time'       => array( 'datetime', '2026-12-31T10:00:00Z', '2026-12-31T10:00:00Z' ),
			'ticked'              => array( 'checkbox', '1', true ),
			'not ticked'          => array( 'checkbox', '0', null ),
			'one option'          => array( 'select', 'to-read', 'to-read' ),
			'several options'     => array( 'multiselect', array( 'novel', 'a, b', '12', 'true' ), array( 'novel', 'a, b', '12', 'true' ) ),
			'place'               => array( 'place', 'Lisbon', 'Lisbon' ),
			'ID number'           => array( 'unique_id', '12', 12 ),
			'formula is left out' => array( 'formula', '3', null ),
			'nothing'             => array( 'text', array(), null ),
			'a type that is gone' => array( 'telepathy', 'x', null ),
		);
	}

	/**
	 * Checks what a person can type for each type.
	 *
	 * @dataProvider data_edits
	 *
	 * @param string $type  Property type.
	 * @param string $typed What someone types in the file.
	 * @param mixed  $saved Meta to save, or null when it can't be read.
	 */
	public function test_an_edited_entry_is_saved( string $type, string $typed, $saved ): void {
		$field = $this->field( 'Detail', $type );
		$row   = $this->row( 'Dune', $this->collection( 'Books', $field ) );
		add_post_meta( $row, "field-$field", 'checkbox' === $type ? '1' : '5' );

		$read = $this->read( "---\ntraits: [Books]\nDetail: $typed\n---\n", $row );

		$this->assertSame( null === $saved ? array( 'Detail' ) : array(), $read['unresolved'] );
		$this->assertSame( null === $saved ? array() : array( "field-$field" => $saved[0] ), $read['meta'] );
	}

	public function data_edits(): array {
		return array(
			'text'               => array( 'text', 'New: words', array( 'New: words' ) ),
			'number as text'     => array( 'text', '1965', array( '1965' ) ),
			'version as text'    => array( 'text', '1.10', array( '1.10' ) ),
			'decimals as text'   => array( 'text', '3.141592653589793', array( '3.141592653589793' ) ),
			'long number'        => array( 'text', '12345678901234567890', array( '12345678901234567890' ) ),
			'word as text'       => array( 'text', 'true', array( 'true' ) ),
			'list as text'       => array( 'text', '[a, b]', null ),
			'cleared text'       => array( 'text', '', array( null ) ),
			'number'             => array( 'number', '7.5', array( 7.5 ) ),
			'number with zeros'  => array( 'number', '7.50', array( 7.5 ) ),
			'number in quotes'   => array( 'number', '"7"', array( 7.0 ) ),
			'no number'          => array( 'number', 'seven', null ),
			'no'                 => array( 'checkbox', 'no', array( false ) ),
			'0'                  => array( 'checkbox', '0', array( false ) ),
			'maybe'              => array( 'checkbox', 'maybe', null ),
			'options'            => array( 'multiselect', '[novel, 12]', array( array( 'novel', '12' ) ) ),
			'versions'           => array( 'multiselect', '[1.10, "a, b", c]', array( array( '1.10', 'a, b', 'c' ) ) ),
			'one option'         => array( 'multiselect', 'novel', array( array( 'novel' ) ) ),
			'no options'         => array( 'multiselect', '[]', array( array() ) ),
			'list inside a list' => array( 'multiselect', '[["novel"]]', null ),
			'date'               => array( 'date', '2027-01-01', array( '2027-01-01' ) ),
		);
	}

	public function test_the_same_number_written_another_way_changes_nothing(): void {
		$field = $this->field( 'Price', 'number' );
		$row   = $this->row( 'Dune', $this->collection( 'Books', $field ) );
		update_post_meta( $row, "field-$field", '1.1' );

		$this->assertSame( array(), $this->read( "---\ntraits: [Books]\nPrice: 1.10\n---\n", $row )['meta'] );
	}

	public function test_a_property_without_an_entry_is_cleared(): void {
		$field = $this->field( 'Author', 'text' );
		$row   = $this->row( 'Dune', $this->collection( 'Books', $field ) );
		update_post_meta( $row, "field-$field", 'Frank Herbert' );

		$this->assertSame( array( "field-$field" => null ), $this->read( "---\ntraits: [Books]\n---\n", $row )['meta'] );
	}

	public function test_an_id_number_is_only_for_a_row_without_one(): void {
		$field = $this->field( 'Ticket', 'unique_id' );
		$books = $this->collection( 'Bugs', $field );
		$file  = "---\ntraits: [Bugs]\nTicket: 9\n---\n";

		$this->assertSame( array( $field => 9 ), $this->read( $file, 0 )['numbers'] );
		$this->assertSame( array( $field => 9 ), $this->read( $file, $this->row( 'New', $books ) )['numbers'] );

		$row = $this->row( 'Old', $books );
		update_post_meta( $row, "field-$field", '4' );
		$read = $this->read( $file, $row );
		$this->assertSame( array( array(), array(), array() ), array( $read['numbers'], $read['meta'], $read['unresolved'] ) );
	}

	public function test_a_place_keeps_its_details(): void {
		$field = $this->field( 'Where', 'place' );
		$row   = $this->row( 'Picnic', $this->collection( 'Plans', $field ) );
		update_post_meta( $row, "field-$field", 'Lisbon' );
		update_post_meta( $row, PlaceValue::coords_key( $field ), '38.7,-9.1' );
		update_post_meta( $row, PlaceValue::address_key( $field ), 'Rua Augusta, 1' );

		$this->assertSame(
			array(
				'name'    => 'Lisbon',
				'coords'  => '38.7,-9.1',
				'address' => 'Rua Augusta, 1',
			),
			$this->entries( $row )['Where']
		);
		$this->assertUnchanged( $row );

		$this->assertSame(
			array(
				"field-$field"                    => 'Porto',
				PlaceValue::coords_key( $field )  => '',
				PlaceValue::address_key( $field ) => '',
			),
			$this->read( "---\ntraits: [Plans]\nWhere: Porto\n---\n", $row )['meta']
		);
		$this->assertSame( array( 'Where' ), $this->read( "---\ntraits: [Plans]\nWhere: {\"name\":[\"Porto\"]}\n---\n", $row )['unresolved'] );
	}

	public function test_related_documents_go_by_title(): void {
		$authors = $this->collection( 'Authors' );
		$field   = $this->field( 'Authors', 'relation', array( 'related_collection_id' => $authors ) );
		$row     = $this->row( 'Good Omens', $this->collection( 'Books', $field ) );
		$terry   = $this->row( 'Terry Pratchett', $authors );
		$neil    = $this->row( '1984', $authors );
		$this->link( $row, $field, $terry, $neil );

		$this->assertSame( array( 'Terry Pratchett', '1984' ), $this->entries( $row )['Authors'] );
		$this->assertUnchanged( $row );

		$this->assertSame( array( "field-$field" => array( $neil, $terry ) ), $this->read( "---\ntraits: [Books]\nAuthors: [1984, Terry Pratchett]\n---\n", $row )['meta'] );
		$this->assertSame( array( "field-$field" => array( $terry ) ), $this->read( "---\ntraits: [Books]\nAuthors: Terry Pratchett\n---\n", 0 )['meta'] );
		$this->assertSame( array( "field-$field" => array() ), $this->read( "---\ntraits: [Books]\n---\n", $row )['meta'] );

		// Someone who isn't there, or isn't in that collection.
		$this->row( 'Loose', $this->collection( 'Other' ) );
		foreach ( array( 'Nobody', 'Loose', '[["1984"]]' ) as $typed ) {
			$read = $this->read( "---\ntraits: [Books]\nAuthors: $typed\n---\n", $row );
			$this->assertSame( array( array(), array( 'Authors' ) ), array( $read['meta'], $read['unresolved'] ) );
		}
	}

	public function test_related_documents_with_the_same_title_stay_themselves(): void {
		$people = $this->collection( 'People' );
		$field  = $this->field( 'Guests', 'relation', array( 'related_collection_id' => $people ) );
		$row    = $this->row( 'Dinner', $this->collection( 'Plans', $field ) );
		$first  = $this->row( 'Alex', $people );
		$second = $this->row( 'Alex', $people );
		$sam    = $this->row( 'Sam', $people );
		$this->link( $row, $field, $second, $first );

		$this->assertUnchanged( $row );
		$this->assertSame( array( "field-$field" => array( $second, $first, $sam ) ), $this->read( "---\ntraits: [Plans]\nGuests: [Alex, Alex, Sam]\n---\n", $row )['meta'] );
		// Which of the two, a new document can't say.
		$this->assertSame( array( 'Guests' ), $this->read( "---\ntraits: [Plans]\nGuests: Alex\n---\n", 0 )['unresolved'] );
	}

	public function test_what_a_file_leaves_out_of_a_relation_stays(): void {
		$people  = $this->collection( 'People' );
		$field   = $this->field( 'Guests', 'relation', array( 'related_collection_id' => $people ) );
		$plans   = $this->collection( 'Plans', $field );
		$row     = $this->row( 'Dinner', $plans );
		$sam     = $this->row( 'Sam', $people );
		$deleted = $this->row( 'Kim', $people );
		$private = $this->row( 'Secret guest', $people, 'private' );
		$noname  = $this->row( '', $people );
		$this->link( $row, $field, $private, $sam, $deleted, $noname );
		wp_update_post(
			array(
				'ID'          => $deleted,
				'post_status' => 'trash',
			)
		);

		wp_set_current_user( $this->create_user( 'author', 'ben' ) );

		$this->assertSame( array( 'Sam', '' ), $this->entries( $row )['Guests'] );
		$this->assertUnchanged( $row );
		$this->assertSame( array( "field-$field" => array( $sam, $private, $deleted ) ), $this->read( "---\ntraits: [Plans]\nGuests: Sam\n---\n", $row )['meta'] );
		// Its title doesn't find it, and nothing tells that it exists.
		$this->assertSame( array( 'Guests' ), $this->read( "---\ntraits: [Plans]\nGuests: Secret guest\n---\n", $row )['unresolved'] );
	}

	public function test_a_relation_to_one_document_has_one_value(): void {
		$people = $this->collection( 'People' );
		$field  = $this->field(
			'Host',
			'relation',
			array(
				'related_collection_id' => $people,
				'relation_multiple'     => '0',
			)
		);
		$row    = $this->row( 'Dinner', $this->collection( 'Plans', $field ) );
		$sam    = $this->row( 'Sam', $people );
		$kim    = $this->row( 'Kim', $people );
		$this->link( $row, $field, $sam );

		$this->assertSame( 'Sam', $this->entries( $row )['Host'] );
		$this->assertUnchanged( $row );
		$this->assertSame( array( "field-$field" => array( $kim ) ), $this->read( "---\ntraits: [Plans]\nHost: Kim\n---\n", $row )['meta'] );
		$this->assertSame( array( 'Host' ), $this->read( "---\ntraits: [Plans]\nHost: [Kim, Sam]\n---\n", $row )['unresolved'] );
	}

	public function test_people_go_by_login(): void {
		$field = $this->field( 'Owners', 'person' );
		$row   = $this->row( 'Launch', $this->collection( 'Tasks', $field ) );
		$ben   = $this->create_user( 'author', 'ben' );
		$this->create_user( 'subscriber', 'cleo' );
		$this->link( $row, $field, $this->admin, 987654 );

		$this->assertSame( array( 'ana' ), $this->entries( $row )['Owners'] );
		$this->assertUnchanged( $row );
		$this->assertSame( array( "field-$field" => array( $ben, $this->admin, 987654 ) ), $this->read( "---\ntraits: [Tasks]\nOwners: [ben, ana]\n---\n", $row )['meta'] );
		foreach ( array( 'nobody', 'cleo', 'b en', '1' ) as $typed ) {
			$this->assertSame( array( 'Owners' ), $this->read( "---\ntraits: [Tasks]\nOwners: $typed\n---\n", $row )['unresolved'], $typed );
		}
	}

	public function test_files_go_by_address(): void {
		$field = $this->field( 'Papers', 'files' );
		$row   = $this->row( 'Trip', $this->collection( 'Plans', $field ) );
		$map   = $this->file( '2026/12/map one.pdf' );
		$pass  = $this->file( '2026/12/pass.pdf' );
		$this->uploads(
			array(
				'2026/12/map one.pdf' => $map,
				'2026/12/pass.pdf'    => $pass,
			)
		);
		$this->link( $row, $field, $map );
		$address = wp_get_attachment_url( $pass );

		$this->assertUnchanged( $row );
		$this->assertSame( array( "field-$field" => array( $pass ) ), $this->read( "---\ntraits: [Plans]\nPapers: $address\n---\n", $row )['meta'] );
		$this->assertSame( array( 'Papers' ), $this->read( "---\ntraits: [Plans]\nPapers: https://elsewhere.example/pass.pdf\n---\n", $row )['unresolved'] );
	}

	public function test_properties_with_the_same_name_all_get_an_entry(): void {
		$one    = $this->field( 'Status', 'text' );
		$two    = $this->field( 'Status', 'text' );
		$title  = $this->field( 'title', 'text' );
		$traits = $this->field( 'traits', 'text' );
		$twin   = $this->field( 'Status', 'text' );
		$row    = $this->row( 'Dune', $this->collection( 'Books', $one, $title, $traits ), $this->collection( 'Loans', $two, $twin ) );
		foreach ( array( $one, $two, $title, $traits, $twin ) as $id ) {
			update_post_meta( $row, "field-$id", "Value $id" );
		}

		$entries = $this->entries( $row );

		$this->assertSame( array( 'Books', 'Loans' ), $entries['traits'] );
		$this->assertSame( "Value $one", $entries['Status (Books)'] );
		$this->assertSame( "Value $title", $entries['title (Books)'] );
		$this->assertSame( "Value $traits", $entries['traits (Books)'] );
		$this->assertSame( "Value $two", $entries[ 'Status (' . get_post_meta( $two, Identity::META_KEY, true ) . ')' ] );
		$this->assertSame( "Value $twin", $entries[ 'Status (' . get_post_meta( $twin, Identity::META_KEY, true ) . ')' ] );
		$this->assertCount( 6, $entries );
		$this->assertSame( array_keys( $entries ), array_values( array_intersect( array_keys( $entries ), ( new Properties() )->names( get_post( $row ), array( 'title' ) ) ) ) );
		$this->assertUnchanged( $row );
	}

	public function test_collections_with_the_same_title_say_which_one_they_are(): void {
		$mine  = $this->collection( 'Tasks' );
		$other = $this->collection( 'Tasks' );
		$row   = $this->row( 'Paint', $other );
		$uuid  = get_post_meta( $other, Identity::META_KEY, true );

		$this->assertSame( array( "Tasks ($uuid)" ), $this->entries( $row )['traits'] );
		$this->assertUnchanged( $row );
		// Typed by hand, the one the document is in goes first.
		$this->assertSame( array( $other ), $this->read( "---\ntraits: Tasks\n---\n", $row )['collections'] );
		$this->assertSame( array( $other, $mine ), $this->read( "---\ntraits: [Tasks, Tasks]\n---\n", $row )['collections'] );
	}

	public function test_a_collection_name_with_a_typo_takes_nothing_away(): void {
		$books = $this->collection( 'Books' );
		$notes = $this->collection( 'Notes' );
		$row   = $this->row( 'Dune', $books );

		$read = $this->read( "---\ntraits: [Boks, Notes]\n---\n", $row );
		$this->assertSame( array( $notes, $books ), $read['collections'] );
		$this->assertSame( array( 'traits' ), $read['unresolved'] );

		$this->assertSame( array( $notes ), $this->read( "---\ntraits: [Notes]\n---\n", $row )['collections'] );
		$this->assertSame( array(), $this->read( "---\ntitle: Dune\n---\n", $row )['collections'] );
	}

	/**
	 * Someone can open a document without opening every collection it's in.
	 */
	public function test_a_collection_someone_cannot_open_is_not_named(): void {
		$field  = $this->field( 'Salary', 'number' );
		$secret = $this->collection( 'Secret hires', $field );
		$row    = $this->row( 'Sam', $secret, $this->collection( 'People' ) );
		$alone  = $this->row( 'Kim' );
		update_post_meta( $row, "field-$field", '5' );
		wp_update_post(
			array(
				'ID'          => $secret,
				'post_status' => 'private',
			)
		);
		$uuid = get_post_meta( $secret, Identity::META_KEY, true );
		wp_set_current_user( $this->create_user( 'author', 'ben' ) );

		$entries = $this->entries( $row );
		$this->assertEqualsCanonicalizing( array( $uuid, 'People' ), $entries['traits'] );
		$this->assertSame( array( 'traits' ), array_keys( $entries ) );
		$this->assertUnchanged( $row );

		// Neither its title nor its UUID adds another document to it.
		foreach ( array( 'Secret hires', $uuid, "Secret hires ($uuid)" ) as $name ) {
			$read = $this->read( "---\ntraits: [\"$name\"]\nSalary: 9\n---\n", $alone );
			$this->assertSame( array( array(), array(), array( 'traits' ) ), array( $read['collections'], $read['meta'], $read['unresolved'] ) );
		}
		$this->assertFalse( Names::can_read( $secret ) );
	}

	public function test_a_title_that_ends_like_a_uuid_still_finds_its_collection(): void {
		$uuid  = '7ab57363-0000-4000-8000-000000000000';
		$plain = $this->collection( $uuid );
		$ends  = $this->collection( "Tasks ($uuid)" );

		$this->assertSame( array( $plain, $ends ), Names::collections( array( Names::of( $plain ), Names::of( $ends ) ), array() ) );
	}

	/**
	 * Checks that writing a document's entries and reading them back changes
	 * nothing in it.
	 *
	 * @param int $row Document ID.
	 */
	private function assertUnchanged( int $row ): void {
		$entries = $this->entries( $row );
		$file    = FrontMatter::compose( $entries, "Body\n" );
		$this->assertSame( $entries, FrontMatter::split( $file )[0] );

		$read = $this->read( $file, $row );
		$this->assertSame( array( array(), array(), array() ), array( $read['meta'], $read['numbers'], $read['unresolved'] ), $file );
		$this->assertEqualsCanonicalizing( ( new \Cortext\Documents() )->membership_ids( $row ), $read['collections'] );
	}

	private function entries( int $row ): array {
		return ( new Properties() )->entries( get_post( $row ), array( 'title' ) );
	}

	private function read( string $file, int $row ): array {
		return ( new Properties() )->resolve( FrontMatter::split( $file )[0], array( 'title' ), $row );
	}

	private function collection( string $title, int ...$fields ): int {
		$id = $this->insert( Document::POST_TYPE, $title );
		// A collection has its trait once it has a property.
		foreach ( array() === $fields ? array( $this->field( 'Filler', 'text' ) ) : $fields as $field ) {
			add_post_meta( $id, 'cortext_fields', (string) $field );
		}
		return $id;
	}

	private function field( string $title, string $type, array $meta = array() ): int {
		return $this->insert( Field::POST_TYPE, $title, 'private', array( 'type' => $type ) + $meta );
	}

	/**
	 * Adds a document.
	 *
	 * @param string     $title Title.
	 * @param int|string ...$in Collections, and a status other than published.
	 */
	private function row( string $title, ...$in ): int {
		$collections = array_filter( $in, 'is_int' );
		$status      = array_values( array_filter( $in, 'is_string' ) )[0] ?? 'publish';
		$id          = $this->insert( Document::POST_TYPE, $title, $status );
		wp_set_object_terms( $id, array_map( array( TraitTaxonomy::class, 'term_id_for_trait' ), array_values( $collections ) ), TraitTaxonomy::TAXONOMY, false );
		return $id;
	}

	private function link( int $row, int $field, int ...$ids ): void {
		foreach ( $ids as $id ) {
			add_post_meta( $row, "field-$field", (string) $id );
		}
	}

	private function file( string $path ): int {
		return $this->insert( 'attachment', 'File', 'inherit', array( '_wp_attached_file' => $path ) );
	}

	private function insert( string $type, string $title, string $status = 'publish', array $meta = array() ): int {
		return (int) wp_insert_post(
			array(
				'post_type'    => $type,
				'post_status'  => $status,
				'post_title'   => $title,
				'post_content' => 'Text.',
				'post_author'  => $this->admin,
				'meta_input'   => $meta,
			)
		);
	}

	/**
	 * There's no database to find files in.
	 *
	 * @param array<string,int> $files Attachments by their file in uploads.
	 */
	private function uploads( array $files ): void {
		$found = new ReflectionProperty( Uploads::class, 'found' );
		$found->setAccessible( true );
		$found->setValue( null, $files );
	}

	private function create_user( string $role, string $login ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => $login,
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
