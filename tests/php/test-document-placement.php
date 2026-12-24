<?php
/**
 * Tests for Cortext\PostType\DocumentPlacement: whether a document lives in
 * the page tree, and the rules for moving documents into and out of it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\Migrations;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\DocumentWriteGuard;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Document_Placement extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		$document = new Document();
		$document->register_post_type();
		$document->register();
		( new TraitTaxonomy() )->register_taxonomy();
		( new DocumentPlacement() )->register();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		do_action( 'rest_api_init' );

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
		delete_option( Migrations::TOP_LEVEL_OPTION );
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_a_row_created_through_rest_lives_outside_the_tree(): void {
		$collection_id = $this->create_collection();

		$response = $this->create_document( array( 'cortext_trait' => $collection_id ) );

		$this->assertSame( 201, $response->get_status() );
		$this->assertFalse( $response->get_data()[ DocumentPlacement::REST_FIELD ] );
		$this->assertFalse( DocumentPlacement::is_in_tree( $response->get_data()['id'] ) );
	}

	public function test_pages_and_collections_live_in_the_tree(): void {
		$collection_id = $this->create_collection();

		$response = $this->create_document( array() );

		$this->assertTrue( $response->get_data()[ DocumentPlacement::REST_FIELD ] );
		$this->assertTrue( DocumentPlacement::is_in_tree( $collection_id ) );
	}

	public function test_a_row_cannot_be_created_under_a_page(): void {
		$collection_id = $this->create_collection();
		$page_id       = $this->create_document( array() )->get_data()['id'];

		$response = $this->create_document(
			array(
				'cortext_trait' => $collection_id,
				'parent'        => $page_id,
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_parent_outside_tree', $response->get_data()['code'] );
	}

	public function test_a_row_cannot_move_under_a_page_without_being_placed_in_the_tree(): void {
		$collection_id = $this->create_collection();
		$parent_id     = $this->create_document( array() )->get_data()['id'];
		$page_id       = $this->create_document( array() )->get_data()['id'];
		$row_id        = $this->create_document( array( 'cortext_trait' => $collection_id ) )->get_data()['id'];

		$row_move  = $this->move( $row_id, $parent_id );
		$page_move = $this->move( $page_id, $parent_id );

		$this->assertSame( 400, $row_move->get_status() );
		$this->assertSame( 'cortext_parent_outside_tree', $row_move->get_data()['code'] );
		$this->assertSame( 0, get_post( $row_id )->post_parent );
		$this->assertSame( 200, $page_move->get_status() );
		$this->assertSame( $parent_id, get_post( $page_id )->post_parent );
	}

	public function test_a_row_can_stay_at_the_top_level(): void {
		$collection_id = $this->create_collection();
		$row_id        = $this->create_document( array( 'cortext_trait' => $collection_id ) )->get_data()['id'];

		$this->assertSame( 200, $this->move( $row_id, 0 )->get_status() );
	}

	public function test_a_row_placed_in_the_tree_goes_under_a_page_and_keeps_its_traits(): void {
		$collection_id = $this->create_collection();
		$parent_id     = $this->create_document( array() )->get_data()['id'];
		$row_id        = $this->create_document( array( 'cortext_trait' => $collection_id ) )->get_data()['id'];

		$response = $this->move( $row_id, $parent_id, array( DocumentPlacement::REST_FIELD => true ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertTrue( $response->get_data()[ DocumentPlacement::REST_FIELD ] );
		$this->assertSame( $parent_id, get_post( $row_id )->post_parent );
		$this->assertSame(
			array( (string) $collection_id ),
			wp_get_object_terms( $row_id, TraitTaxonomy::TAXONOMY, array( 'fields' => 'slugs' ) )
		);
	}

	public function test_a_row_can_be_placed_at_the_top_level_of_the_tree(): void {
		$collection_id = $this->create_collection();
		$row_id        = $this->create_document( array( 'cortext_trait' => $collection_id ) )->get_data()['id'];

		$response = $this->move( $row_id, 0, array( DocumentPlacement::REST_FIELD => true ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertTrue( DocumentPlacement::is_in_tree( $row_id ) );
	}

	public function test_a_page_with_a_trait_leaves_the_tree_and_its_place_in_it(): void {
		$collection_id = $this->create_collection();
		$parent_id     = $this->create_document( array() )->get_data()['id'];
		$page_id       = $this->create_document(
			array(
				'parent'     => $parent_id,
				'menu_order' => 3,
			)
		)->get_data()['id'];
		( new Documents() )->set_memberships( $page_id, array( $collection_id ) );

		$response = $this->update( $page_id, array( DocumentPlacement::REST_FIELD => false ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertFalse( $response->get_data()[ DocumentPlacement::REST_FIELD ] );
		$this->assertSame( 0, get_post( $page_id )->post_parent );
		$this->assertSame( 0, get_post( $page_id )->menu_order );
		$this->assertSame( array( $collection_id ), ( new Documents() )->membership_ids( $page_id ) );
	}

	public function test_a_page_needs_a_live_trait_to_leave_the_tree(): void {
		$collection_id = $this->create_collection();
		$plain_id      = $this->create_document( array() )->get_data()['id'];
		$archived_id   = $this->create_document( array() )->get_data()['id'];
		( new Documents() )->set_memberships( $archived_id, array( $collection_id ) );
		wp_update_post(
			array(
				'ID'          => $collection_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		foreach ( array( $plain_id, $archived_id ) as $page_id ) {
			$response = $this->update( $page_id, array( DocumentPlacement::REST_FIELD => false ) );

			$this->assertSame( 'cortext_leave_tree_needs_trait', $response->get_data()['code'] ?? null, (string) $page_id );
			$this->assertTrue( DocumentPlacement::is_in_tree( $page_id ) );
		}
	}

	public function test_a_new_document_outside_the_tree_needs_a_trait(): void {
		$collection_id = $this->create_collection();

		$plain = $this->create_document( array( DocumentPlacement::REST_FIELD => false ) );
		$row   = $this->create_document(
			array(
				DocumentPlacement::REST_FIELD => false,
				'cortext_trait'               => $collection_id,
			)
		);

		$this->assertSame( 'cortext_leave_tree_needs_trait', $plain->get_data()['code'] ?? null );
		$this->assertSame( 201, $row->get_status() );
		$this->assertFalse( DocumentPlacement::is_in_tree( $row->get_data()['id'] ) );
	}

	public function test_a_page_leaves_the_tree_with_the_documents_inside_it(): void {
		$collection_id = $this->create_collection();
		$page_id       = $this->create_document( array() )->get_data()['id'];
		( new Documents() )->set_memberships( $page_id, array( $collection_id ) );
		$child_id   = $this->create_document( array( 'parent' => $page_id ) )->get_data()['id'];
		$trashed_id = $this->create_document( array( 'parent' => $page_id ) )->get_data()['id'];
		wp_trash_post( $trashed_id );

		$response = $this->update( $page_id, array( DocumentPlacement::REST_FIELD => false ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertFalse( DocumentPlacement::is_in_tree( $page_id ) );
		$this->assertSame( $page_id, get_post( $child_id )->post_parent );
		$this->assertSame( $page_id, get_post( $trashed_id )->post_parent );
	}

	public function test_a_row_with_a_page_inside_goes_into_the_tree_and_back(): void {
		$collection_id = $this->create_collection();
		$row_id        = $this->create_document( array( 'cortext_trait' => $collection_id ) )->get_data()['id'];
		$page_id       = $this->create_document( array( 'parent' => $row_id ) )->get_data()['id'];

		$this->move( $row_id, 0, array( DocumentPlacement::REST_FIELD => true ) );
		$response = $this->update( $row_id, array( DocumentPlacement::REST_FIELD => false ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertFalse( DocumentPlacement::is_in_tree( $row_id ) );
		$this->assertSame( $row_id, get_post( $page_id )->post_parent );
	}

	public function test_a_page_cannot_live_only_in_a_collection_inside_it(): void {
		$inside_id  = $this->create_collection();
		$outside_id = $this->create_collection();
		$page_id    = $this->create_document( array() )->get_data()['id'];
		$folder_id  = $this->create_document( array( 'parent' => $page_id ) )->get_data()['id'];
		$this->move( $inside_id, $folder_id );
		( new Documents() )->set_memberships( $page_id, array( $inside_id ) );

		$response = $this->update( $page_id, array( DocumentPlacement::REST_FIELD => false ) );
		$this->assertSame( 'cortext_leave_tree_holds_collection', $response->get_data()['code'] ?? null );
		$this->assertTrue( DocumentPlacement::is_in_tree( $page_id ) );

		( new Documents() )->set_memberships( $page_id, array( $inside_id, $outside_id ) );
		$this->assertSame( 200, $this->update( $page_id, array( DocumentPlacement::REST_FIELD => false ) )->get_status() );
	}

	public function test_a_collection_stays_in_the_tree(): void {
		$collection_id = $this->create_collection();

		$response = $this->update( $collection_id, array( DocumentPlacement::REST_FIELD => false ) );

		$this->assertSame( 'cortext_leave_tree_collection', $response->get_data()['code'] ?? null );
		$this->assertTrue( DocumentPlacement::is_in_tree( $collection_id ) );
	}

	public function test_a_row_can_send_back_that_it_is_outside_the_tree(): void {
		$collection_id = $this->create_collection();
		$row_id        = $this->create_document( array( 'cortext_trait' => $collection_id ) )->get_data()['id'];

		$response = $this->move( $row_id, 0, array( DocumentPlacement::REST_FIELD => false ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertFalse( DocumentPlacement::is_in_tree( $row_id ) );
	}

	public function test_a_page_can_move_in_and_out_of_a_row(): void {
		$collection_id = $this->create_collection();
		$row_id        = $this->create_document( array( 'cortext_trait' => $collection_id ) )->get_data()['id'];
		$page_id       = $this->create_document( array() )->get_data()['id'];

		$this->assertSame( 200, $this->move( $page_id, $row_id )->get_status() );
		$this->assertSame( $row_id, get_post( $page_id )->post_parent );
		$this->assertSame( 200, $this->move( $page_id, 0 )->get_status() );
		$this->assertSame( 0, get_post( $page_id )->post_parent );
	}

	public function test_pages_inside_a_row_stay_inside_it_when_it_is_placed_in_the_tree(): void {
		$collection_id = $this->create_collection();
		$row_id        = $this->create_document( array( 'cortext_trait' => $collection_id ) )->get_data()['id'];
		$page_id       = $this->create_document( array( 'parent' => $row_id ) )->get_data()['id'];

		$this->move( $row_id, 0, array( DocumentPlacement::REST_FIELD => true ) );

		$this->assertTrue( DocumentPlacement::is_in_tree( $row_id ) );
		$this->assertSame( $row_id, get_post( $page_id )->post_parent );
	}

	public function test_a_locked_row_can_still_be_placed_in_the_tree(): void {
		( new DocumentWriteGuard() )->register();
		$collection_id = $this->create_collection();
		$parent_id     = $this->create_document( array() )->get_data()['id'];
		$row_id        = $this->create_document( array( 'cortext_trait' => $collection_id ) )->get_data()['id'];
		DocumentFreeze::freeze( $row_id );

		$response = $this->move( $row_id, $parent_id, array( DocumentPlacement::REST_FIELD => true ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertTrue( DocumentPlacement::is_in_tree( $row_id ) );
	}

	public function test_the_top_level_mark_follows_moves(): void {
		$collection_id = $this->create_collection();
		$page_id       = $this->create_document( array() )->get_data()['id'];
		$child_id      = $this->create_document( array( 'parent' => $page_id ) )->get_data()['id'];
		$row_id        = $this->create_document( array( 'cortext_trait' => $collection_id ) )->get_data()['id'];

		$this->assertTrue( $this->is_marked( $collection_id ) );
		$this->assertTrue( $this->is_marked( $page_id ) );
		$this->assertFalse( $this->is_marked( $child_id ) );
		$this->assertFalse( $this->is_marked( $row_id ) );

		$this->move( $child_id, 0 );
		$this->move( $page_id, $child_id );
		$this->assertTrue( $this->is_marked( $child_id ) );

		DocumentPlacement::place_in_tree( $row_id );
		$this->assertTrue( $this->is_marked( $row_id ) );
		DocumentPlacement::place_outside_tree( $row_id );
		$this->assertFalse( $this->is_marked( $row_id ) );
	}

	public function test_a_page_gets_the_top_level_mark_when_its_meta_is_not_saved(): void {
		add_filter( 'update_post_metadata', $fail = static fn( $check, $id, $key ) => DocumentIdentity::META_KEY === $key ? false : $check, 20, 3 );
		$created = $this->create_document( array( 'meta' => array( DocumentIdentity::META_KEY => '{"type":"emoji","value":"🍋"}' ) ) );
		remove_filter( 'update_post_metadata', $fail, 20 );

		$this->assertSame( 500, $created->get_status() );
		$pages = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'fields'      => 'ids',
			)
		);
		$this->assertCount( 1, $pages );
		$this->assertTrue( $this->is_marked( $pages[0] ) );
	}

	public function test_pages_left_without_their_parent_get_the_top_level_mark(): void {
		$parent_id     = $this->create_document( array() )->get_data()['id'];
		$page_id       = $this->create_document( array( 'parent' => $parent_id ) )->get_data()['id'];
		$trashed_id    = $this->create_document( array( 'parent' => $parent_id ) )->get_data()['id'];
		$grandchild_id = $this->create_document( array( 'parent' => $page_id ) )->get_data()['id'];
		wp_trash_post( $trashed_id );

		// Only the documents right under a parent, whatever their status.
		$children = array(
			$parent_id => array( $page_id, $trashed_id ),
			$page_id   => array( $grandchild_id ),
		);
		$answer   = static fn( $results, $sql ) => preg_match( '/^SELECT ID FROM \S+ WHERE post_parent = (\d+) AND post_type = \'' . Document::POST_TYPE . '\'$/', $sql, $match )
			? array_map( static fn( int $id ): object => (object) array( 'ID' => $id ), $children[ (int) $match[1] ] ?? array() )
			: $results;
		add_filter( 'wordbless_wpdb_query_results', $answer, 20, 2 );
		wp_delete_post( $parent_id, true );
		remove_filter( 'wordbless_wpdb_query_results', $answer, 20 );

		$this->assertTrue( $this->is_marked( $page_id ) );
		$this->assertTrue( $this->is_marked( $trashed_id ) );
		$this->assertFalse( $this->is_marked( $grandchild_id ) );
	}

	public function test_the_top_level_query_uses_the_mark_only_once_every_document_has_it(): void {
		update_option( Migrations::TOP_LEVEL_OPTION, '0.1.0' );
		$this->assertStringNotContainsString( DocumentPlacement::TOP_LEVEL_META, $this->query_children_of( 0 ) );

		update_option( Migrations::TOP_LEVEL_OPTION, CORTEXT_VERSION );
		$this->assertStringContainsString( DocumentPlacement::TOP_LEVEL_META, $this->query_children_of( 0 ) );
		$this->assertStringNotContainsString( DocumentPlacement::TOP_LEVEL_META, $this->query_children_of( $this->create_collection() ) );
	}

	private function is_marked( int $id ): bool {
		return '' !== (string) get_post_meta( $id, DocumentPlacement::TOP_LEVEL_META, true );
	}

	/**
	 * Conditions of the query the sidebar makes for a branch.
	 *
	 * @param int $parent_id Document the branch hangs from, 0 for the top level.
	 */
	private function query_children_of( int $parent_id ): string {
		$conditions = '';
		$capture    = static function ( string $where ) use ( &$conditions ): string {
			$conditions = $where;
			return $where;
		};
		add_filter( 'posts_where', $capture, 20 );
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'parent', $parent_id );
		$request->set_param( 'cortext_in_tree', 1 );
		rest_do_request( $request );
		remove_filter( 'posts_where', $capture, 20 );
		return $conditions;
	}

	private function create_document( array $params ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'title', 'Document ' . wp_generate_uuid4() );
		$request->set_param( 'status', 'private' );
		foreach ( $params as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
	}

	private function update( int $id, array $params ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $id );
		foreach ( $params as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
	}

	private function move( int $id, int $parent_id, array $params = array() ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $id );
		$request->set_param( 'parent', $parent_id );
		foreach ( $params as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
	}

	private function create_collection(): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Collection',
			)
		);
		( new TraitTaxonomy() )->ensure_mirror_term( $id );
		return $id;
	}
}
