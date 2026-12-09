<?php
/**
 * Tests for Cortext\Rest\VisibilityController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\PostType\Document;
use Cortext\Rest\VisibilityController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

final class Test_Rest_Visibility_Controller extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new VisibilityController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_each_document_says_how_the_web_sees_it(): void {
		$editor_id = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );

		$page_id       = $this->create_document( $editor_id, 'publish', 'Handbook' );
		$collection_id = $this->create_collection( $editor_id, 'publish', 'Books' );
		$row_id        = $this->create_row( $editor_id, $collection_id, 'Dune' );
		$draft_id      = $this->create_document( $editor_id, 'draft', 'Ideas' );

		$items = $this->items_by_id( $this->visibility() );

		$this->assertSame( 'public', $items[ $page_id ]['visibility'] );
		$this->assertSame( 'document', $items[ $page_id ]['type'] );
		$this->assertNotSame( '', $items[ $page_id ]['link'] );
		$this->assertSame( 'collection', $items[ $collection_id ]['type'] );
		$this->assertSame( 'through', $items[ $row_id ]['visibility'] );
		$this->assertSame( array( $collection_id ), array_column( $items[ $row_id ]['through'], 'id' ) );
		$this->assertSame( '', $items[ $row_id ]['link'] );
		$this->assertSame( 'private', $items[ $draft_id ]['visibility'] );
	}

	public function test_filters_by_visibility(): void {
		$editor_id = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );

		$page_id       = $this->create_document( $editor_id, 'publish', 'Handbook' );
		$collection_id = $this->create_collection( $editor_id, 'publish', 'Books' );
		$row_id        = $this->create_row( $editor_id, $collection_id, 'Dune' );
		$private_id    = $this->create_document( $editor_id, 'private', 'Ideas' );

		$this->assertEqualsCanonicalizing( array( $page_id, $collection_id ), $this->ids( $this->visibility( array( 'visibility' => 'public' ) ) ) );
		$this->assertSame( array( $row_id ), $this->ids( $this->visibility( array( 'visibility' => 'through' ) ) ) );
		$this->assertSame( array( $private_id ), $this->ids( $this->visibility( array( 'visibility' => 'private' ) ) ) );
	}

	public function test_rows_of_a_collection_showing_only_published_rows_stay_private(): void {
		$editor_id = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );

		$collection_id = $this->create_collection( $editor_id, 'publish', 'Books' );
		$row_id        = $this->create_row( $editor_id, $collection_id, 'Dune' );
		update_post_meta( $collection_id, Document::PUBLIC_ROWS_META, 'published' );

		$this->assertSame( array(), $this->ids( $this->visibility( array( 'visibility' => 'through' ) ) ) );
		$this->assertSame( array( $row_id ), $this->ids( $this->visibility( array( 'visibility' => 'private' ) ) ) );
		$this->assertSame( 'private', $this->items_by_id( $this->visibility() )[ $row_id ]['visibility'] );
	}

	public function test_without_published_collections_nothing_is_public_through_one(): void {
		$editor_id = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );

		$collection_id = $this->create_collection( $editor_id, 'private', 'Books' );
		$row_id        = $this->create_row( $editor_id, $collection_id, 'Dune' );

		$this->assertSame( array(), $this->ids( $this->visibility( array( 'visibility' => 'through' ) ) ) );
		$this->assertEqualsCanonicalizing( array( $collection_id, $row_id ), $this->ids( $this->visibility( array( 'visibility' => 'private' ) ) ) );
	}

	public function test_authors_see_only_their_own_documents(): void {
		$editor_id = $this->create_user( 'editor' );
		$author_id = $this->create_user( 'author' );

		$this->create_document( $editor_id, 'publish', 'Handbook' );
		$own_id = $this->create_document( $author_id, 'private', 'Notes' );

		wp_set_current_user( $author_id );
		$this->assertSame( array( $own_id ), $this->ids( $this->visibility() ) );
	}

	public function test_pages_on_the_server(): void {
		$editor_id = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );
		foreach ( array( 'One', 'Two', 'Three' ) as $title ) {
			$this->create_document( $editor_id, 'private', $title );
		}

		$data = $this->visibility(
			array(
				'per_page' => 2,
				'page'     => 2,
			)
		)->get_data();
		$this->assertSame( 3, $data['total'] );
		$this->assertSame( 2, $data['totalPages'] );
		$this->assertCount( 1, $data['items'] );
	}

	public function test_people_who_cant_use_cortext_cant_ask(): void {
		wp_set_current_user( $this->create_user( 'contributor' ) );
		$this->assertSame( 403, $this->visibility()->get_status() );

		wp_set_current_user( 0 );
		$this->assertSame( 401, $this->visibility()->get_status() );
	}

	/**
	 * Asks the overview endpoint for one page.
	 *
	 * @param array<string, mixed> $params Query parameters.
	 */
	private function visibility( array $params = array() ): WP_REST_Response {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/visibility' );
		$request->set_query_params( $params );
		return rest_get_server()->dispatch( $request );
	}

	/**
	 * Document IDs in the response, in order.
	 *
	 * @param WP_REST_Response $response Overview response.
	 * @return int[]
	 */
	private function ids( WP_REST_Response $response ): array {
		return array_column( $response->get_data()['items'], 'id' );
	}

	/**
	 * Items in the response, keyed by document ID.
	 *
	 * @param WP_REST_Response $response Overview response.
	 * @return array<int, array<string, mixed>>
	 */
	private function items_by_id( WP_REST_Response $response ): array {
		return array_column( $response->get_data()['items'], null, 'id' );
	}

	private function create_collection( int $author_id, string $status, string $title ): int {
		$collection_id = $this->create_document( $author_id, $status, $title );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );
		return $collection_id;
	}

	private function create_row( int $author_id, int $collection_id, string $title ): int {
		$row_id = $this->create_document( $author_id, 'private', $title );
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );
		return $row_id;
	}

	private function create_document( int $author_id, string $status, string $title ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => $title,
				'post_author' => $author_id,
			)
		);
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( "cortext_{$role}_", false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
