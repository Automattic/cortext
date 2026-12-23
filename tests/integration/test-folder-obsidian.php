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
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderSync;
use Cortext\PostType\Document;
use Cortext\Relations;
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

		// Obsidian changes the links in the text itself, and not the ones in
		// the properties. Cortext hears of the rename first.
		rename( $this->root . '/Authors/Jane.md', $this->root . '/Authors/Jane Austen.md' );
		$this->put( 'From.md', str_replace( 'Jane.md', 'Jane%20Austen.md', $this->read( 'From.md' ) ) . "\nTyped too.\n" );
		$this->ingest( 'Authors/Jane.md', 'Authors/Jane Austen.md' );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->assertStringContainsString( 'Jane%20Austen.md', $this->read( 'Books/Emma.md' ) );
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

	private function changes( string ...$paths ): void {
		$this->ask( 'POST', '/cortext/v1/folder/changes', array( 'paths' => $paths ) );
		Folder::flush();
	}

	private function put( string $path, string $contents ): void {
		file_put_contents( $this->root . '/' . $path, $contents );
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
