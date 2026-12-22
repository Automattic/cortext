<?php
/**
 * Integration tests for `FolderSync`: what protects people's files and
 * documents when a file is deleted or renamed, when both sides write, when
 * a sync is cut short, and when the folder isn't there.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Abilities\Abilities;
use Cortext\Documents;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderPaths;
use Cortext\Markdown\FolderSync;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Rest\FolderController;
use Cortext\Sync\Identity;
use PHPUnit\Framework\TestCase;
use RuntimeException;
use WP_REST_Request;

final class Test_Folder_Sync extends TestCase {

	private string $root;

	protected function setUp(): void {
		parent::setUp();
		wp_set_current_user( 1 );
		$this->root = sys_get_temp_dir() . '/cortext-folder-' . wp_generate_password( 8, false );
		mkdir( $this->root );
		update_option( 'cortext_experiments', array( Folder::EXPERIMENT => true ) );
	}

	protected function tearDown(): void {
		Folder::paused(
			static function (): void {
				foreach ( array( Document::POST_TYPE, Field::POST_TYPE ) as $type ) {
					foreach ( get_posts(
						array(
							'post_type'   => $type,
							'post_status' => array( 'any', 'trash', 'auto-draft' ),
							'numberposts' => -1,
							'fields'      => 'ids',
						)
					) as $id ) {
						wp_delete_post( $id, true );
					}
				}
			}
		);
		Folder::stop();
		delete_option( 'cortext_experiments' );
		foreach ( array( $this->root, $this->root . '-away' ) as $dir ) {
			$this->remove( $dir );
		}
		parent::tearDown();
	}

	public function test_a_deleted_file_sends_its_document_to_the_trash_not_away(): void {
		$id = $this->page( 'Plan', 'Keep me.' );
		$this->start();

		unlink( $this->root . '/Plan.md' );
		$this->ingest( 'Plan.md' );

		$this->assertSame( 'trash', get_post_status( $id ) );
		$this->assertStringContainsString( 'Keep me.', get_post( $id )->post_content );
	}

	public function test_a_deleted_file_comes_back_when_its_document_changed_since(): void {
		$id = $this->page( 'Plan', 'First.' );
		$this->start();

		unlink( $this->root . '/Plan.md' );
		Folder::paused( fn() => $this->edit( $id, 'Written in Cortext.' ) );
		$this->ingest( 'Plan.md' );

		$this->assertSame( 'private', get_post_status( $id ) );
		$this->assertStringContainsString( 'Written in Cortext.', $this->read( 'Plan.md' ) );
	}

	public function test_a_renamed_file_keeps_its_document(): void {
		$id = $this->page( 'Plan', 'Body.' );
		$this->start();

		$trashed = did_action( 'trashed_post' );

		rename( $this->root . '/Plan.md', $this->root . '/Roadmap.md' );
		$this->ingest( 'Plan.md', 'Roadmap.md' );

		$this->assertSame( $trashed, did_action( 'trashed_post' ), 'It must not go through the trash.' );
		$this->assertSame( array( $id ), $this->documents() );
		$this->assertSame( 'private', get_post_status( $id ) );
		$this->assertSame( 'Roadmap', get_post( $id )->post_title );
		$this->assertSame( array( 'Roadmap.md' ), Folder::files() );
	}

	public function test_a_rename_seen_in_two_goes_keeps_its_document(): void {
		$id = $this->page( 'Plan', 'Body.' );
		$this->start();

		rename( $this->root . '/Plan.md', $this->root . '/Roadmap.md' );
		$this->ingest( 'Plan.md' );
		$this->ingest( 'Roadmap.md' );

		$this->assertSame( array( $id ), $this->documents() );
		$this->assertSame( 'private', get_post_status( $id ) );
		$this->assertSame( 'Roadmap.md', ( new FolderPaths() )->stored( $id ) );

		// The next edit writes the same file, not a copy next to it.
		$this->edit( $id, 'Edited.' );
		$this->assertSame( array( 'Roadmap.md' ), Folder::files() );
	}

	public function test_a_renamed_folder_keeps_its_documents(): void {
		$parent = $this->page( 'Projects', 'All of them.' );
		$child  = $this->page( 'Rocket', 'Fast.', $parent );
		$this->start();

		rename( $this->root . '/Projects', $this->root . '/Work' );
		rename( $this->root . '/Projects.md', $this->root . '/Work.md' );
		$this->sync();

		$this->assertSame( array( $parent, $child ), $this->documents() );
		$this->assertSame( 'private', get_post_status( $child ) );
		$this->assertSame( $parent, get_post( $child )->post_parent );
		$this->assertSame( array( 'Work.md', 'Work/Rocket.md' ), Folder::files() );
	}

	public function test_a_name_in_another_unicode_form_is_the_same_file(): void {
		$id = $this->page( "Canci\u{00F3}n", 'Body.' );
		$this->start();

		// Some disks and sync services give names back decomposed.
		rename( $this->root . "/Canci\u{00F3}n.md", $this->root . '/temp' );
		rename( $this->root . '/temp', $this->root . "/Cancio\u{0301}n.md" );
		$this->sync();

		$this->assertSame( array( $id ), $this->documents() );
		$this->assertSame( 'private', get_post_status( $id ) );
		$this->assertCount( 1, Folder::files() );
	}

	public function test_a_file_that_cannot_be_read_is_not_a_deleted_one(): void {
		$id = $this->page( 'Plan', 'Body.' );
		$this->start();

		chmod( $this->root . '/Plan.md', 0000 );
		$this->ingest( 'Plan.md' );
		$this->sync();
		chmod( $this->root . '/Plan.md', 0600 );

		$this->assertSame( 'private', get_post_status( $id ) );
		$this->assertStringContainsString( 'Body.', $this->read( 'Plan.md' ) );
	}

	public function test_changes_on_both_sides_are_both_kept_until_someone_picks(): void {
		$id = $this->page( 'Plan', 'First.' );
		$this->start();

		$this->append( 'Plan.md', 'From the file.' );
		$this->edit( $id, 'From Cortext.' );
		$this->ingest( 'Plan.md' );
		$this->sync();

		$this->assertStringContainsString( 'From the file.', $this->read( 'Plan.md' ) );
		$this->assertStringContainsString( 'From Cortext.', get_post( $id )->post_content );
		$this->assertSame( array( $id ), array_column( ( new FolderSync() )->conflicts(), 'id' ) );
	}

	public function test_picking_a_side_keeps_it(): void {
		$file_wins    = $this->page( 'File wins', 'First.' );
		$cortext_wins = $this->page( 'Cortext wins', 'First.' );
		$this->start();
		foreach ( array(
			'File wins.md'    => $file_wins,
			'Cortext wins.md' => $cortext_wins,
		) as $path => $id ) {
			$this->append( $path, 'From the file.' );
			$this->edit( $id, 'From Cortext.' );
		}

		( new FolderSync() )->resolve( $file_wins, 'file' );
		( new FolderSync() )->resolve( $cortext_wins, 'cortext' );
		Folder::flush();

		$this->assertStringContainsString( 'From the file.', get_post( $file_wins )->post_content );
		$this->assertStringContainsString( 'From Cortext.', $this->read( 'Cortext wins.md' ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_a_file_saved_while_cortext_writes_it_is_not_overwritten(): void {
		$id = $this->page( 'Plan', 'First.' );
		$this->start();

		// Writing names its temporary file at random right after reading the
		// file: the moment another editor saves in this test.
		$save = function ( string $random ) use ( &$save ): string {
			remove_filter( 'random_password', $save );
			$this->append( 'Plan.md', 'Saved in between.' );
			return $random;
		};
		add_filter( 'random_password', $save );
		$this->edit( $id, 'From Cortext.' );

		$this->assertStringContainsString( 'Saved in between.', $this->read( 'Plan.md' ) );
		$this->assertStringContainsString( 'From Cortext.', get_post( $id )->post_content );
		$this->assertSame( array( $id ), array_column( ( new FolderSync() )->conflicts(), 'id' ) );
	}

	public function test_a_save_on_its_way_when_the_file_changed_is_refused(): void {
		$id = $this->page( 'Plan', 'First.' );
		$this->start();
		$seen = FolderSync::revision( $id );

		$this->append( 'Plan.md', 'From the file.' );
		$this->ingest( 'Plan.md' );
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $id );
		$request->set_header( FolderController::REVISION_HEADER, (string) $seen );
		$request->set_body_params( array( 'content' => 'Typed before the file changed.' ) );
		$response = rest_do_request( $request );
		Folder::flush();

		$this->assertSame( 409, $response->get_status() );
		$this->assertStringContainsString( 'From the file.', get_post( $id )->post_content );
		$this->assertStringContainsString( 'From the file.', $this->read( 'Plan.md' ) );
	}

	public function test_a_file_already_in_a_chosen_folder_is_not_overwritten(): void {
		$id = $this->page( 'Plan', 'From Cortext.' );
		// The document's own file, from before, with something else in it.
		file_put_contents( $this->root . '/Plan.md', '---' . "\nid: " . get_post_meta( $id, Identity::META_KEY, true ) . "\n---\n\nFrom before.\n" );
		$this->start();
		$this->sync();

		$this->assertStringContainsString( 'From before.', $this->read( 'Plan.md' ) );
		$this->assertStringContainsString( 'From Cortext.', get_post( $id )->post_content );
		$this->assertSame( array( $id ), array_column( ( new FolderSync() )->conflicts(), 'id' ) );
	}

	public function test_someone_elses_file_with_the_same_name_keeps_its_place(): void {
		$id = $this->page( 'Plan', 'From Cortext.' );
		file_put_contents( $this->root . '/Plan.md', "Someone else's plan.\n" );
		$this->start();

		$this->assertStringContainsString( "Someone else's plan.", $this->read( 'Plan.md' ) );
		$this->assertStringContainsString( 'From Cortext.', $this->read( 'Plan 2.md' ) );
		$this->assertStringContainsString( 'From Cortext.', get_post( $id )->post_content );
	}

	public function test_a_sync_cut_short_finishes_next_time(): void {
		$ids = array();
		foreach ( array( 'One', 'Two', 'Three' ) as $title ) {
			$ids[] = $this->page( $title, 'First.' );
		}
		$this->start();
		foreach ( array( 'One', 'Two', 'Three' ) as $title ) {
			$this->append( $title . '.md', 'New in ' . $title . '.' );
		}

		$this->crash_on_save( 2, fn() => $this->sync() );
		$this->sync();

		$this->assertSame( $ids, $this->documents() );
		foreach ( array( 'One', 'Two', 'Three' ) as $index => $title ) {
			$this->assertStringContainsString( 'New in ' . $title . '.', get_post( $ids[ $index ] )->post_content );
			$this->assertStringContainsString( 'New in ' . $title . '.', $this->read( $title . '.md' ) );
		}
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_an_import_cut_short_leaves_no_duplicates(): void {
		$this->start();
		foreach ( array( 'One', 'Two', 'Three' ) as $title ) {
			file_put_contents( $this->root . '/' . $title . '.md', 'Text of ' . $title . ".\n" );
		}

		// Each new file is saved twice: when it's created and when it's filled.
		foreach ( array( 1, 2, 5 ) as $save ) {
			$this->crash_on_save( $save, fn() => $this->sync() );
		}
		$this->sync();

		$titles = array_map( static fn( int $id ): string => get_post( $id )->post_title, $this->documents() );
		sort( $titles );
		$this->assertSame( array( 'One', 'Three', 'Two' ), $titles );
		$this->assertSame( array( 'One.md', 'Three.md', 'Two.md' ), Folder::files() );
		foreach ( $this->documents() as $id ) {
			$this->assertStringContainsString( 'Text of ' . get_post( $id )->post_title, get_post( $id )->post_content );
		}
	}

	public function test_a_write_cut_short_is_not_a_conflict(): void {
		$id = $this->page( 'Plan', 'First.' );
		$this->start();

		// The file is in place, but Cortext stopped before noting it.
		$crash = static function ( $check, $object_id, $key ) {
			if ( FolderSync::FILE_HASH === $key ) {
				throw new RuntimeException( 'cut short' );
			}
			return $check;
		};
		add_filter( 'update_post_metadata', $crash, 10, 3 );
		try {
			$this->edit( $id, 'From Cortext.' );
			$this->fail( 'The write should have been cut short.' );
		} catch ( RuntimeException $e ) {
			$this->assertSame( 'cut short', $e->getMessage() );
		} finally {
			remove_filter( 'update_post_metadata', $crash );
		}
		$this->assertStringContainsString( 'From Cortext.', $this->read( 'Plan.md' ) );
		$this->sync();

		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->assertStringContainsString( 'From Cortext.', get_post( $id )->post_content );
	}

	public function test_a_rebuild_cut_short_loses_nothing(): void {
		$this->page( 'One', 'Text of One.' );
		$this->page( 'Two', 'Text of Two.' );
		$this->start();

		$this->crash_on_save( 2, static fn() => ( new FolderSync() )->rebuild() );
		$this->assertSame( array( 'One.md', 'Two.md' ), Folder::files() );
		$this->sync();

		$this->assertCount( 2, $this->documents() );
		foreach ( $this->documents() as $id ) {
			$this->assertStringContainsString( 'Text of ' . get_post( $id )->post_title, get_post( $id )->post_content );
		}
	}

	public function test_a_missing_folder_trashes_nothing(): void {
		$ids = array( $this->page( 'One', 'Text.' ), $this->page( 'Two', 'Text.' ) );
		$this->start();

		rename( $this->root, $this->root . '-away' );
		$this->sync();
		$this->ingest( 'One.md', 'Two.md' );
		$rebuilt = ( new FolderSync() )->rebuild( true );

		$this->assertInstanceOf( \WP_Error::class, $rebuilt );
		$this->assertSame( $ids, $this->documents() );
		$this->assertSame( array( 'private', 'private' ), array_map( 'get_post_status', $ids ) );
	}

	public function test_an_empty_mount_point_trashes_nothing(): void {
		$ids = array( $this->page( 'One', 'Text.' ), $this->page( 'Two', 'Text.' ) );
		$this->start();

		// An unmounted disk often leaves its empty mount point behind.
		rename( $this->root, $this->root . '-away' );
		mkdir( $this->root );
		$this->sync();
		$this->ingest( 'One.md', 'Two.md' );
		$this->edit( $ids[0], 'Edited while away.' );
		$rebuilt = ( new FolderSync() )->rebuild( true );

		$this->assertInstanceOf( \WP_Error::class, $rebuilt );
		$this->assertSame( $ids, $this->documents() );
		$this->assertSame( array( 'private', 'private' ), array_map( 'get_post_status', $ids ) );
		$this->assertSame( array(), Folder::files() );
	}

	public function test_changes_made_while_the_folder_is_away_reach_it_when_it_is_back(): void {
		$id = $this->page( 'Plan', 'First.' );
		$this->start();

		rename( $this->root, $this->root . '-away' );
		$this->edit( $id, 'Written while away.' );
		$this->assertDirectoryDoesNotExist( $this->root );
		rename( $this->root . '-away', $this->root );
		$this->sync();

		$this->assertStringContainsString( 'Written while away.', $this->read( 'Plan.md' ) );
		$this->assertSame( array( $id ), $this->documents() );
	}

	public function test_a_folder_emptied_on_purpose_still_trashes(): void {
		$id = $this->page( 'Plan', 'Text.' );
		$this->start();

		unlink( $this->root . '/Plan.md' );
		$this->sync();

		$this->assertSame( 'trash', get_post_status( $id ) );
	}

	public function test_a_wiki_link_goes_back_as_typed_after_the_app_updates_it(): void {
		$target = $this->page( 'R&D plan', 'Text.' );
		$id     = $this->page( 'Links', 'Empty.' );
		$this->start();
		$this->append( 'Links.md', '- [[r&d plan|the plan]] and [[R&D plan#Goals]]' );
		$this->ingest( 'Links.md' );
		$this->assertSame( 2, substr_count( get_post( $id )->post_content, 'data-crtxt-mention="' . $target . '"' ) );

		// Opening a document shows each mention with its current title.
		// The editor also writes its attributes in another order.
		$content = preg_replace( '#<a class="(cortext-mention)" (data-crtxt-mention="\d+" href="[^"]*")>[^<]*#', '<a $2 class="$1">R&amp;D plan', get_post( $id )->post_content );
		$this->assertStringContainsString( ' class="cortext-mention">R&amp;D plan</a>', $content );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'content' => $content . self::paragraph( 'More.' ) ) );
		Folder::flush();
		$this->assertStringContainsString( '- [[r&d plan|the plan]] and [[R&D plan#Goals]]', $this->read( 'Links.md' ) );

		// A rename changes where the links point, not how they read.
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $target, array( 'title' => 'Research' ) );
		Folder::flush();
		$this->assertStringContainsString( '- [[Research|the plan]] and [[Research#Goals]]', $this->read( 'Links.md' ) );
	}

	/**
	 * Where a missing document goes, by the link that names it.
	 *
	 * @dataProvider missing_documents
	 *
	 * @param string $target Link target.
	 * @param string $file   File it makes.
	 * @param string $title  Title it gets.
	 */
	public function test_a_missing_document_is_made_where_its_link_says( string $target, string $file, string $title ): void {
		$work = $this->page( 'Work', 'Text.' );
		$id   = $this->page( 'Links', 'Empty.', $work );
		$this->start();
		$this->append( 'Work/Links.md', 'See [[' . $target . ']].' );
		$this->ingest( 'Work/Links.md' );
		$this->assertSame( array( $target ), ( new FolderSync() )->missing( $id, array( $target, 'Work' ) ) );

		$made = ( new FolderSync() )->make_linked( $id, $target );

		$this->assertIsInt( $made );
		$this->assertSame( $title, get_post( $made )->post_title );
		$this->assertSame( $file, ( new FolderPaths() )->stored( $made ) );
		$this->assertFileExists( $this->root . '/' . $file );
		$this->assertSame( array(), ( new FolderSync() )->missing( $id, array( $target ) ) );
		$this->assertSame( $made, ( new FolderSync() )->make_linked( $id, $target ), 'Asking twice makes one.' );
		$this->assertStringContainsString( '[[' . $target . ']]', $this->read( 'Work/Links.md' ) );
	}

	public static function missing_documents(): array {
		return array(
			'next to the link'         => array( 'Nowhere', 'Work/Nowhere.md', 'Nowhere' ),
			'in a folder that is'      => array( 'Work/Nowhere', 'Work/Nowhere.md', 'Nowhere' ),
			'in a folder that is not'  => array( 'Ideas/Deep/Nowhere', 'Ideas/Deep/Nowhere.md', 'Nowhere' ),
			'a name files cannot have' => array( 'What now?', 'Work/What now-.md', 'What now?' ),
			'never out of the folder'  => array( '../../Nowhere', 'Nowhere.md', 'Nowhere' ),
		);
	}

	public function test_a_link_in_a_row_does_not_add_a_row(): void {
		$books = Abilities::dispatch(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'              => 'Books',
				'status'             => 'private',
				'cortext_collection' => true,
			)
		);
		$row   = Abilities::dispatch(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'         => 'Dune',
				'status'        => 'private',
				'cortext_trait' => $books['id'],
			)
		);
		$this->start();

		$author = ( new FolderSync() )->make_linked( $row['id'], 'Herbert' );
		$second = ( new FolderSync() )->make_linked( $row['id'], 'Books/Emma' );

		$this->assertSame( 'Herbert.md', ( new FolderPaths() )->stored( $author ) );
		$this->assertSame( array(), ( new Documents() )->membership_ids( $author ) );
		$this->assertSame( 'Books/Emma.md', ( new FolderPaths() )->stored( $second ) );
		$this->assertSame( array( $books['id'] ), ( new Documents() )->membership_ids( $second ) );
	}

	public function test_only_people_who_can_create_documents_are_offered_to(): void {
		$id = $this->page( 'Links', 'Empty.' );
		$this->start();
		$user = wp_insert_user(
			array(
				'user_login' => 'reader',
				'user_pass'  => 'x',
				'user_email' => 'reader@example.org',
				'role'       => 'subscriber',
			)
		);
		$ask  = static function ( string $method, array $params ) use ( $id ): int {
			$request = new WP_REST_Request( $method, '/cortext/v1/folder/links/' . $id );
			foreach ( $params as $key => $value ) {
				$request->set_param( $key, $value );
			}
			return rest_do_request( $request )->get_status();
		};

		$this->assertSame( 200, $ask( 'GET', array( 'targets' => array( 'Nowhere' ) ) ) );
		wp_set_current_user( $user );
		$this->assertSame( 403, $ask( 'GET', array( 'targets' => array( 'Nowhere' ) ) ) );
		$this->assertSame( 403, $ask( 'POST', array( 'target' => 'Nowhere' ) ) );
		$this->assertFileDoesNotExist( $this->root . '/Nowhere.md' );
	}

	/**
	 * Front matter another app wrote under a name Cortext also uses.
	 *
	 * @dataProvider foreign_entries
	 *
	 * @param string $entry Line in the file.
	 */
	public function test_front_matter_cortext_cannot_read_stays_as_it_was( string $entry ): void {
		$this->start();
		file_put_contents( $this->root . '/Post.md', "---\n" . $entry . "\n---\n\nHello.\n" );
		$this->ingest( 'Post.md' );
		$id = ( new FolderPaths() )->document( 'Post.md' );

		$this->edit( $id, 'Edited in Cortext.' );

		$this->assertStringContainsString( 'Edited in Cortext.', $this->read( 'Post.md' ) );
		$this->assertStringContainsString( "\n" . $entry . "\n", $this->read( 'Post.md' ) );
		$this->assertSame( $id, ( new FolderPaths() )->document( 'Post.md' ) );

		// A file that keeps its lines is still in step with its document.
		$this->append( 'Post.md', 'Edited outside.' );
		$this->ingest( 'Post.md' );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->assertStringContainsString( 'Edited outside.', get_post( $id )->post_content );
	}

	public static function foreign_entries(): array {
		return array(
			'id'         => array( 'id: 202403011200' ),
			'author'     => array( 'author: Jane Austen' ),
			'created'    => array( 'created: "[[2024-03-01]]"' ),
			'published'  => array( 'published: 2024-03-01' ),
			'cover'      => array( 'cover: ../images/cover.jpg' ),
			'icon'       => array( 'icon: book' ),
			'layout'     => array( 'layout: post' ),
			'singular'   => array( 'singular: post' ),
			'properties' => array( 'properties: none' ),
			'traits'     => array( 'traits: [Nowhere]' ),
		);
	}

	public function test_a_value_set_in_cortext_replaces_one_it_could_not_read(): void {
		$this->start();
		file_put_contents( $this->root . '/Post.md', "---\npublished: 2024-03-01\n---\n\nHello.\n" );
		$this->ingest( 'Post.md' );
		$id = ( new FolderPaths() )->document( 'Post.md' );

		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'status' => 'publish' ) );
		Folder::flush();
		$this->assertStringContainsString( "\npublished: true\n", $this->read( 'Post.md' ) );

		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'status' => 'private' ) );
		Folder::flush();
		$this->assertStringNotContainsString( 'published', $this->read( 'Post.md' ) );
	}

	public function test_a_relation_that_finds_nothing_stays_in_the_file(): void {
		$authors = $this->collection( 'Authors' );
		$books   = $this->collection( 'Books' );
		$field   = Abilities::dispatch(
			'POST',
			'/cortext/v1/collections/' . $books . '/fields',
			array(
				'title'                 => 'Author',
				'type'                  => 'relation',
				'related_collection_id' => $authors,
			)
		);
		$this->assertIsArray( $field );
		( new Document() )->register_field_meta();
		$this->start();
		wp_mkdir_p( $this->root . '/Books' );
		file_put_contents( $this->root . '/Books/Emma.md', "---\ntraits: [Books]\nAuthor: \"[[Jane Austen]]\"\n---\n\nHello.\n" );
		$this->ingest( 'Books/Emma.md' );
		$id = ( new FolderPaths() )->document( 'Books/Emma.md' );
		$this->assertSame( array( $books ), ( new Documents() )->membership_ids( $id ) );

		$this->edit( $id, 'Edited in Cortext.' );

		$this->assertStringContainsString( 'Edited in Cortext.', $this->read( 'Books/Emma.md' ) );
		$this->assertStringContainsString( "\nAuthor: \"[[Jane Austen]]\"\n", $this->read( 'Books/Emma.md' ) );
	}

	public function test_a_new_document_with_a_name_others_link_to_is_no_conflict(): void {
		$id = $this->page( 'Links', 'See [[Plan]].' );
		$this->start();
		$this->assertStringContainsString( 'See [[Plan]].', $this->read( 'Links.md' ) );

		$this->page( 'Plan', 'Text.' );
		Folder::flush();
		$this->append( 'Links.md', 'Edited outside.' );
		$this->ingest( 'Links.md' );

		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->assertStringContainsString( 'Edited outside.', get_post( $id )->post_content );
		$this->assertStringContainsString( 'data-crtxt-mention', get_post( $id )->post_content );

		// Another file with the same name changes where the link would go.
		$this->page( 'Plan', 'Another.', $this->page( 'Work', 'Text.' ) );
		Folder::flush();
		$this->append( 'Links.md', 'Edited again.' );
		$this->ingest( 'Links.md' );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_a_wiki_link_typed_in_cortext_is_written_as_typed(): void {
		$this->page( 'Plan', 'Text.' );
		$id = $this->page( 'Links', 'Empty.' );
		$this->start();

		$this->edit( $id, 'See [[Plan]].' );

		$this->assertStringContainsString( "\n\nSee [[Plan]].\n", $this->read( 'Links.md' ) );
	}

	public function test_a_merge_that_also_renamed_the_file_keeps_its_document(): void {
		$id = $this->page( 'Plan', 'Body.' );
		$this->start();

		rename( $this->root . '/Plan.md', $this->root . '/Roadmap.md' );
		$this->append( 'Roadmap.md', "<<<<<<< HEAD\nOurs\n=======\nTheirs\n>>>>>>> branch" );
		$this->ingest( 'Plan.md', 'Roadmap.md' );

		$this->assertSame( 'private', get_post_status( $id ) );
		$held = ( new FolderSync() )->conflicts();
		$this->assertSame( array( $id, 'Roadmap.md', 'git' ), array( $held[0]['id'], $held[0]['path'], $held[0]['reason'] ) );
		$this->sync();
		$this->assertSame( 'private', get_post_status( $id ) );

		file_put_contents( $this->root . '/Roadmap.md', preg_replace( '/^(?:<<<<<<<|=======|>>>>>>>).*\n/m', '', $this->read( 'Roadmap.md' ) ) );
		$this->ingest( 'Roadmap.md' );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->assertSame( array( $id ), $this->documents() );
		$this->assertSame( 'Roadmap', get_post( $id )->post_title );
		$this->assertStringContainsString( 'Theirs', get_post( $id )->post_content );
	}

	public function test_a_document_trashed_while_the_folder_is_away_stays_in_the_trash(): void {
		$id = $this->page( 'Plan', 'Body.' );
		$this->start();

		rename( $this->root, $this->root . '-away' );
		wp_trash_post( $id );
		Folder::flush();
		rename( $this->root . '-away', $this->root );
		$this->sync();

		$this->assertSame( 'trash', get_post_status( $id ) );
		$this->assertSame( array(), Folder::files() );
		$this->assertFileExists( $this->root . '/' . Folder::TRASH . '/Plan.md' );
	}

	public function test_a_folder_seen_before_its_page_keeps_its_place(): void {
		$this->start();
		mkdir( $this->root . '/Projects' );
		file_put_contents( $this->root . '/Projects.md', "All of them.\n" );
		file_put_contents( $this->root . '/Projects/Ideas.md', "Some.\n" );

		$this->ingest( 'Projects/Ideas.md' );
		$this->ingest( 'Projects.md' );

		$parent = ( new FolderPaths() )->document( 'Projects.md' );
		$child  = ( new FolderPaths() )->document( 'Projects/Ideas.md' );
		$this->assertGreaterThan( 0, $parent );
		$this->assertSame( $parent, get_post( $child )->post_parent );
		$this->edit( $child, 'More.' );
		$this->assertSame( array( 'Projects.md', 'Projects/Ideas.md' ), Folder::files() );
	}

	public function test_what_a_held_new_page_holds_waits_for_it(): void {
		$this->start();
		mkdir( $this->root . '/Projects' );
		file_put_contents( $this->root . '/Projects.md', "<<<<<<< HEAD\nOurs\n=======\nTheirs\n>>>>>>> branch\n" );
		file_put_contents( $this->root . '/Projects/Ideas.md', "Some.\n" );
		$this->ingest( 'Projects/Ideas.md', 'Projects.md' );
		$this->assertSame( array(), $this->documents() );

		file_put_contents( $this->root . '/Projects.md', "Ours\n" );
		$this->ingest( 'Projects.md' );

		$child = ( new FolderPaths() )->document( 'Projects/Ideas.md' );
		$this->assertGreaterThan( 0, $child );
		$this->assertSame( ( new FolderPaths() )->document( 'Projects.md' ), get_post( $child )->post_parent );
	}

	public function test_a_rebuild_refuses_changes_in_a_folders_page_that_got_a_file(): void {
		$this->start();
		mkdir( $this->root . '/Projects' );
		file_put_contents( $this->root . '/Projects/Ideas.md', "Some.\n" );
		$this->ingest( 'Projects/Ideas.md' );
		$id = ( new FolderPaths() )->document( 'Projects.md' );
		file_put_contents( $this->root . '/Projects.md', "All of them.\n" );
		$this->ingest( 'Projects.md' );
		Folder::paused( fn() => $this->edit( $id, 'Only in Cortext.' ) );

		$this->assertInstanceOf( \WP_Error::class, ( new FolderSync() )->rebuild() );
		$this->assertStringContainsString( 'Only in Cortext.', get_post( $id )->post_content );
	}

	public function test_picking_a_side_that_cannot_be_kept_is_an_error(): void {
		$id = $this->page( 'Plan', 'Body.' );
		$this->start();
		( new FolderSync() )->hold( $id );
		rename( $this->root, $this->root . '-away' );

		$request = new WP_REST_Request( 'POST', '/cortext/v1/folder/resolve/' . $id );
		$request->set_param( 'keep', 'cortext' );
		$this->assertSame( 409, rest_do_request( $request )->get_status() );

		rename( $this->root . '-away', $this->root );
		$this->assertSame( 200, rest_do_request( $request )->get_status() );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_a_late_autosave_keeps_its_text_and_leaves_the_file_alone(): void {
		$id = $this->page( 'Plan', 'Body.' );
		$this->start();
		$this->append( 'Plan.md', 'Edited outside.' );
		$this->ingest( 'Plan.md' );
		$file = $this->read( 'Plan.md' );

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $id . '/autosaves' );
		$request->set_header( FolderController::REVISION_HEADER, '0' );
		$request->set_param( 'content', self::paragraph( 'Typed late.' ) );
		$response = rest_do_request( $request );
		Folder::flush();

		$this->assertStringContainsString( 'Typed late.', get_post( $response->get_data()['id'] )->post_content );
		$this->assertSame( $file, $this->read( 'Plan.md' ) );
		$this->assertSame( $id, ( new FolderSync() )->conflicts()[0]['id'] );
	}

	public function test_a_mistyped_collection_does_not_lose_the_other_edits(): void {
		$books = $this->collection( 'Books' );
		$field = Abilities::dispatch(
			'POST',
			'/cortext/v1/collections/' . $books . '/fields',
			array(
				'title' => 'Year',
				'type'  => 'number',
			)
		);
		$this->assertIsArray( $field );
		( new Document() )->register_field_meta();
		$this->start();
		wp_mkdir_p( $this->root . '/Books' );
		file_put_contents( $this->root . '/Books/Emma.md', "---\ntraits: [Books]\nYear: 1960\n---\n\nHello.\n" );
		$this->ingest( 'Books/Emma.md' );
		$id = ( new FolderPaths() )->document( 'Books/Emma.md' );

		file_put_contents( $this->root . '/Books/Emma.md', str_replace( array( '[Books]', '1960' ), array( '[Boks]', '1965' ), $this->read( 'Books/Emma.md' ) ) );
		$this->ingest( 'Books/Emma.md' );
		$this->edit( $id, 'Edited in Cortext.' );

		$this->assertSame( array( $books ), ( new Documents() )->membership_ids( $id ) );
		$this->assertStringContainsString( "\nYear: 1965\n", $this->read( 'Books/Emma.md' ) );
		$this->assertStringContainsString( "\ntraits: [Boks]\n", $this->read( 'Books/Emma.md' ) );
	}

	public function test_a_document_moved_into_a_held_page_waits_with_it(): void {
		$id = $this->page( 'Plan', 'Body.' );
		$this->start();
		mkdir( $this->root . '/Work' );
		rename( $this->root . '/Plan.md', $this->root . '/Work/Plan.md' );
		file_put_contents( $this->root . '/Work.md', "<<<<<<< HEAD\nOurs\n=======\nTheirs\n>>>>>>> branch\n" );

		$this->ingest( 'Plan.md', 'Work/Plan.md', 'Work.md' );
		$this->sync();
		$this->assertSame( array( $id ), $this->documents() );
		$this->assertSame( 'private', get_post_status( $id ) );

		// Neither an edit in Cortext moves the file back out.
		$this->edit( $id, 'Edited while it waits.' );
		$this->assertStringContainsString( 'Body.', $this->read( 'Work/Plan.md' ) );
		$this->edit( $id, 'Body.' );

		file_put_contents( $this->root . '/Work.md', "Ours\n" );
		$this->ingest( 'Work.md' );
		$this->assertSame( ( new FolderPaths() )->document( 'Work.md' ), get_post( $id )->post_parent );
		$this->assertSame( 'Plan', get_post( $id )->post_title );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->edit( $id, 'More.' );
		$this->assertSame( array( 'Work.md', 'Work/Plan.md' ), Folder::files() );
		$this->assertStringContainsString( 'More.', $this->read( 'Work/Plan.md' ) );
	}

	public function test_deleting_a_pages_file_leaves_the_files_it_held(): void {
		$parent = $this->page( 'Projects', 'All of them.' );
		$child  = $this->page( 'Rocket', 'Fast.', $parent );
		$this->start();

		unlink( $this->root . '/Projects.md' );
		$this->ingest( 'Projects.md' );
		$this->sync();

		$this->assertSame( array( 'Projects/Rocket.md' ), array_values( array_diff( Folder::files(), array( 'Projects.md' ) ) ) );
		$this->assertSame( 'private', get_post_status( $child ) );
	}

	public function test_a_rebuild_refuses_a_folders_page_written_but_not_saved_to_a_file(): void {
		$this->start();
		mkdir( $this->root . '/Projects' );
		file_put_contents( $this->root . '/Projects/Ideas.md', "Some.\n" );
		$this->ingest( 'Projects/Ideas.md' );
		$this->assertIsArray( ( new FolderSync() )->rebuild(), 'A folder with no text of its own is no reason to refuse.' );
		Folder::flush();

		$id = ( new FolderPaths() )->document( 'Projects.md' );
		Folder::paused( fn() => $this->edit( $id, 'Only in Cortext.' ) );
		$this->assertInstanceOf( \WP_Error::class, ( new FolderSync() )->rebuild() );
	}

	public function test_renaming_a_collection_rewrites_its_documents_wherever_they_are(): void {
		$books = $this->collection( 'Books' );
		$page  = $this->page( 'Emma', 'Text.' );
		$kind  = $this->collection( 'Novels' );
		Abilities::dispatch( 'PATCH', '/cortext/v1/documents/' . $page . '/traits', array( 'add' => array( $books ) ) );
		Abilities::dispatch( 'PUT', '/cortext/v1/documents/' . $kind . '/kind-of', array( 'collection_ids' => array( $books ) ) );
		$this->start();
		$path = ( new FolderPaths() )->stored( $page );
		$this->assertStringContainsString( 'Books', $this->read( $path ) );

		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $books, array( 'title' => 'Shelf' ) );
		Folder::flush();
		$this->assertStringContainsString( 'Shelf', $this->read( ( new FolderPaths() )->stored( $page ) ) );
		$this->assertStringContainsString( 'Shelf', $this->read( ( new FolderPaths() )->stored( $kind ) ) );

		Folder::paused( static fn() => Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $books, array( 'title' => 'Library' ) ) );
		$this->append( $path, 'Edited outside.' );
		$this->ingest( $path );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	private function collection( string $title ): int {
		$created = Abilities::dispatch(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'              => $title,
				'status'             => 'private',
				'cortext_collection' => true,
			)
		);
		$this->assertIsArray( $created );
		return (int) $created['id'];
	}

	private function start(): void {
		Folder::choose( $this->root, 1 );
		( new FolderSync() )->start( true );
		Folder::flush();
	}

	private function sync(): void {
		( new FolderSync() )->sync();
		Folder::flush();
	}

	private function ingest( string ...$paths ): void {
		( new FolderSync() )->ingest( $paths );
		Folder::flush();
	}

	/**
	 * Runs a callback that stops, as if the app quit, on the nth document
	 * save.
	 *
	 * @param int      $save     Which save stops it.
	 * @param callable $callback What to run.
	 */
	private function crash_on_save( int $save, callable $callback ): void {
		$crash = static function ( int $id, \WP_Post $post ) use ( &$save ): void {
			if ( Document::POST_TYPE === $post->post_type && 0 === --$save ) {
				throw new RuntimeException( 'cut short' );
			}
		};
		add_action( 'wp_insert_post', $crash, 1, 2 );
		try {
			$callback();
			$this->fail( 'It should have been cut short.' );
		} catch ( RuntimeException $e ) {
			$this->assertSame( 'cut short', $e->getMessage() );
		} finally {
			remove_action( 'wp_insert_post', $crash, 1 );
		}
		// A request that stops on an error still writes what it queued.
		Folder::flush();
		wp_set_current_user( 1 );
	}

	private function page( string $title, string $text, int $parent_id = 0 ): int {
		$created = Abilities::dispatch(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'   => $title,
				'status'  => 'private',
				'parent'  => $parent_id,
				'content' => self::paragraph( $text ),
			)
		);
		$this->assertIsArray( $created );
		return (int) $created['id'];
	}

	private function edit( int $id, string $text ): void {
		$saved = Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'content' => self::paragraph( $text ) ) );
		$this->assertIsArray( $saved );
		Folder::flush();
	}

	private static function paragraph( string $text ): string {
		return '<!-- wp:paragraph --><p>' . $text . '</p><!-- /wp:paragraph -->';
	}

	private function read( string $path ): string {
		return (string) file_get_contents( $this->root . '/' . $path );
	}

	private function append( string $path, string $text ): void {
		file_put_contents( $this->root . '/' . $path, "\n" . $text . "\n", FILE_APPEND );
	}

	/**
	 * Every document that isn't in the trash.
	 *
	 * @return int[]
	 */
	private function documents(): array {
		return get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
				'fields'      => 'ids',
				'orderby'     => 'ID',
				'order'       => 'ASC',
			)
		);
	}

	private function remove( string $dir ): void {
		if ( ! is_dir( $dir ) ) {
			return;
		}
		foreach ( array_diff( scandir( $dir ), array( '.', '..' ) ) as $entry ) {
			$path = $dir . '/' . $entry;
			is_dir( $path ) ? $this->remove( $path ) : unlink( $path );
		}
		rmdir( $dir );
	}
}
