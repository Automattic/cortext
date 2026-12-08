<?php
/**
 * Tests for Cortext\PostType\DocumentPlacement: whether a document lives in
 * the page tree, and the rules that keep a row out of it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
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

	public function test_a_row_cannot_move_under_a_page_but_a_page_can(): void {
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

	private function create_document( array $params ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'title', 'Document ' . wp_generate_uuid4() );
		$request->set_param( 'status', 'private' );
		foreach ( $params as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
	}

	private function move( int $id, int $parent_id ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $id );
		$request->set_param( 'parent', $parent_id );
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
