<?php
/**
 * Integration tests for `FolderWork`: long work done a bit at a time, cut
 * short anywhere, and gone on with, ends as if it had never been cut.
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
use Cortext\Markdown\FolderWork;
use Cortext\Markdown\FrontMatter;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\CascadeBatch;
use Cortext\PostType\Document;
use Cortext\PostType\Template;
use Cortext\Relations;
use Cortext\Rest\RowsManualOrder;
use Cortext\Sync\Identity;
use Cortext\Templates;
use RuntimeException;

final class Test_Folder_Work extends Folder_Test_Case {

	protected function tearDown(): void {
		remove_filter( 'cortext_cascade_seconds', '__return_zero' );
		parent::tearDown();
	}

	/**
	 * Long work, by what sets it up and what starts it.
	 *
	 * @return array<string,array{0:string}>
	 */
	public static function long_work(): array {
		return array(
			'writing every document'       => array( 'export' ),
			'reading a folder'             => array( 'import' ),
			'both, in a folder with files' => array( 'mixed' ),
			'catching up'                  => array( 'catch_up' ),
			'images changed outside'       => array( 'images' ),
			'renaming a property'          => array( 'rename' ),
			'trashing a collection'        => array( 'trash' ),
			'throwing all away'            => array( 'rebuild' ),
			'a folder from before'         => array( 'upgrade' ),
		);
	}

	/**
	 * Cuts the work at a query, any query, and goes on with it.
	 *
	 * @dataProvider long_work
	 *
	 * @param string $work Which work.
	 */
	public function test_work_cut_short_anywhere_ends_the_same( string $work ): void {
		// Trashing moves one document at a time.
		add_filter( 'cortext_cascade_seconds', '__return_zero' );
		$this->{"set_up_$work"}();
		$queries = 0;
		$count   = static function ( $sql ) use ( &$queries ) {
			++$queries;
			return $sql;
		};
		add_filter( 'query', $count );
		$this->begin( $work );
		$this->go_on();
		remove_filter( 'query', $count );
		if ( in_array( $work, array( 'catch_up', 'images' ), true ) ) {
			// The links to a file moved outside wait for the next launch.
			( new FolderSync() )->sync();
		}
		$expected = $this->snapshot();
		$this->assertNotSame( array(), $expected['files'] );
		if ( 'images' === $work ) {
			$this->assertStringContainsString( "\ncover: banner.png\n", $expected['files']['Projects.md'] );
			$this->assertArrayNotHasKey( 'attachments/flag.png', $expected['files'] );
			$this->assertStringContainsString( 'wp:image', get_post( $this->id( 'Late' ) )->post_content );
			$this->assertStringContainsString( 'wp:audio', get_post( $this->id( 'Late' ) )->post_content );
			$this->assertStringContainsString( '[plan.pdf](../attachments/plan.pdf)', $expected['files']['Books/Emma.md'] );
			$this->assertStringContainsString( '(../All%20maps.zip)', $expected['files']['Books/Emma.md'] );
			$this->assertCount( 6, $expected['images'] );
		}
		if ( 'rename' === $work ) {
			$this->assertStringContainsString( "\nPublished in: 1900\n", $expected['files']['Books/Emma.md'] );
			$this->assertStringNotContainsString( 'Year', $expected['files']['Books/Emma.md'] );
		}
		if ( 'import' === $work ) {
			$this->assertSame( array( 'Authors: Born, Books', 'Books: Year, Author, ID' ), $expected['properties'] );
			$this->assertSame( array( 'Persuasion', 'Emma' ), array_map( static fn( int $id ): string => get_post( $id )->post_title, Relations::relation_values( $this->id( 'Austen' ), Document::collection_field_ids( $this->id( 'Authors' ) )[1] ) ) );
		}

		// `CORTEXT_FOLDER_CUTS=0` cuts at every query. `CORTEXT_FOLDER_PART=1/4`
		// does a fourth of them, to run the parts side by side.
		$cuts                 = false === getenv( 'CORTEXT_FOLDER_CUTS' ) ? 12 : (int) getenv( 'CORTEXT_FOLDER_CUTS' );
		$cuts                 = 0 === $cuts ? $queries : $cuts;
		list( $part, $parts ) = array_map( 'intval', explode( '/', getenv( 'CORTEXT_FOLDER_PART' ) ? getenv( 'CORTEXT_FOLDER_PART' ) : '1/1' ) );
		for ( $cut = $part - 1; $cut < $cuts; $cut += $parts ) {
			$this->tearDown();
			$this->setUp();
			add_filter( 'cortext_cascade_seconds', '__return_zero' );
			$this->{"set_up_$work"}();
			$begun = false;
			$at    = 1 + (int) floor( ( $cut + 0.5 ) * $queries / $cuts );
			$this->cut_at_query(
				$at,
				function () use ( $work, &$begun ): void {
					$this->begin( $work );
					$begun = true;
					$this->go_on();
				}
			);
			// Cut before anything was noted: whoever asked asks again.
			$field = 'rename' === $work ? get_post( Document::collection_field_ids( $this->id( 'Books' ) )[0] )->post_title : '';
			if ( 'Year' === $field || ( 'rename' !== $work && ! $begun ) ) {
				$this->begin( $work );
			}
			$this->go_on();
			// And the next launch finds nothing to do.
			( new FolderSync() )->sync();
			$this->assertSame( $expected, $this->snapshot(), "Cut at query $at of $queries." );
		}
	}

	public function test_each_request_does_some_and_says_how_much_is_left(): void {
		for ( $i = 1; $i <= 8; $i++ ) {
			$this->page( "Page $i", 'Body.' );
		}
		Folder::choose( $this->root, 1 );
		( new FolderSync() )->start( true, 0.0 );
		$requests = 1;
		$left     = FolderWork::left();
		$this->assertGreaterThan( 0, $left );
		while ( FolderWork::left() > 0 && $requests < 100 ) {
			FolderWork::run( new FolderSync(), 0.0 );
			++$requests;
		}

		$this->assertGreaterThan( 8, $requests );
		$this->assertCount( 8, Folder::files() );
		$this->assertSame( array(), Folder::pending() );
		$this->assertFalse( get_option( FolderWork::OPTION ) );
	}

	public function test_an_edit_during_the_work_wins_no_race(): void {
		$ids = array();
		for ( $i = 1; $i <= 6; $i++ ) {
			$ids[] = $this->page( "Page $i", 'Body.' );
		}
		$this->start();
		foreach ( range( 1, 6 ) as $i ) {
			file_put_contents( $this->root . "/Page $i.md", "\nOutside $i.\n", FILE_APPEND );
		}

		// Stops with every document half read.
		FolderWork::begin( 'scan' );
		for ( $n = 0; $n < 100; $n++ ) {
			FolderWork::run( new FolderSync(), 0.0 );
			if ( str_starts_with( (string) get_post_meta( $ids[5], FolderSync::IMPORTING, true ), 'read:' ) ) {
				break;
			}
		}
		$this->assertLessThan( 100, $n );
		$this->after_a_cut();
		// Someone edits one document, another file changes again, and another goes.
		$this->edit( $ids[0], 'In Cortext.' );
		file_put_contents( $this->root . '/Page 2.md', "\nOutside again.\n", FILE_APPEND );
		unlink( $this->root . '/Page 3.md' );
		$this->go_on();
		$this->sync();

		$this->assertStringContainsString( 'In Cortext.', get_post( $ids[0] )->post_content );
		$this->assertStringContainsString( 'Outside 1.', $this->read( 'Page 1.md' ) );
		$this->assertSame( array( $ids[0] ), array_column( ( new FolderSync() )->conflicts(), 'id' ) );
		$this->assertStringContainsString( 'Outside again.', get_post( $ids[1] )->post_content );
		$this->assertSame( 'trash', get_post_status( $ids[2] ) );
		$this->assertStringContainsString( 'Outside 6.', get_post( $ids[5] )->post_content );
	}

	public function test_an_edit_while_the_first_files_are_written_reaches_its_file(): void {
		$ids = array();
		for ( $i = 1; $i <= 6; $i++ ) {
			$ids[] = $this->page( "Page $i", 'Body.' );
		}
		Folder::choose( $this->root, 1 );
		( new FolderSync() )->start( true, 0.0 );
		$this->assertTrue( FolderWork::is_starting() );
		$this->edit( $ids[5], 'Edited early.' );
		while ( ! Folder::files() ) {
			FolderWork::run( new FolderSync(), 0.0 );
		}
		$this->edit( $ids[0], 'Edited late.' );
		$this->go_on();

		$this->assertStringContainsString( 'Edited early.', $this->read( 'Page 6.md' ) );
		$this->assertStringContainsString( 'Edited late.', $this->read( 'Page 1.md' ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_a_document_that_stops_cortext_does_not_stop_the_rest(): void {
		$bad  = $this->page( 'Bad', 'Too big.' );
		$good = $this->page( 'Good', 'Fine.' );
		Folder::choose( $this->root, 1 );
		$crash = static function ( $value, $id, $key ) use ( $bad ) {
			if ( $bad === $id && FolderSync::DB_HASH === $key ) {
				throw new RuntimeException( 'cut short' );
			}
			return $value;
		};
		add_filter( 'update_post_metadata', $crash, 10, 3 );
		for ( $deaths = 0; $deaths < 10; $deaths++ ) {
			try {
				0 === $deaths ? ( new FolderSync() )->start( true ) : FolderWork::run( new FolderSync() );
				break;
			} catch ( RuntimeException $e ) {
				$this->after_a_cut();
			}
		}
		remove_filter( 'update_post_metadata', $crash, 10 );

		$this->assertSame( 2, $deaths );
		$this->assertStringContainsString( 'Fine.', $this->read( 'Good.md' ) );
		$this->assertSame( array( $bad ), Folder::pending(), 'It waits for the next sync.' );
		$this->assertSame( 0, FolderWork::left() );
		$this->sync();
		$this->assertSame( array(), Folder::pending() );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->assertGreaterThan( 0, $good );
	}

	/** Being cut once says nothing about the next time. */
	public function test_an_item_cut_once_starts_afresh_when_the_work_is_done(): void {
		$id = $this->page( 'Trip', 'One.' );
		$this->start();
		Folder::mark( array( $id ) );
		update_option( 'cortext_markdown_folder_now', 'write:' . $id, false );
		do {
			FolderWork::run( new FolderSync(), 0.0 );
		} while ( FolderWork::left() > 0 );
		$this->assertFalse( get_option( FolderWork::OPTION ) );
	}

	public function test_deleting_a_property_takes_it_out_of_the_files(): void {
		$this->set_up_rename();
		$this->append( 'Books/Emma.md', 'Year: this is text.' );
		$this->ingest( 'Books/Emma.md' );
		$field = (int) Document::collection_field_ids( $this->id( 'Books' ) )[0];
		Abilities::dispatch( 'DELETE', '/wp/v2/crtxt_fields/' . $field, array( 'force' => true ) );
		Folder::flush();

		$this->assertStringNotContainsString( 'Year: 1900', $this->read( 'Books/Emma.md' ) );
		$this->assertStringContainsString( 'Year: this is text.', $this->read( 'Books/Emma.md' ) );
		$this->assertStringNotContainsString( 'Year', $this->read( 'Books/Dune.md' ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_changes_made_with_the_experiment_off_reach_their_files_later(): void {
		$id   = $this->page( 'Plan', 'Body.' );
		$gone = $this->page( 'Gone', 'Body.' );
		$this->start();

		update_option( 'cortext_experiments', array() );
		$this->edit( $id, 'Edited while off.' );
		wp_trash_post( $gone );
		Folder::flush();
		$this->assertStringNotContainsString( 'Edited while off.', $this->read( 'Plan.md' ) );
		update_option( 'cortext_experiments', array( Folder::EXPERIMENT => true ) );
		$this->sync();

		$this->assertStringContainsString( 'Edited while off.', $this->read( 'Plan.md' ) );
		$this->assertSame( 'trash', get_post_status( $gone ) );
		$this->assertSame( array( 'Plan.md' ), Folder::files() );
	}

	public function test_choosing_a_folder_again_is_no_conflict_with_what_was_written_by_hand(): void {
		$this->set_up_import();
		$this->start();
		$files = array_combine( Folder::files(), array_map( array( $this, 'read' ), Folder::files() ) );

		Folder::stop();
		$this->start();

		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->assertSame( $files, array_combine( array_keys( $files ), array_map( array( $this, 'read' ), array_keys( $files ) ) ) );
		$this->assertSame( array(), Folder::pending() );
	}

	public function test_an_edit_during_a_rebuild_stays_with_its_collection(): void {
		$this->set_up_rebuild();
		$emma  = $this->id( 'Emma' );
		$books = $this->id( 'Books' );
		FolderWork::begin( 'empty' );
		$this->assertTrue( FolderWork::is_starting(), 'Files wait.' );
		$this->edit( $emma, 'In Cortext.' );
		$this->go_on();
		$this->sync();

		$this->assertSame( $emma, $this->id( 'Emma' ) );
		$this->assertSame( array( $books ), ( new Documents() )->membership_ids( $emma ) );
		$this->assertStringContainsString( 'In Cortext.', $this->read( 'Books/Emma.md' ) );
		$this->assertStringContainsString( 'Year: 1815', $this->read( 'Books/Emma.md' ) );
		$this->assertStringContainsString( 'Sand.', get_post( $this->id( 'Dune' ) )->post_content );
	}

	public function test_trashing_and_restoring_a_large_collection_takes_several_requests(): void {
		$this->set_up_export();
		$books = $this->id( 'Books' );
		$rows  = array( $this->id( 'Emma' ), $this->id( 'Dune' ), $this->id( 'Ulysses' ) );
		add_filter( 'cortext_cascade_seconds', '__return_zero' );

		list( $requests, $trashed ) = $this->ask_until_done( 'DELETE', '/wp/v2/crtxt_documents/' . $books, 'private' );
		$this->assertSame( 3, $requests );
		$this->assertSame( array( 'trash', 'trash', 'trash', 'trash' ), array_map( 'get_post_status', array( $books, ...$rows ) ) );
		$this->assertEqualsCanonicalizing( $rows, $trashed['cascade_deleted'] );

		list( $requests, $restored ) = $this->ask_until_done( 'POST', '/cortext/v1/documents/' . $books . '/restore', 'trash' );
		$this->assertSame( 3, $requests );
		$this->assertSame( array( 'private', 'private', 'private', 'private' ), array_map( 'get_post_status', array( $books, ...$rows ) ) );
		$this->assertContains( $books, $restored['restored'] );

		$this->ask_until_done( 'DELETE', '/wp/v2/crtxt_documents/' . $books, 'private' );
		list( $requests ) = $this->ask_until_done( 'POST', '/cortext/v1/documents/' . $books . '/permanent-delete', 'trash' );
		$this->assertSame( 3, $requests );
		$this->assertSame( array( null, null, null, null ), array_map( 'get_post', array( $books, ...$rows ) ) );
	}

	public function test_a_page_with_a_collection_inside_is_trashed_from_the_inside_out(): void {
		$this->set_up_export();
		$books = $this->id( 'Books' );
		$emma  = $this->id( 'Emma' );
		$page  = $this->page( 'Library', 'All.' );
		wp_update_post(
			array(
				'ID'          => $books,
				'post_parent' => $page,
			)
		);
		add_filter( 'cortext_cascade_seconds', '__return_zero' );

		Abilities::dispatch( 'DELETE', '/wp/v2/crtxt_documents/' . $page );
		$this->assertSame( array( 'private', 'private' ), array( get_post_status( $page ), get_post_status( $books ) ) );
		$this->ask_until_done( 'DELETE', '/wp/v2/crtxt_documents/' . $page, 'private' );
		$this->assertSame( array( 'trash', 'trash' ), array( get_post_status( $books ), get_post_status( $emma ) ) );

		$this->ask_until_done( 'POST', '/cortext/v1/documents/' . $page . '/restore', 'trash' );
		$this->assertSame( array( 'private', 'private' ), array( get_post_status( $books ), get_post_status( $emma ) ) );
	}

	public function test_the_first_write_writes_each_file_once(): void {
		for ( $i = 1; $i <= 6; $i++ ) {
			delete_post_meta( $this->page( 'Page ' . $i, 'Text.' ), Identity::META_KEY );
		}
		$written = 0;
		$count   = static function ( $check, $id, $key ) use ( &$written ) {
			$written += FolderSync::DB_HASH === $key ? 1 : 0;
			return $check;
		};
		add_filter( 'update_post_metadata', $count, 10, 3 );
		$this->start();
		remove_filter( 'update_post_metadata', $count, 10 );
		$this->assertSame( 6, $written );
		$this->assertSame( 0, FolderWork::left() );
	}

	public function test_emptying_does_not_look_at_every_document_each_time(): void {
		for ( $i = 1; $i <= 30; $i++ ) {
			$this->page( 'Page ' . $i, 'Text.' );
		}
		$this->start();
		FolderWork::begin( 'empty' );
		// The first request makes the list.
		FolderWork::run( new FolderSync(), 0.0 );
		global $wpdb;
		$before = $wpdb->num_queries;
		$left   = count( $this->documents() );
		wp_cache_flush();
		FolderWork::run( new FolderSync(), 0.0 );
		$this->assertLessThan( $left, count( $this->documents() ) );
		$this->assertGreaterThan( 20, count( $this->documents() ), 'It still goes a bit at a time.' );
		$this->assertLessThan( 60, $wpdb->num_queries - $before );
	}

	/**
	 * Sends a request until it's done. The document stays as it was until then.
	 *
	 * @param string $method Method.
	 * @param string $route  Route.
	 * @param string $status The document's status until it's done.
	 * @return array{0:int,1:mixed} How many requests, and the last answer.
	 */
	private function ask_until_done( string $method, string $route, string $status ): array {
		preg_match( '#documents/(\d+)#', $route, $id );
		for ( $n = 1; $n < 50; $n++ ) {
			$answer = Abilities::dispatch( $method, $route );
			if ( ! is_wp_error( $answer ) ) {
				return array( $n, $answer );
			}
			$this->assertSame( CascadeBatch::CODE, $answer->get_error_code() );
			$this->assertSame( $status, get_post_status( (int) $id[1] ) );
		}
		$this->fail( 'It never ends.' );
	}

	private function begin( string $work ): void {
		if ( 'rename' === $work ) {
			$field = (int) Document::collection_field_ids( $this->id( 'Books' ) )[0];
			Abilities::dispatch( 'POST', '/wp/v2/crtxt_fields/' . $field, array( 'title' => 'Published in' ) );
			return;
		}
		if ( 'images' === $work ) {
			FolderWork::look_at_files();
			return;
		}
		if ( in_array( $work, array( 'catch_up', 'trash', 'upgrade' ), true ) ) {
			FolderWork::begin( 'scan' );
			return;
		}
		if ( 'rebuild' === $work ) {
			FolderWork::begin( 'empty' );
			return;
		}
		Folder::choose( $this->root, 1 );
		( new Folder() )->watch();
		FolderWork::begin( 'reset' );
	}

	/** Small requests until nothing is left. */
	private function go_on(): void {
		$n = 0;
		do {
			FolderWork::run( new FolderSync(), 0.01 );
		} while ( FolderWork::left() > 0 && ++$n < 500 );
		$this->assertSame( 0, FolderWork::left() );
	}

	private function cut_at_query( int $at, callable $callback ): void {
		$cut = static function ( $sql ) use ( &$at ) {
			if ( 0 === --$at ) {
				throw new RuntimeException( 'cut short' );
			}
			return $sql;
		};
		add_filter( 'query', $cut );
		try {
			$callback();
		} catch ( RuntimeException $e ) {
			$this->assertSame( 'cut short', $e->getMessage() );
		} finally {
			remove_filter( 'query', $cut );
		}
		$this->after_a_cut();
	}

	/** What's in memory goes with the process. */
	private function after_a_cut(): void {
		( new \ReflectionProperty( Folder::class, 'queue' ) )->setValue( null, array() );
		( new \ReflectionProperty( Folder::class, 'own' ) )->setValue( null, array() );
		wp_cache_flush();
		wp_set_current_user( 1 );
	}

	private function set_up_export(): void {
		$projects = $this->page( 'Projects', 'All of them.' );
		$rocket   = $this->page( 'Rocket', 'Fast.', $projects );
		$this->page( 'Links', 'See <a class="cortext-mention" data-crtxt-mention="' . $rocket . '" href="#">Rocket</a>.' );
		$this->page( 'Links', 'The same name.' );
		$tram = $this->image( 'tram.png' );
		$flag = $this->image( 'flag.png', 20, 10 );
		$this->with_image( $rocket, $tram );
		$this->with_image( $projects, $tram );
		set_post_thumbnail( $projects, $flag );
		$books = $this->collection( 'Books' );
		$year  = Abilities::dispatch(
			'POST',
			'/cortext/v1/collections/' . $books . '/fields',
			array(
				'title' => 'Year',
				'type'  => 'number',
			)
		);
		( new Document() )->register_field_meta();
		foreach ( array( 'Emma', 'Dune', 'Ulysses' ) as $i => $title ) {
			Abilities::dispatch(
				'POST',
				'/wp/v2/crtxt_documents',
				array(
					'title'         => $title,
					'status'        => 'private',
					'cortext_trait' => $books,
					'content'       => self::paragraph( 'About ' . $title ),
					'meta'          => array( 'field-' . $year['id'] => 1900 + $i ),
				)
			);
		}

		Abilities::dispatch(
			'POST',
			'/cortext/v1/collections/' . $books . '/fields',
			array(
				'title' => 'ID',
				'type'  => 'unique_id',
			)
		);
		( new Document() )->register_field_meta();
		update_post_meta( $books, 'cortext_collection_color', 3 );
		// One a minute, so nothing else says their order.
		foreach ( array_reverse( $this->every_document() ) as $i => $id ) {
			$date = gmdate( 'Y-m-d H:i:s', 1767225600 + 60 * $i );
			wp_update_post(
				array(
					'ID'            => $id,
					'post_date'     => $date,
					'post_date_gmt' => $date,
				)
			);
		}
		( new RowsManualOrder() )->move_row( $books, $this->id( 'Ulysses' ), $this->id( 'Emma' ), null, null );
		wp_update_post(
			array(
				'ID'         => $projects,
				'menu_order' => 9,
			)
		);
		foreach ( array( 'Classic', 'Novel', 'Weekly' ) as $i => $title ) {
			$template = ( new Templates() )->create(
				array(
					'kind'          => 'Weekly' === $title ? Templates::KIND_PAGE : Templates::KIND_ROW,
					'collection_id' => 'Weekly' === $title ? 0 : $books,
					'title'         => $title,
					'content'       => self::paragraph( 'Start of ' . $title ),
					'field_values'  => 'Weekly' === $title ? array() : array( 'field-' . $year['id'] => 1800 ),
					'is_default'    => 'Novel' === $title,
				)
			);
			$date     = gmdate( 'Y-m-d H:i:s', 1767225600 + 60 * $i );
			wp_update_post(
				array(
					'ID'            => $template['id'],
					'post_date'     => $date,
					'post_date_gmt' => $date,
				)
			);
		}
		( new Templates() )->reorder( array( $this->id( 'Classic', Template::POST_TYPE ), $this->id( 'Novel', Template::POST_TYPE ) ) );
	}

	/**
	 * Documents, the last one first.
	 *
	 * @return int[]
	 */
	private function every_document(): array {
		$ids = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
				'fields'      => 'ids',
			)
		);
		rsort( $ids );
		return $ids;
	}

	/**
	 * Adds an image to a document's text.
	 *
	 * @param int $id    Document ID.
	 * @param int $image Image ID.
	 */
	private function with_image( int $id, int $image ): void {
		$markup = '<!-- wp:image {"id":' . $image . ',"sizeSlug":"full","linkDestination":"none"} --><figure class="wp-block-image size-full"><img src="' . wp_get_attachment_url( $image ) . '" alt="Tram" class="wp-image-' . $image . '"/></figure><!-- /wp:image -->';
		wp_update_post(
			array(
				'ID'           => $id,
				'post_content' => wp_slash( get_post( $id )->post_content . $markup ),
			)
		);
	}

	private function set_up_import(): void {
		$files = array(
			'Projects.md'                 => "All of them.\n",
			'Projects/Rocket.md'          => "Fast. See [Emma](../Books/Emma.md).\n\n![Tram](../attachments/tram.png)\n\n![Desk](desk.png)\n",
			'Loose/Deep/Idea.md'          => "An idea.\n",
			'Old.md'                      => "---\narchived: true\n---\n\nNo longer.\n",
			'Old/Kept.md'                 => "---\narchived: true\npublished: true\n---\n\nStill here.\n",
			'Authors.md'                  => "---\ncolor: 1\nproperties:\n  - {\"name\":\"Born\",\"type\":\"number\"}\n  - {\"name\":\"Books\",\"type\":\"relation\",\"collection\":\"Books\",\"reverse\":\"Author\"}\n---\n",
			'Authors/Austen.md'           => "---\ntraits: [Authors]\nBorn: 1775\nBooks:\n  - Persuasion\n  - Emma\n---\n\nEnglish.\n",
			'Authors/Herbert.md'          => "---\ntraits: [Authors]\nBorn: 1920\n---\n",
			'Books.md'                    => "---\nproperties:\n  - {\"name\":\"Year\",\"type\":\"number\"}\n  - {\"name\":\"Author\",\"type\":\"relation\",\"collection\":\"Authors\",\"reverse\":\"Books\",\"multiple\":false}\n  - {\"name\":\"ID\",\"type\":\"unique_id\"}\ncolor: 5\nviews:\n  - {\"slug\":\"table\",\"title\":\"All\",\"view\":{\"type\":\"table\"}}\n---\n",
			'.order'                      => self::uuid( 4 ) . " Books\n" . self::uuid( 5 ) . " Projects\n",
			'.templates/Daily.md'         => "What to do.\n\n![Tram](../attachments/tram.png)\n",
			'attachments/tram.png'        => self::png( 40, 30 ),
			'Projects/desk.png'           => self::png( 20, 10 ),
			'Books/.order'                => self::uuid( 3 ) . " Dune\n" . self::uuid( 1 ) . " Emma\n" . self::uuid( 2 ) . " Persuasion\n",
			'Books/.templates/Classic.md' => "---\ndefault: true\nYear: 1800\nAuthor: Austen\n---\n\nOld.\n",
			'Books/.templates/Novel.md'   => "---\nYear: 2000\n---\n\nLong.\n",
			'Books/Emma.md'               => "---\ntraits: [Books]\nYear: 1815\n---\n\nHandsome, clever, and rich.\n\n![Tram](../attachments/tram.png \"Line 28\")\n",
			'Books/Persuasion.md'         => "---\ntraits: [Books]\nYear: 1817\n---\n",
			'Books/Dune.md'               => "---\ntraits: [Books]\nAuthor: Herbert\n---\n\nSand.\n",
		);
		$ids   = array(
			'Books/Emma.md'       => 1,
			'Books/Persuasion.md' => 2,
			'Books/Dune.md'       => 3,
			'Books.md'            => 4,
			'Projects.md'         => 5,
		);
		foreach ( $ids as $path => $n ) {
			$files[ $path ] = str_starts_with( $files[ $path ], '---' ) ? "---\nid: " . self::uuid( $n ) . substr( $files[ $path ], 3 ) : "---\nid: " . self::uuid( $n ) . "\n---\n\n" . $files[ $path ];
		}
		foreach ( $files as $path => $contents ) {
			wp_mkdir_p( dirname( $this->root . '/' . $path ) );
			file_put_contents( $this->root . '/' . $path, $contents );
		}
	}

	private function set_up_mixed(): void {
		$this->set_up_export();
		wp_mkdir_p( $this->root . '/Projects' );
		file_put_contents( $this->root . '/Projects/New.md', "From elsewhere.\n" );
		file_put_contents( $this->root . '/Alone.md', "From elsewhere too.\n" );
	}

	private function set_up_catch_up(): void {
		$this->set_up_export();
		$this->start();
		$this->append( 'Books/Emma.md', 'Edited outside.' );
		rename( $this->root . '/Books/Dune.md', $this->root . '/Books/Dune Messiah.md' );
		rename( $this->root . '/Projects/Rocket.md', $this->root . '/Shuttle.md' );
		unlink( $this->root . '/Projects.md' );
		file_put_contents( $this->root . '/New.md', "A new one.\n" );
		unlink( $this->root . '/Books/Ulysses.md' );
		unlink( $this->root . '/attachments/flag.png' );
		rename( $this->root . '/attachments/tram.png', $this->root . '/tram.png' );
		$this->reverse( '.order' );
		unlink( $this->root . '/Books/.templates/Classic.md' );
		$this->put( 'Books/.templates/Novel.md', str_replace( 'Start of', 'Beginning of', $this->read( 'Books/.templates/Novel.md' ) ) );
	}

	private function set_up_images(): void {
		$this->set_up_export();
		$this->start();
		$field = $this->files_field( $this->id( 'Books' ) );
		foreach ( array( 'plan.pdf', 'maps.zip' ) as $name ) {
			add_post_meta( $this->id( 'Emma' ), 'field-' . $field, $this->upload( $name ) );
		}
		Folder::queue( $this->id( 'Emma' ) );
		Folder::flush();
		file_put_contents( $this->root . '/Late.md', "![[Pasted image 1.png]]\n\n![[fado.mp3]]\n" );
		$this->sync();
		$this->bring( 'fado.mp3' );
		$this->bring( 'attachments/plan.pdf', 'plan.pdf', '% second' );
		rename( $this->root . '/attachments/maps.zip', $this->root . '/All maps.zip' );
		$this->put( 'attachments/tram.png', self::png( 1200, 900, 0xFF0000 ) );
		rename( $this->root . '/attachments/flag.png', $this->root . '/banner.png' );
		$this->put( 'Pasted image 1.png', self::png( 40, 30, 0x00FF00 ) );
	}

	private function set_up_upgrade(): void {
		$this->set_up_export();
		$this->start();
		$this->age();
		$this->append( 'Books/Emma.md', 'Edited outside.' );
	}

	private static function uuid( int $n ): string {
		return sprintf( '%08d-1111-4111-8111-111111111111', $n );
	}

	private function set_up_trash(): void {
		$this->set_up_export();
		$this->start();
		unlink( $this->root . '/Books.md' );
	}

	private function set_up_rebuild(): void {
		$this->set_up_import();
		$this->start();
	}

	private function set_up_rename(): void {
		$this->set_up_export();
		$this->start();
	}

	private function id( string $title, string $type = Document::POST_TYPE ): int {
		return (int) get_posts(
			array(
				'post_type'   => $type,
				'post_status' => 'any',
				'title'       => $title,
				'fields'      => 'ids',
				'numberposts' => 1,
			)
		)[0];
	}

	/**
	 * Every document and file, without what changes from one run to the
	 * next: IDs and dates.
	 *
	 * @return array{documents:string[],files:array<string,string>,images:string[],conflicts:string[],properties:string[]}
	 */
	private function snapshot(): array {
		wp_cache_flush();
		$name       = static fn( $id ): string => (int) $id > 0 ? get_post( (int) $id )->post_title : '';
		$documents  = array();
		$properties = array();
		foreach ( get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => array( 'any', 'trash' ),
				'numberposts' => -1,
			)
		) as $post ) {
			$values = array();
			foreach ( ( new Documents() )->membership_ids( $post->ID ) as $collection ) {
				foreach ( Document::collection_field_ids( $collection ) as $field ) {
					$stored = match ( get_post_meta( $field, 'type', true ) ) {
						'relation' => array_map( $name, Relations::relation_values( $post->ID, $field ) ),
						'files'    => array_map( $name, get_post_meta( $post->ID, 'field-' . $field, false ) ),
						default    => get_post_meta( $post->ID, 'field-' . $field, false ),
					};
					$values[ $name( $field ) ] = $stored;
				}
			}
			$documents[] = wp_json_encode(
				array(
					$post->post_title,
					$post->post_status,
					get_post_meta( $post->ID, ArchiveCascade::STATUS_META, true ),
					$name( (int) get_post_meta( $post->ID, ArchiveCascade::PARENT_MARKER_META, true ) ),
					$name( $post->post_parent ),
					array_map( $name, ( new Documents() )->membership_ids( $post->ID ) ),
					$values,
					preg_replace( array( '/data-crtxt-mention="\d+"/', '/href="[^"]*"/', '/"collectionId":\d+/', '/"id":\d+/', '/wp-image-\d+/' ), '', $post->post_content ),
					$name( (int) get_post_thumbnail_id( $post ) ),
				)
			);
			if ( Document::is_collection( $post->ID ) ) {
				$properties[] = $post->post_title . ': ' . implode( ', ', array_map( $name, Document::collection_field_ids( $post->ID ) ) );
			}
		}
		$templates = array();
		foreach ( get_posts(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => array( 'any', 'trash' ),
				'numberposts' => -1,
			)
		) as $post ) {
			$templates[] = wp_json_encode( array( $post->post_title, $post->post_status, preg_replace( array( '/"id":\d+/', '/wp-image-\d+/' ), '', $post->post_content ), array_map( static fn( $value ) => is_array( $value ) ? array_map( $name, $value ) : $value, array_values( (array) get_post_meta( $post->ID, Template::META_FIELD_VALUES, true ) ) ), get_post_meta( $post->ID, Template::META_IS_DEFAULT, true ), $name( get_post_meta( $post->ID, Template::META_COLLECTION_ID, true ) ) ) );
		}
		sort( $templates );
		$files = array();
		foreach ( array_keys( $this->files() ) as $path ) {
			if ( ! str_ends_with( $path, '.md' ) && ! str_ends_with( $path, '.order' ) ) {
				$this->assertStringEndsNotWith( '.tmp', $path );
				if ( preg_match( '/\.(png|pdf|zip|mp3)$/', $path ) ) {
					$files[ $path ] = sha1( $this->read( $path ) );
				}
				continue;
			}
			if ( str_ends_with( $path, '.order' ) || str_starts_with( $path, '.trash/' ) || str_contains( $path, '.templates/' ) ) {
				$files[ $path ] = preg_replace( array( '/^created:.*$/m', '/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/' ), '', $this->read( $path ) );
				continue;
			}
			$files[ $path ] = preg_replace( array( '/^created:.*$/m', '/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/' ), '', $this->read( $path ) );
			$this->assertNotSame( '', FrontMatter::split( $this->read( $path ) )[0]['id'] ?? '', $path );
		}
		$images = array();
		foreach ( get_posts(
			array(
				'post_type'   => 'attachment',
				'post_status' => 'any',
				'numberposts' => -1,
			)
		) as $image ) {
			$images[] = $image->post_title . ' ' . basename( (string) get_attached_file( $image->ID ) ) . ' ' . preg_replace( '/"time":\d+/', '"time":0', (string) wp_json_encode( get_post_meta( $image->ID, '_cortext_folder_file_state', true ) ) );
		}
		sort( $images );
		sort( $documents );
		sort( $properties );
		return array(
			'documents'  => $documents,
			'templates'  => $templates,
			'files'      => $files,
			'images'     => $images,
			'conflicts'  => array_column( ( new FolderSync() )->conflicts(), 'path' ),
			'properties' => $properties,
		);
	}
}
