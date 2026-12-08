<?php
/**
 * Tests for the kind-of routes of Cortext\Rest\DocumentsController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\Documents\KindOfBackfill;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Field;
use Cortext\Rest\DocumentsController;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

final class Test_Rest_Kind_Of extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new DocumentIdentity() )->register();
		$trait_taxonomy = new TraitTaxonomy();
		$trait_taxonomy->register_taxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$archive_cascade = new ArchiveCascade();
		$archive_cascade->register_status();
		$archive_cascade->register_meta();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new DocumentsController() )->register();
		do_action( 'rest_api_init' );

		wp_set_current_user( $this->create_user( 'administrator' ) );
	}

	public function tear_down(): void {
		delete_option( KindOfBackfill::PENDING_OPTION );
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_a_collection_starts_as_a_kind_of_nothing(): void {
		$authors = $this->create_collection( 'Authors' );

		$response = $this->get_kind_of( $authors );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame(
			array(
				'collections' => array(),
				'remaining'   => 0,
			),
			$response->get_data()
		);
	}

	public function test_put_makes_the_collection_a_kind_of_another_and_brings_its_documents(): void {
		$people  = $this->create_collection( 'People' );
		$authors = $this->create_collection( 'Authors' );
		$first   = $this->create_row( $authors, 'Ursula' );
		$second  = $this->create_row( $authors, 'Octavia' );

		$response = $this->put_kind_of( $authors, array( $people ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 0, $response->get_data()['remaining'] );
		$this->assertSame( array( $people ), array_column( $response->get_data()['collections'], 'id' ) );
		$this->assertSame( 'People', $response->get_data()['collections'][0]['title'] );
		$this->assertSame( array( $people ), TraitHierarchy::parents( $authors ) );
		$documents = new Documents();
		$this->assertSame( array( $authors, $people ), $documents->membership_ids( $first ) );
		$this->assertSame( array( $authors, $people ), $documents->membership_ids( $second ) );
		$this->assertSame( array( $people ), array_column( $this->get_kind_of( $authors )->get_data()['collections'], 'id' ) );
	}

	public function test_put_brings_documents_through_a_whole_chain(): void {
		$people    = $this->create_collection( 'People' );
		$authors   = $this->create_collection( 'Authors' );
		$novelists = $this->create_collection( 'Novelists' );
		$this->put_kind_of( $authors, array( $people ) );
		$row_id = $this->create_row( $novelists, 'Ursula' );

		$this->put_kind_of( $novelists, array( $authors ) );

		$this->assertSame(
			array( $novelists, $authors, $people ),
			( new Documents() )->membership_ids( $row_id )
		);
	}

	public function test_put_with_an_empty_list_clears_it_and_leaves_documents_as_they_are(): void {
		$people  = $this->create_collection( 'People' );
		$authors = $this->create_collection( 'Authors' );
		$row_id  = $this->create_row( $authors, 'Ursula' );
		$this->put_kind_of( $authors, array( $people ) );

		$response = $this->put_kind_of( $authors, array() );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array(), TraitHierarchy::parents( $authors ) );
		$this->assertEqualsCanonicalizing(
			array( $authors, $people ),
			( new Documents() )->membership_ids( $row_id )
		);
	}

	public function test_put_refuses_a_loop(): void {
		$people  = $this->create_collection( 'People' );
		$authors = $this->create_collection( 'Authors' );
		$this->put_kind_of( $authors, array( $people ) );

		$itself  = $this->put_kind_of( $people, array( $people ) );
		$through = $this->put_kind_of( $people, array( $authors ) );

		$this->assertSame( 400, $itself->get_status() );
		$this->assertSame( 'cortext_kind_of_cycle', $itself->get_data()['code'] );
		$this->assertSame( 400, $through->get_status() );
		$this->assertSame( 'cortext_kind_of_cycle', $through->get_data()['code'] );
		$this->assertSame( array(), TraitHierarchy::parents( $people ) );
	}

	public function test_two_saves_at_once_cannot_close_a_loop(): void {
		$people  = $this->create_collection( 'People' );
		$authors = $this->create_collection( 'Authors' );
		$row_id  = $this->create_row( $authors, 'Ursula' );

		// The second save runs to the end after the first one passed its check
		// and before it stores its link, like two requests arriving together.
		$second  = null;
		$overlap = function ( $check, $object_id, $meta_key ) use ( &$overlap, &$second, $authors, $people ) {
			if ( $authors === (int) $object_id && TraitHierarchy::META_KEY === $meta_key ) {
				remove_filter( 'add_post_metadata', $overlap, 5 );
				$second = $this->put_kind_of( $people, array( $authors ) );
			}
			return $check;
		};
		add_filter( 'add_post_metadata', $overlap, 5, 3 );

		$first = $this->put_kind_of( $authors, array( $people ) );

		$this->assertSame( 200, $second->get_status() );
		$this->assertSame( 409, $first->get_status() );
		$this->assertSame( 'cortext_kind_of_cycle', $first->get_data()['code'] );
		$this->assertSame( array(), TraitHierarchy::parents( $authors ) );
		$this->assertSame( array( $authors ), TraitHierarchy::parents( $people ) );
		$this->assertSame( array( $authors ), ( new Documents() )->membership_ids( $row_id ) );
	}

	public function test_put_refuses_a_collection_that_is_archived_or_in_trash(): void {
		$archived = $this->create_collection( 'Archived' );
		$trashed  = $this->create_collection( 'Trashed' );
		$authors  = $this->create_collection( 'Authors' );
		$this->set_status( $archived, Documents::STATUS_ARCHIVED );
		$this->set_status( $trashed, Documents::STATUS_TRASH );

		foreach ( array( $archived, $trashed ) as $retired ) {
			$response = $this->put_kind_of( $authors, array( $retired ) );

			$this->assertSame( 409, $response->get_status() );
			$this->assertSame( 'cortext_kind_of_parent_retired', $response->get_data()['code'] );
		}
		$this->assertSame( array(), TraitHierarchy::parents( $authors ) );
	}

	public function test_put_refuses_a_target_that_is_not_a_collection(): void {
		$authors = $this->create_collection( 'Authors' );
		$row_id  = $this->create_row( $authors, 'Ursula' );

		$response = $this->put_kind_of( $authors, array( $row_id ) );

		$this->assertSame( 404, $response->get_status() );
		$this->assertSame( 'cortext_trait_not_found', $response->get_data()['code'] );
	}

	public function test_only_a_collection_can_be_a_kind_of_another(): void {
		$people = $this->create_collection( 'People' );
		$row_id = $this->create_row( $people, 'Ursula' );

		$response = $this->put_kind_of( $row_id, array( $people ) );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_kind_of_unsupported', $response->get_data()['code'] );
	}

	public function test_put_refuses_more_than_one_collection(): void {
		$people  = $this->create_collection( 'People' );
		$makers  = $this->create_collection( 'Makers' );
		$authors = $this->create_collection( 'Authors' );

		$response = $this->put_kind_of( $authors, array( $people, $makers ) );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( array(), TraitHierarchy::parents( $authors ) );
	}

	public function test_put_needs_permission_to_edit_both_collections(): void {
		$people  = $this->create_collection( 'People' );
		$authors = $this->create_collection( 'Authors' );

		wp_set_current_user( $this->create_user( 'author' ) );
		$own      = $this->create_collection( 'Mine' );
		$not_mine = $this->put_kind_of( $authors, array( $people ) );
		$to_other = $this->put_kind_of( $own, array( $people ) );

		$this->assertSame( 403, $not_mine->get_status() );
		$this->assertSame( 403, $to_other->get_status() );
		$this->assertSame( 'cortext_kind_of_forbidden', $to_other->get_data()['code'] );
		$this->assertSame( array(), TraitHierarchy::parents( $own ) );
	}

	public function test_put_needs_permission_on_what_the_picked_collection_is_a_kind_of(): void {
		$people = $this->create_collection( 'People' );

		wp_set_current_user( $this->create_user( 'author' ) );
		$authors   = $this->create_collection( 'Authors' );
		$novelists = $this->create_collection( 'Novelists' );
		$row_id    = $this->create_row( $novelists, 'Ursula' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );

		$response = $this->put_kind_of( $novelists, array( $authors ) );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'cortext_kind_of_forbidden', $response->get_data()['code'] );
		$this->assertSame( array(), TraitHierarchy::parents( $novelists ) );
		$this->assertSame( array( $novelists ), ( new Documents() )->membership_ids( $row_id ) );
	}

	public function test_someone_who_can_read_a_collection_can_see_what_it_is_a_kind_of(): void {
		$people  = $this->create_collection( 'People' );
		$authors = $this->create_collection( 'Authors' );
		$this->put_kind_of( $authors, array( $people ) );
		$this->set_status( $authors, 'publish' );

		wp_set_current_user( $this->create_user( 'author' ) );
		$read  = $this->get_kind_of( $authors );
		$write = $this->put_kind_of( $authors, array() );

		$this->assertSame( 200, $read->get_status() );
		$this->assertSame( array( $people ), array_column( $read->get_data()['collections'], 'id' ) );
		$this->assertSame( 403, $write->get_status() );
	}

	public function test_a_locked_collection_keeps_its_link_but_still_brings_its_documents(): void {
		$people  = $this->create_collection( 'People' );
		$makers  = $this->create_collection( 'Makers' );
		$authors = $this->create_collection( 'Authors' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$row_id = $this->create_row( $authors, 'Ursula' );
		DocumentFreeze::freeze( $authors );

		$changed = $this->put_kind_of( $authors, array( $makers ) );
		$resumed = $this->put_kind_of( $authors, array( $people ) );

		$this->assertSame( 409, $changed->get_status() );
		$this->assertSame( 'cortext_document_frozen', $changed->get_data()['code'] );
		$this->assertSame( array( $people ), TraitHierarchy::parents( $authors ) );
		$this->assertSame( 200, $resumed->get_status() );
		$this->assertSame( array( $authors, $people ), ( new Documents() )->membership_ids( $row_id ) );
	}

	public function test_get_counts_the_documents_still_missing_the_collection(): void {
		$people  = $this->create_collection( 'People' );
		$authors = $this->create_collection( 'Authors' );
		$this->create_row( $authors, 'Ursula' );
		$this->create_row( $authors, 'Octavia' );
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );

		$before = $this->get_kind_of( $authors )->get_data()['remaining'];
		$this->put_kind_of( $authors, array( $people ) );
		$after = $this->get_kind_of( $authors )->get_data()['remaining'];

		$this->assertSame( 2, $before );
		$this->assertSame( 0, $after );
	}

	public function test_put_leaves_a_collection_with_documents_left_for_the_heartbeat(): void {
		$people  = $this->create_collection( 'People' );
		$authors = $this->create_collection( 'Authors' );
		for ( $i = 0; $i <= Documents::KIND_OF_BATCH_SIZE; $i++ ) {
			$this->create_row( $authors, 'Author ' . $i );
		}

		$first = $this->put_kind_of( $authors, array( $people ) );

		$this->assertSame( 1, $first->get_data()['remaining'] );
		$this->assertArrayHasKey( $authors, KindOfBackfill::pending() );

		$second = $this->put_kind_of( $authors, array( $people ) );

		$this->assertSame( 0, $second->get_data()['remaining'] );
		$this->assertSame( array(), KindOfBackfill::pending() );
	}

	private function get_kind_of( int $collection_id ): WP_REST_Response {
		return rest_do_request(
			new WP_REST_Request( 'GET', '/cortext/v1/documents/' . $collection_id . '/kind-of' )
		);
	}

	private function put_kind_of( int $collection_id, array $collection_ids ): WP_REST_Response {
		$request = new WP_REST_Request( 'PUT', '/cortext/v1/documents/' . $collection_id . '/kind-of' );
		$request->set_param( 'collection_ids', $collection_ids );
		return rest_do_request( $request );
	}

	private function set_status( int $post_id, string $status ): void {
		wp_update_post(
			array(
				'ID'          => $post_id,
				'post_status' => $status,
			)
		);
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

	private function create_collection( string $title ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
			)
		);

		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Title',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		add_post_meta( $id, 'cortext_fields', (string) $field_id );

		return $id;
	}

	private function create_row( int $collection_id, string $title ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
			)
		);
		wp_set_object_terms( $id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, false );

		return $id;
	}
}
