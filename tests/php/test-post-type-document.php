<?php
/**
 * Tests for Cortext\PostType\Document.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\PostType\TrashCascade;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;

final class Test_Post_Type_Document extends BaseTestCase {

	use DatabaseSlashing;
	use InMemoryPostsQuery;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new DocumentIdentity() )->register();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
	}

	public function tear_down(): void {
		$this->uninstall_database_slashing();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_post_type_constant_matches_expected_slug(): void {
		$this->assertSame( 'crtxt_document', Document::POST_TYPE );
	}

	public function test_register_post_type_registers_crtxt_document(): void {
		$this->assertTrue( post_type_exists( Document::POST_TYPE ) );
	}

	public function test_registered_post_type_uses_shell_for_editing_ui(): void {
		$object = get_post_type_object( Document::POST_TYPE );

		$this->assertNotNull( $object );
		$this->assertFalse( $object->show_ui, 'crtxt_document editing belongs in the Cortext shell, not in core admin screens.' );
		$this->assertFalse( $object->show_in_menu, 'show_in_menu stays false because navigation lives in the Cortext shell.' );
	}

	public function test_only_roles_that_can_publish_work_with_documents_and_fields(): void {
		$expected = array(
			'subscriber'    => false,
			'contributor'   => false,
			'author'        => true,
			'editor'        => true,
			'administrator' => true,
		);

		foreach ( $expected as $role => $allowed ) {
			$user_id = $this->create_user( $role );
			wp_set_current_user( $user_id );
			$own_draft = (int) wp_insert_post(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => 'draft',
					'post_author' => $user_id,
				)
			);

			foreach ( array( Document::POST_TYPE, Field::POST_TYPE ) as $post_type ) {
				$this->assertSame(
					$allowed,
					current_user_can( get_post_type_object( $post_type )->cap->create_posts ),
					"{$role} creating {$post_type}"
				);
			}
			$this->assertSame( $allowed, current_user_can( 'edit_post', $own_draft ), "{$role} editing their own draft" );
		}
	}

	public function test_registered_post_type_supports_cortext_document_capability(): void {
		$this->assertTrue( post_type_supports( Document::POST_TYPE, 'cortext-document' ) );
	}

	public function test_is_collection_returns_false_for_plain_document(): void {
		$page_id = $this->create_document();

		$this->assertFalse( Document::is_collection( $page_id ) );
	}

	public function test_is_collection_returns_true_when_mirror_term_exists(): void {
		$collection_id = $this->create_collection();

		// The mirror term is the collection's identity.
		$this->assertGreaterThan( 0, TraitTaxonomy::term_id_for_trait( $collection_id ) );
		$this->assertTrue( Document::is_collection( $collection_id ) );
	}

	public function test_is_collection_returns_true_for_empty_collection(): void {
		// A collection with no custom fields still defines a trait: designate it
		// directly and confirm the term-based identity holds.
		$collection_id = $this->create_document();
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );

		$this->assertGreaterThan( 0, TraitTaxonomy::term_id_for_trait( $collection_id ) );
		$this->assertTrue(
			Document::is_collection( $collection_id ),
			'A collection with no custom fields is still a collection.'
		);
		$this->assertSame( array(), Document::collection_field_ids( $collection_id ) );
	}

	public function test_is_collection_post_requires_matching_post_type(): void {
		$collection_id = $this->create_collection();
		$collection    = get_post( $collection_id );
		$this->assertNotNull( $collection );

		$foreign_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Foreign post',
			)
		);
		// Even with the meta present, a non-document post is not a collection.
		add_post_meta( $foreign_id, 'cortext_fields', '42' );
		$foreign = get_post( $foreign_id );

		$this->assertTrue( Document::is_collection_post( $collection ) );
		$this->assertFalse( Document::is_collection_post( $foreign ) );
	}

	public function test_collection_field_ids_returns_int_array(): void {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Collection',
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', '5' );
		add_post_meta( $collection_id, 'cortext_fields', '10' );
		// Garbage values are dropped.
		add_post_meta( $collection_id, 'cortext_fields', '0' );
		add_post_meta( $collection_id, 'cortext_fields', '-3' );

		$this->assertSame( array( 5, 10 ), Document::collection_field_ids( $collection_id ) );
	}

	public function test_collection_field_ids_returns_empty_for_non_collection(): void {
		$page_id = $this->create_document();

		$this->assertSame( array(), Document::collection_field_ids( $page_id ) );
	}

	public function test_prepare_meta_updates_accepts_fields_from_any_membership(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		[ $collection_a ]           = $this->create_collection_with_field();
		[ $collection_b, $field_b ] = $this->create_collection_with_field();
		$row_id                     = $this->create_row_in( $collection_a );
		$this->add_membership( $row_id, $collection_b );

		$request = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_documents/' . $row_id );
		$request->set_param( 'meta', array( 'field-' . $field_b => 'value from B' ) );

		$result = ( new Document() )->prepare_meta_updates( (object) array( 'ID' => $row_id ), $request );

		$this->assertNotInstanceOf(
			\WP_Error::class,
			$result,
			'A field belonging to a second membership is accepted; the union validation must not 400.'
		);
	}

	public function test_prepare_meta_updates_rejects_field_from_unrelated_collection(): void {
		[ $collection_a ] = $this->create_collection_with_field();
		$row_id           = $this->create_row_in( $collection_a );
		[ , $field_c ]    = $this->create_collection_with_field();

		$request = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_documents/' . $row_id );
		$request->set_param( 'meta', array( 'field-' . $field_c => 'nope' ) );

		$result = ( new Document() )->prepare_meta_updates( (object) array( 'ID' => $row_id ), $request );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_field_not_in_collection', $result->get_error_code() );
	}

	public function test_prepare_meta_updates_accepts_on_create_a_field_of_a_collection_the_trait_is_a_kind_of(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		[ $tasks, $status ] = $this->create_collection_with_field();
		[ $bugs ]           = $this->create_collection_with_field();
		TraitHierarchy::set_parents( $bugs, array( $tasks ) );

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_trait', $bugs );
		$request->set_param( 'meta', array( 'field-' . $status => 'Open' ) );

		$prepared = new \stdClass();
		$result   = ( new Document() )->prepare_meta_updates( $prepared, $request );

		$this->assertSame( $prepared, $result );
	}

	public function test_prepare_meta_updates_rejects_on_create_a_field_of_an_archived_collection_the_trait_is_a_kind_of(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		[ $tasks, $status ] = $this->create_collection_with_field();
		[ $bugs ]           = $this->create_collection_with_field();
		TraitHierarchy::set_parents( $bugs, array( $tasks ) );
		wp_update_post(
			array(
				'ID'          => $tasks,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_trait', $bugs );
		$request->set_param( 'meta', array( 'field-' . $status => 'Open' ) );

		$result = ( new Document() )->prepare_meta_updates( new \stdClass(), $request );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_field_not_in_collection', $result->get_error_code() );
	}

	public function test_prepare_meta_updates_rejects_on_create_a_field_of_an_uneditable_collection_the_trait_is_a_kind_of(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		[ $tasks, $status ] = $this->create_collection_with_field();
		wp_set_current_user( $this->create_user( 'author' ) );
		[ $bugs ] = $this->create_collection_with_field();
		TraitHierarchy::set_parents( $bugs, array( $tasks ) );

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_trait', $bugs );
		$request->set_param( 'meta', array( 'field-' . $status => 'Open' ) );

		$result = ( new Document() )->prepare_meta_updates( new \stdClass(), $request );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_field_collection_forbidden', $result->get_error_code() );
	}

	public function test_registered_field_meta_keeps_text_and_links_as_typed(): void {
		$url_field  = $this->create_field( 'url' );
		$text_field = $this->create_field( 'text' );
		$row_id     = $this->create_document();
		( new Document() )->register_field_meta();

		$url  = 'https://es.wikipedia.org/wiki/Espa%C3%B1a?q=a%20b';
		$text = "Temp < 5 y 50%de descuento\n";
		update_post_meta( $row_id, 'field-' . $url_field, $url );
		update_post_meta( $row_id, 'field-' . $text_field, $text );

		$this->assertSame( $url, get_post_meta( $row_id, 'field-' . $url_field, true ) );
		$this->assertSame( 'Temp < 5 y 50%de descuento', get_post_meta( $row_id, 'field-' . $text_field, true ) );
	}

	public function test_register_collection_meta_registers_cortext_fields(): void {
		( new Document() )->register_collection_meta();

		$registered = get_registered_meta_keys( 'post', Document::POST_TYPE );
		$this->assertArrayHasKey( 'cortext_fields', $registered );
		$this->assertFalse( $registered['cortext_fields']['single'] );
		$this->assertSame( 'sanitize_text_field', $registered['cortext_fields']['sanitize_callback'] );
		// Collection identity lives in the mirror term, not in a meta marker, so
		// no `cortext_collection` meta is registered.
		$this->assertArrayNotHasKey( 'cortext_collection', $registered );
	}

	public function test_register_collection_meta_registers_detail_layout(): void {
		( new Document() )->register_collection_meta();

		$registered = get_registered_meta_keys( 'post', Document::POST_TYPE );
		$this->assertArrayHasKey( 'cortext_detail_layout', $registered );
		$this->assertTrue( $registered['cortext_detail_layout']['single'] );
		$this->assertSame(
			array( Document::class, 'sanitize_detail_layout' ),
			$registered['cortext_detail_layout']['sanitize_callback']
		);
	}

	public function test_register_collection_meta_registers_singular_name(): void {
		( new Document() )->register_collection_meta();

		$registered = get_registered_meta_keys( 'post', Document::POST_TYPE );
		$this->assertArrayHasKey( Document::SINGULAR_NAME_META, $registered );
		$this->assertSame( 'string', $registered[ Document::SINGULAR_NAME_META ]['type'] );
		$this->assertTrue( $registered[ Document::SINGULAR_NAME_META ]['single'] );
		$this->assertTrue( $registered[ Document::SINGULAR_NAME_META ]['show_in_rest'] );
	}

	public function test_singular_name_is_saved_as_plain_text(): void {
		( new Document() )->register_collection_meta();
		$collection_id = $this->create_collection();

		update_post_meta( $collection_id, Document::SINGULAR_NAME_META, "  <b>Author</b>\n" );

		$this->assertSame( 'Author', get_post_meta( $collection_id, Document::SINGULAR_NAME_META, true ) );
	}

	public function test_title_name_is_registered_and_saved_as_plain_text(): void {
		( new Document() )->register_collection_meta();
		$collection_id = $this->create_collection();

		$registered = get_registered_meta_keys( 'post', Document::POST_TYPE );
		$this->assertTrue( $registered[ Document::TITLE_NAME_META ]['single'] );
		$this->assertTrue( $registered[ Document::TITLE_NAME_META ]['show_in_rest'] );

		update_post_meta( $collection_id, Document::TITLE_NAME_META, "  <b>Recipe</b>\n" );
		$this->assertSame( 'Recipe', get_post_meta( $collection_id, Document::TITLE_NAME_META, true ) );
	}

	public function test_register_collection_meta_registers_private_view_config(): void {
		( new Document() )->register_collection_meta();

		$registered = get_registered_meta_keys( 'post', Document::POST_TYPE );
		$this->assertArrayHasKey( 'cortext_view_config', $registered );
		$this->assertTrue( $registered['cortext_view_config']['single'] );
		$this->assertEmpty( $registered['cortext_view_config']['show_in_rest'] ?? false );
	}

	public function test_defines_trait_rest_field_reports_collection_state(): void {
		( new Document() )->register_rest_fields();

		$fields = $GLOBALS['wp_rest_additional_fields'][ Document::POST_TYPE ] ?? array();
		$this->assertArrayHasKey( 'cortext_defines_trait', $fields );
		$this->assertTrue( $fields['cortext_defines_trait']['schema']['readonly'] );
		$this->assertSame( 'boolean', $fields['cortext_defines_trait']['schema']['type'] );

		$callback      = $fields['cortext_defines_trait']['get_callback'];
		$collection_id = $this->create_collection();
		$page_id       = $this->create_document();
		$row_id        = $this->create_document();
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );

		$this->assertTrue( $callback( array( 'id' => $collection_id ) ) );
		$this->assertFalse( $callback( array( 'id' => $page_id ) ) );
		$this->assertFalse( $callback( array( 'id' => $row_id ) ) );
	}

	public function test_collection_rest_field_names_the_most_specific_collection(): void {
		( new Document() )->register_rest_fields();
		$callback = $GLOBALS['wp_rest_additional_fields'][ Document::POST_TYPE ]['cortext_row_collection']['get_callback'];

		$tasks_id = $this->create_collection();
		$bugs_id  = $this->create_collection();
		TraitHierarchy::set_parents( $bugs_id, array( $tasks_id ) );
		$row_id  = $this->create_document();
		$page_id = $this->create_document();
		// The inherited trait first, as term order can put it.
		wp_set_object_terms(
			$row_id,
			array( TraitTaxonomy::term_id_for_trait( $tasks_id ), TraitTaxonomy::term_id_for_trait( $bugs_id ) ),
			TraitTaxonomy::TAXONOMY
		);

		$this->assertSame( $bugs_id, $callback( array( 'id' => $row_id ) ) );
		$this->assertSame( 0, $callback( array( 'id' => $page_id ) ) );
	}

	public function test_defines_trait_rest_field_follows_mirror_term_changes_in_the_same_request(): void {
		( new Document() )->register_rest_fields();
		$callback = $GLOBALS['wp_rest_additional_fields'][ Document::POST_TYPE ]['cortext_defines_trait']['get_callback'];

		$collection_id = $this->create_collection();
		$page_id       = $this->create_document();
		$this->assertTrue( $callback( array( 'id' => $collection_id ) ) );
		$this->assertFalse( $callback( array( 'id' => $page_id ) ) );

		( new TraitTaxonomy() )->ensure_mirror_term( $page_id );
		$this->assertTrue( $callback( array( 'id' => $page_id ) ), 'A term created mid-request is seen on the next read.' );

		wp_delete_term( TraitTaxonomy::term_id_for_trait( $collection_id ), TraitTaxonomy::TAXONOMY );
		$this->assertFalse( $callback( array( 'id' => $collection_id ) ), 'A term deleted mid-request is seen on the next read.' );
		$this->assertTrue( $callback( array( 'id' => $page_id ) ) );
	}

	public function test_tree_children_rest_field_marks_parents_with_visible_children(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		( new Document() )->register_rest_fields();

		$fields = $GLOBALS['wp_rest_additional_fields'][ Document::POST_TYPE ] ?? array();
		$this->assertArrayHasKey( 'cortext_has_tree_children', $fields );
		$this->assertTrue( $fields['cortext_has_tree_children']['schema']['readonly'] );
		$this->assertSame( 'boolean', $fields['cortext_has_tree_children']['schema']['type'] );

		$callback = $fields['cortext_has_tree_children']['get_callback'];
		$parent   = $this->create_document();
		$child    = $this->create_document( array( 'post_parent' => $parent ) );
		$leaf     = $this->create_document();

		$this->assertTrue( $callback( array( 'id' => $parent ) ) );
		$this->assertFalse( $callback( array( 'id' => $child ) ) );
		$this->assertFalse( $callback( array( 'id' => $leaf ) ) );
	}

	public function test_tree_children_rest_field_counts_children_that_carry_traits(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		( new Document() )->register_rest_fields();

		$fields     = $GLOBALS['wp_rest_additional_fields'][ Document::POST_TYPE ] ?? array();
		$callback   = $fields['cortext_has_tree_children']['get_callback'];
		$collection = $this->create_collection();
		$parent     = $this->create_document();
		$page       = $this->create_document( array( 'post_parent' => $parent ) );
		wp_set_object_terms( $page, array( TraitTaxonomy::term_id_for_trait( $collection ) ), TraitTaxonomy::TAXONOMY );

		$this->assertTrue( $callback( array( 'id' => $parent ) ) );
	}

	public function test_sanitize_detail_layout_accepts_array_with_visible_entries(): void {
		$sanitized = Document::sanitize_detail_layout(
			array(
				'fields' => array(
					array(
						'field'   => 'field-12',
						'visible' => false,
					),
					array(
						'field'   => 'field-13',
						'visible' => true,
					),
				),
			)
		);

		$this->assertSame(
			array(
				'fields' => array(
					array(
						'field'   => 'field-12',
						'visible' => false,
					),
					array(
						'field'   => 'field-13',
						'visible' => true,
					),
				),
			),
			$sanitized
		);
	}

	public function test_sanitize_detail_layout_accepts_object_payload(): void {
		$payload = (object) array(
			'fields' => array(
				(object) array(
					'field'   => 'field-7',
					'visible' => true,
				),
			),
		);

		$sanitized = Document::sanitize_detail_layout( $payload );

		$this->assertSame(
			array(
				'fields' => array(
					array(
						'field'   => 'field-7',
						'visible' => true,
					),
				),
			),
			$sanitized
		);
	}

	public function test_sanitize_detail_layout_rejects_invalid_field_ids(): void {
		$sanitized = Document::sanitize_detail_layout(
			array(
				'fields' => array(
					array(
						'field'   => 'title',
						'visible' => true,
					),
					array(
						'field'   => 'field-abc',
						'visible' => true,
					),
					array(
						'field'   => 'field-0',
						'visible' => true,
					),
					array(
						'field'   => 'field-3',
						'visible' => true,
					),
					array(
						'field'   => 'modified_by',
						'visible' => false,
					),
				),
			)
		);

		$this->assertSame(
			array(
				array(
					'field'   => 'field-3',
					'visible' => true,
				),
			),
			$sanitized['fields']
		);
	}

	public function test_sanitize_detail_layout_deduplicates_by_field_id(): void {
		$sanitized = Document::sanitize_detail_layout(
			array(
				'fields' => array(
					array(
						'field'   => 'field-1',
						'visible' => false,
					),
					array(
						'field'   => 'field-1',
						'visible' => true,
					),
				),
			)
		);

		$this->assertCount( 1, $sanitized['fields'] );
		$this->assertSame( 'field-1', $sanitized['fields'][0]['field'] );
		$this->assertFalse( $sanitized['fields'][0]['visible'] );
	}

	public function test_sanitize_detail_layout_defaults_visible_to_true_when_missing(): void {
		$sanitized = Document::sanitize_detail_layout(
			array(
				'fields' => array(
					array( 'field' => 'field-9' ),
				),
			)
		);

		$this->assertTrue( $sanitized['fields'][0]['visible'] );
	}

	public function test_sanitize_detail_layout_coerces_visible_to_bool(): void {
		$sanitized = Document::sanitize_detail_layout(
			array(
				'fields' => array(
					array(
						'field'   => 'field-1',
						'visible' => '0',
					),
					array(
						'field'   => 'field-2',
						'visible' => 'true',
					),
				),
			)
		);

		$this->assertFalse( $sanitized['fields'][0]['visible'] );
		$this->assertTrue( $sanitized['fields'][1]['visible'] );
	}

	public function test_sanitize_detail_layout_returns_empty_fields_for_garbage(): void {
		$this->assertSame( array( 'fields' => array() ), Document::sanitize_detail_layout( 'nope' ) );
		$this->assertSame( array( 'fields' => array() ), Document::sanitize_detail_layout( null ) );
		$this->assertSame( array( 'fields' => array() ), Document::sanitize_detail_layout( array() ) );
	}

	public function test_register_field_meta_registers_each_field_with_correct_shape(): void {
		$text_field        = $this->create_field( 'text' );
		$multiselect_field = $this->create_field( 'multiselect' );
		$relation_field    = $this->create_field( 'relation' );
		$rollup_field      = $this->create_field( 'rollup' );

		( new Document() )->register_field_meta();

		$registered = get_registered_meta_keys( 'post', Document::POST_TYPE );

		$this->assertArrayHasKey( "field-{$text_field}", $registered );
		$this->assertTrue( $registered[ "field-{$text_field}" ]['single'] );

		$this->assertArrayHasKey( "field-{$multiselect_field}", $registered );
		$this->assertFalse( $registered[ "field-{$multiselect_field}" ]['single'] );

		$this->assertArrayHasKey( "field-{$relation_field}", $registered );
		$this->assertFalse( $registered[ "field-{$relation_field}" ]['single'] );
		$this->assertSame( 'integer', $registered[ "field-{$relation_field}" ]['type'] );

		$this->assertArrayHasKey( "field-{$rollup_field}", $registered );
		$this->assertTrue( $registered[ "field-{$rollup_field}" ]['single'] );
	}

	public function test_seed_data_view_block_inserts_owner_block(): void {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Collection seed',
			)
		);

		Document::seed_data_view_block( $collection_id );

		$collection = get_post( $collection_id );
		$this->assertNotNull( $collection );
		// WorDBless stores `post_content` slashed (it hooks `wp_insert_post_data`
		// which fires before WP unslashes). Match against the slashed shape so
		// the test reflects what the seed actually wrote.
		$this->assertStringContainsString( '<!-- wp:cortext/data-view', (string) $collection->post_content );
		$this->assertStringContainsString( '"collectionId":' . $collection_id, wp_unslash( (string) $collection->post_content ) );
	}

	public function test_seed_data_view_block_keeps_backslashes_in_existing_content(): void {
		$this->install_database_slashing();
		// Without `unfiltered_html`, kses rewrites the `&` in the markup.
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$url           = 'https://example.com/watch?v=1&t=2';
		$collection_id = (int) wp_insert_post(
			wp_slash(
				array(
					'post_type'    => Document::POST_TYPE,
					'post_status'  => 'private',
					'post_title'   => 'Becomes a collection',
					'post_content' => serialize_block(
						array(
							'blockName'    => 'core/embed',
							'attrs'        => array( 'url' => $url ),
							'innerBlocks'  => array(),
							'innerHTML'    => '',
							'innerContent' => array(),
						)
					),
				)
			)
		);
		$before        = (string) get_post( $collection_id )->post_content;
		$this->assertStringContainsString( '\u0026', $before );

		Document::seed_data_view_block( $collection_id );

		$after = (string) get_post( $collection_id )->post_content;
		$this->assertStringStartsWith( $before, $after );
		$blocks = array_column( parse_blocks( $after ), 'attrs', 'blockName' );
		$this->assertSame( $url, $blocks['core/embed']['url'] );
		$this->assertSame( $collection_id, $blocks['cortext/data-view']['collectionId'] );
	}

	public function test_data_view_owner_markup_locks_move_and_remove(): void {
		$blocks = parse_blocks( Document::build_data_view_block_markup( 123 ) );

		$this->assertCount( 1, $blocks );
		$this->assertSame( 'cortext/data-view', $blocks[0]['blockName'] );
		$this->assertSame( 123, $blocks[0]['attrs']['collectionId'] ?? null );
		$this->assertSame(
			array(
				'move'   => true,
				'remove' => true,
			),
			$blocks[0]['attrs']['lock'] ?? null
		);
	}

	public function test_seed_data_view_block_is_idempotent(): void {
		// Pre-stamp the canvas with the canonical (unslashed) markup so the
		// idempotency check matches even under WorDBless's storage quirk
		// (`get_post` returns the slashed shape on read).
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_status'  => 'private',
				'post_title'   => 'Seed once',
				'post_content' => '',
			)
		);
		$markup        = Document::build_data_view_block_markup( $collection_id );
		// Directly inject the canonical markup into the in-memory store, then
		// seed again to prove it bails out.
		$post               = get_post( $collection_id );
		$post->post_content = $markup;
		\WorDBless\Posts::init()->posts[ $collection_id ]->post_content = $markup;
		wp_cache_set( $collection_id, $post, 'posts' );

		// With the canonical markup in place, has_owner_data_view_block()
		// returns true and the seed should bail out.
		$this->assertTrue( Document::has_owner_data_view_block( $markup, $collection_id ) );
		Document::seed_data_view_block( $collection_id );

		$collection = get_post( $collection_id );
		$this->assertNotNull( $collection );
		$this->assertSame(
			1,
			substr_count( (string) $collection->post_content, '<!-- wp:cortext/data-view' ),
			'The data-view block should only appear once when the canvas already carries it.'
		);
	}

	public function test_seed_data_view_block_ignores_non_document_posts(): void {
		$foreign_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Foreign',
			)
		);

		Document::seed_data_view_block( $foreign_id );

		$foreign = get_post( $foreign_id );
		$this->assertNotNull( $foreign );
		$this->assertStringNotContainsString( '<!-- wp:cortext/data-view', (string) $foreign->post_content );
	}

	public function test_has_owner_data_view_block_returns_true_for_self_reference(): void {
		$markup = Document::build_data_view_block_markup( 42 );

		$this->assertTrue( Document::has_owner_data_view_block( $markup, 42 ) );
	}

	public function test_has_owner_data_view_block_returns_false_for_foreign_reference(): void {
		$markup = Document::build_data_view_block_markup( 99 );

		$this->assertFalse( Document::has_owner_data_view_block( $markup, 42 ) );
	}

	public function test_has_owner_data_view_block_returns_false_for_empty_content(): void {
		$this->assertFalse( Document::has_owner_data_view_block( '', 42 ) );
	}

	public function test_drop_foreign_root_data_views_keeps_self_referencing_block(): void {
		$blocks = parse_blocks(
			'<!-- wp:cortext/data-view {"collectionId":7,"align":"full"} /-->'
		);

		$this->assertSame( $blocks, Document::drop_foreign_root_data_views( $blocks, 7 ) );
	}

	public function test_drop_foreign_root_data_views_drops_block_pointing_elsewhere(): void {
		$blocks = parse_blocks(
			"<!-- wp:post-title /-->\n\n" .
			'<!-- wp:cortext/data-view {"collectionId":7,"align":"full"} /-->' . "\n\n" .
			'<!-- wp:cortext/data-view {"collectionId":42,"align":"full"} /-->'
		);

		$filtered    = Document::drop_foreign_root_data_views( $blocks, 7 );
		$named_kept  = $this->named_block_names( $filtered );
		$collections = $this->data_view_collection_ids( $filtered );

		$this->assertSame( array( 'core/post-title', 'cortext/data-view' ), $named_kept );
		$this->assertSame( array( 7 ), $collections );
	}

	public function test_drop_foreign_root_data_views_preserves_non_data_view_blocks(): void {
		$blocks = parse_blocks(
			"<!-- wp:paragraph -->\n<p>Body</p>\n<!-- /wp:paragraph -->\n\n" .
			'<!-- wp:cortext/data-view {"collectionId":9} /-->'
		);

		$filtered   = Document::drop_foreign_root_data_views( $blocks, 7 );
		$named_kept = $this->named_block_names( $filtered );

		$this->assertSame( array( 'core/paragraph' ), $named_kept );
	}

	/**
	 * Returns block names in order.
	 *
	 * @param array<int,array<string,mixed>> $blocks
	 * @return array<int,string>
	 */
	private function named_block_names( array $blocks ): array {
		$names = array();
		foreach ( $blocks as $block ) {
			$name = $block['blockName'] ?? null;
			if ( is_string( $name ) ) {
				$names[] = $name;
			}
		}
		return $names;
	}

	/**
	 * Returns data-view collection ids in order.
	 *
	 * @param array<int,array<string,mixed>> $blocks
	 * @return array<int,int>
	 */
	private function data_view_collection_ids( array $blocks ): array {
		$ids = array();
		foreach ( $blocks as $block ) {
			if ( 'cortext/data-view' === ( $block['blockName'] ?? null ) ) {
				$ids[] = (int) ( $block['attrs']['collectionId'] ?? 0 );
			}
		}
		return $ids;
	}

	public function test_strip_foreign_root_data_views_filters_collection_post_content(): void {
		$collection_id = $this->create_collection();
		$dirty         = "<!-- wp:post-title /-->\n\n" .
			'<!-- wp:cortext/data-view {"collectionId":' . $collection_id . '} /-->' . "\n\n" .
			'<!-- wp:cortext/data-view {"collectionId":9999} /-->';

		$data = ( new Document() )->strip_foreign_root_data_views(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_content' => wp_slash( $dirty ),
			),
			array( 'ID' => $collection_id )
		);

		$cleaned = wp_unslash( (string) $data['post_content'] );
		$this->assertSame( 1, substr_count( $cleaned, '<!-- wp:cortext/data-view' ) );
		$this->assertStringContainsString( '"collectionId":' . $collection_id, $cleaned );
		$this->assertStringNotContainsString( '"collectionId":9999', $cleaned );
	}

	public function test_strip_foreign_root_data_views_skips_pages_without_schema(): void {
		$page_id = $this->create_document();
		$content = "<!-- wp:post-title /-->\n\n" .
			'<!-- wp:cortext/data-view {"collectionId":9999} /-->';

		$data = ( new Document() )->strip_foreign_root_data_views(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_content' => wp_slash( $content ),
			),
			array( 'ID' => $page_id )
		);

		$this->assertStringContainsString( '"collectionId":9999', wp_unslash( (string) $data['post_content'] ) );
	}

	public function test_strip_foreign_root_data_views_skips_create_when_id_unknown(): void {
		$content = '<!-- wp:cortext/data-view {"collectionId":9999} /-->';

		$data = ( new Document() )->strip_foreign_root_data_views(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_content' => wp_slash( $content ),
			),
			array( 'ID' => 0 )
		);

		$this->assertSame( wp_slash( $content ), $data['post_content'] );
	}

	public function test_strip_foreign_root_data_views_skips_other_post_types(): void {
		$content = '<!-- wp:cortext/data-view {"collectionId":9999} /-->';

		$data = ( new Document() )->strip_foreign_root_data_views(
			array(
				'post_type'    => 'post',
				'post_content' => wp_slash( $content ),
			),
			array( 'ID' => 1 )
		);

		$this->assertSame( wp_slash( $content ), $data['post_content'] );
	}

	public function test_guard_placement_needs_edit_access_to_a_new_parent(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$others_page = $this->create_document();

		$author_id = $this->create_user( 'author' );
		wp_set_current_user( $author_id );
		$own_page = $this->create_document();

		$result = $this->guard_new_document( $others_page );
		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_parent_forbidden', $result->get_error_code() );

		$this->assertNotInstanceOf( \WP_Error::class, $this->guard_new_document( $own_page ) );

		// Saving a document that already sits there isn't a move.
		$child                 = $this->create_document(
			array(
				'post_parent' => $others_page,
				'post_author' => $author_id,
			)
		);
		$prepared              = new \stdClass();
		$prepared->ID          = $child;
		$prepared->post_parent = $others_page;
		$this->assertNotInstanceOf(
			\WP_Error::class,
			( new Document() )->guard_placement( $prepared )
		);
	}

	public function test_admin_screens_need_edit_access_to_a_new_parent(): void {
		$guard = array( new Document(), 'guard_admin_placement' );
		add_filter( 'wp_insert_post_parent', $guard, 10, 3 );
		wp_set_current_user( $this->create_user( 'editor' ) );
		$others_page = $this->create_document();
		wp_set_current_user( $this->create_user( 'author' ) );
		$own_page = $this->create_document();
		$page     = $this->create_document( array( 'post_parent' => $own_page ) );
		$move     = static function ( int $parent_id ) use ( $page ): int {
			wp_update_post(
				array(
					'ID'          => $page,
					'post_parent' => $parent_id,
				)
			);
			return (int) get_post( $page )->post_parent;
		};

		set_current_screen( 'edit.php' );
		try {
			$this->assertSame( $own_page, $move( $others_page ) );
			$this->assertSame( 0, (int) get_post( $this->create_document( array( 'post_parent' => $others_page ) ) )->post_parent );
			$this->assertSame( 0, $move( 0 ) );
			$this->assertSame( $own_page, $move( $own_page ) );

			// One already there keeps its place.
			set_current_screen( 'front' );
			$this->assertSame( $others_page, $move( $others_page ) );
			set_current_screen( 'edit.php' );
			$this->assertSame( $others_page, $move( $others_page ) );
		} finally {
			unset( $GLOBALS['current_screen'] );
			remove_filter( 'wp_insert_post_parent', $guard, 10 );
		}
	}

	/**
	 * Runs the placement guard for a new document under a parent.
	 *
	 * @param int $parent_id Requested parent.
	 * @return \stdClass|\WP_Error
	 */
	private function guard_new_document( int $parent_id ) {
		$prepared              = new \stdClass();
		$prepared->post_parent = $parent_id;
		return ( new Document() )->guard_placement( $prepared );
	}

	public function test_assign_trait_from_request_attaches_existing_term(): void {
		$collection_id = $this->create_collection();
		$row_id        = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'New row',
			)
		);

		$post    = get_post( $row_id );
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_trait', $collection_id );

		( new Document() )->assign_trait_from_request( $post, $request, true );

		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );
		$this->assertTrue( has_term( $term_id, TraitTaxonomy::TAXONOMY, $row_id ) );
	}

	public function test_assign_trait_from_request_brings_the_collections_the_trait_is_a_kind_of(): void {
		$people  = $this->create_collection();
		$authors = $this->create_collection();
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'New author',
			)
		);

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_trait', $authors );

		( new Document() )->assign_trait_from_request( get_post( $row_id ), $request, true );

		$this->assertSame( array( $authors, $people ), ( new Documents() )->membership_ids( $row_id ) );
	}

	public function test_assign_trait_from_request_designates_collection_from_param(): void {
		// `cortext_collection` is a transient creation param read straight off
		// the request body; it is not registered as meta. Setting it designates
		// the document a collection by creating its mirror term.
		$document_id = $this->create_document();
		$post        = get_post( $document_id );
		$this->assertFalse( Document::is_collection( $document_id ) );

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_collection', true );

		( new Document() )->assign_trait_from_request( $post, $request, true );

		$this->assertGreaterThan( 0, TraitTaxonomy::term_id_for_trait( $document_id ) );
		$this->assertTrue( Document::is_collection( $document_id ) );
		// The designation lives in the term, so no marker meta is written.
		$this->assertSame( '', (string) get_post_meta( $document_id, 'cortext_collection', true ) );
	}

	public function test_assign_trait_from_request_skips_when_no_trait_param(): void {
		$row_id  = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'No trait param',
			)
		);
		$post    = get_post( $row_id );
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );

		( new Document() )->assign_trait_from_request( $post, $request, true );

		$terms = wp_get_object_terms( $row_id, TraitTaxonomy::TAXONOMY, array( 'fields' => 'ids' ) );
		$this->assertSame( array(), $terms );
	}

	public function test_assign_trait_from_request_skips_when_term_missing(): void {
		$row_id  = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Missing term',
			)
		);
		$post    = get_post( $row_id );
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_trait', 99999 );

		( new Document() )->assign_trait_from_request( $post, $request, true );

		$terms = wp_get_object_terms( $row_id, TraitTaxonomy::TAXONOMY, array( 'fields' => 'ids' ) );
		$this->assertSame( array(), $terms );
	}

	public function test_membership_guard_allows_legacy_trait_on_create(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection();
		$prepared      = new \stdClass();
		$request       = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_trait', $collection_id );

		$result = ( new Document() )->validate_membership_update( $prepared, $request );

		$this->assertSame( $prepared, $result );
	}

	public function test_membership_guard_rejects_missing_trashed_or_archived_trait_on_create(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$trashed_collection = $this->create_collection();
		wp_update_post(
			array(
				'ID'          => $trashed_collection,
				'post_status' => 'trash',
			)
		);
		$archived_collection = $this->create_collection();
		wp_update_post(
			array(
				'ID'          => $archived_collection,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		foreach ( array( 99999, $trashed_collection, $archived_collection ) as $collection_id ) {
			$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
			$request->set_param( 'cortext_trait', $collection_id );

			$result = ( new Document() )->validate_membership_update( new \stdClass(), $request );

			$this->assertInstanceOf( \WP_Error::class, $result );
			$this->assertSame( 'cortext_trait_not_found', $result->get_error_code() );
			$this->assertSame( 404, $result->get_error_data()['status'] );
		}
	}

	public function test_membership_guard_requires_collection_permission_on_create(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$protected_collection = $this->create_collection();
		wp_set_current_user( $this->create_user( 'author' ) );
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_trait', $protected_collection );

		$result = ( new Document() )->validate_membership_update( new \stdClass(), $request );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_membership_collection_forbidden', $result->get_error_code() );
		$this->assertSame( 403, $result->get_error_data()['status'] );
	}

	public function test_membership_guard_requires_permission_on_the_collections_a_trait_brings(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		$people = $this->create_collection();
		wp_set_current_user( $this->create_user( 'author' ) );
		$authors = $this->create_collection();
		add_post_meta( $authors, TraitHierarchy::META_KEY, $people );
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_trait', $authors );

		$result = ( new Document() )->validate_membership_update( new \stdClass(), $request );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_membership_collection_forbidden', $result->get_error_code() );
		$this->assertSame( 403, $result->get_error_data()['status'] );
	}

	public function test_membership_guard_rejects_creating_collection_and_row_together(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection();
		$request       = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_trait', $collection_id );
		$request->set_param( 'cortext_collection', true );

		$result = ( new Document() )->validate_membership_update( new \stdClass(), $request );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_membership_unsupported', $result->get_error_code() );
		$this->assertSame( 400, $result->get_error_data()['status'] );
	}

	public function test_membership_guard_rejects_legacy_trait_on_update(): void {
		$prepared = (object) array( 'ID' => 123 );
		$request  = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_documents/123' );
		$request->set_param( 'id', 123 );
		$request->set_param( 'cortext_trait', 456 );

		$result = ( new Document() )->validate_membership_update( $prepared, $request );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_membership_endpoint_required', $result->get_error_code() );
		$this->assertSame( 400, $result->get_error_data()['status'] );
	}

	public function test_membership_guard_rejects_direct_taxonomy_writes(): void {
		foreach (
			array(
				array( new \stdClass(), new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' ) ),
				array( (object) array( 'ID' => 123 ), new WP_REST_Request( 'PUT', '/wp/v2/crtxt_documents/123' ) ),
			) as [ $prepared, $request ]
		) {
			$request->set_param( TraitTaxonomy::TAXONOMY, array( 7, 8 ) );

			$result = ( new Document() )->validate_membership_update( $prepared, $request );

			$this->assertInstanceOf( \WP_Error::class, $result );
			$this->assertSame( 'cortext_membership_endpoint_required', $result->get_error_code() );
		}
	}

	/**
	 * Core REST can make a document a collection through `cortext_collection`
	 * or by writing `cortext_fields`. Neither may turn a row or a page with
	 * traits into one.
	 *
	 * @dataProvider collection_conversion_params
	 *
	 * @param array<string,mixed> $params Request params that make a collection.
	 */
	public function test_membership_guard_refuses_turning_a_document_with_traits_into_a_collection( array $params ): void {
		$collection_id = $this->create_collection();
		$row_id        = $this->create_row_in( $collection_id );
		$page_id       = $this->create_document();
		$this->add_membership( $page_id, $collection_id );

		foreach ( array( $row_id, $page_id ) as $document_id ) {
			$request = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_documents/' . $document_id );
			$request->set_param( 'id', $document_id );
			foreach ( $params as $key => $value ) {
				$request->set_param( $key, $value );
			}

			$result = ( new Document() )->validate_membership_update( (object) array( 'ID' => $document_id ), $request );

			$this->assertInstanceOf( \WP_Error::class, $result );
			$this->assertSame( 'cortext_collection_unsupported', $result->get_error_code() );
			$this->assertSame( 400, $result->get_error_data()['status'] );
		}
	}

	/**
	 * A page without traits and an existing collection still take a schema.
	 *
	 * @dataProvider collection_conversion_params
	 *
	 * @param array<string,mixed> $params Request params that make a collection.
	 */
	public function test_membership_guard_lets_a_page_without_traits_or_a_collection_take_a_schema( array $params ): void {
		foreach ( array( $this->create_document(), $this->create_collection() ) as $document_id ) {
			$prepared = (object) array( 'ID' => $document_id );
			$request  = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_documents/' . $document_id );
			$request->set_param( 'id', $document_id );
			foreach ( $params as $key => $value ) {
				$request->set_param( $key, $value );
			}

			$this->assertSame( $prepared, ( new Document() )->validate_membership_update( $prepared, $request ) );
		}
	}

	/**
	 * Request params that make a document a collection.
	 *
	 * @return array<string,array{array<string,mixed>}>
	 */
	public static function collection_conversion_params(): array {
		return array(
			'cortext_collection' => array( array( 'cortext_collection' => true ) ),
			'cortext_fields'     => array( array( 'meta' => array( 'cortext_fields' => array( '12' ) ) ) ),
		);
	}

	public function test_assign_trait_from_request_does_not_change_membership_on_update(): void {
		$first_collection  = $this->create_collection();
		$second_collection = $this->create_collection();
		$row_id            = $this->create_row_in( $first_collection );
		$request           = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_documents/' . $row_id );
		$request->set_param( 'cortext_trait', $second_collection );

		( new Document() )->assign_trait_from_request( get_post( $row_id ), $request, false );

		$this->assertSame(
			array( $first_collection ),
			array_map(
				static fn( \WP_Post $collection ): int => (int) $collection->ID,
				( new \Cortext\Documents() )->find_traits_for_document( get_post( $row_id ) )
			)
		);
	}

	public function test_prepare_meta_updates_rejects_field_from_another_collection(): void {
		// `field-<id>` is registered globally on `crtxt_document`, so without
		// an extra check WP REST would accept writes for any field on any
		// row. The handler must reject the request when the field doesn't
		// belong to the row's collection.
		$source_collection_id = $this->create_collection();
		$other_collection_id  = $this->create_collection();
		$other_field_id       = $this->create_field( 'text' );
		add_post_meta( $other_collection_id, 'cortext_fields', (string) $other_field_id );

		$row_id         = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Source row',
			)
		);
		$source_term_id = TraitTaxonomy::term_id_for_trait( $source_collection_id );
		wp_set_object_terms( $row_id, array( $source_term_id ), TraitTaxonomy::TAXONOMY );

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $row_id );
		$request->set_param( 'id', $row_id );
		$request->set_param( 'meta', array( 'field-' . $other_field_id => 'sneaky' ) );

		$result = ( new Document() )->prepare_meta_updates( new \stdClass(), $request );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_field_not_in_collection', $result->get_error_code() );
	}

	public function test_prepare_meta_updates_ignores_the_property_list_and_cascade_markers(): void {
		$collection_id = $this->create_collection();

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $collection_id );
		$request->set_param( 'id', $collection_id );
		$request->set_param(
			'meta',
			array(
				'cortext_fields'                   => array( '999999' ),
				TrashCascade::PARENT_MARKER_META   => '123',
				ArchiveCascade::PARENT_MARKER_META => '123',
				'cortext_detail_layout'            => array(),
			)
		);

		( new Document() )->prepare_meta_updates( new \stdClass(), $request );

		$this->assertArrayNotHasKey( 'cortext_fields', $request->get_param( 'meta' ) );
		$this->assertArrayNotHasKey( TrashCascade::PARENT_MARKER_META, $request->get_param( 'meta' ) );
		$this->assertArrayNotHasKey( ArchiveCascade::PARENT_MARKER_META, $request->get_param( 'meta' ) );
		$this->assertArrayHasKey( 'cortext_detail_layout', $request->get_param( 'meta' ) );
	}

	public function test_prepare_meta_updates_refuses_relations_into_a_collection_the_user_cannot_read(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$target_id = $this->create_collection();

		wp_set_current_user( $this->create_user( 'author' ) );
		$source_id   = $this->create_collection();
		$relation_id = $this->create_field( 'relation' );
		update_post_meta( $relation_id, 'related_collection_id', (string) $target_id );
		add_post_meta( $source_id, 'cortext_fields', (string) $relation_id );

		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Source row',
			)
		);
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $source_id ) ), TraitTaxonomy::TAXONOMY );

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $row_id );
		$request->set_param( 'id', $row_id );
		$request->set_param( 'meta', array( "field-{$relation_id}" => array( 99999 ) ) );

		$result = ( new Document() )->prepare_meta_updates( new \stdClass(), $request );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_relation_target_forbidden', $result->get_error_code() );
	}

	public function test_a_new_row_cannot_link_into_a_collection_the_user_cannot_read(): void {
		[ $source_id, $relation_id ] = $this->relation_into_hidden_collection();

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_trait', $source_id );
		$request->set_param( 'meta', array( "field-{$relation_id}" => array( 99999 ) ) );
		$result = ( new Document() )->prepare_meta_updates( new \stdClass(), $request );
		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_relation_target_forbidden', $result->get_error_code() );

		// The editor sends the empty property along; that's fine.
		$request->set_param( 'meta', array( "field-{$relation_id}" => array() ) );
		$this->assertNotInstanceOf( \WP_Error::class, ( new Document() )->prepare_meta_updates( new \stdClass(), $request ) );
	}

	public function test_saving_a_row_keeps_its_links_into_a_collection_the_user_cannot_read(): void {
		[ $source_id, $relation_id ] = $this->relation_into_hidden_collection();
		$row_id                      = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Source row',
			)
		);
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $source_id ) ), TraitTaxonomy::TAXONOMY );
		add_post_meta( $row_id, "field-{$relation_id}", '99999' );

		// The editor sends every property back, here with a new icon.
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $row_id );
		$request->set_param( 'id', $row_id );
		$request->set_param(
			'meta',
			array(
				"field-{$relation_id}"  => array( 99999 ),
				'cortext_document_icon' => 'emoji:🍋',
			)
		);
		$result = ( new Document() )->prepare_meta_updates( new \stdClass(), $request );
		$this->assertNotInstanceOf( \WP_Error::class, $result );
		$this->assertSame( array( 'cortext_document_icon' => 'emoji:🍋' ), $request->get_param( 'meta' ) );
		$this->assertSame( array( '99999' ), get_post_meta( $row_id, "field-{$relation_id}", false ) );

		// Removing or changing the hidden link is refused.
		foreach ( array( array(), array( 99999, 88888 ) ) as $value ) {
			$request->set_param( 'meta', array( "field-{$relation_id}" => $value ) );
			$result = ( new Document() )->prepare_meta_updates( new \stdClass(), $request );
			$this->assertInstanceOf( \WP_Error::class, $result );
			$this->assertSame( 'cortext_relation_target_forbidden', $result->get_error_code() );
		}
	}

	public function test_saving_a_row_keeps_a_hidden_link_to_a_row_in_trash(): void {
		[ $source_id, $relation_id ] = $this->relation_into_hidden_collection();
		update_post_meta( $relation_id, 'relation_multiple', '1' );
		$target_id = (int) get_post_meta( $relation_id, 'related_collection_id', true );
		$row_id    = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Source row',
			)
		);
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $source_id ) ), TraitTaxonomy::TAXONOMY );
		$trashed = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'trash',
				'post_title'  => 'Linked row in Trash',
				'post_author' => (int) get_post_field( 'post_author', $target_id ),
			)
		);
		add_post_meta( $row_id, "field-{$relation_id}", (string) $trashed );
		add_post_meta( $row_id, "field-{$relation_id}", '99999' );

		// The editor leaves targets in Trash out of what it sends back.
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $row_id );
		$request->set_param( 'id', $row_id );
		$request->set_param(
			'meta',
			array(
				"field-{$relation_id}"  => array( 99999 ),
				'cortext_document_icon' => 'emoji:🍋',
			)
		);
		$result = ( new Document() )->prepare_meta_updates( new \stdClass(), $request );

		$this->assertNotInstanceOf( \WP_Error::class, $result );
		$this->assertSame( array( 'cortext_document_icon' => 'emoji:🍋' ), $request->get_param( 'meta' ) );
		$this->assertEqualsCanonicalizing( array( (string) $trashed, '99999' ), get_post_meta( $row_id, "field-{$relation_id}", false ) );
	}

	/**
	 * An Author's collection with a relation into an Editor's private
	 * collection, which the Author can't read. Leaves the Author signed in.
	 *
	 * @return int[] Source collection ID and relation field ID.
	 */
	private function relation_into_hidden_collection(): array {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$target_id = $this->create_collection();

		wp_set_current_user( $this->create_user( 'author' ) );
		$source_id   = $this->create_collection();
		$relation_id = $this->create_field( 'relation' );
		update_post_meta( $relation_id, 'related_collection_id', (string) $target_id );
		add_post_meta( $source_id, 'cortext_fields', (string) $relation_id );

		return array( $source_id, $relation_id );
	}

	public function test_property_values_are_not_custom_fields(): void {
		require_once ABSPATH . 'wp-admin/includes/post.php';
		wp_set_current_user( $this->create_user( 'author' ) );
		list( $collection_id, $field_id ) = $this->create_collection_with_field( 'relation' );
		$row_id                           = $this->create_row_in( $collection_id );
		$document                         = new Document();
		$document->register_field_meta();
		add_filter( 'is_protected_meta', array( $document, 'protect_property_values' ), 10, 3 );

		foreach ( array( "field-{$field_id}", "place-coords-{$field_id}", "person-guests-{$field_id}" ) as $key ) {
			$_POST['metakeyinput'] = $key;
			$_POST['metavalue']    = '1';
			$this->assertFalse( add_meta( $row_id ) );
			$this->assertSame( array(), get_post_meta( $row_id, $key, false ) );
		}
		unset( $_POST['metakeyinput'], $_POST['metavalue'] );

		$this->assertTrue( current_user_can( 'edit_post_meta', $row_id, "field-{$field_id}" ) );
		$this->assertFalse( is_protected_meta( 'field-' . $row_id, 'post' ) );
		$this->assertFalse( is_protected_meta( 'field-name', 'post' ) );
	}

	public function test_a_refused_relation_leaves_the_others_unwritten(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$source_id = $this->create_collection();
		$target_id = $this->create_collection();
		$relations = array();
		foreach ( array( 'Owner', 'Reviewer' ) as $name ) {
			$forward = $this->create_field( 'relation' );
			$reverse = $this->create_field( 'relation' );
			update_post_meta( $forward, 'related_collection_id', (string) $target_id );
			update_post_meta( $forward, 'relation_reverse_field_id', (string) $reverse );
			update_post_meta( $reverse, 'related_collection_id', (string) $source_id );
			update_post_meta( $reverse, 'relation_reverse_field_id', (string) $forward );
			add_post_meta( $source_id, 'cortext_fields', (string) $forward );
			add_post_meta( $target_id, 'cortext_fields', (string) $reverse );
			$relations[ $name ] = $forward;
		}
		$target_row = $this->create_row_in( $target_id );
		$row_id     = $this->create_row_in( $source_id );
		// Someone else deleted this row for good while the editor still
		// showed it in Reviewer.
		$deleted_row = $this->create_row_in( $target_id );
		wp_delete_post( $deleted_row, true );

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $row_id );
		$request->set_param( 'id', $row_id );
		$request->set_param(
			'meta',
			array(
				"field-{$relations['Owner']}"    => array( $target_row ),
				"field-{$relations['Reviewer']}" => array( $deleted_row ),
			)
		);
		$result = ( new Document() )->prepare_meta_updates( new \stdClass(), $request );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_relation_target_row_invalid', $result->get_error_code() );
		// The links are written with direct queries WorDBless doesn't keep, so
		// check what was lined up for writing instead: nothing, since the
		// save failed and its reverse links won't be written either.
		$prepared = new \ReflectionProperty( Document::class, 'relation_prepared' );
		$prepared->setAccessible( true );
		$this->assertArrayNotHasKey( $row_id, $prepared->getValue() );
	}

	public function test_prepare_meta_updates_accepts_field_from_the_rows_own_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection();
		$field_id      = (int) get_post_meta( $collection_id, 'cortext_fields', false )[0];

		$row_id         = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Source row',
			)
		);
		$source_term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		wp_set_object_terms( $row_id, array( $source_term_id ), TraitTaxonomy::TAXONOMY );

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $row_id );
		$request->set_param( 'id', $row_id );
		$request->set_param( 'meta', array( 'field-' . $field_id => 'value' ) );

		$prepared = new \stdClass();
		$result   = ( new Document() )->prepare_meta_updates( $prepared, $request );

		$this->assertSame( $prepared, $result );
	}

	public function test_prepare_meta_updates_rejects_field_from_uneditable_membership(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		[ $protected_collection, $protected_field ] = $this->create_collection_with_field();
		wp_set_current_user( $this->create_user( 'author' ) );
		[ $own_collection ] = $this->create_collection_with_field();
		$row_id             = $this->create_row_in( $own_collection );
		$this->add_membership( $row_id, $protected_collection );
		$request = new WP_REST_Request( 'PUT', '/wp/v2/crtxt_documents/' . $row_id );
		$request->set_param( 'id', $row_id );
		$request->set_param( 'meta', array( 'field-' . $protected_field => 'forbidden' ) );

		$result = ( new Document() )->prepare_meta_updates( (object) array( 'ID' => $row_id ), $request );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_field_collection_forbidden', $result->get_error_code() );
		$this->assertSame( 403, $result->get_error_data()['status'] );
	}

	public function test_prepare_meta_updates_ignores_rollup_meta(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection();
		$field_id      = (int) get_post_meta( $collection_id, 'cortext_fields', false )[0];
		$rollup_field  = $this->create_field( 'rollup' );
		add_post_meta( $collection_id, 'cortext_fields', (string) $rollup_field );

		$row_id  = $this->create_document( array( 'post_title' => 'Source row' ) );
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		wp_set_object_terms( $row_id, array( $term_id ), TraitTaxonomy::TAXONOMY );

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $row_id );
		$request->set_param( 'id', $row_id );
		$request->set_param(
			'meta',
			array(
				'field-' . $field_id     => 'value',
				'field-' . $rollup_field => '',
			)
		);

		$prepared = new \stdClass();
		$result   = ( new Document() )->prepare_meta_updates( $prepared, $request );

		$this->assertSame( $prepared, $result );
		$this->assertSame( array( 'field-' . $field_id => 'value' ), $request->get_param( 'meta' ) );
	}

	public function test_prepare_meta_updates_ignores_rollup_meta_on_create(): void {
		$rollup_field = $this->create_field( 'rollup' );

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'meta', array( 'field-' . $rollup_field => '' ) );

		$prepared = new \stdClass();
		$result   = ( new Document() )->prepare_meta_updates( $prepared, $request );

		$this->assertSame( $prepared, $result );
		$this->assertSame( array(), $request->get_param( 'meta' ) );
	}

	public function test_rest_field_meta_keys_lists_only_the_rows_collection_fields(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection();
		$own_field_id  = (int) get_post_meta( $collection_id, 'cortext_fields', false )[0];
		$this->create_field( 'text' );

		$row_id  = $this->create_document( array( 'post_title' => 'Row' ) );
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		wp_set_object_terms( $row_id, array( $term_id ), TraitTaxonomy::TAXONOMY );

		$this->assertSame( array( 'field-' . $own_field_id ), Document::rest_field_meta_keys( get_post( $row_id ) ) );
	}

	public function test_rest_field_meta_keys_skips_rollup_and_formula_fields(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection();
		$own_field_id  = (int) get_post_meta( $collection_id, 'cortext_fields', false )[0];
		add_post_meta( $collection_id, 'cortext_fields', (string) $this->create_field( 'rollup' ) );
		add_post_meta( $collection_id, 'cortext_fields', (string) $this->create_field( 'formula' ) );

		$row_id  = $this->create_document( array( 'post_title' => 'Row' ) );
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		wp_set_object_terms( $row_id, array( $term_id ), TraitTaxonomy::TAXONOMY );

		$this->assertSame( array( 'field-' . $own_field_id ), Document::rest_field_meta_keys( get_post( $row_id ) ) );
	}

	public function test_rest_field_meta_keys_hides_fields_from_uneditable_membership_in_edit_context(): void {
		wp_set_current_user( $this->create_user( 'author' ) );
		[ $protected_collection, $protected_field ] = $this->create_collection_with_field();
		wp_set_current_user( $this->create_user( 'author' ) );
		[ $own_collection, $own_field ] = $this->create_collection_with_field();

		$row_id = $this->create_row_in( $own_collection );
		$this->add_membership( $row_id, $protected_collection );

		$keys = Document::rest_field_meta_keys( get_post( $row_id ), 'edit' );

		$this->assertContains( 'field-' . $own_field, $keys );
		$this->assertNotContains( 'field-' . $protected_field, $keys );
	}

	public function test_rest_field_meta_keys_hide_an_archived_membership_of_a_live_row(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		[ $live_collection, $live_field ]         = $this->create_collection_with_field();
		[ $archived_collection, $archived_field ] = $this->create_collection_with_field();
		$row_id                                   = $this->create_row_in( $live_collection );
		$this->add_membership( $row_id, $archived_collection );
		wp_update_post(
			array(
				'ID'          => $archived_collection,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$keys = Document::rest_field_meta_keys( get_post( $row_id ) );

		$this->assertContains( 'field-' . $live_field, $keys );
		$this->assertNotContains( 'field-' . $archived_field, $keys );
	}

	public function test_rest_field_meta_keys_keep_the_fields_of_a_row_retired_with_its_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		[ $collection_id, $field_id ] = $this->create_collection_with_field();
		$row_id                       = $this->create_row_in( $collection_id );
		foreach ( array( $collection_id, $row_id ) as $post_id ) {
			wp_update_post(
				array(
					'ID'          => $post_id,
					'post_status' => 'trash',
				)
			);
		}

		$this->assertContains( 'field-' . $field_id, Document::rest_field_meta_keys( get_post( $row_id ) ) );
	}

	public function test_rest_field_meta_keys_is_empty_for_pages_and_collections(): void {
		$this->create_field( 'text' );
		$page_id       = $this->create_document( array( 'post_title' => 'Page' ) );
		$collection_id = $this->create_collection();

		$this->assertSame( array(), Document::rest_field_meta_keys( get_post( $page_id ) ) );
		$this->assertSame( array(), Document::rest_field_meta_keys( get_post( $collection_id ) ) );
	}

	public function test_edit_context_lists_only_the_authors_own_documents(): void {
		$document = new Document();
		$edit     = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$edit->set_param( 'context', 'edit' );
		$view = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$view->set_param( 'context', 'view' );

		$author_id = $this->create_user( 'author' );
		wp_set_current_user( $author_id );
		$this->assertSame( array( $author_id ), $document->list_only_editable_documents( array(), $edit )['author__in'] );
		$this->assertArrayNotHasKey( 'author__in', $document->list_only_editable_documents( array(), $view ) );

		wp_set_current_user( $this->create_user( 'editor' ) );
		$this->assertArrayNotHasKey( 'author__in', $document->list_only_editable_documents( array(), $edit ) );
	}
	public function test_published_lists_page_through_ties_without_repeating(): void {
		$document = new Document();
		$this->assertSame(
			array(
				'orderby' => array(
					'modified' => 'desc',
					'ID'       => 'desc',
				),
			),
			$document->order_ties_by_id(
				array(
					'orderby' => 'modified',
					'order'   => 'desc',
				)
			)
		);
		$by_date = array( 'orderby' => 'date' );
		$this->assertSame( $by_date, $document->order_ties_by_id( $by_date ) );
	}


	public function test_apply_trait_filters_keeps_only_the_tree_for_in_tree(): void {
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_in_tree', '1' );

		$args = ( new Document() )->apply_trait_filters( array(), $request );

		$this->assertArrayNotHasKey( 'tax_query', $args );
		$this->assertSame( array( DocumentPlacement::in_tree_meta_clause() ), $args['meta_query'] );
	}

	public function test_apply_trait_filters_in_tree_keeps_existing_meta_clauses(): void {
		$request  = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$existing = array(
			'key'   => 'cortext_seed_slug',
			'value' => 'books',
		);
		$request->set_param( 'cortext_in_tree', '1' );

		$args = ( new Document() )->apply_trait_filters( array( 'meta_query' => array( $existing ) ), $request ); // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query

		$this->assertSame( array( $existing, DocumentPlacement::in_tree_meta_clause() ), $args['meta_query'] );
	}

	public function test_apply_trait_filters_restricts_to_trait_term(): void {
		$collection_id = $this->create_collection();
		$term_id       = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );

		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_trait', $collection_id );

		$args = ( new Document() )->apply_trait_filters( array(), $request );

		$this->assertArrayHasKey( 'tax_query', $args );
		$clause = $args['tax_query'][0];
		$this->assertSame( TraitTaxonomy::TAXONOMY, $clause['taxonomy'] );
		$this->assertSame( 'term_id', $clause['field'] );
		$this->assertSame( array( $term_id ), $clause['terms'] );
	}

	public function test_apply_trait_filters_skips_trait_clause_when_term_missing(): void {
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_trait', 99999 );

		$args = ( new Document() )->apply_trait_filters( array(), $request );

		$this->assertSame( array(), $args );
	}

	public function test_apply_trait_filters_restricts_collections_to_trait_ids(): void {
		$first  = $this->create_collection();
		$second = $this->create_collection();

		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_collections', '1' );

		$args = ( new Document() )->apply_trait_filters( array(), $request );

		$this->assertArrayNotHasKey( 'tax_query', $args );
		$this->assertArrayHasKey( 'post__in', $args );
		$this->assertEqualsCanonicalizing( array( $first, $second ), $args['post__in'] );
	}

	public function test_apply_trait_filters_collections_forces_empty_result_when_none_exist(): void {
		// With no collections, an empty `post__in` would match every document,
		// so the filter has to stand in `array( 0 )` to return nothing.
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_collections', '1' );

		$args = ( new Document() )->apply_trait_filters( array(), $request );

		$this->assertSame( array( 0 ), $args['post__in'] );
	}

	public function test_apply_trait_filters_searches_collections_by_title_or_singular_name(): void {
		$people  = $this->create_collection( 'People' );
		$authors = $this->create_collection( 'Authors' );
		update_post_meta( $people, Document::SINGULAR_NAME_META, 'Person' );

		$this->assertSame( array( $people ), $this->search_collections( 'person' ) );
		$this->assertSame( array( $people ), $this->search_collections( 'Peop' ) );
		$this->assertSame( array( $authors ), $this->search_collections( 'auth' ) );
	}

	public function test_apply_trait_filters_collection_search_ignores_case_and_accents(): void {
		$songs = $this->create_collection( 'Canciones' );
		update_post_meta( $songs, Document::SINGULAR_NAME_META, 'Canción' );

		$this->assertSame( array( $songs ), $this->search_collections( 'CANCION' ) );
	}

	public function test_apply_trait_filters_collection_search_needs_every_word(): void {
		$book_authors = $this->create_collection( 'Book authors' );
		$this->create_collection( 'Authors' );

		$this->assertSame( array( $book_authors ), $this->search_collections( 'authors  book' ) );
	}

	public function test_apply_trait_filters_collection_search_without_a_match_returns_nothing(): void {
		$this->create_collection( 'Authors' );

		$this->assertSame( array( 0 ), $this->search_collections( 'person' ) );
	}

	public function test_apply_trait_filters_takes_a_collection_search_out_of_the_query(): void {
		$this->create_collection( 'Authors' );

		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_collections', '1' );

		$args = ( new Document() )->apply_trait_filters(
			array(
				's'              => 'auth',
				'search_columns' => array( 'post_title' ),
			),
			$request
		);

		$this->assertArrayNotHasKey( 's', $args );
		$this->assertArrayNotHasKey( 'search_columns', $args );
	}

	public function test_apply_trait_filters_leaves_other_searches_to_wordpress(): void {
		$this->create_collection( 'Authors' );

		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );

		$args = ( new Document() )->apply_trait_filters( array( 's' => 'auth' ), $request );

		$this->assertSame( array( 's' => 'auth' ), $args );
	}

	public function test_apply_trait_filters_excludes_collections_for_no_collections(): void {
		// `cortext_in_tree` only drops rows. A pages-only screen (the trash
		// list, the published-documents screen) also drops collections, since a
		// collection is not a page.
		$collection_id = $this->create_collection();

		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_no_collections', '1' );

		$args = ( new Document() )->apply_trait_filters( array(), $request );

		$this->assertArrayHasKey( 'post__not_in', $args );
		$this->assertContains( $collection_id, $args['post__not_in'] );
	}

	public function test_apply_trait_filters_no_collections_is_noop_when_none_exist(): void {
		// Nothing to exclude means no `post__not_in`, so a pages-only query is
		// not accidentally narrowed.
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_no_collections', '1' );

		$args = ( new Document() )->apply_trait_filters( array(), $request );

		$this->assertArrayNotHasKey( 'post__not_in', $args );
	}

	public function test_apply_trait_filters_combines_in_tree_and_no_collections_for_pages(): void {
		$collection_id = $this->create_collection();

		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_in_tree', '1' );
		$request->set_param( 'cortext_no_collections', '1' );

		$args = ( new Document() )->apply_trait_filters( array(), $request );

		$this->assertSame( array( DocumentPlacement::in_tree_meta_clause() ), $args['meta_query'] );
		$this->assertArrayHasKey( 'post__not_in', $args );
		$this->assertContains( $collection_id, $args['post__not_in'] );
	}

	public function test_apply_trait_filters_is_a_noop_when_no_params_set(): void {
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );

		$args = ( new Document() )->apply_trait_filters( array(), $request );

		$this->assertSame( array(), $args );
	}

	public function test_apply_trait_filters_sorts_tree_branches_stably(): void {
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_tree_order', '1' );

		$args = ( new Document() )->apply_trait_filters(
			array(
				'orderby' => 'menu_order',
				'order'   => 'asc',
			),
			$request
		);

		$this->assertSame(
			array(
				'menu_order' => 'ASC',
				'ID'         => 'ASC',
			),
			$args['orderby']
		);
		$this->assertArrayNotHasKey( 'order', $args );
	}

	public function test_apply_trait_filters_matches_nothing_without_ancestors(): void {
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_ancestors_of', $this->create_document() );

		$args = ( new Document() )->apply_trait_filters( array(), $request );

		// An empty `post__in` would match every document.
		$this->assertSame( array( 0 ), $args['post__in'] );
	}

	public function test_expose_trait_filter_params_lists_the_filter_params(): void {
		$params = ( new Document() )->expose_trait_filter_params( array() );

		$this->assertArrayHasKey( 'cortext_in_tree', $params );
		$this->assertSame( 'boolean', $params['cortext_in_tree']['type'] );

		$this->assertArrayHasKey( 'cortext_no_collections', $params );
		$this->assertSame( 'boolean', $params['cortext_no_collections']['type'] );

		$this->assertArrayHasKey( 'cortext_trait', $params );
		$this->assertSame( 'integer', $params['cortext_trait']['type'] );

		$this->assertArrayHasKey( 'cortext_collections', $params );
		$this->assertSame( 'boolean', $params['cortext_collections']['type'] );

		$this->assertArrayHasKey( 'cortext_tree_order', $params );
		$this->assertSame( 'boolean', $params['cortext_tree_order']['type'] );

		$this->assertArrayHasKey( 'cortext_ancestors_of', $params );
		$this->assertSame( 'integer', $params['cortext_ancestors_of']['type'] );
	}

	private function create_document( array $args = array() ): int {
		$defaults = array(
			'post_type'   => Document::POST_TYPE,
			'post_status' => 'private',
			'post_title'  => 'Test page ' . wp_generate_uuid4(),
		);

		$id = wp_insert_post( array_merge( $defaults, $args ) );
		$this->assertIsInt( $id );
		$this->assertGreaterThan( 0, $id );
		return (int) $id;
	}

	/**
	 * Runs a collection search through the REST query filter and returns the
	 * ids the query is limited to.
	 *
	 * @param string $search Search text.
	 * @return int[]
	 */
	private function search_collections( string $search ): array {
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
		$request->set_param( 'cortext_collections', '1' );

		$args = ( new Document() )->apply_trait_filters( array( 's' => $search ), $request );

		return $args['post__in'];
	}

	private function create_collection( string $title = '' ): int {
		$id       = $this->create_document( array( 'post_title' => '' === $title ? 'Collection ' . wp_generate_uuid4() : $title ) );
		$field_id = $this->create_field( 'text' );
		add_post_meta( $id, 'cortext_fields', (string) $field_id );

		return $id;
	}

	/**
	 * Creates a collection and returns `[collection_id, field_id]` so the test
	 * can target that field's meta key.
	 *
	 * @param string $type Field type for the collection's single field.
	 * @return array{0:int,1:int}
	 */
	private function create_collection_with_field( string $type = 'text' ): array {
		$collection_id = $this->create_document( array( 'post_title' => 'Collection ' . wp_generate_uuid4() ) );
		$field_id      = $this->create_field( $type );
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );

		return array( $collection_id, $field_id );
	}

	private function create_row_in( int $collection_id ): int {
		$row_id  = $this->create_document();
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );
		wp_set_object_terms( $row_id, array( $term_id ), TraitTaxonomy::TAXONOMY, false );
		DocumentPlacement::place_outside_tree( $row_id );

		return $row_id;
	}

	private function add_membership( int $row_id, int $collection_id ): void {
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );

		$existing = wp_get_object_terms( $row_id, TraitTaxonomy::TAXONOMY, array( 'fields' => 'ids' ) );
		$existing = is_array( $existing ) ? array_map( 'intval', $existing ) : array();

		wp_set_object_terms(
			$row_id,
			array_values( array_unique( array_merge( $existing, array( $term_id ) ) ) ),
			TraitTaxonomy::TAXONOMY,
			false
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

	private function create_field( string $type ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => ucfirst( $type ) . ' field',
				'meta_input'  => array( 'type' => $type ),
			)
		);
		$this->assertGreaterThan( 0, $field_id );
		return $field_id;
	}
}
