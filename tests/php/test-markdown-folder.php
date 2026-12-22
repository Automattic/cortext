<?php
/**
 * Tests for keeping documents in a folder: safe writes, the file revision
 * check, and files that must come back byte for byte.
 *
 * @package Cortext
 */

declare( strict_types=1 );

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

namespace Cortext\Tests;

use Cortext\Markdown\BlocksToMarkdown;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderSync;
use Cortext\Markdown\GitConflicts;
use Cortext\Markdown\MarkdownToBlocks;
use Cortext\Rest\FolderController;
use WorDBless\BaseTestCase;
use WP_REST_Request;

final class Test_Markdown_Folder extends BaseTestCase {

	private string $root;

	public function set_up(): void {
		parent::set_up();
		$this->root = sys_get_temp_dir() . '/cortext-folder-' . wp_generate_password( 8, false );
		mkdir( $this->root );
		Folder::choose( $this->root, 1 );
	}

	public function tear_down(): void {
		foreach ( array_diff( scandir( $this->root ), array( '.', '..' ) ) as $file ) {
			unlink( $this->root . '/' . $file );
		}
		rmdir( $this->root );
		Folder::stop();
		parent::tear_down();
	}

	public function test_write_replaces_the_file_and_keeps_its_permissions(): void {
		file_put_contents( $this->root . '/Plan.md', 'old' );
		chmod( $this->root . '/Plan.md', 0640 );

		$this->assertSame( 'written', Folder::write( 'Plan.md', 'new', sha1( 'old' ) ) );

		$this->assertSame( 'new', file_get_contents( $this->root . '/Plan.md' ) );
		$this->assertSame( 0640, fileperms( $this->root . '/Plan.md' ) & 0777 );
		$this->assertSame( array( 'Plan.md' ), array_values( array_diff( scandir( $this->root ), array( '.', '..', Folder::ID_FILE ) ) ) );
	}

	public function test_write_leaves_a_file_that_changed_since_it_was_read(): void {
		file_put_contents( $this->root . '/Plan.md', 'edited elsewhere' );

		$this->assertSame( 'changed', Folder::write( 'Plan.md', 'from Cortext', sha1( 'what Cortext read' ) ) );
		$this->assertSame( 'changed', Folder::write( 'Plan.md', 'from Cortext', '' ) );

		$this->assertSame( 'edited elsewhere', file_get_contents( $this->root . '/Plan.md' ) );
		$this->assertSame( array( 'Plan.md' ), array_values( array_diff( scandir( $this->root ), array( '.', '..', Folder::ID_FILE ) ) ) );
	}

	public function test_write_makes_a_file_that_should_not_be_there_yet(): void {
		$this->assertSame( 'written', Folder::write( 'New.md', 'hello', '' ) );
		$this->assertSame( 'hello', file_get_contents( $this->root . '/New.md' ) );
	}

	/**
	 * A save made from a version older than the file's latest change.
	 *
	 * @runInSeparateProcess
	 * @preserveGlobalState disabled
	 */
	public function test_a_save_made_before_the_files_latest_change_is_refused(): void {
		define( 'CORTEXT_MARKDOWN_FOLDER', true );
		add_filter( 'cortext_experiments', array( Folder::class, 'add_experiment' ) );
		update_option( 'cortext_experiments', array( Folder::EXPERIMENT => true ) );
		$id = wp_insert_post(
			array(
				'post_type'   => 'crtxt_document',
				'post_title'  => 'Plan',
				'post_status' => 'private',
			)
		);
		update_post_meta( $id, FolderSync::REVISION, 2 );

		$stale = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $id );
		$stale->set_url_params( array( 'id' => $id ) );
		$stale->set_header( FolderController::REVISION_HEADER, '1' );
		$current = clone $stale;
		$current->set_header( FolderController::REVISION_HEADER, '2' );
		$without = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $id );
		$without->set_url_params( array( 'id' => $id ) );
		$prepared = new \stdClass();

		$refused = FolderController::check_revision( $prepared, $stale );
		$this->assertInstanceOf( \WP_Error::class, $refused );
		$this->assertSame( 'cortext_file_changed', $refused->get_error_code() );
		$this->assertSame( $prepared, FolderController::check_revision( $prepared, $current ) );
		$this->assertSame( $prepared, FolderController::check_revision( $prepared, $without ) );
	}

	/**
	 * Markdown files that read and write back byte for byte.
	 *
	 * @dataProvider fixtures
	 *
	 * @param string $file Fixture path.
	 */
	public function test_fixtures_come_back_byte_for_byte( string $file ): void {
		$markdown = (string) file_get_contents( $file );

		$this->assertSame( $markdown, ( new BlocksToMarkdown() )->convert( ( new MarkdownToBlocks() )->convert( $markdown ) ) );
	}

	public static function fixtures(): array {
		$files = glob( __DIR__ . '/fixtures/markdown/*.md' );
		return array_combine( array_map( 'basename', $files ), array_map( static fn( string $file ): array => array( $file ), $files ) );
	}

	public function test_git_conflict_markers_are_found_outside_code(): void {
		$merge = "# Plan\n\n<<<<<<< HEAD\nOurs\n=======\nTheirs\n>>>>>>> branch\n";
		$code  = "Example:\n\n```\n<<<<<<< HEAD\nx\n>>>>>>> b\n```\n";
		$half  = "<<<<<<< not a merge, only an arrow\n";

		$this->assertTrue( GitConflicts::has_markers( $merge ) );
		$this->assertFalse( GitConflicts::has_markers( $code ) );
		$this->assertFalse( GitConflicts::has_markers( $half ) );
	}
}
