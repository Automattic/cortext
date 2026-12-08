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
use Cortext\Membership;
use Cortext\Migrations;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_User;

final class Test_Migrations extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;
	use UserQueryByCapability;

	private int $collection;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new ArchiveCascade() )->register_status();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->install_user_query_by_capability();

		$this->collection = $this->create_document( 'Tasks' );
		( new TraitTaxonomy() )->ensure_mirror_term( $this->collection );
	}

	public function tear_down(): void {
		delete_option( Migrations::VERSION_OPTION );
		delete_option( Migrations::LOCK_OPTION );
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		$this->uninstall_user_query_by_capability();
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

	public function test_everyone_who_could_use_cortext_becomes_a_member(): void {
		MembersByRole::stop();
		update_option( Migrations::VERSION_OPTION, 1 );
		$users = array();
		foreach ( array( 'administrator', 'editor', 'author', 'author', 'contributor' ) as $role ) {
			$users[]             = (int) wp_insert_user(
				array(
					'user_login' => uniqid( "cortext_{$role}_", false ),
					'user_pass'  => 'password',
					'role'       => $role,
				)
			);
			$this->query_users[] = end( $users );
		}

		// Batches of two, so the authors land in separate batches.
		( new Migrations( 2 ) )->run();

		$added = array_map( static fn( int $id ): bool => Membership::was_added( new WP_User( $id ) ), $users );
		$this->assertSame( array( false, true, true, true, false ), $added );
		$this->assertSame( Migrations::DATA_VERSION, (int) get_option( Migrations::VERSION_OPTION ) );
	}

	public function test_a_fresh_install_stores_the_version_without_migrating(): void {
		wp_delete_post( $this->collection, true );

		( new Migrations() )->run();

		$this->assertSame( Migrations::DATA_VERSION, (int) get_option( Migrations::VERSION_OPTION ) );
	}

	public function test_a_site_on_the_current_version_skips_the_migrations(): void {
		update_option( Migrations::VERSION_OPTION, Migrations::DATA_VERSION );
		$row = $this->create_row( 'Row' );

		( new Migrations() )->run();

		$this->assertTrue( DocumentPlacement::is_in_tree( $row ) );
	}

	public function test_a_request_waits_while_another_one_holds_the_lock(): void {
		$row = $this->create_row( 'Row' );
		add_option( Migrations::LOCK_OPTION, time() );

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
