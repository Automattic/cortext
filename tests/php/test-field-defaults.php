<?php
/**
 * Tests for when a property's default value reaches a document.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\Fields\FieldDefaults;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Rest\DocumentsController;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Field_Defaults extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private int $collection_id;

	/**
	 * Field ids by name.
	 *
	 * @var array<string,int>
	 */
	private array $fields;

	public function set_up(): void {
		parent::set_up();

		$document = new Document();
		$document->register_post_type();
		$document->register();
		( new Field() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new DocumentPlacement() )->register();
		( new DocumentsController() )->register();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		wp_set_current_user(
			(int) wp_insert_user(
				array(
					'user_login' => uniqid( 'cortext_', false ),
					'user_pass'  => 'password',
					'role'       => 'administrator',
				)
			)
		);

		$this->collection_id = $this->create_collection();
		$this->fields        = array(
			'notes' => $this->create_field( $this->collection_id, 'text', '{"mode":"value","value":"Draft"}' ),
			'stage' => $this->create_field( $this->collection_id, 'select', '{"mode":"value","value":"todo"}', '[{"value":"todo"},{"value":"done"}]' ),
			'tags'  => $this->create_field( $this->collection_id, 'multiselect', '{"mode":"value","value":["a","b"]}', '[{"value":"a"},{"value":"b"}]' ),
			'due'   => $this->create_field( $this->collection_id, 'date', '{"mode":"today"}' ),
			'plain' => $this->create_field( $this->collection_id, 'text', '' ),
		);

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_a_new_document_gets_the_defaults(): void {
		$id = $this->create_document( array( 'cortext_trait' => $this->collection_id ) );

		$this->assertSame( array( 'Draft' ), $this->values( $id, 'notes' ) );
		$this->assertSame( array( 'todo' ), $this->values( $id, 'stage' ) );
		$this->assertSame( array( 'a', 'b' ), $this->values( $id, 'tags' ) );
		$this->assertSame( array( wp_date( 'Y-m-d' ) ), $this->values( $id, 'due' ) );
		$this->assertSame( array(), $this->values( $id, 'plain' ) );
	}

	public function test_the_response_carries_the_defaults(): void {
		$response = $this->request( 'POST', '/wp/v2/crtxt_documents', array( 'cortext_trait' => $this->collection_id ) );

		$this->assertSame( 'Draft', $response->get_data()['meta'][ 'field-' . $this->fields['notes'] ] );
	}

	public function test_values_sent_on_creation_win(): void {
		$id = $this->create_document(
			array(
				'cortext_trait' => $this->collection_id,
				'meta'          => array(
					'field-' . $this->fields['notes'] => '',
					'field-' . $this->fields['due']   => '2026-01-02',
				),
			)
		);

		$this->assertSame( '', get_post_meta( $id, 'field-' . $this->fields['notes'], true ) );
		$this->assertSame( array( '2026-01-02' ), $this->values( $id, 'due' ) );
		$this->assertSame( array( 'todo' ), $this->values( $id, 'stage' ) );
	}

	/**
	 * A board's "No" column sends an empty value, which stores nothing.
	 */
	public function test_properties_chosen_to_be_empty_stay_empty(): void {
		$id = $this->create_document( array() );

		FieldDefaults::apply_to_document(
			$id,
			array( $this->collection_id ),
			array( 'field-' . $this->fields['stage'], 'field-' . $this->fields['tags'] )
		);

		$this->assertSame( array(), $this->values( $id, 'stage' ) );
		$this->assertSame( array(), $this->values( $id, 'tags' ) );
		$this->assertSame( array( 'Draft' ), $this->values( $id, 'notes' ) );
	}

	public function test_a_new_document_gets_the_defaults_of_what_its_collection_is_a_kind_of(): void {
		$bugs_id = $this->create_collection();
		TraitHierarchy::set_parents( $bugs_id, array( $this->collection_id ) );

		$id = $this->create_document( array( 'cortext_trait' => $bugs_id ) );

		$this->assertSame( array( 'Draft' ), $this->values( $id, 'notes' ) );
	}

	public function test_a_page_outside_collections_gets_none(): void {
		$id = $this->create_document( array() );

		$this->assertSame( array(), $this->values( $id, 'notes' ) );
	}

	public function test_an_existing_document_gets_the_defaults_with_the_trait(): void {
		$id = $this->create_document( array() );

		$this->change_traits( $id, array( 'add' => array( $this->collection_id ) ) );

		$this->assertSame( array( 'Draft' ), $this->values( $id, 'notes' ) );
		$this->assertSame( array( 'todo' ), $this->values( $id, 'stage' ) );
	}

	public function test_a_document_that_comes_back_keeps_what_it_had(): void {
		$id = $this->create_document( array() );
		$this->change_traits( $id, array( 'add' => array( $this->collection_id ) ) );
		update_post_meta( $id, 'field-' . $this->fields['notes'], 'Mine' );
		delete_post_meta( $id, 'field-' . $this->fields['stage'] );

		$this->change_traits( $id, array( 'remove' => array( $this->collection_id ) ) );
		$this->change_traits( $id, array( 'add' => array( $this->collection_id ) ) );

		$this->assertSame( array( 'Mine' ), $this->values( $id, 'notes' ) );
		$this->assertSame( array(), $this->values( $id, 'stage' ) );
	}

	public function test_imported_documents_do_not_get_the_defaults(): void {
		$id = $this->create_document( array() );

		( new Documents() )->change_memberships( $id, array( $this->collection_id ) );

		$this->assertSame( array(), $this->values( $id, 'notes' ) );
	}

	private function change_traits( int $id, array $change ): void {
		$response = $this->request( 'PATCH', "/cortext/v1/documents/{$id}/traits", $change );
		$this->assertSame( 200, $response->get_status(), wp_json_encode( $response->get_data() ) );
	}

	private function values( int $id, string $field ): array {
		return get_post_meta( $id, 'field-' . $this->fields[ $field ], false );
	}

	private function create_document( array $params ): int {
		$response = $this->request( 'POST', '/wp/v2/crtxt_documents', $params );
		$this->assertSame( 201, $response->get_status(), wp_json_encode( $response->get_data() ) );
		return (int) $response->get_data()['id'];
	}

	private function request( string $method, string $route, array $params ): \WP_REST_Response {
		$request = new WP_REST_Request( $method, $route );
		$request->set_body_params( $params + array( 'status' => 'private' ) );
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

	private function create_field( int $collection_id, string $type, string $default_value, string $options = '' ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'meta_input'  => array_filter(
					array(
						'type'          => $type,
						'default_value' => $default_value,
						'options'       => $options,
					)
				),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $id );
		Document::register_meta_of_field( $id );
		return $id;
	}
}
