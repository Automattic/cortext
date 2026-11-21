<?php
/**
 * Tests for Cortext\Taxonomy\TraitTaxonomy.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Rest\TraitTermsController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Taxonomy_Trait_Taxonomy extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private TraitTaxonomy $trait_taxonomy;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new Field() )->register_post_type();

		$this->trait_taxonomy = new TraitTaxonomy();
		$this->trait_taxonomy->register_taxonomy();

		// Wire the meta listeners directly; `register()` would queue them on
		// `init`, which has already fired in the test harness.
		add_action( 'added_post_meta', array( $this->trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $this->trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $this->trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $this->trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_taxonomy_constant_matches_expected_slug(): void {
		$this->assertSame( 'crtxt_trait', TraitTaxonomy::TAXONOMY );
	}

	public function test_register_taxonomy_attaches_to_document_post_type(): void {
		$this->assertTrue( taxonomy_exists( TraitTaxonomy::TAXONOMY ) );
		$this->assertContains(
			Document::POST_TYPE,
			(array) get_taxonomy( TraitTaxonomy::TAXONOMY )->object_type
		);
	}

	public function test_term_slug_for_trait_uses_document_id(): void {
		$this->assertSame( '42', TraitTaxonomy::term_slug_for_trait( 42 ) );
	}

	public function test_term_id_for_trait_returns_zero_when_missing(): void {
		$this->assertSame( 0, TraitTaxonomy::term_id_for_trait( 12345 ) );
	}

	public function test_term_id_for_trait_returns_wp_term_id_when_present(): void {
		$collection_id = $this->create_collection();

		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );

		$this->assertGreaterThan( 0, $term_id );
	}

	public function test_trait_id_for_term_returns_document_id(): void {
		$collection_id = $this->create_collection();
		$term_id       = TraitTaxonomy::term_id_for_trait( $collection_id );

		$this->assertSame( $collection_id, TraitTaxonomy::trait_id_for_term( $term_id ) );
	}

	public function test_trait_id_for_term_returns_zero_for_missing_term(): void {
		$this->assertSame( 0, TraitTaxonomy::trait_id_for_term( 99999 ) );
	}

	public function test_trait_id_for_term_returns_zero_for_malformed_slug(): void {
		// Insert a foreign term with a non-numeric slug into the in-memory
		// store, then verify the parser refuses it.
		$term_id = $this->memo_insert_term( 'Weird', 'not-a-number', TraitTaxonomy::TAXONOMY );

		$this->assertSame( 0, TraitTaxonomy::trait_id_for_term( $term_id ) );
	}

	public function test_trait_id_from_slug_parses_numeric_slugs(): void {
		$this->assertSame( 17, TraitTaxonomy::trait_id_from_slug( '17' ) );
	}

	public function test_trait_id_from_slug_rejects_non_numeric_slugs(): void {
		$this->assertSame( 0, TraitTaxonomy::trait_id_from_slug( 'foo' ) );
		$this->assertSame( 0, TraitTaxonomy::trait_id_from_slug( '12abc' ) );
		$this->assertSame( 0, TraitTaxonomy::trait_id_from_slug( '' ) );
		$this->assertSame( 0, TraitTaxonomy::trait_id_from_slug( '-5' ) );
	}

	public function test_sync_term_creates_mirror_on_first_cortext_fields_meta(): void {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Albums',
			)
		);
		// No term exists yet.
		$this->assertSame( 0, TraitTaxonomy::term_id_for_trait( $collection_id ) );

		add_post_meta( $collection_id, 'cortext_fields', '7' );

		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );

		$term = get_term( $term_id, TraitTaxonomy::TAXONOMY );
		$this->assertNotNull( $term );
		$this->assertSame( (string) $collection_id, $term->slug );
		$this->assertSame( "Trait {$collection_id}", $term->name );
	}

	public function test_sync_term_is_idempotent_across_multiple_cortext_fields_writes(): void {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Recipes',
			)
		);

		add_post_meta( $collection_id, 'cortext_fields', '1' );
		$first_term_id = TraitTaxonomy::term_id_for_trait( $collection_id );

		add_post_meta( $collection_id, 'cortext_fields', '2' );
		add_post_meta( $collection_id, 'cortext_fields', '3' );

		$this->assertSame( $first_term_id, TraitTaxonomy::term_id_for_trait( $collection_id ) );
	}

	public function test_sync_term_keeps_mirror_when_collection_loses_fields(): void {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Goes away',
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', '11' );
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );

		// Field reorder and similar bulk edits wipe `cortext_fields` and
		// re-add the entries in a new order. The reconciler must not delete
		// the term during that gap, or `wp_delete_term` would cascade and
		// strip every row→collection relationship.
		\WorDBless\PostMeta::init()->clear_all_meta_for_object( $collection_id );
		$this->trait_taxonomy->ensure_mirror_term( $collection_id );

		$this->assertSame( $term_id, TraitTaxonomy::term_id_for_trait( $collection_id ) );
	}

	public function test_sync_term_ignores_meta_on_other_post_types(): void {
		$foreign_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Foreign',
			)
		);
		add_post_meta( $foreign_id, 'cortext_fields', '1' );

		$this->assertSame( 0, TraitTaxonomy::term_id_for_trait( $foreign_id ) );
	}

	public function test_ensure_mirror_term_does_not_recreate_an_existing_term(): void {
		$collection_id = $this->create_collection();
		$first_term_id = TraitTaxonomy::term_id_for_trait( $collection_id );

		$this->trait_taxonomy->ensure_mirror_term( $collection_id );

		$this->assertSame( $first_term_id, TraitTaxonomy::term_id_for_trait( $collection_id ) );
	}

	public function test_permanent_delete_removes_the_mirror_term(): void {
		$collection_id = $this->create_collection();
		$this->assertGreaterThan( 0, TraitTaxonomy::term_id_for_trait( $collection_id ) );

		wp_delete_post( $collection_id, true );

		$this->assertSame( 0, TraitTaxonomy::term_id_for_trait( $collection_id ) );
	}

	public function test_all_trait_ids_follows_terms_created_and_deleted_in_the_same_request(): void {
		$this->assertSame( array(), TraitTaxonomy::all_trait_ids() );

		$collection_id = $this->create_collection();
		$this->assertSame( array( $collection_id ), TraitTaxonomy::all_trait_ids() );
		$this->assertTrue( TraitTaxonomy::is_trait_id( $collection_id ) );

		wp_delete_term( TraitTaxonomy::term_id_for_trait( $collection_id ), TraitTaxonomy::TAXONOMY );
		$this->assertSame( array(), TraitTaxonomy::all_trait_ids() );
		$this->assertFalse( TraitTaxonomy::is_trait_id( $collection_id ) );
	}

	public function test_trash_keeps_the_mirror_term_intact(): void {
		$collection_id = $this->create_collection();
		$term_id       = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );

		wp_trash_post( $collection_id );

		$this->assertSame(
			$term_id,
			TraitTaxonomy::term_id_for_trait( $collection_id ),
			'Trashed collections keep their mirror term so a restore reattaches the rows.'
		);
	}

	public function test_nobody_writes_collection_terms_through_rest(): void {
		$this->start_rest_server();
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection();
		$document_id   = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Plain page',
			)
		);
		$term_id       = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );

		foreach ( array( 'contributor', 'author', 'editor', 'administrator' ) as $role ) {
			wp_set_current_user( $this->create_user( $role ) );

			$create = new WP_REST_Request( 'POST', '/wp/v2/crtxt_trait' );
			$create->set_param( 'name', 'Made up' );
			$create->set_param( 'slug', (string) $document_id );
			$this->assertSame( 403, rest_do_request( $create )->get_status(), "{$role} create" );

			$update = new WP_REST_Request( 'POST', "/wp/v2/crtxt_trait/{$term_id}" );
			$update->set_param( 'slug', 'renamed' );
			$this->assertSame( 403, rest_do_request( $update )->get_status(), "{$role} update" );

			$delete = new WP_REST_Request( 'DELETE', "/wp/v2/crtxt_trait/{$term_id}" );
			$delete->set_param( 'force', true );
			$this->assertSame( 403, rest_do_request( $delete )->get_status(), "{$role} delete" );
		}

		$this->assertFalse( Document::is_collection( $document_id ) );
		$this->assertSame( $term_id, TraitTaxonomy::term_id_for_trait( $collection_id ) );
		$this->assertSame( (string) $collection_id, get_term( $term_id )->slug );
	}

	public function test_listing_collection_terms_needs_cortext_access(): void {
		$this->start_rest_server();

		wp_set_current_user( 0 );
		$this->assertSame( 401, rest_do_request( new WP_REST_Request( 'GET', '/wp/v2/crtxt_trait' ) )->get_status() );

		foreach ( array( 'subscriber', 'contributor' ) as $role ) {
			wp_set_current_user( $this->create_user( $role ) );
			$this->assertSame( 403, rest_do_request( new WP_REST_Request( 'GET', '/wp/v2/crtxt_trait' ) )->get_status(), $role );
		}

		// WorDBless can't count terms for a full list response, so check the
		// permission itself for someone who can use Cortext.
		wp_set_current_user( $this->create_user( 'author' ) );
		$controller = new TraitTermsController( TraitTaxonomy::TAXONOMY );
		$this->assertTrue( $controller->get_items_permissions_check( new WP_REST_Request( 'GET', '/wp/v2/crtxt_trait' ) ) );
	}

	public function test_people_who_use_cortext_read_collection_terms_in_edit_context(): void {
		$this->start_rest_server();
		$term_id = TraitTaxonomy::term_id_for_trait( $this->create_collection() );
		wp_set_current_user( $this->create_user( 'author' ) );
		$controller = new TraitTermsController( TraitTaxonomy::TAXONOMY );

		$list = new WP_REST_Request( 'GET', '/wp/v2/crtxt_trait' );
		$list->set_param( 'context', 'edit' );
		$this->assertTrue( $controller->get_items_permissions_check( $list ) );

		$response = rest_do_request( new WP_REST_Request( 'GET', "/wp/v2/crtxt_trait/{$term_id}" ) );
		$this->assertSame( 200, $response->get_status() );
		$item = new WP_REST_Request( 'GET', "/wp/v2/crtxt_trait/{$term_id}" );
		$item->set_param( 'id', $term_id );
		$item->set_param( 'context', 'edit' );
		$this->assertTrue( $controller->get_item_permissions_check( $item ) );
		$this->assertSame( 'edit', $item['context'] );

		wp_set_current_user( $this->create_user( 'contributor' ) );
		$this->assertSame( 403, $controller->get_item_permissions_check( $item )->get_error_data()['status'] );
	}

	private function start_rest_server(): void {
		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		do_action( 'rest_api_init' );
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

	private function create_collection(): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Collection ' . wp_generate_uuid4(),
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
}
