<?php
/**
 * Tests for documents that hold each other: a row whose only live collection
 * sits inside that same row, directly or further down.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\PostType\TrashCascade;
use Cortext\Rest\DocumentsController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

final class Test_Trash_Loop extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	/** Far above what these small trees need, far below what fills the memory. */
	private const MAX_TRANSITIONS = 200;

	public function set_up(): void {
		parent::set_up();

		foreach ( array( 'wp_trash_post', 'untrashed_post', 'before_delete_post', 'transition_post_status', 'wp_untrash_post_status' ) as $hook ) {
			remove_all_filters( $hook );
		}

		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		$trait_taxonomy = new TraitTaxonomy();
		$trait_taxonomy->register_taxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$archive_cascade = new ArchiveCascade();
		$archive_cascade->register_status();
		$archive_cascade->register_meta();
		$archive_cascade->register();
		$trash_cascade = new TrashCascade();
		$trash_cascade->register();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new DocumentPlacement() )->register();
		( new DocumentsController( null, $trash_cascade, $archive_cascade ) )->register();
		do_action( 'rest_api_init' );

		$transitions = 0;
		$guard       = static function () use ( &$transitions ): void {
			if ( ++$transitions > self::MAX_TRANSITIONS ) {
				throw new \RuntimeException( 'The cascade does not end.' );
			}
		};
		foreach ( array( 'wp_trash_post', 'untrashed_post', 'before_delete_post' ) as $hook ) {
			add_action( $hook, $guard, 0 );
		}

		wp_set_current_user(
			(int) wp_insert_user(
				array(
					'user_login' => uniqid( 'cortext_', false ),
					'user_pass'  => 'password',
					'role'       => 'administrator',
				)
			)
		);
	}

	public function tear_down(): void {
		foreach ( array( 'wp_trash_post', 'untrashed_post', 'before_delete_post' ) as $hook ) {
			remove_all_actions( $hook );
		}
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_trashing_a_row_whose_only_trait_is_a_collection_inside_it_ends(): void {
		$outer_id = $this->create_collection();
		$row_id   = $this->create_row( $outer_id );
		$inner_id = $this->create_collection( $row_id );

		$request = new WP_REST_Request( 'PATCH', "/cortext/v1/documents/{$row_id}/traits" );
		$request->set_param( 'add', array( $inner_id ) );
		$request->set_param( 'remove', array( $outer_id ) );
		$this->assertSame( 200, rest_do_request( $request )->get_status() );

		$this->assertSame( 200, $this->trash( $row_id )->get_status() );
		$this->assert_trashed( $row_id, $inner_id );
	}

	public function test_trashing_a_collection_moved_inside_its_own_row_ends(): void {
		$collection_id = $this->create_collection();
		$row_id        = $this->create_row( $collection_id );

		$request = new WP_REST_Request( 'PUT', "/wp/v2/crtxt_documents/{$collection_id}" );
		$request->set_param( 'parent', $row_id );
		$this->assertSame( 200, rest_do_request( $request )->get_status() );

		$this->assertSame( 200, $this->trash( $collection_id )->get_status() );
		$this->assert_trashed( $row_id, $collection_id );
	}

	public function test_force_deleting_a_live_collection_inside_its_own_row_ends(): void {
		[ $row_id, $collection_id ] = $this->create_loop();
		$trashed_id                 = $this->create_collection();
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $trashed_id ) ), TraitTaxonomy::TAXONOMY, true );
		wp_trash_post( $trashed_id );

		wp_delete_post( $collection_id, true );

		$this->assertNull( get_post( $collection_id ) );
		$this->assert_trashed( $row_id );
		$this->assertSame( 200, $this->request_on( $trashed_id, 'restore' )->get_status() );
		$this->assert_live( $row_id, $trashed_id );
	}

	public function test_restoring_the_trashed_document_brings_the_loop_back(): void {
		foreach ( array( 0, 1 ) as $trashed ) {
			$loop = $this->create_loop();
			$this->trash( $loop[ $trashed ] );

			$response = $this->request_on( $loop[ $trashed ], 'restore' );

			$this->assertSame( 200, $response->get_status() );
			$this->assertEqualsCanonicalizing( $loop, $response->get_data()['restored'] );
			$this->assert_live( ...$loop );
			$this->assert_unmarked( ...$loop );
		}
	}

	public function test_restoring_from_the_other_side_brings_the_loop_and_its_pages_back(): void {
		foreach ( array( 0, 1 ) as $trashed ) {
			$loop        = $this->create_loop();
			$row_page_id = $this->create_page( $loop[0] );
			$other_row   = $this->create_row( $loop[1] );
			$all         = array( ...$loop, $row_page_id, $other_row );
			$this->assertEqualsCanonicalizing(
				array_diff( $all, array( $loop[ $trashed ] ) ),
				$this->trash( $loop[ $trashed ] )->get_data()['cascade_deleted']
			);
			$this->assert_trashed( ...$all );

			$response = $this->request_on( $loop[ 1 - $trashed ], 'restore' );

			$this->assertSame( 200, $response->get_status() );
			$this->assertEqualsCanonicalizing( $all, $response->get_data()['restored'] );
			$this->assert_live( ...$all );
			$this->assert_unmarked( ...$all );
		}
	}

	public function test_a_page_that_left_the_tree_is_trashed_and_restored_with_its_last_collection_inside_it(): void {
		foreach ( array( 0, 1 ) as $trashed ) {
			$page_id    = $this->create_page();
			$inner_id   = $this->create_collection( $page_id );
			$outer_id   = $this->create_collection();
			$subpage_id = $this->create_page( $page_id );
			( new Documents() )->set_memberships( $page_id, array( $inner_id ) );

			$this->assertSame( 400, $this->leave_tree( $page_id )->get_status(), 'Its only collection is inside it.' );
			( new Documents() )->set_memberships( $page_id, array( $inner_id, $outer_id ) );
			$this->assertSame( 200, $this->leave_tree( $page_id )->get_status() );
			( new Documents() )->set_memberships( $page_id, array( $inner_id ) );

			$loop = array( $page_id, $inner_id );
			$this->assertSame( 200, $this->trash( $loop[ $trashed ] )->get_status() );
			$this->assert_trashed( $page_id, $inner_id, $subpage_id );

			$this->assertSame( 200, $this->request_on( $loop[ 1 - $trashed ], 'restore' )->get_status() );
			$this->assert_live( $page_id, $inner_id, $subpage_id );
			$this->assertFalse( DocumentPlacement::is_in_tree( $page_id ) );
			$this->assertSame( $page_id, get_post( $subpage_id )->post_parent );
		}
	}

	public function test_a_loop_of_three_is_trashed_and_restored_from_any_side(): void {
		for ( $trashed = 0; $trashed < 3; $trashed++ ) {
			for ( $restored = 0; $restored < 3; $restored++ ) {
				$loop = $this->create_loop_of_three();
				$this->trash( $loop[ $trashed ] );
				$this->assert_trashed( ...$loop );

				$response = $this->request_on( $loop[ $restored ], 'restore' );

				$this->assertSame( 200, $response->get_status() );
				$this->assertEqualsCanonicalizing( $loop, $response->get_data()['restored'] );
				$this->assert_live( ...$loop );
			}
		}
	}

	public function test_a_loop_across_two_rows_is_trashed_and_restored(): void {
		$collection_a = $this->create_collection();
		$row_a        = $this->create_row( $collection_a );
		$collection_b = $this->create_collection( $row_a );
		$row_b        = $this->create_row( $collection_b );
		$loop         = array( $collection_a, $row_a, $collection_b, $row_b );
		$this->move( $collection_a, $row_b );

		$this->trash( $row_a );
		$this->assert_trashed( ...$loop );

		$this->assertSame( 200, $this->request_on( $row_b, 'restore' )->get_status() );
		$this->assert_live( ...$loop );
	}

	public function test_documents_trashed_one_by_one_can_still_be_restored(): void {
		[ $row_id, $collection_id ] = $this->create_loop();
		$other_id                   = $this->create_collection();
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $other_id ) ), TraitTaxonomy::TAXONOMY, true );
		$this->trash( $collection_id );
		$this->assert_live( $row_id );
		$this->trash( $row_id );
		wp_delete_post( $other_id, true );

		$this->assertSame( 200, $this->request_on( $row_id, 'restore' )->get_status() );
		$this->assert_live( $row_id, $collection_id );
	}

	public function test_a_row_is_restored_when_the_collection_inside_it_returns_to_archive(): void {
		foreach ( array( 0, 1 ) as $restored ) {
			$loop                       = $this->create_loop();
			[ $row_id, $collection_id ] = $loop;
			$other_id                   = $this->create_collection();
			wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $other_id ) ), TraitTaxonomy::TAXONOMY, true );
			$this->assertSame( 200, $this->request_on( $collection_id, 'archive' )->get_status() );
			$this->trash( $row_id );
			wp_delete_post( $other_id, true );

			$this->assertSame( 200, $this->request_on( $loop[ $restored ], 'restore' )->get_status() );
			$this->assert_live( $row_id );
			$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $collection_id ) );
			$this->assertSame( 200, $this->request_on( $collection_id, 'unarchive' )->get_status() );
			$this->assert_live( $row_id, $collection_id );
		}
	}

	public function test_an_archived_loop_is_trashed_and_restored(): void {
		$loop = $this->create_loop();
		$this->assertSame( 200, $this->request_on( $loop[0], 'archive' )->get_status() );
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $loop[1] ) );

		$this->trash( $loop[0] );
		$this->assert_trashed( ...$loop );
		$this->assertSame( 200, $this->request_on( $loop[0], 'restore' )->get_status() );
		$this->assertSame( 200, $this->request_on( $loop[0], 'unarchive' )->get_status() );
		$this->assert_live( ...$loop );
	}

	public function test_documents_archived_one_by_one_can_still_be_unarchived(): void {
		foreach ( array( 0, 1 ) as $unarchived ) {
			$loop     = $this->create_loop();
			$other_id = $this->create_collection();
			wp_set_object_terms( $loop[0], array( TraitTaxonomy::term_id_for_trait( $other_id ) ), TraitTaxonomy::TAXONOMY, true );
			$this->request_on( $loop[1], 'archive' );
			$this->request_on( $loop[0], 'archive' );
			wp_delete_post( $other_id, true );
			$this->assert_trashed( ...$loop );
			$this->assertSame( 200, $this->request_on( $loop[0], 'restore' )->get_status() );

			$response = $this->request_on( $loop[ $unarchived ], 'unarchive' );

			$this->assertSame( 200, $response->get_status() );
			$this->assertEqualsCanonicalizing( $loop, $response->get_data()['restored'] );
			$this->assert_live( ...$loop );
		}
	}

	public function test_permanent_delete_removes_the_loop_from_either_side(): void {
		foreach ( array( 0, 1 ) as $trashed ) {
			$loop = $this->create_loop();
			$this->trash( $loop[ $trashed ] );

			$response = $this->request_on( $loop[ $trashed ], 'permanent-delete' );

			$this->assertSame( 200, $response->get_status() );
			$this->assertEqualsCanonicalizing( $loop, $response->get_data()['deleted'] );
			$this->assertNull( get_post( $loop[0] ) );
			$this->assertNull( get_post( $loop[1] ) );
		}
	}

	public function test_permanent_delete_removes_a_loop_of_three_from_any_side(): void {
		for ( $trashed = 0; $trashed < 3; $trashed++ ) {
			$loop = $this->create_loop_of_three();
			$this->trash( $loop[ $trashed ] );

			$response = $this->request_on( $loop[ $trashed ], 'permanent-delete' );

			$this->assertSame( 200, $response->get_status() );
			$this->assertEqualsCanonicalizing( $loop, $response->get_data()['deleted'] );
		}
	}

	public function test_deleting_the_collection_deletes_the_row_around_it_last(): void {
		[ $row_id, $collection_id ] = $this->create_loop();
		$deleted                    = array();
		add_action(
			'deleted_post',
			static function ( int $post_id ) use ( &$deleted ): void {
				$deleted[] = $post_id;
			}
		);

		wp_delete_post( $collection_id, true );
		remove_all_actions( 'deleted_post' );

		$this->assertSame( array( $collection_id, $row_id ), $deleted );
	}

	public function test_a_loop_marked_by_an_unfinished_cascade_can_be_emptied_from_trash(): void {
		$loop = $this->create_loop();
		update_post_meta( $loop[0], TrashCascade::COLLECTION_MARKER_META, $loop[1] );
		update_post_meta( $loop[1], TrashCascade::PARENT_MARKER_META, $loop[0] );

		$this->trash( $loop[0] );

		$this->assert_unmarked( $loop[0] );
		$response = rest_do_request( new WP_REST_Request( 'POST', '/cortext/v1/documents/empty-trash' ) );
		$this->assertEqualsCanonicalizing( $loop, $response->get_data()['deleted'] );
	}

	/**
	 * A row that lives only in a collection under a page inside it.
	 *
	 * @return int[] Row, page and collection ids.
	 */
	private function create_loop_of_three(): array {
		$collection_id = $this->create_collection();
		$row_id        = $this->create_row( $collection_id );
		$page_id       = $this->create_page( $row_id );
		$this->move( $collection_id, $page_id );
		return array( $row_id, $page_id, $collection_id );
	}

	private function move( int $id, int $parent_id ): void {
		wp_update_post(
			array(
				'ID'          => $id,
				'post_parent' => $parent_id,
			)
		);
	}

	private function leave_tree( int $id ): WP_REST_Response {
		$request = new WP_REST_Request( 'PUT', "/wp/v2/crtxt_documents/{$id}" );
		$request->set_param( DocumentPlacement::REST_FIELD, false );
		return rest_do_request( $request );
	}

	private function assert_unmarked( int ...$ids ): void {
		foreach ( $ids as $id ) {
			$this->assertSame( '', (string) get_post_meta( $id, TrashCascade::PARENT_MARKER_META, true ) );
			$this->assertSame( '', (string) get_post_meta( $id, TrashCascade::COLLECTION_MARKER_META, true ) );
		}
	}

	/**
	 * A row that lives only in a collection inside it.
	 *
	 * @return array{0:int,1:int} Row and collection ids.
	 */
	private function create_loop(): array {
		$collection_id = $this->create_collection();
		$row_id        = $this->create_row( $collection_id );
		$this->move( $collection_id, $row_id );
		return array( $row_id, $collection_id );
	}

	private function create_page( int $parent_id = 0 ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Document ' . wp_generate_uuid4(),
				'post_parent' => $parent_id,
			)
		);
	}

	private function create_collection( int $parent_id = 0 ): int {
		$id       = $this->create_page( $parent_id );
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Notes',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		add_post_meta( $id, 'cortext_fields', (string) $field_id );
		return $id;
	}

	private function create_row( int $collection_id ): int {
		$id = $this->create_page();
		wp_set_object_terms( $id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );
		DocumentPlacement::place_outside_tree( $id );
		return $id;
	}

	private function trash( int $id ): WP_REST_Response {
		return rest_do_request( new WP_REST_Request( 'DELETE', "/wp/v2/crtxt_documents/{$id}" ) );
	}

	private function request_on( int $id, string $action ): WP_REST_Response {
		return rest_do_request( new WP_REST_Request( 'POST', "/cortext/v1/documents/{$id}/{$action}" ) );
	}

	private function assert_trashed( int ...$ids ): void {
		foreach ( $ids as $id ) {
			$this->assertSame( Documents::STATUS_TRASH, get_post_status( $id ) );
		}
	}

	private function assert_live( int ...$ids ): void {
		foreach ( $ids as $id ) {
			$this->assertSame( 'private', get_post_status( $id ) );
		}
	}
}
