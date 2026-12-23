<?php
/**
 * Tests for who can see what in Cortext\Rest\DocumentSearchController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Rest\DocumentSearchController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Document_Search_Controller extends BaseTestCase {

	use DatabaseSlashing;
	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private int $admin;

	private int $author;

	public function set_up(): void {
		parent::set_up();
		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new Field() )->register_post_type();
		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->install_final_post_storage();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new DocumentSearchController() )->register();
		do_action( 'rest_api_init' );

		$this->admin  = $this->create_user( 'administrator' );
		$this->author = $this->create_user( 'author' );
	}

	public function tear_down(): void {
		$this->uninstall_database_slashing();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_needs_access_to_documents(): void {
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$this->assertSame( 403, $this->get( '' )->get_status() );
		$this->assertSame( 403, $this->get( '/filters' )->get_status() );
	}

	public function test_an_author_only_finds_and_counts_their_own_documents(): void {
		$this->create_document( $this->admin, 'Raises', 'The budget for next year.' );
		$mine = $this->create_document( $this->author, 'Offsite', 'The budget covers the train.' );

		wp_set_current_user( $this->author );
		$found = $this->get( '', array( 'search' => 'budget' ) )->get_data();

		$this->assertSame( array( $mine ), array_column( $found['documents'], 'id' ) );
		$this->assertSame( 1, $found['total'] );
	}

	public function test_a_mention_of_a_document_someone_cannot_read_is_not_searched_or_shown(): void {
		$secret  = $this->create_document( $this->admin, 'Salary review', 'Private.' );
		$mention = sprintf( '<a class="cortext-mention" data-crtxt-mention="%d" href="#">Salary review</a>', $secret );
		$this->create_document( $this->author, 'First weeks', "Ask about {$mention} and the train." );

		wp_set_current_user( $this->author );
		$this->assertSame( 0, $this->get( '', array( 'search' => 'salary' ) )->get_data()['total'] );
		$found = $this->get( '', array( 'search' => 'train' ) )->get_data();
		$this->assertStringNotContainsString( 'Salary', (string) wp_json_encode( $found ) );

		wp_set_current_user( $this->admin );
		$this->assertSame( 2, $this->get( '', array( 'search' => 'salary' ) )->get_data()['total'] );
	}

	public function test_the_filters_do_not_name_people_or_pages_someone_cannot_see(): void {
		$page = $this->create_document( $this->admin, 'Hidden page', '' );
		$this->create_document( $this->author, 'Mine', 'Inside it.', $page );

		wp_set_current_user( $this->author );
		$values = $this->get( '/filters' )->get_data();

		$this->assertSame( array( $this->author ), array_column( $values['people'], 'id' ) );
		$this->assertSame( array(), $values['places'] );
		$this->assertSame( 0, $this->get( '', array( 'within' => $page ) )->get_data()['total'] );
	}

	public function test_block_settings_are_not_searched(): void {
		wp_set_current_user( $this->admin );
		$this->create_document( $this->admin, 'Notice', '<!-- wp:paragraph {"backgroundColor":"amber"} --><p class="has-background-color">Closed on <strong>Thurs</strong>day.</p><!-- /wp:paragraph -->' );

		$this->assertSame( 0, $this->get( '', array( 'search' => 'color' ) )->get_data()['total'] );
		$this->assertSame( 1, $this->get( '', array( 'search' => 'thursday' ) )->get_data()['total'] );
	}

	private function get( string $path, array $params = array() ): \WP_REST_Response {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/document-search' . $path );
		$request->set_query_params( $params );
		return rest_do_request( $request );
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( $role ),
				'user_pass'  => 'pass',
				'role'       => $role,
			)
		);
	}

	private function create_document( int $author, string $title, string $content, int $page = 0 ): int {
		return (int) wp_insert_post(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_status'  => 'private',
				'post_author'  => $author,
				'post_title'   => $title,
				'post_content' => $content,
				'post_parent'  => $page,
			)
		);
	}
}
