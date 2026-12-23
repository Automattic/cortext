<?php
/**
 * What another app does to the folder while it's open next to Cortext, as
 * Obsidian does: it saves every couple of seconds, renames files and the
 * links to them, and writes the front matter again in its own style.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Abilities\Abilities;
use Cortext\Documents;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderSync;
use Cortext\PostType\Document;
use Cortext\Relations;
use Cortext\Rest\FolderController;
use Cortext\Taxonomy\MentionTaxonomy;

final class Test_Folder_Obsidian extends Folder_Test_Case {

	public function test_properties_written_again_as_blocks_keep_their_values(): void {
		$books = $this->collection( 'Books' );
		$notes = $this->field( $books, 'Notes' );
		$long  = $this->field( $books, 'Long' );
		$text  = 'It has a colon: and goes on for well over eighty characters, so it takes two lines there';
		$dune  = $this->row( $books, 'Dune', array( 'field-' . $notes => 'One: a Two Four' ) );
		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $dune, array( 'meta' => array( 'field-' . $long => $text ) ) );
		$this->start();

		$file = $this->read( 'Books/Dune.md' );
		$file = preg_replace( '/^traits: .*$/m', "traits:\n  - Books", $file );
		$file = preg_replace( '/^Notes: .*$/m', "Notes: |-\n  One: a\n  Two\n\n  Four", $file );
		$file = preg_replace( '/^Long: .*$/m', "Long: \"It has a colon: and goes on for well over eighty characters, so it takes\n  two lines there\"", $file );
		$this->put( 'Books/Dune.md', $file . "\nTyped outside.\n" );
		$this->ingest( 'Books/Dune.md' );

		$this->assertSame( 'One: a Two Four', get_post_meta( $dune, 'field-' . $notes, true ) );
		$this->assertSame( $text, get_post_meta( $dune, 'field-' . $long, true ) );
		$this->assertStringContainsString( 'Typed outside.', get_post( $dune )->post_content );

		// A collection's properties too.
		$file = $this->read( 'Books.md' );
		$file = preg_replace_callback(
			'/^  - (\{.*\})$/m',
			static function ( array $line ): string {
				$entries = array();
				foreach ( json_decode( $line[1], true ) as $name => $value ) {
					$entries[] = $name . ': ' . $value;
				}
				return '  - ' . implode( "\n    ", $entries );
			},
			$file
		);
		$file = str_replace( "    type: text\n", "    type: text\n    description: Mine\n", $file );
		$this->put( 'Books.md', $file );
		$this->ingest( 'Books.md' );
		$this->assertSame( array( $notes, $long ), Document::collection_field_ids( $books ) );
		$this->assertSame( 'Mine', get_post_meta( $notes, 'description', true ) );
	}

	public function test_a_row_edited_outside_stays_in_its_collection_when_another_has_its_title(): void {
		$rows = array();
		foreach ( array( 'Home', 'Work' ) as $title ) {
			$books = $this->collection( 'Books' );
			$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $books, array( 'parent' => $this->page( $title, 'Text.' ) ) );
			$year                 = $this->field( $books, 'Year', 'number' );
			$rows[ $title ]       = array( $books, 'field-' . $year );
			$rows[ $title ]['id'] = $this->row( $books, 'Dune ' . $title, array( 'field-' . $year => 1965 ) );
		}
		$this->start();

		foreach ( $rows as $title => list( 0 => $books, 1 => $key, 'id' => $row ) ) {
			$path = $title . '/Books/Dune ' . $title . '.md';
			$this->append( $path, 'Typed outside.' );
			$this->ingest( $path );

			$this->assertStringContainsString( 'Typed outside.', get_post( $row )->post_content );
			$this->assertSame( array( $books ), ( new Documents() )->membership_ids( $row ), $title );
			$this->assertEquals( 1965, get_post_meta( $row, $key, true ), $title );
			$this->assertFileExists( $this->root . '/' . $path );
		}

		// In both at once.
		$both = $rows['Home']['id'];
		$this->ask( 'PATCH', '/cortext/v1/documents/' . $both . '/traits', array( 'add' => array( $rows['Work'][0] ) ) );
		Folder::flush();
		$this->append( 'Home/Books/Dune Home.md', 'And again.' );
		$this->ingest( 'Home/Books/Dune Home.md' );
		$this->assertStringContainsString( 'And again.', get_post( $both )->post_content );
		$this->assertEqualsCanonicalizing( array( $rows['Home'][0], $rows['Work'][0] ), ( new Documents() )->membership_ids( $both ) );
	}

	public function test_a_file_caught_empty_halfway_through_a_save_empties_nothing(): void {
		$books = $this->collection( 'Books' );
		$year  = $this->field( $books, 'Year', 'number' );
		$dune  = $this->row( $books, 'Dune', array( 'field-' . $year => 1965 ) );
		$this->edit( $dune, 'Written here.' );
		$this->start();

		$file = $this->read( 'Books/Dune.md' );
		$text = get_post( $dune )->post_content;
		$this->put( 'Books/Dune.md', '' );
		$this->put( 'New.md', '' );
		$this->ingest( 'Books/Dune.md', 'New.md' );
		$this->assertSame( $text, get_post( $dune )->post_content );
		$this->assertEquals( 1965, get_post_meta( $dune, 'field-' . $year, true ) );
		$this->assertSame( '', $this->read( 'Books/Dune.md' ), 'The other app is still writing it.' );
		$this->assertFileExists( $this->root . '/New.md' );

		$this->put( 'Books/Dune.md', $file . "\nTyped outside.\n" );
		$this->ingest( 'Books/Dune.md' );
		$this->assertStringContainsString( 'Written here.', get_post( $dune )->post_content );
		$this->assertStringContainsString( 'Typed outside.', get_post( $dune )->post_content );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_images_stay_as_typed_when_another_paragraph_changes_in_cortext(): void {
		$this->start();
		$images = "![Desk](photo.png)\n\n![Desk|300](<../my photo.png> 'My desk')\n\n![Desk](my%20photo.png \"T\")\n\n![[Pasted image 1.png]]\n\n![[a_ b.png|300]]\n\nIn text ![x](<a b.png>) too.\n\n[![x](a.png)](b.pdf)\n\n<img src=\"photo.png\" width=\"300\">\n";
		$this->put( 'Trip.md', "First.\n\n" . $images );
		$this->ingest( 'Trip.md' );
		$trip = $this->documents()[0];
		$this->assertStringEndsWith( "First.\n\n" . $images, $this->read( 'Trip.md' ) );

		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $trip, array( 'content' => str_replace( 'First.', 'Changed.', get_post( $trip )->post_content ) ) );
		Folder::flush();
		$this->assertStringEndsWith( "Changed.\n\n" . $images, $this->read( 'Trip.md' ) );

		// Only how an image is written changes outside: that stays too.
		$images = str_replace( array( '<a b.png>', 'width="300"' ), array( 'a%20b.png', 'width="400"' ), $images );
		$this->put( 'Trip.md', str_replace( array( '<a b.png>', 'width="300"' ), array( 'a%20b.png', 'width="400"' ), $this->read( 'Trip.md' ) ) );
		$this->ingest( 'Trip.md' );
		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $trip, array( 'content' => str_replace( 'Changed.', 'Again.', get_post( $trip )->post_content ) ) );
		Folder::flush();
		$this->assertStringEndsWith( "Again.\n\n" . $images, $this->read( 'Trip.md' ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_text_a_file_saves_over_stays_in_a_version(): void {
		$plan = $this->page( 'Plan', 'Base.' );
		$this->start();
		$before = $this->read( 'Plan.md' );

		// The other app saves what it had, without having seen Cortext's.
		$this->edit( $plan, 'Written in Cortext.' );
		$this->put( 'Plan.md', $before . "\nTyped outside.\n" );
		$this->ingest( 'Plan.md' );
		$this->assertStringNotContainsString( 'Written in Cortext.', get_post( $plan )->post_content );
		$this->assertContains( 'Written in Cortext.', $this->versions( $plan ) );

		// It stays through the saves that follow, which don't get one each.
		$count = count( $this->versions( $plan ) );
		for ( $i = 0; $i < 10; $i++ ) {
			$this->append( 'Plan.md', 'Line ' . $i );
			$this->ingest( 'Plan.md' );
		}
		$this->assertContains( 'Written in Cortext.', $this->versions( $plan ) );
		$this->assertCount( $count, $this->versions( $plan ) );
	}

	public function test_text_given_up_for_the_file_stays_in_a_version(): void {
		$plan = $this->page( 'Plan', 'Base.' );
		$this->start();
		$this->append( 'Plan.md', 'Typed outside.' );
		$this->edit( $plan, 'Written in Cortext.' );
		$this->ingest( 'Plan.md' );
		$this->assertCount( 1, ( new FolderSync() )->conflicts() );

		( new FolderSync() )->resolve( $plan, 'file' );
		$this->assertStringContainsString( 'Typed outside.', get_post( $plan )->post_content );
		$this->assertContains( 'Written in Cortext.', $this->versions( $plan ) );
	}

	public function test_the_files_text_given_up_stays_in_a_version(): void {
		$plan = $this->page( 'Plan', 'Base.' );
		$this->start();
		$this->append( 'Plan.md', 'Typed outside.' );
		$this->edit( $plan, 'Written in Cortext.' );
		$this->ingest( 'Plan.md' );
		$this->assertCount( 1, ( new FolderSync() )->conflicts() );

		( new FolderSync() )->resolve( $plan, 'cortext' );
		$this->assertStringNotContainsString( 'Typed outside.', $this->read( 'Plan.md' ) );
		$versions = $this->versions( $plan );
		$this->assertSame( 'Written in Cortext.', $versions[0], 'The newest version is the document as it is.' );
		$this->assertStringContainsString( 'Base.', $versions[1] );
		$this->assertStringContainsString( 'Typed outside.', $versions[1] );
		$this->assertDirectoryDoesNotExist( $this->root . '/.trash' );
	}

	public function test_the_files_text_given_up_from_an_open_document_stays_in_a_version(): void {
		$plan = $this->page( 'Plan', 'Base.' );
		$this->start();
		// The file goes in, and then the app says it had unsaved edits.
		$this->append( 'Plan.md', 'Typed outside.' );
		$this->ingest( 'Plan.md' );
		( new FolderSync() )->hold( $plan );
		$this->edit( $plan, 'Written in Cortext.' );

		( new FolderSync() )->resolve( $plan, 'cortext' );
		$versions = $this->versions( $plan );
		$this->assertSame( 'Written in Cortext.', $versions[0] );
		$this->assertStringContainsString( 'Typed outside.', $versions[1] );
	}

	public function test_a_file_given_up_with_more_than_text_stays_in_the_trash(): void {
		$books = $this->collection( 'Books' );
		$notes = $this->field( $books, 'Notes' );
		$dune  = $this->row( $books, 'Dune', array( 'field-' . $notes => 'Mine' ) );
		$this->start();
		$file = str_replace( 'Notes: Mine', "Notes: Theirs\ntags: [a]", $this->read( 'Books/Dune.md' ) ) . "\nTyped outside.\n";
		$this->put( 'Books/Dune.md', $file );
		$this->edit( $dune, 'Written in Cortext.' );
		$this->assertCount( 1, ( new FolderSync() )->conflicts() );

		( new FolderSync() )->resolve( $dune, 'cortext' );
		$this->assertStringContainsString( 'Typed outside.', $this->versions( $dune )[1] );
		$this->assertSame( $file, $this->read( '.trash/Books/Dune.md' ) );
		$this->assertStringContainsString( 'Notes: Mine', $this->read( 'Books/Dune.md' ) );
		$this->assertStringContainsString( 'tags: [a]', $this->read( 'Books/Dune.md' ) );
	}

	public function test_a_half_merged_file_given_up_stays_in_the_trash(): void {
		$plan = $this->page( 'Plan', 'Base.' );
		$this->start();
		$file = str_replace( 'Base.', "<<<<<<< HEAD\nOurs.\n=======\nTheirs.\n>>>>>>> other", $this->read( 'Plan.md' ) );
		$this->put( 'Plan.md', $file );
		$this->ingest( 'Plan.md' );
		( new FolderSync() )->resolve( $plan, 'cortext' );
		$this->assertSame( $file, $this->read( '.trash/Plan.md' ) );
	}

	/**
	 * Someone is typing in Cortext when the other app saves the same file
	 * with nothing new in it.
	 *
	 * @dataProvider only_form
	 *
	 * @param callable(string):string $change  What the other app does to it.
	 * @param bool                    $is_read Whether Cortext hears of it
	 *                                         before the edits are saved.
	 */
	public function test_a_file_with_nothing_new_is_no_conflict( callable $change, bool $is_read ): void {
		list( $dune, $target ) = $this->open_row();
		$revision              = FolderSync::revision( $dune );
		$file                  = $change( $this->read( 'Books/Dune.md' ) );
		$this->assertNotSame( $file, $this->read( 'Books/Dune.md' ) );
		$this->put( 'Books/Dune.md', $file );
		if ( $is_read ) {
			$sync = new FolderSync();
			$this->assertSame( array( 'Books/Dune.md' => 'unchanged' ), $sync->ingest( array( 'Books/Dune.md' ) ) );
			$this->assertSame( array(), $sync->changed, 'The open document has nothing to load.' );
		}
		$this->assertSame( $revision, FolderSync::revision( $dune ) );

		$answer = $this->save_open( $dune, $revision, 'Typed in Cortext. ' . self::mention( $target, 'Target' ) );
		$this->assertSame( 200, $answer->get_status() );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$file = $this->read( 'Books/Dune.md' );
		$this->assertStringContainsString( 'Typed in Cortext.', $file );
		$this->assertStringContainsString( '(../Target.md)', $file );
		$this->assertStringContainsString( "tags:\n  - mine", $file );
		$this->assertStringContainsString( 'Code: "007"', $file );
	}

	public static function only_form(): array {
		$link   = static fn( string $file ): string => str_replace( '(../Target.md)', '(Target.md)', $file );
		$blocks = static fn( string $file ): string => str_replace( array( 'traits: ["Books"]', 'title: Dune' ), array( "traits:\n  - Books", 'title: "Dune"' ), $link( $file ) );
		return array(
			'a link'                     => array( $link, true ),
			'a link, not heard of'       => array( $link, false ),
			'front matter'               => array( $blocks, true ),
			'front matter, not heard of' => array( $blocks, false ),
		);
	}

	public function test_a_file_from_the_other_app_with_nothing_new_is_no_conflict(): void {
		$this->start();
		$this->put( 'Mine.md', "---\ntags: [a]\n---\nOne line\nbroken in two.\n\n* A star\n" );
		$this->ingest( 'Mine.md' );
		$mine = $this->find( 'Mine' );
		$this->put( 'Mine.md', str_replace( 'tags: [a]', "tags:\n  - a\n  - b", $this->read( 'Mine.md' ) ) );
		$this->ingest( 'Mine.md' );
		$this->assertSame( 1, FolderSync::revision( $mine ) );
		$this->assertStringNotContainsString( 'author:', $this->read( 'Mine.md' ), 'Nothing to write in it either.' );
	}

	/**
	 * With anything new in the file, someone still picks.
	 *
	 * @dataProvider something_new
	 *
	 * @param string $from What the other app changes.
	 * @param string $to   What for.
	 */
	public function test_a_file_with_something_new_is_still_a_conflict( string $from, string $to ): void {
		list( $dune ) = $this->open_row();
		$this->page( 'Other', 'Another.' );
		Folder::flush();
		$revision = FolderSync::revision( $dune );
		$file     = str_replace( $from, $to, $this->read( 'Books/Dune.md' ) );
		$this->assertNotSame( $file, $this->read( 'Books/Dune.md' ) );
		$this->put( 'Books/Dune.md', $file );

		$this->save_open( $dune, $revision, 'Typed in Cortext.' );
		$this->assertCount( 1, ( new FolderSync() )->conflicts() );
		$this->assertSame( $file, $this->read( 'Books/Dune.md' ) );
	}

	public static function something_new(): array {
		return array(
			'a word'                => array( 'About Dune.', 'About Dune!' ),
			'a space in code'       => array( '`a b`', '`a  b`' ),
			'the text of a link'    => array( '[Target](', '[That one](' ),
			'where a link goes'     => array( '(../Target.md)', '(../Other.md)' ),
			'a link to nothing'     => array( '(../Target.md)', '(../Gone.md)' ),
			'a part of a link'      => array( 'Target.md)', 'Target.md#part)' ),
			'the title'             => array( 'title: Dune', 'title: Dune 1' ),
			'a value that looks it' => array( 'Code: "007"', 'Code: "7"' ),
			'a value taken off'     => array( "Code: \"007\"\n", '' ),
			'a value not read'      => array( 'author: admin', 'author: nobody' ),
			'a collection less'     => array( 'traits: ["Books"]', 'traits: []' ),
		);
	}

	public function test_a_file_renamed_outside_keeps_its_new_name_and_what_it_holds(): void {
		$plan  = $this->page( 'Plan', 'Plan text.' );
		$child = $this->page( 'Child', 'Child text.', $plan );
		$this->start();

		rename( $this->root . '/Plan.md', $this->root . '/Big plan.md' );
		$this->ingest( 'Plan.md', 'Big plan.md' );
		$this->append( 'Big plan.md', 'Typed after.' );
		$this->ingest( 'Big plan.md' );
		$this->assertSame( 'Big plan', get_post( $plan )->post_title );

		$this->assertFileExists( $this->root . '/Big plan/Child.md' );
		$this->append( 'Big plan/Child.md', 'Typed in it.' );
		$this->ingest( 'Big plan/Child.md' );
		$this->assertSame( $plan, wp_get_post_parent_id( $child ) );
		$this->assertCount( 2, $this->documents() );
	}

	/**
	 * MacOS names the folder and not its files, along with files it named
	 * before, which aren't there anymore.
	 */
	public function test_a_folder_moved_outside_takes_its_documents_along(): void {
		$area   = $this->page( 'Area', 'An area.' );
		$inside = $this->page( 'Inside', 'Inside text.', $area );
		$deep   = $this->page( 'Deep', 'Deep text.', $inside );
		$this->page( 'Dest', 'Another.' );
		$this->start();

		mkdir( $this->root . '/Dest' );
		rename( $this->root . '/Area.md', $this->root . '/Dest/Area.md' );
		rename( $this->root . '/Area', $this->root . '/Dest/Area' );
		$this->changes( 'Area.md', 'Area/Inside.md', 'Area', 'Dest', 'Dest/Area', 'Dest/Area.md', '../..', '.trash' );
		$this->assertCount( 4, $this->documents() );
		$this->assertSame( $this->find( 'Dest' ), wp_get_post_parent_id( $area ) );
		$this->assertSame( $area, wp_get_post_parent_id( $inside ) );
		$this->edit( $deep, 'Edited in Cortext.' );
		$this->assertStringContainsString( 'Edited in Cortext.', $this->read( 'Dest/Area/Inside/Deep.md' ) );
		$this->assertFileDoesNotExist( $this->root . '/Area' );

		// Deleted there, it goes to the trash here.
		$this->remove( $this->root . '/Dest/Area' );
		$this->changes( 'Dest/Area' );
		$this->assertSame( 'trash', get_post_status( $inside ) );
		$this->assertSame( 'trash', get_post_status( $deep ) );
		$this->assertSame( 'private', get_post_status( $area ) );
	}

	/**
	 * Obsidian moves a folder and the file named like it apart.
	 */
	public function test_a_folder_moved_before_its_page_keeps_what_it_holds(): void {
		$area   = $this->page( 'Area', 'An area.' );
		$inside = $this->page( 'Inside', 'Inside text.', $area );
		$deep   = $this->page( 'Deep', 'Deep text.', $inside );
		$dest   = $this->page( 'Dest', 'Another.' );
		$this->start();

		mkdir( $this->root . '/Dest' );
		rename( $this->root . '/Area', $this->root . '/Dest/Area' );
		$this->changes( 'Area', 'Dest', 'Dest/Area' );
		$this->assertSame( 'Area', get_post( wp_get_post_parent_id( $inside ) )->post_title );
		$this->assertNotSame( $area, wp_get_post_parent_id( $inside ) );

		rename( $this->root . '/Area.md', $this->root . '/Dest/Area.md' );
		$this->changes( 'Area.md', 'Dest/Area.md' );
		$this->assertSame( array( 'private', $area ), array( get_post_status( $inside ), wp_get_post_parent_id( $inside ) ) );
		$this->assertSame( array( 'private', $inside ), array( get_post_status( $deep ), wp_get_post_parent_id( $deep ) ) );
		$this->assertSame( $dest, wp_get_post_parent_id( $area ) );
		$this->assertCount( 4, $this->documents() );
		$this->assertSame( array(), get_posts( array( 'post_type' => Document::POST_TYPE, 'post_status' => 'trash' ) ) ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound -- Short.
		$this->assertFileExists( $this->root . '/Dest/Area/Inside/Deep.md' );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );

		// And out of its own folder, over the page standing for that.
		rename( $this->root . '/Dest/Area.md', $this->root . '/Dest/Area/Area.md' );
		$this->changes( 'Dest/Area.md', 'Dest/Area/Area.md' );
		$this->assertSame( 'private', get_post_status( $deep ) );
		$this->sync();
		$this->assertSame( 'private', get_post_status( $inside ) );
		$this->assertStringContainsString( 'An area.', get_post( $area )->post_content );
	}

	public function test_a_file_moved_over_another_ones_takes_what_its_folder_holds(): void {
		$old    = $this->page( 'Plan', 'Old plan.' );
		$inside = $this->page( 'Inside', 'Inside text.', $old );
		$other  = $this->page( 'Other', 'New plan.' );
		$this->start();

		rename( $this->root . '/Other.md', $this->root . '/Plan.md' );
		$this->changes( 'Other.md', 'Plan.md' );
		$this->assertSame( 'trash', get_post_status( $old ) );
		$this->assertSame( array( 'private', $other ), array( get_post_status( $inside ), wp_get_post_parent_id( $inside ) ) );
		$this->assertSame( 'Plan', get_post( $other )->post_title );
		$this->assertFileExists( $this->root . '/Plan/Inside.md' );
	}

	public function test_a_file_moved_outside_keeps_its_links(): void {
		$target = $this->page( 'Target', 'Here.' );
		$plan   = $this->page( 'Plan', self::mention( $target, 'Target' ) );
		$this->page( 'Area', 'An area.' );
		$this->start();

		mkdir( $this->root . '/Area' );
		rename( $this->root . '/Plan.md', $this->root . '/Area/Plan.md' );
		$this->ingest( 'Plan.md', 'Area/Plan.md' );
		$this->append( 'Area/Plan.md', 'Typed after.' );
		$this->ingest( 'Area/Plan.md' );
		$this->assertSame( array( $target ), $this->mentioned( $plan ) );
	}

	public function test_files_that_link_to_one_renamed_outside_follow_it(): void {
		$authors = $this->collection( 'Authors' );
		$books   = $this->collection( 'Books' );
		$author  = $this->field( $books, 'Author', 'relation', array( 'related_collection_id' => $authors ) );
		$jane    = $this->row( $authors, 'Jane' );
		$emma    = $this->row( $books, 'Emma', array( 'field-' . $author => array( $jane ) ) );
		$from    = $this->page( 'From', self::mention( $jane, 'Jane' ) );
		$this->start();

		// Another app changes the links in the text, and not the ones in the
		// properties. Cortext hears of the rename first.
		rename( $this->root . '/Authors/Jane.md', $this->root . '/Authors/Jane Austen.md' );
		$this->put( 'From.md', str_replace( 'Jane.md', 'Jane%20Austen.md', $this->read( 'From.md' ) ) . "\nTyped too.\n" );
		$this->ingest( 'Authors/Jane.md', 'Authors/Jane Austen.md' );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->assertStringContainsString( 'Typed too.', $this->read( 'From.md' ) );

		$this->ingest( 'From.md' );
		$this->assertStringContainsString( 'Typed too.', get_post( $from )->post_content );
		$this->assertSame( array( $jane ), $this->mentioned( $from ) );

		// The files alone still say who wrote it.
		$this->assertIsArray( ( new FolderSync() )->rebuild() );
		wp_cache_flush();
		$emma   = $this->find( 'Emma' );
		$fields = Document::collection_field_ids( $this->find( 'Books' ) );
		$this->assertSame( array( $this->find( 'Jane Austen' ) ), Relations::relation_values( $emma, $fields[0] ) );
	}

	/**
	 * Obsidian asks before it changes the links to a file it renamed, and
	 * then changes them where they were when it asked: a file written
	 * meanwhile gets its text mangled.
	 */
	public function test_files_that_link_to_one_renamed_outside_are_left_alone_until_the_next_sync(): void {
		$read  = $this->page( 'Read', 'Text.' );
		$sub   = $this->page( 'Sub', 'Text.', $read );
		$near  = $this->page( 'Near', self::mention( $sub, 'Sub' ) . ' ' . self::mention( $read, 'Read' ), $read );
		$from  = $this->page( 'From', self::mention( $read, 'Read' ) . ' ' . self::mention( $sub, 'Sub' ) );
		$typed = $this->page( 'Typed', 'Text.' );
		$this->start();
		$this->append( 'Typed.md', 'To [[Read]].' );
		$this->ingest( 'Typed.md' );
		$this->assertSame( array( $read ), $this->mentioned( $typed ) );
		$before = array( $this->read( 'From.md' ), $this->read( 'Read/Near.md' ), $this->read( 'Typed.md' ) );

		rename( $this->root . '/Read.md', $this->root . '/Reads.md' );
		$this->ingest( 'Read.md', 'Reads.md' );
		$this->assertStringContainsString( "\ntitle: Reads\n", $this->read( 'Reads.md' ) );
		$this->assertSame( $before, array( $this->read( 'From.md' ), $this->read( 'Reads/Near.md' ), $this->read( 'Typed.md' ) ) );
		rename( $this->root . '/Reads/Sub.md', $this->root . '/Reads/Under.md' );
		$this->ingest( 'Reads/Sub.md', 'Reads/Under.md' );
		$this->assertSame( $before[0], $this->read( 'From.md' ) );

		// Old links still go where they went.
		foreach ( array( 'From.md', 'Reads/Near.md', 'Typed.md' ) as $path ) {
			$this->append( $path, 'Typed after.' );
			$this->ingest( $path );
		}
		$this->assertEqualsCanonicalizing( array( $read, $sub ), $this->mentioned( $from ) );
		$this->assertEqualsCanonicalizing( array( $read, $sub ), $this->mentioned( $near ) );
		$this->assertSame( array( $read ), $this->mentioned( $typed ) );
		$this->assertSame( $read, wp_get_post_parent_id( $near ) );
		$this->assertCount( 5, $this->documents() );

		$this->sync();
		$this->assertStringContainsString( '(Reads.md)', $this->read( 'From.md' ) );
		$this->assertStringContainsString( '(Reads/Under.md)', $this->read( 'From.md' ) );
		$this->assertStringContainsString( '(Under.md)', $this->read( 'Reads/Near.md' ) );
		$this->assertStringContainsString( '(../Reads.md)', $this->read( 'Reads/Near.md' ) );
		$this->assertStringContainsString( '[[Reads]]', $this->read( 'Typed.md' ) );

		// Once every file is up to date, an old path is nobody's.
		$this->sync();
		$this->append( 'Typed.md', 'To [[Read]].' );
		$this->ingest( 'Typed.md' );
		$this->assertStringContainsString( '[[Read]]', get_post( $typed )->post_content );
	}

	/**
	 * Obsidian can write a link as the shortest path that finds the file, or
	 * from the folder's root.
	 *
	 * @dataProvider other_links
	 *
	 * @param string $link Link address.
	 */
	public function test_a_link_written_from_the_root_or_as_a_name_is_still_one( string $link ): void {
		$area = $this->page( 'Area', 'An area.' );
		$plan = $this->page( 'Big plan', 'Plan text.', $area );
		$from = $this->page( 'From', self::mention( $plan, 'Big plan' ), $this->page( 'Other', 'Another.' ) );
		$this->start();

		$file = $this->read( 'Other/From.md' );
		$this->assertStringContainsString( '(../Area/Big%20plan.md)', $file );
		$this->put( 'Other/From.md', str_replace( '(../Area/Big%20plan.md)', '(' . $link . ')', $file ) );
		$this->ingest( 'Other/From.md' );
		$this->assertSame( array( $plan ), $this->mentioned( $from ) );
	}

	public static function other_links(): array {
		return array(
			'shortest'      => array( 'Big%20plan.md' ),
			'from the root' => array( 'Area/Big%20plan.md' ),
		);
	}

	/**
	 * A row open in Cortext, with text, code, a property and a mention.
	 *
	 * @return int[] The row, and the page it mentions.
	 */
	private function open_row(): array {
		$books  = $this->collection( 'Books' );
		$code   = $this->field( $books, 'Code' );
		$target = $this->page( 'Target', 'Here.' );
		$dune   = $this->row( $books, 'Dune', array( 'field-' . $code => '007' ) );
		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $dune, array( 'content' => self::paragraph( 'About Dune. <code>a b</code> ' . self::mention( $target, 'Target' ) ) ) );
		$this->start();
		$this->put( 'Books/Dune.md', str_replace( "title: Dune\n", "title: Dune\ntags:\n  - mine\n", $this->read( 'Books/Dune.md' ) ) );
		$this->ingest( 'Books/Dune.md' );
		return array( $dune, $target );
	}

	/**
	 * Saves what's typed in an open document, as the app does.
	 *
	 * @param int    $id       Document ID.
	 * @param int    $revision File revision the app last saw.
	 * @param string $text     Text.
	 */
	private function save_open( int $id, int $revision, string $text ): \WP_REST_Response {
		$request = new \WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $id );
		$request->set_header( FolderController::REVISION_HEADER, (string) $revision );
		$request->set_param( 'content', self::paragraph( $text ) );
		$answer = rest_do_request( $request );
		Folder::flush();
		return $answer;
	}

	private function changes( string ...$paths ): void {
		$this->ask( 'POST', '/cortext/v1/folder/changes', array( 'paths' => $paths ) );
		Folder::flush();
	}

	private function ask( string $method, string $route, array $params = array() ): array {
		$answer = Abilities::dispatch( $method, $route, $params );
		$this->assertIsArray( $answer, is_wp_error( $answer ) ? $answer->get_error_message() : '' );
		return $answer;
	}

	private function field( int $collection, string $title, string $type = 'text', array $settings = array() ): int {
		$params = array(
			'title' => $title,
			'type'  => $type,
		);
		$id     = (int) $this->ask( 'POST', '/cortext/v1/collections/' . $collection . '/fields', $params + $settings )['id'];
		( new Document() )->register_field_meta();
		return $id;
	}

	private function row( int $collection, string $title, array $meta = array() ): int {
		return (int) $this->ask(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'         => $title,
				'status'        => 'private',
				'cortext_trait' => $collection,
				'content'       => self::paragraph( 'About ' . $title . '.' ),
				'meta'          => $meta,
			)
		)['id'];
	}

	private function find( string $title ): int {
		foreach ( $this->documents() as $id ) {
			if ( get_post( $id )->post_title === $title ) {
				return $id;
			}
		}
		$this->fail( $title );
	}

	private static function mention( int $id, string $text ): string {
		return 'See <a class="cortext-mention" data-crtxt-mention="' . $id . '" href="#">' . $text . '</a>.';
	}

	/**
	 * The documents a document's text mentions.
	 *
	 * @param int $id Document ID.
	 * @return int[]
	 */
	private function mentioned( int $id ): array {
		return MentionTaxonomy::extract_target_ids( get_post( $id )->post_content );
	}

	/**
	 * The text of a document's versions.
	 *
	 * @param int $id Document ID.
	 * @return string[]
	 */
	private function versions( int $id ): array {
		return array_map( static fn( \WP_Post $version ): string => trim( wp_strip_all_tags( $version->post_content ) ), array_values( wp_get_post_revisions( $id ) ) );
	}
}
