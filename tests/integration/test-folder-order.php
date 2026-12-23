<?php
/**
 * What the folder keeps besides each document's own text and values: the
 * order of things, saved views, colors, ID numbers and templates.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

// phpcs:disable WordPress.DB.DirectDatabaseQuery, WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Abilities\Abilities;
use Cortext\Collections\ViewConfig;
use Cortext\Fields\UniqueIdField;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderOrder;
use Cortext\Markdown\FolderSync;
use Cortext\Markdown\FolderTemplates;
use Cortext\Markdown\FolderWork;
use Cortext\PostType\Document;
use Cortext\PostType\Template;
use Cortext\Rest\RowsManualOrder;
use Cortext\Sync\Identity;
use Cortext\Taxonomy\TraitTaxonomy;
use Cortext\Templates;

final class Test_Folder_Order extends Folder_Test_Case {

	/**
	 * So nothing is created at once.
	 *
	 * @var int
	 */
	private int $minutes = 0;

	public function test_a_rebuild_brings_back_order_views_colors_numbers_and_templates(): void {
		$this->library();
		$this->start();
		$files  = $this->files();
		$before = $this->picture();
		$this->assertSame( array( 'Reading', 'Books', 'Authors', 'Plans' ), $before['order'][''] );
		$this->assertSame( array( 'Emma', 'Dune', 'Ulysses' ), $before['order']['Books rows'] );
		$this->assertSame( array( 'Dune', 'Emma' ), $before['order']['Authors rows'] );

		$this->rebuild();

		$this->assertSame( $before, $this->picture() );
		$this->assertSame( $files, $this->files(), 'No file changes for it.' );
	}

	public function test_an_empty_cortext_takes_it_all_from_the_folder(): void {
		$this->library();
		$this->start();
		$before = $this->picture();
		$files  = $this->files();
		$this->wipe();
		$this->assertSame( array(), $this->documents() );

		$this->start();

		$this->assertSame( $before, $this->picture() );
		$this->assertSame( $files, $this->files() );
	}

	public function test_favorites_and_the_home_survive_a_rebuild(): void {
		$this->library();
		$this->start();
		update_user_meta( 1, 'cortext_favorites', array( $this->find( 'Dune' ), $this->find( 'Plans' ) ) );
		update_user_meta( 1, 'cortext_workspace_home', $this->find( 'Plans' ) );

		$this->rebuild();

		$this->assertSame( array( $this->find( 'Dune' ), $this->find( 'Plans' ) ), get_user_meta( 1, 'cortext_favorites', true ) );
		$this->assertSame( $this->find( 'Plans' ), (int) get_user_meta( 1, 'cortext_workspace_home', true ) );
	}

	public function test_a_deleted_order_file_changes_nothing_and_comes_back(): void {
		$this->library();
		$this->start();
		$before = $this->picture();
		$files  = $this->files();
		foreach ( array( '.order', 'Reading/.order', 'Books/.order', 'Books/.templates/.order' ) as $path ) {
			$this->assertArrayHasKey( $path, $files );
			unlink( $this->root . '/' . $path );
			$this->changes( $path );
			$this->assertSame( $files, $this->files(), $path );
		}
		foreach ( array( '.order', 'Reading/.order', 'Books/.order' ) as $path ) {
			unlink( $this->root . '/' . $path );
		}
		$this->scan();

		$this->assertSame( $files, $this->files() );
		$this->assertSame( $before, $this->picture() );
	}

	/**
	 * What can be wrong in an order file.
	 *
	 * @return array<string,array{0:callable(string):string}>
	 */
	public static function broken_orders(): array {
		return array(
			'empty'         => array( static fn(): string => '' ),
			'half a file'   => array( static fn( string $file ): string => substr( $file, 0, 60 ) ),
			'not a list'    => array( static fn(): string => "\x00\xff\xfe what?\n{ }" ),
			'one line less' => array( static fn( string $file ): string => substr( $file, (int) strpos( $file, "\n" ) + 1 ) ),
			'a line twice'  => array( static fn( string $file ): string => $file . strtok( $file, "\n" ) . "\n" ),
			'git markers'   => array( static fn( string $file ): string => "<<<<<<< HEAD\n" . $file . "=======\n" . $file . ">>>>>>> other\n" ),
			'windows'       => array( static fn( string $file ): string => "\xEF\xBB\xBF" . str_replace( "\n", "\r\n", $file ) ),
		);
	}

	/**
	 * Whatever happens to it, Cortext keeps what it has.
	 *
	 * @dataProvider broken_orders
	 *
	 * @param callable $harm What happens to it.
	 */
	public function test_a_broken_order_file_loses_nothing( callable $harm ): void {
		$this->library();
		$this->start();
		$before = $this->picture();
		$files  = $this->files();
		foreach ( array( '.order', 'Books/.order', 'Books/.templates/.order' ) as $path ) {
			$this->put( $path, $harm( $files[ $path ] ) );
			$this->changes( $path );
			$this->assertSame( $before, $this->picture(), $path );
		}
		// It may have fewer lines, if the ones left say the same.
		$this->rebuild();
		$this->assertSame( $before, $this->picture() );
	}

	public function test_a_line_nobody_knows_waits_for_its_document(): void {
		$this->library();
		$this->start();
		$uuid  = '11111111-2222-4333-8444-555555555555';
		$lines = explode( "\n", $this->read( 'Books/.order' ) );
		array_splice( $lines, 1, 0, array( $uuid . ' Persuasion' ) );
		$this->put( 'Books/.order', implode( "\n", $lines ) );
		$this->changes( 'Books/.order' );
		$this->assertSame( array( 'Emma', 'Persuasion', 'Dune', 'Ulysses' ), $this->listed( 'Books/.order' ) );
		$this->assertSame( array( 'Emma', 'Dune', 'Ulysses' ), $this->titles( $this->rows( $this->find( 'Books' ) ) ) );

		$this->put( 'Books/Persuasion.md', "---\nid: $uuid\ncreated: 2026-01-01T00:00:00Z\ntraits: Books\n---\n\nAnne.\n" );
		$this->changes( 'Books/Persuasion.md' );

		$this->assertSame( array( 'Emma', 'Persuasion', 'Dune', 'Ulysses' ), $this->titles( $this->rows( $this->find( 'Books' ) ) ) );
		$this->assertSame( array( 'Emma', 'Persuasion', 'Dune', 'Ulysses' ), $this->listed( 'Books/.order' ) );
	}

	public function test_an_order_changed_outside_comes_in(): void {
		$this->library();
		$this->start();
		$files = $this->files();
		$this->reverse( '.order' );
		$this->reverse( 'Books/.order' );
		$this->reverse( 'Books/.templates/.order' );
		$this->changes( '.order', 'Books/.order', 'Books/.templates/.order' );

		$now = $this->picture();
		$this->assertSame( array( 'Plans', 'Authors', 'Books', 'Reading' ), $now['order'][''] );
		$this->assertSame( array( 'Ulysses', 'Dune', 'Emma' ), $now['order']['Books rows'] );
		$this->assertSame( array( 'Books/Poem', 'Books/Novel', 'Books/Essay' ), array_values( array_filter( array_keys( $now['templates'] ), static fn( string $name ): bool => str_starts_with( $name, 'Books/' ) ) ) );
		$this->assertSame( array( '.order', 'Books/.order', 'Books/.templates/.order' ), array_keys( array_diff_assoc( $this->files(), $files ) ) );
	}

	public function test_both_sides_moving_things_keeps_both_moves(): void {
		$list = $this->collection( 'List' );
		$rows = array();
		foreach ( array( 'A', 'B', 'C', 'D', 'E', 'F' ) as $title ) {
			$rows[ $title ] = $this->row( $list, $title );
		}
		$this->drag( $list, $rows['F'], null, $rows['E'] );
		$this->start();
		$this->drag( $list, $rows['B'], $rows['A'], null );
		$this->assertSame( array( 'B', 'A', 'C', 'D', 'E', 'F' ), $this->listed( 'List/.order' ) );

		// Here D goes last; there, before it's read, A goes first again.
		$lines = explode( "\n", trim( $this->read( 'List/.order' ) ) );
		$this->put( 'List/.order', implode( "\n", array( $lines[1], $lines[0], ...array_slice( $lines, 2 ) ) ) . "\n" );
		$this->drag( $list, $rows['D'], null, $rows['F'] );

		$this->assertSame( array( 'A', 'B', 'C', 'E', 'F', 'D' ), $this->titles( $this->rows( $list ) ) );
		$this->assertSame( array( 'A', 'B', 'C', 'E', 'F', 'D' ), $this->listed( 'List/.order' ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_moving_something_writes_only_its_order(): void {
		$this->library();
		$this->start();
		$files = $this->files();
		$books = $this->find( 'Books' );
		$this->drag( $books, $this->find( 'Ulysses' ), $this->find( 'Emma' ), null );
		$this->assertSame( array( 'Books/.order' ), array_keys( array_diff_assoc( $this->files(), $files ) ) );
		$this->assertSame( array( 'Ulysses', 'Emma', 'Dune' ), $this->listed( 'Books/.order' ) );

		$files = $this->files();
		$this->arrange( 0, array( $this->find( 'Plans' ), $books, $this->find( 'Reading' ), $this->find( 'Authors' ) ) );
		$this->assertSame( array( '.order' ), array_keys( array_diff_assoc( $this->files(), $files ) ) );
	}

	public function test_a_collection_never_sorted_by_hand_has_no_order(): void {
		$notes = $this->collection( 'Log' );
		$this->row( $notes, 'One' );
		$this->start();
		$this->row( $notes, 'Two' );
		$this->row( $notes, 'Three' );
		Folder::flush();
		$this->assertFileDoesNotExist( $this->root . '/Log/.order' );
		$this->assertSame( 0, FolderWork::left() );
	}

	public function test_a_new_row_in_a_sorted_collection_goes_last_without_writing_its_order(): void {
		$this->library();
		$this->start();
		$order = $this->read( 'Books/.order' );
		$this->row( $this->find( 'Books' ), 'Persuasion' );
		Folder::flush();
		$this->assertSame( $order, $this->read( 'Books/.order' ) );
		$this->rebuild();
		$this->assertSame( array( 'Emma', 'Dune', 'Ulysses', 'Persuasion' ), $this->titles( $this->rows( $this->find( 'Books' ) ) ) );
	}

	public function test_moving_a_page_updates_both_orders(): void {
		$this->library();
		$this->start();
		$this->ask(
			'POST',
			'/wp/v2/crtxt_documents/' . $this->find( 'First' ),
			array(
				'parent'     => $this->find( 'Plans' ),
				'menu_order' => 0,
			)
		);
		Folder::flush();
		$this->assertSame( array( 'Third', 'Second' ), $this->listed( 'Reading/.order' ) );
		$before = $this->picture();
		$this->rebuild();
		$this->assertSame( $before, $this->picture() );
	}

	public function test_a_renamed_page_takes_its_order_and_templates_along(): void {
		$this->library();
		$this->start();
		foreach ( array(
			'Reading' => 'Lecture',
			'Books'   => 'Library',
		) as $was => $is ) {
			$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $this->find( $was ), array( 'title' => $is ) );
			Folder::flush();
			$this->assertFileExists( $this->root . '/' . $is . '/.order' );
			$this->assertFileDoesNotExist( $this->root . '/' . $was );
		}
		$this->assertFileExists( $this->root . '/Library/.templates/Novel.md' );
		$before = $this->picture();
		$files  = $this->files();
		$this->rebuild();
		$this->assertSame( $before, $this->picture() );
		$this->assertSame( $files, $this->files() );
	}

	public function test_a_file_renamed_outside_takes_its_order_and_templates_along(): void {
		$this->library();
		$this->start();
		$before = $this->picture();
		rename( $this->root . '/Books.md', $this->root . '/Library.md' );
		$this->changes( 'Books.md', 'Library.md' );
		$this->assertFileExists( $this->root . '/Library/.templates/Novel.md' );
		$this->assertSame( array( 'Emma', 'Dune', 'Ulysses' ), $this->listed( 'Library/.order' ) );
		$this->assertFileDoesNotExist( $this->root . '/Books/.order' );
		$now = $this->picture();
		$this->assertSame( array_values( $before['numbers'] ), array_values( $now['numbers'] ) );
		$this->assertCount( count( $before['templates'] ), $now['templates'] );
	}

	public function test_color_views_and_numbers_missing_or_broken_stay_and_come_back(): void {
		$this->library();
		$this->start();
		$before = $this->picture();
		$files  = $this->files();
		$broken = array(
			'missing' => array( '/^(color|views|ID):.*\n(?:  - .*\n)*/m', '' ),
			'broken'  => array( '/^(color|views|ID):.*\n(?:  - .*\n)*/m', "$1: what is this\n" ),
			'empty'   => array( '/^(color|views|ID):.*\n(?:  - .*\n)*/m', "$1:\n" ),
		);
		foreach ( $broken as $how => list( $pattern, $with ) ) {
			foreach ( array( 'Books.md', 'Books/Dune.md' ) as $path ) {
				$text = (string) preg_replace( $pattern, $with, $files[ $path ] );
				$this->assertNotSame( $files[ $path ], $text );
				$this->put( $path, $text );
				$this->changes( $path );
			}
			$this->assertSame( $before, $this->picture(), $how );
			$this->assertSame( array(), ( new FolderSync() )->conflicts(), $how );
			$this->scan();
			$this->assertSame( $before, $this->picture(), $how );
		}
	}

	public function test_a_number_changed_outside_stays_and_a_copy_gets_the_next(): void {
		$this->library();
		$this->start();
		$dune = $this->read( 'Books/Dune.md' );
		$this->assertStringContainsString( "\nID: 1\n", $dune );
		$this->put( 'Books/Dune.md', str_replace( "\nID: 1\n", "\nID: 99\n", $dune ) );
		$this->put( 'Books/Dune copy.md', str_replace( "\ntitle: Dune\n", "\ntitle: Dune copy\n", $dune ) );
		$this->changes( 'Books/Dune.md', 'Books/Dune copy.md' );

		$numbers = $this->picture()['numbers']['Books'];
		$this->assertSame( 1, $numbers['Dune'] );
		$this->assertSame( 4, $numbers['last'] );
		$this->assertSame( array( 1, 2, 3, 4 ), $this->sorted( array_diff_key( $numbers, array( 'last' => 0 ) ) ) );
	}

	public function test_a_rebuild_never_gives_the_number_of_something_in_the_trash_again(): void {
		$this->library();
		$this->start();
		wp_trash_post( $this->find( 'Emma' ) );
		Folder::flush();
		$this->rebuild( true );
		$books = $this->find( 'Books' );
		$this->row( $books, 'Persuasion' );
		$this->assertSame( 4, $this->picture()['numbers']['Books']['Persuasion'] );
	}

	public function test_a_view_or_color_changed_outside_comes_in(): void {
		$this->library();
		$this->start();
		$file = $this->read( 'Books.md' );
		$this->put( 'Books.md', str_replace( array( "\ncolor: 4\n", 'Everything' ), array( "\ncolor: 2\n", 'All books' ), $file ) );
		$this->changes( 'Books.md' );
		$now = $this->picture();
		$this->assertSame( 2, $now['colors']['Books'] );
		$this->assertStringContainsString( 'All books', $now['views']['Books'] );
		$this->assertStringContainsString( 'By status', $now['views']['Books'] );
	}

	public function test_missing_templates_come_back(): void {
		$this->library();
		$this->start();
		$before = $this->picture();
		$files  = $this->files();
		foreach ( array( 'the folder', 'every file' ) as $how ) {
			foreach ( array( '.templates', 'Books/.templates' ) as $dir ) {
				array_map( 'unlink', array_merge( glob( $this->root . '/' . $dir . '/*.md' ), glob( $this->root . '/' . $dir . '/.order' ) ) );
				if ( 'the folder' === $how ) {
					rmdir( $this->root . '/' . $dir );
				}
			}
			if ( 'the folder' === $how ) {
				$this->scan();
			} else {
				$this->changes( 'Books/.templates/Novel.md', '.templates/Weekly.md' );
			}
			$this->assertSame( $before, $this->picture(), $how );
			$this->assertSame( $files, $this->files(), $how );
		}
	}

	public function test_one_deleted_template_goes_to_the_trash_with_a_copy(): void {
		$this->library();
		$this->start();
		$file = $this->read( 'Books/.templates/Poem.md' );
		$id   = $this->find_template( 'Poem' );
		unlink( $this->root . '/Books/.templates/Poem.md' );
		$this->changes( 'Books/.templates/Poem.md' );
		$this->assertSame( 'trash', get_post_status( $id ) );
		$this->assertSame( $file, $this->read( '.trash/Books/.templates/Poem.md' ) );

		// Put back, it's the same template.
		$this->put( 'Books/.templates/Poem.md', $file );
		$this->changes( 'Books/.templates/Poem.md' );
		$this->assertSame( 'private', get_post_status( $id ) );
		$this->assertSame( 'To read: Poem', array_values( get_post_meta( $id, Template::META_FIELD_VALUES, true ) )[0] );
	}

	public function test_a_template_deleted_outside_and_changed_here_stays(): void {
		$this->library();
		$this->start();
		$id = $this->find_template( 'Poem' );
		Folder::paused(
			static fn() => wp_update_post(
				array(
					'ID'           => $id,
					'post_content' => self::paragraph( 'Newer.' ),
				)
			)
		);
		unlink( $this->root . '/Books/.templates/Poem.md' );
		$this->changes( 'Books/.templates/Poem.md' );
		$this->assertSame( 'private', get_post_status( $id ) );
		$this->assertStringContainsString( 'Newer.', $this->read( 'Books/.templates/Poem.md' ) );
	}

	public function test_a_template_changed_outside_comes_in(): void {
		$this->library();
		$this->start();
		$id   = $this->find_template( 'Novel' );
		$file = $this->read( 'Books/.templates/Novel.md' );
		$this->put( 'Books/.templates/Novel.md', str_replace( array( 'Start of Novel.', 'To read: Novel' ), array( 'Once upon a time.', 'Reading' ), $file ) );
		$this->changes( 'Books/.templates/Novel.md' );
		$this->assertStringContainsString( 'Once upon a time.', get_post( $id )->post_content );
		$this->assertSame( 'Reading', array_values( get_post_meta( $id, Template::META_FIELD_VALUES, true ) )[0] );

		// Both change before it's read: ours stays, theirs is in the trash.
		Folder::paused(
			static fn() => wp_update_post(
				array(
					'ID'           => $id,
					'post_content' => self::paragraph( 'Ours.' ),
				)
			)
		);
		$this->put( 'Books/.templates/Novel.md', str_replace( 'Once upon a time.', 'Theirs.', $this->read( 'Books/.templates/Novel.md' ) ) );
		$this->changes( 'Books/.templates/Novel.md' );
		$this->assertStringContainsString( 'Ours.', get_post( $id )->post_content );
		$this->assertStringContainsString( 'Ours.', $this->read( 'Books/.templates/Novel.md' ) );
		$this->assertStringContainsString( 'Theirs.', $this->read( '.trash/Books/.templates/Novel.md' ) );
	}

	public function test_a_broken_template_file_loses_nothing(): void {
		$this->library();
		$this->start();
		$before = $this->picture();
		$file   = $this->read( 'Books/.templates/Novel.md' );
		$this->put( 'Books/.templates/Novel.md', '' );
		$this->changes( 'Books/.templates/Novel.md' );
		$this->assertSame( $before, $this->picture() );
		$this->assertSame( $file, $this->read( 'Books/.templates/Novel.md' ) );

		// Without its front matter only the text is said.
		$this->put( 'Books/.templates/Novel.md', "Start of Novel.\n" );
		$this->changes( 'Books/.templates/Novel.md' );
		$this->assertSame( $before, $this->picture() );
		$this->assertStringContainsString( 'To read: Novel', $this->read( 'Books/.templates/Novel.md' ) );

		// Half a merge waits, and so do the ones that may be in it.
		$held = "<<<<<<< HEAD\n" . $file . "=======\n" . $file . ">>>>>>> other\n";
		unlink( $this->root . '/Books/.templates/Novel.md' );
		$this->put( 'Books/.templates/Renamed.md', $held );
		$this->changes( 'Books/.templates/Novel.md', 'Books/.templates/Renamed.md' );
		$this->assertSame( $before, $this->picture() );
		$this->assertSame( $held, $this->read( 'Books/.templates/Renamed.md' ) );
	}

	public function test_a_template_copied_or_moved_outside(): void {
		$this->library();
		$this->start();
		$file  = $this->read( 'Books/.templates/Novel.md' );
		$novel = $this->find_template( 'Novel' );
		$this->put( 'Books/.templates/Copy.md', $file );
		$this->changes( 'Books/.templates/Copy.md' );
		$this->assertCount( 4, FolderTemplates::of( $this->find( 'Books' ) ) );
		$this->assertStringNotContainsString( get_post_meta( $novel, Identity::META_KEY, true ), $this->read( 'Books/.templates/Novel 2.md' ) );

		$weekly = $this->find_template( 'Weekly' );
		rename( $this->root . '/.templates/Weekly.md', $this->root . '/Books/.templates/Weekly.md' );
		$this->changes( '.templates/Weekly.md', 'Books/.templates/Weekly.md' );
		$this->assertSame( 'private', get_post_status( $weekly ) );
		$this->assertSame( $this->find( 'Books' ), FolderTemplates::owner( $weekly ) );
	}

	public function test_templates_follow_renames_of_what_they_name(): void {
		$this->library();
		$this->start();
		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $this->find( 'Dune' ), array( 'title' => 'Arrakis' ) );
		$this->ask( 'POST', '/wp/v2/crtxt_fields/' . $this->find( 'Status', 'crtxt_field' ), array( 'title' => 'State' ) );
		Folder::flush();
		$file = $this->read( 'Books/.templates/Novel.md' );
		$this->assertStringContainsString( 'Arrakis', $file );
		$this->assertStringContainsString( "\nState:", $file );
		$this->assertStringNotContainsString( "\nStatus:", $file );
		$before = $this->picture();
		$this->rebuild();
		$this->assertSame( $before, $this->picture() );
	}

	public function test_a_template_deleted_here_takes_its_file_away(): void {
		$this->library();
		$this->start();
		wp_trash_post( $this->find_template( 'Poem' ) );
		Folder::flush();
		$this->assertFileDoesNotExist( $this->root . '/Books/.templates/Poem.md' );
		wp_delete_post( $this->find_template( 'Essay' ), true );
		Folder::flush();
		$this->assertFileDoesNotExist( $this->root . '/Books/.templates/Essay.md' );
		$this->assertSame( 0, FolderWork::left() );
		$this->scan();
		$this->assertFileDoesNotExist( $this->root . '/Books/.templates/Poem.md' );
	}

	public function test_a_collection_in_the_trash_and_back_keeps_everything(): void {
		$this->library();
		$this->start();
		$before = $this->picture();
		$books  = $this->find( 'Books' );
		$this->ask( 'DELETE', '/wp/v2/crtxt_documents/' . $books );
		Folder::flush();
		$this->assertFileDoesNotExist( $this->root . '/Books/.templates' );
		$this->assertFileDoesNotExist( $this->root . '/Books/.order' );
		$this->ask( 'POST', '/cortext/v1/documents/' . $books . '/restore' );
		Folder::flush();
		$now = $this->picture();
		$this->assertSame( $before['templates'], $now['templates'] );
		$this->assertSame( $before['order']['Books rows'], $now['order']['Books rows'] );
		$this->assertFileExists( $this->root . '/Books/.templates/Novel.md' );
		$this->assertSame( array( 'Emma', 'Dune', 'Ulysses' ), $this->listed( 'Books/.order' ) );
	}

	public function test_a_folder_from_before_gets_what_it_lacks_and_nothing_else(): void {
		$this->library();
		$this->start();
		$before = $this->picture();
		$files  = $this->files();
		$this->age();
		$old = $this->files();
		$this->assertStringNotContainsString( 'color:', $old['Books.md'] );
		$this->assertArrayNotHasKey( '.order', $old );

		$this->scan();

		$this->assertSame( $before, $this->picture() );
		// What was there stays first in its file.
		$sorted = fn( string $text ): array => $this->sorted( explode( "\n", $text ) );
		$this->assertSame( array_map( $sorted, $files ), array_map( $sorted, $this->files() ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$written = array_filter( array_keys( $files ), static fn( string $path ): bool => ( $old[ $path ] ?? '' ) !== $files[ $path ] );
		$this->assertNotContains( 'Plans.md', $written );
		$this->assertNotContains( 'Reading/First.md', $written );
	}

	public function test_a_folder_from_before_keeps_what_another_app_wrote_under_those_names(): void {
		$this->library();
		$this->start();
		$before = $this->picture();
		$this->age(
			array(
				'Books.md'      => 'color: blue',
				'Books/Dune.md' => 'ID: A-17',
				'Plans.md'      => 'color: red',
			)
		);
		$this->scan();
		$this->assertSame( $before, $this->picture() );
		$this->assertStringContainsString( "\ncolor: blue\n", $this->read( 'Books.md' ) );
		$this->assertStringContainsString( "\nID: A-17\n", $this->read( 'Books/Dune.md' ) );
		$this->assertStringContainsString( "\ncolor: red\n", $this->read( 'Plans.md' ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		// The color and the number aren't in the files, so they'd be lost.
		$this->assertInstanceOf( \WP_Error::class, ( new FolderSync() )->rebuild() );
		$this->assertSame( $before, $this->picture() );
	}

	public function test_a_folder_from_before_with_edits_waiting_keeps_them(): void {
		$this->library();
		$this->start();
		$before = $this->picture();
		$this->age();
		$this->append( 'Books/Dune.md', "\nEdited outside.\n" );
		$this->append( 'Books.md', "\nMore about them.\n" );
		$this->scan();
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->assertStringContainsString( 'Edited outside.', get_post( $this->find( 'Dune' ) )->post_content );
		$this->assertStringContainsString( 'More about them.', get_post( $this->find( 'Books' ) )->post_content );
		$this->assertStringContainsString( "\nID: 1\n", $this->read( 'Books/Dune.md' ) );
		$this->assertStringContainsString( "\ncolor: 4\n", $this->read( 'Books.md' ) );
		$now = $this->picture();
		$this->assertSame( $before['numbers'], $now['numbers'] );
		$this->assertSame( $before['views'], $now['views'] );
	}

	private function titles( array $ids ): array {
		return array_map( static fn( int $id ): string => get_post( $id )->post_title, $ids );
	}

	private function sorted( array $values ): array {
		sort( $values );
		return $values;
	}

	private function scan(): void {
		wp_cache_flush();
		( new FolderSync() )->sync();
		Folder::flush();
		$this->assertSame( 0, FolderWork::left() );
		wp_cache_flush();
	}

	/**
	 * A small workspace with some of everything the files used to leave out.
	 */
	private function library(): void {
		$plans   = $this->page( 'Plans', 'All.' );
		$reading = $this->page( 'Reading', 'All.' );
		$books   = $this->collection( 'Books' );
		$authors = $this->collection( 'Authors' );
		foreach ( array( 'First', 'Second', 'Third' ) as $title ) {
			$this->page( $title, 'Body.', $reading );
		}
		foreach ( array_reverse( $this->documents() ) as $id ) {
			$this->date( $id );
		}
		$this->arrange( 0, array( $reading, $books, $authors, $plans ) );
		$this->arrange( $reading, array( $this->find( 'Third' ), $this->find( 'First' ), $this->find( 'Second' ) ) );

		$status = $this->field( $books, 'Status' );
		$number = $this->field( $books, 'ID', 'unique_id', array( 'id_prefix' => 'BK' ) );
		$author = $this->field( $books, 'Author', 'relation', array( 'related_collection_id' => $authors ) );
		$rows   = array();
		foreach ( array( 'Dune', 'Ulysses', 'Emma' ) as $title ) {
			$rows[ $title ] = $this->row( $books, $title );
		}
		$austen = $this->row( $authors, 'Austen' );
		$this->ask( 'DELETE', '/wp/v2/crtxt_documents/' . $austen );
		foreach ( array( 'Emma', 'Dune' ) as $title ) {
			$this->ask( 'PATCH', '/cortext/v1/documents/' . $rows[ $title ] . '/traits', array( 'add' => array( $authors ) ) );
		}
		wp_delete_post( $austen, true );
		$this->drag( $books, $rows['Emma'], $rows['Dune'], null );
		$this->drag( $authors, $rows['Dune'], $rows['Emma'], null );

		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $books, array( 'meta' => array( 'cortext_collection_color' => 4 ) ) );
		$this->save_views(
			$books,
			array(
				array(
					'slug'  => 'table',
					'title' => 'Everything',
					'view'  => array(
						'type'    => 'table',
						'fields'  => array( 'field-' . $status, 'field-' . $number ),
						'sort'    => array(
							'field'     => 'field-' . $status,
							'direction' => 'desc',
						),
						'filters' => array(
							array(
								'field'    => 'field-' . $status,
								'operator' => 'contains',
								'value'    => '2024: yes',
							),
						),
					),
				),
				array(
					'slug'  => 'by-status',
					'title' => 'By status',
					'view'  => array(
						'type'    => 'board',
						'groupBy' => array( 'field' => 'field-' . $status ),
					),
				),
			)
		);

		foreach ( array( 'Weekly', 'Meeting' ) as $title ) {
			$this->template( $title, 0 );
		}
		foreach ( array( 'Novel', 'Essay', 'Poem' ) as $title ) {
			$this->template(
				$title,
				$books,
				array(
					'field-' . $status => 'To read: ' . $title,
					'field-' . $author => array( $rows['Dune'] ),
				)
			);
		}
		$templates = new Templates();
		$templates->reorder( array( $this->find_template( 'Essay' ), $this->find_template( 'Novel' ), $this->find_template( 'Poem' ) ) );
		$templates->update( $this->find_template( 'Novel' ), array( 'is_default' => true ) );
		$templates->update( $this->find_template( 'Meeting' ), array( 'is_default' => true ) );
	}

	/**
	 * Everything these files keep, by title, so it compares across IDs.
	 *
	 * @return array<string,mixed>
	 */
	private function picture(): array {
		global $wpdb;
		wp_cache_flush();
		$title = static fn( $id ): string => (int) $id > 0 ? (string) get_post_field( 'post_title', (int) $id, 'raw' ) : '';
		$named = static fn( string $text ): string => (string) preg_replace_callback( '/field-(\d+)/', static fn( array $found ): string => 'field ' . $title( $found[1] ), $text );
		$out   = array(
			'order'     => array(),
			'views'     => array(),
			'colors'    => array(),
			'numbers'   => array(),
			'templates' => array(),
			'uuids'     => array(),
		);
		$ids   = $this->documents();
		foreach ( array( 0, ...$ids ) as $id ) {
			$out['order'][ $title( $id ) ] = array_map( $title, $this->children( $id ) );
			if ( $id > 0 ) {
				$out['uuids'][ $title( $id ) ] = get_post_meta( $id, Identity::META_KEY, true );
			}
			if ( $id <= 0 || ! Document::is_collection( $id ) ) {
				continue;
			}
			$out['order'][ $title( $id ) . ' rows' ] = array_map( $title, $this->rows( $id ) );
			$out['views'][ $title( $id ) ]           = $named( (string) get_post_meta( $id, ViewConfig::META_KEY, true ) );
			$out['colors'][ $title( $id ) ]          = Document::collection_color( $id );
			foreach ( Document::collection_field_ids( $id ) as $field ) {
				if ( UniqueIdField::TYPE !== get_post_meta( $field, 'type', true ) ) {
					continue;
				}
				$out['numbers'][ $title( $id ) ] = array( 'last' => (int) get_post_meta( $field, UniqueIdField::LAST_META, true ) );
				foreach ( $this->rows( $id ) as $row ) {
					$out['numbers'][ $title( $id ) ][ $title( $row ) ] = (int) get_post_meta( $row, 'field-' . $field, true );
				}
				ksort( $out['numbers'][ $title( $id ) ] );
			}
		}
		foreach ( $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type = %s AND post_status <> 'trash' ORDER BY menu_order, ID DESC", Template::POST_TYPE ) ) as $id ) {
			$post   = get_post( (int) $id );
			$values = array();
			foreach ( (array) get_post_meta( $post->ID, Template::META_FIELD_VALUES, true ) as $key => $value ) {
				$values[ $named( $key ) ] = str_contains( $named( $key ), 'Author' ) ? array_map( $title, $value ) : $value;
			}
			$owner = $title( get_post_meta( $post->ID, Template::META_COLLECTION_ID, true ) );
			$out['templates'][ $owner . '/' . $post->post_title ] = array( get_post_meta( $post->ID, Template::META_KIND, true ), $post->post_content, $values, get_post_meta( $post->ID, Template::META_IS_DEFAULT, true ), $post->post_date_gmt );
		}
		foreach ( array( 'order', 'views', 'colors', 'numbers', 'uuids' ) as $part ) {
			ksort( $out[ $part ] );
		}
		// Each collection's keep their order; which collection goes first
		// doesn't matter.
		uksort( $out['templates'], static fn( string $a, string $b ): int => strcmp( (string) strstr( $a, '/', true ), (string) strstr( $b, '/', true ) ) );
		return $out;
	}

	/**
	 * A page's subpages, or the top ones, as the sidebar has them.
	 *
	 * @param int $parent_id Page, or 0.
	 * @return int[]
	 */
	private function children( int $parent_id ): array {
		return array_values(
			array_map(
				static fn( array $post ): int => $post['id'],
				$this->ask(
					'GET',
					'/wp/v2/crtxt_documents',
					array(
						'parent'          => $parent_id,
						'orderby'         => 'menu_order',
						'order'           => 'asc',
						'per_page'        => 100,
						'status'          => array( 'draft', 'private', 'publish' ),
						'context'         => 'edit',
						'cortext_in_tree' => 1,
					)
				)
			)
		);
	}

	/**
	 * A collection's rows in the order they were put by hand.
	 *
	 * @param int $collection_id Collection.
	 * @return int[]
	 */
	private function rows( int $collection_id ): array {
		global $wpdb;
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT object_id FROM {$wpdb->term_relationships} r JOIN {$wpdb->posts} p ON p.ID = r.object_id WHERE term_taxonomy_id = %d AND post_status <> 'trash' ORDER BY term_order, object_id", TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id ) ) ) );
	}

	/**
	 * The titles in an `.order` file.
	 *
	 * @param string $path Path in the folder.
	 * @return string[]
	 */
	private function listed( string $path ): array {
		return array_map( static fn( string $line ): string => substr( $line, 37 ), array_values( array_filter( explode( "\n", $this->read( $path ) ) ) ) );
	}

	/** Takes every document out of Cortext, as in another computer. */
	private function wipe(): void {
		$files = $this->files();
		Folder::stop();
		Folder::paused(
			static function (): void {
				global $wpdb;
				foreach ( $wpdb->get_col( "SELECT ID FROM {$wpdb->posts} WHERE post_type LIKE 'crtxt_%'" ) as $id ) {
					if ( Document::POST_TYPE === get_post_type( (int) $id ) && Document::is_collection( (int) $id ) ) {
						wp_delete_term( TraitTaxonomy::term_id_for_trait( (int) $id ), TraitTaxonomy::TAXONOMY );
					}
					wp_delete_post( (int) $id, true );
				}
			}
		);
		wp_cache_flush();
		$this->assertSame( $files, $this->files() );
	}

	private function rebuild( bool $force = false ): void {
		wp_cache_flush();
		$log = ( new FolderSync() )->rebuild( $force );
		$this->assertIsArray( $log, is_wp_error( $log ) ? $log->get_error_message() : '' );
		$this->assertSame( array(), array_filter( $log, static fn( string $what ): bool => str_starts_with( $what, 'failed' ) ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->assertSame( 0, FolderWork::left() );
		wp_cache_flush();
	}

	private function arrange( int $parent_id, array $ids ): void {
		foreach ( $ids as $index => $id ) {
			$this->ask(
				'POST',
				'/wp/v2/crtxt_documents/' . $id,
				array(
					'parent'     => $parent_id,
					'menu_order' => $index,
				)
			);
		}
		Folder::flush();
	}

	private function drag( int $collection_id, int $row_id, ?int $before_id, ?int $after_id ): void {
		$this->assertIsArray( ( new RowsManualOrder() )->move_row( $collection_id, $row_id, $before_id, $after_id, null ) );
		Folder::flush();
	}

	private function save_views( int $collection_id, array $views ): void {
		$request = new \WP_REST_Request( 'PUT', '/cortext/v1/collections/' . $collection_id . '/views' );
		$request->set_header( 'Content-Type', 'application/json' );
		$request->set_body( (string) wp_json_encode( array( 'view_list' => $views ) ) );
		$this->assertSame( 200, rest_do_request( $request )->get_status() );
		Folder::flush();
	}

	private function template( string $title, int $collection_id, array $values = array() ): int {
		$template = ( new Templates() )->create(
			array(
				'kind'          => $collection_id > 0 ? Templates::KIND_ROW : Templates::KIND_PAGE,
				'collection_id' => $collection_id,
				'title'         => $title,
				'content'       => self::paragraph( 'Start of ' . $title . '.' ),
				'field_values'  => $values,
			)
		);
		$this->assertIsArray( $template );
		$this->date( (int) $template['id'] );
		Folder::flush();
		return (int) $template['id'];
	}

	/**
	 * Gives something a creation date after the ones before it.
	 *
	 * @param int $id Post ID.
	 */
	private function date( int $id ): void {
		$date = gmdate( 'Y-m-d H:i:s', 1767225600 + 60 * ++$this->minutes );
		wp_update_post(
			array(
				'ID'            => $id,
				'post_date'     => $date,
				'post_date_gmt' => $date,
			)
		);
	}

	private function find_template( string $title ): int {
		return $this->find( $title, Template::POST_TYPE );
	}

	private function ask( string $method, string $route, array $params = array() ): array {
		$answer = Abilities::dispatch( $method, $route, $params );
		$this->assertIsArray( $answer, is_wp_error( $answer ) ? $answer->get_error_message() : '' );
		return $answer;
	}

	private function field( int $collection, string $title, string $type = 'text', array $settings = array() ): int {
		$id = (int) $this->ask(
			'POST',
			'/cortext/v1/collections/' . $collection . '/fields',
			array(
				'title' => $title,
				'type'  => $type,
			) + $settings
		)['id'];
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
				'date_gmt'      => gmdate( 'Y-m-d\TH:i:s', 1767225600 + 60 * ++$this->minutes ),
			)
		)['id'];
	}

	private function find( string $title, string $type = Document::POST_TYPE ): int {
		$found = get_posts(
			array(
				'post_type'   => $type,
				'post_status' => 'any',
				'title'       => $title,
				'numberposts' => 2,
				'fields'      => 'ids',
			)
		);
		$this->assertCount( 1, $found, $title );
		return (int) $found[0];
	}

	private function changes( string ...$paths ): void {
		$this->ask( 'POST', '/cortext/v1/folder/changes', array( 'paths' => $paths ) );
		Folder::flush();
	}
}
