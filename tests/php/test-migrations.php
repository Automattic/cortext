<?php
/**
 * Tests for Cortext\Migrations: the data version, and taking rows created
 * before Cortext 0.5 out of the page tree.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\Migrations;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;

final class Test_Migrations extends BaseTestCase {

	use InMemoryLock;
	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private int $collection;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new ArchiveCascade() )->register_status();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->install_in_memory_lock();

		$this->collection = $this->create_document( 'Tasks' );
		( new TraitTaxonomy() )->ensure_mirror_term( $this->collection );
	}

	public function tear_down(): void {
		delete_option( Migrations::VERSION_OPTION );
		delete_option( Migrations::TOP_LEVEL_OPTION );
		delete_option( Migrations::LOCK_OPTION );
		$this->uninstall_in_memory_lock();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		parent::tear_down();
	}

	public function test_rows_from_before_0_5_leave_the_tree(): void {
		$rows = array(
			$this->create_row( 'Draft row' ),
			$this->create_row( 'Archived row', 0, Documents::STATUS_ARCHIVED ),
			$this->create_row( 'Trashed row', 0, 'trash' ),
		);

		( new Migrations() )->run();

		foreach ( $rows as $row ) {
			$this->assertFalse( DocumentPlacement::is_in_tree( $row ) );
		}
		$this->assertSame( Migrations::DATA_VERSION, (int) get_option( Migrations::VERSION_OPTION ) );
	}

	public function test_a_row_with_a_parent_stays_in_the_tree_under_it(): void {
		$page = $this->create_document( 'Projects' );
		$row  = $this->create_row( 'Moved under a page', $page );

		( new Migrations() )->run();

		$this->assertTrue( DocumentPlacement::is_in_tree( $row ) );
		$this->assertSame( $page, (int) get_post( $row )->post_parent );
	}

	public function test_a_row_with_documents_under_it_stays_in_the_tree(): void {
		$row   = $this->create_row( 'Used as a page' );
		$child = $this->create_document( 'Notes', $row );

		( new Migrations() )->run();

		$this->assertTrue( DocumentPlacement::is_in_tree( $row ) );
		$this->assertTrue( DocumentPlacement::is_in_tree( $child ) );
		$this->assertSame( $row, (int) get_post( $child )->post_parent );
	}

	public function test_pages_and_collections_stay_in_the_tree(): void {
		$page = $this->create_document( 'Home' );
		// Before 0.5 a row could become a collection and keep its trait.
		$collection_with_trait = $this->create_row( 'Subtasks' );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_with_trait );

		( new Migrations() )->run();

		$this->assertTrue( DocumentPlacement::is_in_tree( $page ) );
		$this->assertTrue( DocumentPlacement::is_in_tree( $this->collection ) );
		$this->assertTrue( DocumentPlacement::is_in_tree( $collection_with_trait ) );
	}

	public function test_running_again_changes_nothing(): void {
		$row = $this->create_row( 'Row' );
		( new Migrations() )->run();
		$meta = get_post_meta( $row, DocumentPlacement::OUTSIDE_TREE_META, false );

		delete_option( Migrations::VERSION_OPTION );
		( new Migrations() )->run();

		$this->assertSame( $meta, get_post_meta( $row, DocumentPlacement::OUTSIDE_TREE_META, false ) );
		$this->assertSame( Migrations::DATA_VERSION, (int) get_option( Migrations::VERSION_OPTION ) );
	}

	public function test_a_migration_stopped_halfway_finishes_on_the_next_request(): void {
		$rows = array();
		foreach ( range( 1, 5 ) as $n ) {
			$rows[] = $this->create_row( "Row {$n}" );
		}

		// No time left after the first batch of two.
		( new Migrations( 2, 0.0 ) )->run();

		$this->assertCount( 2, array_filter( $rows, array( $this, 'is_outside_tree' ) ) );
		$this->assertFalse( get_option( Migrations::VERSION_OPTION ) );
		$this->assertFalse( get_option( Migrations::LOCK_OPTION ) );

		( new Migrations( 2 ) )->run();

		$this->assertCount( 5, array_filter( $rows, array( $this, 'is_outside_tree' ) ) );
		$this->assertSame( Migrations::DATA_VERSION, (int) get_option( Migrations::VERSION_OPTION ) );
	}

	public function test_top_level_documents_get_their_mark(): void {
		$page  = $this->create_document( 'Page' );
		$trash = $this->create_document( 'Trashed page', 0, 'trash' );
		$child = $this->create_document( 'Subpage', $page );
		$row   = $this->create_row( 'Row' );

		( new Migrations() )->run();

		foreach ( array( $this->collection, $page, $trash ) as $id ) {
			$this->assertSame( array( '1' ), get_post_meta( $id, DocumentPlacement::TOP_LEVEL_META, false ) );
		}
		foreach ( array( $child, $row ) as $id ) {
			$this->assertSame( array(), get_post_meta( $id, DocumentPlacement::TOP_LEVEL_META, false ) );
		}
	}

	public function test_pages_saved_by_an_older_version_get_their_mark_after_updating(): void {
		( new Migrations() )->run();
		$page = $this->create_document( 'Saved by an older version' );
		delete_post_meta( $page, DocumentPlacement::TOP_LEVEL_META );

		( new Migrations() )->run();
		$this->assertSame( '', get_post_meta( $page, DocumentPlacement::TOP_LEVEL_META, true ) );

		update_option( Migrations::TOP_LEVEL_OPTION, '0.1.0' );
		$this->assertFalse( Migrations::has_top_level_marks() );
		( new Migrations() )->run();

		$this->assertTrue( Migrations::has_top_level_marks() );
		$this->assertSame( '1', get_post_meta( $page, DocumentPlacement::TOP_LEVEL_META, true ) );
	}

	public function test_the_marks_are_not_used_until_every_page_has_one(): void {
		update_option( Migrations::VERSION_OPTION, Migrations::DATA_VERSION );
		foreach ( range( 1, 4 ) as $n ) {
			$pages[] = $this->create_document( "Page {$n}" );
		}
		$pages[] = $this->collection;
		foreach ( $pages as $page ) {
			delete_post_meta( $page, DocumentPlacement::TOP_LEVEL_META );
		}
		$is_marked = static fn( int $id ): bool => '1' === get_post_meta( $id, DocumentPlacement::TOP_LEVEL_META, true );

		( new Migrations( 2, 0.0 ) )->run();
		$this->assertCount( 2, array_filter( $pages, $is_marked ) );
		$this->assertFalse( Migrations::has_top_level_marks() );

		( new Migrations( 2 ) )->run();
		$this->assertCount( 5, array_filter( $pages, $is_marked ) );
		$this->assertTrue( Migrations::has_top_level_marks() );
	}

	public function test_a_fresh_install_stores_the_version_without_migrating(): void {
		wp_delete_post( $this->collection, true );

		( new Migrations() )->run();

		$this->assertSame( Migrations::DATA_VERSION, (int) get_option( Migrations::VERSION_OPTION ) );
		$this->assertTrue( Migrations::has_top_level_marks() );
	}

	public function test_a_site_on_the_current_version_skips_the_migrations(): void {
		update_option( Migrations::VERSION_OPTION, Migrations::DATA_VERSION );
		$row = $this->create_row( 'Row' );

		( new Migrations() )->run();

		$this->assertTrue( DocumentPlacement::is_in_tree( $row ) );
	}

	public function test_a_request_waits_while_another_one_holds_the_lock(): void {
		$row = $this->create_row( 'Row' );
		add_option( Migrations::LOCK_OPTION, time() + MINUTE_IN_SECONDS );

		( new Migrations() )->run();

		$this->assertTrue( DocumentPlacement::is_in_tree( $row ) );
		$this->assertFalse( get_option( Migrations::VERSION_OPTION ) );
	}

	public function is_outside_tree( int $document_id ): bool {
		return ! DocumentPlacement::is_in_tree( $document_id );
	}

	private function create_document( string $title, int $parent_id = 0, string $status = 'private' ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => $title,
				'post_parent' => $parent_id,
			)
		);
	}

	/**
	 * A row as Cortext 0.4 stored it: a trait, and no mark.
	 *
	 * @param string $title     Row title.
	 * @param int    $parent_id Parent document id.
	 * @param string $status    Post status.
	 */
	private function create_row( string $title, int $parent_id = 0, string $status = 'private' ): int {
		$id = $this->create_document( $title, $parent_id, $status );
		wp_set_object_terms( $id, array( TraitTaxonomy::term_id_for_trait( $this->collection ) ), TraitTaxonomy::TAXONOMY, false );
		return $id;
	}
}
