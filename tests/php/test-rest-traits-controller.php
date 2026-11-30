<?php
/**
 * Tests for Cortext\Rest\TraitsController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\Rest\TraitsController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Traits_Controller extends BaseTestCase {

	use InMemoryTermStore;
	use InMemoryPostsQuery;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new TraitsController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_counts_documents_in_every_live_status(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks = $this->create_collection( 'Tasks' );
		$this->create_row_in( array( $tasks ), 'draft' );
		$this->create_row_in( array( $tasks ), 'private' );
		$this->create_row_in( array( $tasks ), 'publish' );

		$trait = $this->trait_by_id( $tasks );

		$this->assertSame( 'Tasks', $trait['title'] );
		$this->assertSame( 3, $trait['documents'] );
	}

	public function test_skips_trashed_and_archived_documents(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks = $this->create_collection( 'Tasks' );
		$this->create_row_in( array( $tasks ) );
		$this->create_row_in( array( $tasks ), 'trash' );
		$this->create_row_in( array( $tasks ), Documents::STATUS_ARCHIVED );

		$this->assertSame( 1, $this->trait_by_id( $tasks )['documents'] );
	}

	public function test_lists_only_live_collections(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$live     = $this->create_collection( 'Live' );
		$trashed  = $this->create_collection( 'Trashed' );
		$archived = $this->create_collection( 'Archived' );
		wp_update_post(
			array(
				'ID'          => $trashed,
				'post_status' => 'trash',
			)
		);
		wp_update_post(
			array(
				'ID'          => $archived,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$ids = array_column( $this->get_traits()->get_data()['traits'], 'id' );

		$this->assertSame( array( $live ), $ids );
	}

	public function test_lists_every_trait_it_shares_documents_with_most_first(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks    = $this->create_collection( 'Tasks' );
		$projects = $this->create_collection( 'Projects' );
		$bugs     = $this->create_collection( 'Bugs' );
		$ideas    = $this->create_collection( 'Ideas' );
		$this->create_row_in( array( $tasks, $projects ) );
		$this->create_row_in( array( $tasks, $projects ) );
		$this->create_row_in( array( $tasks, $bugs ) );
		$this->create_row_in( array( $tasks, $ideas, $bugs ) );
		$this->create_row_in( array( $tasks, $ideas, $bugs ) );
		$this->create_row_in( array( $tasks ) );

		$trait = $this->trait_by_id( $tasks );

		$this->assertSame( 6, $trait['documents'] );
		$this->assertSame(
			array(
				array(
					'id'        => $bugs,
					'documents' => 3,
				),
				array(
					'id'        => $projects,
					'documents' => 2,
				),
				array(
					'id'        => $ideas,
					'documents' => 2,
				),
			),
			$trait['shared']
		);
		$this->assertSame( array(), $this->trait_by_id( $this->create_collection( 'Empty' ) )['shared'] );
	}

	public function test_reports_properties_and_the_pages_above_the_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$work  = $this->create_page( 'Work' );
		$board = $this->create_page( 'Projects board', $work );
		$tasks = $this->create_collection( 'Tasks', $board );
		add_post_meta( $tasks, 'cortext_fields', 101 );
		add_post_meta( $tasks, 'cortext_fields', 102 );

		$trait = $this->trait_by_id( $tasks );

		$this->assertSame( 2, $trait['properties'] );
		$this->assertSame( array( 'Work', 'Projects board' ), array_column( $trait['ancestors'], 'title' ) );
		$this->assertSame( array( $work, $board ), array_column( $trait['ancestors'], 'id' ) );
		$this->assertSame( "projects-board-{$board}", $trait['ancestors'][1]['path'] );
		$this->assertSame( 0, $this->trait_by_id( $this->create_collection( 'Tag' ) )['properties'] );
	}

	public function test_hides_collections_and_pages_the_user_cannot_read(): void {
		$author_id = $this->create_user( 'contributor' );
		$other_id  = $this->create_user( 'contributor' );
		$hidden    = $this->create_page( 'Someone else\'s plans', 0, $other_id );
		$mine      = $this->create_collection( 'Mine', $hidden, $author_id );
		$theirs    = $this->create_collection( 'Theirs', 0, $other_id );
		$this->create_row_in( array( $mine, $theirs ) );
		wp_set_current_user( $author_id );

		$traits = $this->get_traits()->get_data()['traits'];

		$this->assertSame( array( $mine ), array_column( $traits, 'id' ) );
		$this->assertSame( 1, $traits[0]['documents'] );
		$this->assertSame( array(), $traits[0]['shared'] );
		$this->assertSame( array(), $traits[0]['ancestors'] );
	}

	public function test_requires_a_user_who_can_edit_posts(): void {
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$this->assertSame( 403, $this->get_traits()->get_status() );
	}

	private function trait_by_id( int $id ): array {
		foreach ( $this->get_traits()->get_data()['traits'] as $trait ) {
			if ( $id === $trait['id'] ) {
				return $trait;
			}
		}
		$this->fail( "Trait {$id} is not listed." );
	}

	private function get_traits() {
		return rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/traits' ) );
	}

	private function create_page( string $title, int $parent_id = 0, int $author_id = 0 ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'post_parent' => $parent_id,
				'post_author' => $author_id ? $author_id : get_current_user_id(),
			)
		);
	}

	private function create_collection( string $title, int $parent_id = 0, int $author_id = 0 ): int {
		$collection_id = $this->create_page( $title, $parent_id, $author_id );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );
		return $collection_id;
	}

	private function create_row_in( array $collection_ids, string $status = 'private' ): int {
		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => 'Row',
			)
		);
		wp_set_object_terms(
			$row_id,
			array_map( array( TraitTaxonomy::class, 'term_id_for_trait' ), $collection_ids ),
			TraitTaxonomy::TAXONOMY,
			false
		);
		return $row_id;
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
