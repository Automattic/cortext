<?php
/**
 * Tests for Cortext template REST endpoints and instantiation behaviour.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\Formula\Compiler as FormulaCompiler;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\PostType\Template as TemplatePostType;
use Cortext\Relations;
use Cortext\Rest\TemplatesController;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use Cortext\Templates;
use WorDBless\BaseTestCase;
use WorDBless\Posts as WorDBlessPosts;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Templates_Controller extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private TemplatePostType $template_post_type;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );

		$this->template_post_type = new TemplatePostType();
		$this->template_post_type->register_post_type();
		$this->template_post_type->register_meta();
		$this->template_post_type->register();

		$this->install_in_memory_posts_query();
		$this->install_in_memory_term_store();
		add_filter( 'wordbless_wpdb_update', array( $this, 'update_post_columns_in_memory' ), 10, 4 );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new TemplatesController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_route_is_registered(): void {
		$routes = rest_get_server()->get_routes();

		$this->assertArrayHasKey( '/cortext/v1/templates', $routes );
		$this->assertArrayHasKey( '/cortext/v1/templates/(?P<id>\d+)/instantiate', $routes );
	}

	public function test_registers_hidden_template_post_type_with_rest_support(): void {
		$this->assertTrue( post_type_exists( TemplatePostType::POST_TYPE ) );

		$object = get_post_type_object( TemplatePostType::POST_TYPE );
		$this->assertNotNull( $object );
		$this->assertFalse( $object->show_ui );
		$this->assertFalse( $object->show_in_menu );
		$this->assertTrue( $object->show_in_rest );
		$this->assertTrue( post_type_supports( TemplatePostType::POST_TYPE, 'title' ) );
		$this->assertTrue( post_type_supports( TemplatePostType::POST_TYPE, 'editor' ) );
		$this->assertFalse( post_type_supports( TemplatePostType::POST_TYPE, 'revisions' ) );
	}

	public function test_people_who_cant_use_cortext_cant_create_templates(): void {
		foreach ( array( 'subscriber', 'contributor' ) as $role ) {
			wp_set_current_user( $this->create_user( $role ) );

			$response = $this->request( 'POST', '/cortext/v1/templates', array( 'title' => 'Nope' ) );

			$this->assertSame( 403, $response->get_status(), $role );
			$this->assertFalse( current_user_can( get_post_type_object( TemplatePostType::POST_TYPE )->cap->create_posts ), $role );
		}
	}

	public function test_create_and_update_page_templates(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$create = $this->request(
			'POST',
			'/cortext/v1/templates',
			array(
				'kind'    => Templates::KIND_PAGE,
				'title'   => 'Meeting notes',
				'content' => '<!-- wp:paragraph --><p>Agenda</p><!-- /wp:paragraph -->',
			)
		);

		$this->assertSame( 201, $create->get_status() );
		$template = $create->get_data()['template'];
		$this->assertSame( 'Meeting notes', $template['title'] );
		$this->assertSame( Templates::KIND_PAGE, $template['kind'] );
		$this->assertNull( $template['collection_id'] );

		$update = $this->request(
			'POST',
			'/cortext/v1/templates/' . $template['id'],
			array(
				'title'   => 'Renamed template',
				'content' => '<!-- wp:paragraph --><p>Updated</p><!-- /wp:paragraph -->',
			)
		);
		$this->assertSame( 200, $update->get_status() );
		$this->assertSame( 'Renamed template', $update->get_data()['template']['title'] );
	}

	public function test_instantiate_page_template_copies_title_blocks_and_parent(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$parent_id   = $this->create_document( 'Parent' );
		$template_id = $this->create_template(
			array(
				'kind'    => Templates::KIND_PAGE,
				'title'   => 'Project brief',
				'content' => '<!-- wp:post-title /--><!-- wp:cortext/document-icon /--><!-- wp:paragraph --><p>Brief body</p><!-- /wp:paragraph -->',
			)
		);

		$response = $this->request(
			'POST',
			'/cortext/v1/templates/' . $template_id . '/instantiate',
			array( 'parent' => $parent_id )
		);

		$this->assertSame( 201, $response->get_status() );
		$document_id = (int) $response->get_data()['document']['id'];
		$document    = get_post( $document_id );
		$this->assertNotNull( $document );
		$this->assertSame( Document::POST_TYPE, $document->post_type );
		$this->assertSame( 'Project brief', $document->post_title );
		$this->assertSame( $parent_id, (int) $document->post_parent );
		$this->assertStringContainsString( 'Brief body', $document->post_content );
		$this->assertStringNotContainsString( 'post-title', $document->post_content );
		$this->assertStringNotContainsString( 'document-icon', $document->post_content );
	}

	public function test_preserves_backslashes_in_template_and_instantiated_content(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		// WorDBless stores posts from `wp_insert_post_data` at priority 10,
		// before core unslashes them. Unslash first so it keeps what a real
		// database would.
		add_filter( 'wp_insert_post_data', 'wp_unslash', 9 );

		$content     = '<!-- wp:embed {"url":"https://example.com/?a=1\\u0026b=2"} /--><!-- wp:paragraph --><p>C:\\path</p><!-- /wp:paragraph -->';
		$template_id = $this->create_template(
			array(
				'kind'    => Templates::KIND_PAGE,
				'title'   => 'Brief',
				'content' => $content,
			)
		);
		$this->assertSame( $content, get_post( $template_id )->post_content );

		$this->request( 'POST', '/cortext/v1/templates/' . $template_id, array( 'title' => 'Renamed' ) );
		$this->assertSame( $content, get_post( $template_id )->post_content );

		$response = $this->request( 'POST', '/cortext/v1/templates/' . $template_id . '/instantiate' );
		$document = get_post( (int) $response->get_data()['document']['id'] );
		remove_filter( 'wp_insert_post_data', 'wp_unslash', 9 );

		$this->assertSame( $content, $document->post_content );
	}

	public function test_instantiate_page_template_rejects_parent_that_is_not_a_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$template_id = $this->create_template(
			array(
				'kind'  => Templates::KIND_PAGE,
				'title' => 'Project brief',
			)
		);
		$other_id    = wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Blog post',
			)
		);

		foreach ( array( $other_id, 999999 ) as $parent_id ) {
			$response = $this->request(
				'POST',
				'/cortext/v1/templates/' . $template_id . '/instantiate',
				array( 'parent' => $parent_id )
			);

			$this->assertSame( 400, $response->get_status() );
			$this->assertSame( 'cortext_template_parent_invalid', $response->get_data()['code'] );
		}
	}

	public function test_instantiate_page_template_rejects_parent_the_user_cannot_edit(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$parent_id = $this->create_document( 'Private parent' );

		$author_id = $this->create_user( 'author' );
		wp_set_current_user( $author_id );
		$template_id = $this->create_template(
			array(
				'kind'  => Templates::KIND_PAGE,
				'title' => 'Project brief',
			)
		);
		$before      = (int) wp_count_posts( Document::POST_TYPE )->draft;

		$response = $this->request(
			'POST',
			'/cortext/v1/templates/' . $template_id . '/instantiate',
			array( 'parent' => $parent_id )
		);

		$this->assertSame( 403, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$this->assertSame( 'cortext_template_parent_forbidden', $response->get_data()['code'] );
		$this->assertSame( $before, (int) wp_count_posts( Document::POST_TYPE )->draft );
	}

	public function test_instantiate_rejects_archived_parent_and_archived_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		( new ArchiveCascade() )->register_status();
		$parent_id     = $this->create_document( 'Parent' );
		$collection_id = $this->create_collection( 'Tasks' );
		$page_template = $this->create_template(
			array(
				'kind'  => Templates::KIND_PAGE,
				'title' => 'Project brief',
			)
		);
		$row_template  = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Task starter',
			)
		);
		wp_update_post(
			array(
				'ID'          => $parent_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);
		wp_update_post(
			array(
				'ID'          => $collection_id,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$responses = array(
			$this->request( 'POST', '/cortext/v1/templates/' . $page_template . '/instantiate', array( 'parent' => $parent_id ) ),
			$this->request( 'POST', '/cortext/v1/templates/' . $row_template . '/instantiate' ),
		);

		foreach ( $responses as $response ) {
			$this->assertSame( 409, $response->get_status(), wp_json_encode( $response->get_data() ) );
			$this->assertSame( 'cortext_document_archived_container', $response->get_data()['code'] );
		}
	}

	public function test_instantiate_row_template_applies_defaults_with_request_prefills_taking_priority(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );
		$status_id     = $this->attach_field( $collection_id, 'Status', 'text' );
		$owner_id      = $this->attach_field( $collection_id, 'Owner', 'text' );
		$tags_id       = $this->attach_field( $collection_id, 'Tags', 'multiselect' );
		$files_id      = $this->attach_field( $collection_id, 'Tickets', 'files' );
		$people_id     = $this->attach_field( $collection_id, 'Reviewers', 'person' );
		$files         = array( $this->create_file( 'ticket-1.pdf' ), $this->create_file( 'ticket-2.pdf' ) );
		$people        = array( $this->create_user( 'author' ), $this->create_user( 'editor' ) );
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Task starter',
				'content'       => '<!-- wp:paragraph --><p>Row body</p><!-- /wp:paragraph -->',
				'field_values'  => array(
					'field-' . $status_id => 'todo',
					'field-' . $owner_id  => 'template owner',
					'field-' . $tags_id   => array( 'frontend', 'urgent' ),
					'field-' . $files_id  => $files,
					'field-' . $people_id => $people,
				),
			)
		);

		$response = $this->request(
			'POST',
			'/cortext/v1/templates/' . $template_id . '/instantiate',
			array(
				'field_values' => array(
					'field-' . $status_id => 'filtered status',
				),
			)
		);

		$this->assertSame( 201, $response->get_status() );
		$row_id = (int) $response->get_data()['document']['id'];
		$row    = get_post( $row_id );

		$this->assertNotNull( $row );
		$this->assertSame( 'Task starter', $row->post_title );
		$this->assertSame( 'private', $row->post_status );
		$this->assertStringContainsString( 'Row body', $row->post_content );
		$this->assertSame( 'filtered status', get_post_meta( $row_id, Relations::meta_key( $status_id ), true ) );
		$this->assertSame( 'template owner', get_post_meta( $row_id, Relations::meta_key( $owner_id ), true ) );
		$this->assertSame( array( 'frontend', 'urgent' ), get_post_meta( $row_id, Relations::meta_key( $tags_id ), false ) );
		$this->assertEquals( $files, get_post_meta( $row_id, Relations::meta_key( $files_id ), false ) );
		$this->assertEquals( $people, get_post_meta( $row_id, Relations::meta_key( $people_id ), false ) );

		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertTrue( has_term( $term_id, TraitTaxonomy::TAXONOMY, $row_id ) );
	}

	public function test_property_defaults_fill_what_the_template_and_the_request_leave_out(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Orders' );
		$fields        = array();
		foreach ( array( 'template', 'request', 'cleared', 'neither' ) as $name ) {
			$fields[ $name ] = $this->attach_field( $collection_id, $name, 'text' );
			update_post_meta( $fields[ $name ], 'default_value', '{"mode":"value","value":"default"}' );
		}
		$template_id = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'title'         => 'Rush order',
				'collection_id' => $collection_id,
				'field_values'  => array( 'field-' . $fields['template'] => 'from template' ),
			)
		);

		$row_id = $this->instantiate_row_id(
			$template_id,
			array(
				'field-' . $fields['request'] => 'from request',
				'field-' . $fields['cleared'] => null,
			)
		);

		$this->assertSame( 'from template', get_post_meta( $row_id, Relations::meta_key( $fields['template'] ), true ) );
		$this->assertSame( 'from request', get_post_meta( $row_id, Relations::meta_key( $fields['request'] ), true ) );
		$this->assertSame( '', get_post_meta( $row_id, Relations::meta_key( $fields['cleared'] ), true ) );
		$this->assertSame( 'default', get_post_meta( $row_id, Relations::meta_key( $fields['neither'] ), true ) );
	}

	public function test_row_template_keeps_guests_and_coordinates_for_its_documents(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Trips' );
		$people        = $this->attach_field( $collection_id, 'Travelers', 'person' );
		$place         = $this->attach_field( $collection_id, 'Where', 'place' );
		$guests        = '[{"name":"Rosa"}]';
		$values        = array(
			'field-' . $people         => array( get_current_user_id() ),
			'person-guests-' . $people => $guests,
			'field-' . $place          => 'Lisbon',
			'place-coords-' . $place   => '38.7,-9.1',
		);
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'title'         => 'Weekend',
				'collection_id' => $collection_id,
				'field_values'  => $values,
			)
		);

		$row_id = $this->instantiate_row_id( $template_id, array() );
		$this->assertSame( $guests, get_post_meta( $row_id, 'person-guests-' . $people, true ) );
		$this->assertSame( '38.7,-9.1', get_post_meta( $row_id, 'place-coords-' . $place, true ) );

		// Guests and coordinates belong to the value they came with.
		$row_id = $this->instantiate_row_id(
			$template_id,
			array(
				'field-' . $people => array( $this->create_user( 'author' ) ),
				'field-' . $place  => 'Porto',
			)
		);
		$this->assertSame( '', get_post_meta( $row_id, 'person-guests-' . $people, true ) );
		$this->assertSame( '', get_post_meta( $row_id, 'place-coords-' . $place, true ) );
	}

	private function create_file( string $name, int $parent_id = 0 ): int {
		return (int) wp_insert_attachment(
			array(
				'post_title'     => $name,
				'post_mime_type' => 'application/pdf',
			),
			'2026/12/' . $name,
			$parent_id
		);
	}

	public function test_templates_take_only_files_and_people_their_author_can_add(): void {
		$author_id = $this->create_user( 'author' );
		$member_id = $this->create_user( 'author' );
		$other_id  = $this->create_user( 'subscriber' );
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$private_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Contracts',
			)
		);
		$hidden_id  = $this->create_file( 'contract.pdf', $private_id );

		wp_set_current_user( $author_id );
		$collection_id = $this->create_collection( 'Trips' );
		$files_key     = 'field-' . $this->attach_field( $collection_id, 'Tickets', 'files' );
		$people_key    = 'field-' . $this->attach_field( $collection_id, 'Travelers', 'person' );
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'title'         => 'Weekend',
				'collection_id' => $collection_id,
				'field_values'  => array( $people_key => array( $member_id ) ),
			)
		);

		foreach ( array(
			'cortext_invalid_attachment' => array( $files_key => array( $hidden_id ) ),
			'cortext_invalid_person'     => array( $people_key => array( $member_id, $other_id ) ),
		) as $code => $values ) {
			$requests = array(
				array(
					'/cortext/v1/templates',
					array(
						'kind'          => Templates::KIND_ROW,
						'collection_id' => $collection_id,
						'field_values'  => $values,
					),
				),
				array( "/cortext/v1/templates/{$template_id}", array( 'field_values' => $values ) ),
				array( "/cortext/v1/templates/{$template_id}/instantiate", array( 'field_values' => $values ) ),
				array( "/wp/v2/crtxt_templates/{$template_id}", array( 'meta' => array( TemplatePostType::META_FIELD_VALUES => $values ) ) ),
			);
			foreach ( $requests as list( $route, $params ) ) {
				$response = $this->request( 'POST', $route, $params );
				$this->assertSame( 400, $response->get_status(), $route );
				$this->assertSame( $code, $response->as_error()->get_error_code(), $route );
			}
		}

		// What the template already has stays, in its copies too.
		update_post_meta( $template_id, TemplatePostType::META_FIELD_VALUES, array( $people_key => array( $other_id ) ) );
		$values = array( $people_key => array( $other_id, $member_id ) );
		$this->assertSame( 200, $this->request( 'POST', "/cortext/v1/templates/{$template_id}", array( 'field_values' => $values ) )->get_status() );
		$copy = $this->request( 'POST', "/cortext/v1/templates/{$template_id}/duplicate" );
		$this->assertSame( 201, $copy->get_status() );
		$this->assertSame( $values, (array) $copy->get_data()['template']['field_values'] );
	}

	public function test_wp_v2_shows_the_files_and_people_of_a_template(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Trips' );
		$files         = $this->attach_field( $collection_id, 'Tickets', 'files' );
		$people        = $this->attach_field( $collection_id, 'Travelers', 'person' );
		$file_id       = $this->create_file( 'itinerary.pdf' );
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'title'         => 'Weekend',
				'collection_id' => $collection_id,
				'field_values'  => array(
					'field-' . $files          => array( $file_id ),
					'field-' . $people         => array( get_current_user_id() ),
					'person-guests-' . $people => '[{"name":"Rosa"}]',
				),
			)
		);

		$shown = (array) $this->request( 'GET', '/wp/v2/crtxt_templates/' . $template_id, array( 'context' => 'edit' ) )->get_data()['cortext_hydrated_meta'];

		$this->assertSame( array( 'itinerary.pdf' ), array_column( $shown[ 'field-' . $files ], 'filename' ) );
		$this->assertSame( array( get_current_user_id(), 0 ), array_column( $shown[ 'field-' . $people ], 'id' ) );
		$this->assertSame( 'Rosa', $shown[ 'field-' . $people ][1]['name'] );
	}

	public function test_instantiate_row_template_skips_relation_default_to_deleted_row(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks_id  = $this->create_collection( 'Tasks' );
		$people_id = $this->create_collection( 'People' );
		$owner_id  = $this->attach_field( $tasks_id, 'Owner', 'relation' );
		$tasks_rel = $this->attach_field( $people_id, 'Tasks', 'relation' );
		$person_id = $this->create_row( $people_id, 'Ada' );
		update_post_meta( $owner_id, 'related_collection_id', (string) $people_id );
		update_post_meta( $owner_id, 'relation_reverse_field_id', (string) $tasks_rel );
		update_post_meta( $tasks_rel, 'related_collection_id', (string) $tasks_id );
		update_post_meta( $tasks_rel, 'relation_reverse_field_id', (string) $owner_id );
		$template_id = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $tasks_id,
				'title'         => 'Task starter',
				'field_values'  => array( 'field-' . $owner_id => array( $person_id ) ),
			)
		);
		$path        = '/cortext/v1/templates/' . $template_id . '/instantiate';

		$linked = $this->request( 'POST', $path );
		$this->assertSame( 201, $linked->get_status() );
		$this->assertSame( array( $person_id ), Relations::relation_values( (int) $linked->get_data()['document']['id'], $owner_id ) );

		wp_delete_post( $person_id, true );
		$unlinked = $this->request( 'POST', $path );
		$this->assertSame( 201, $unlinked->get_status(), wp_json_encode( $unlinked->get_data() ) );
		$this->assertSame( array(), Relations::relation_values( (int) $unlinked->get_data()['document']['id'], $owner_id ) );
	}

	public function test_row_templates_only_link_to_collections_the_user_can_read(): void {
		$admin_id  = $this->create_user( 'administrator' );
		$author_id = $this->create_user( 'author' );
		wp_set_current_user( $author_id );
		$tasks_id = $this->create_collection( 'Tasks' );
		wp_set_current_user( $admin_id );
		$people_id = $this->create_collection( 'People' );
		$owner_id  = $this->attach_field( $tasks_id, 'Owner', 'relation' );
		$tasks_rel = $this->attach_field( $people_id, 'Tasks', 'relation' );
		$person_id = $this->create_row( $people_id, 'Ada' );
		update_post_meta( $owner_id, 'related_collection_id', (string) $people_id );
		update_post_meta( $owner_id, 'relation_reverse_field_id', (string) $tasks_rel );
		update_post_meta( $tasks_rel, 'related_collection_id', (string) $tasks_id );
		update_post_meta( $tasks_rel, 'relation_reverse_field_id', (string) $owner_id );
		$args = array(
			'kind'          => Templates::KIND_ROW,
			'collection_id' => $tasks_id,
			'title'         => 'Task for Ada',
			'field_values'  => array( 'field-' . $owner_id => array( $person_id ) ),
		);

		// The Author can't read the admin's private People collection.
		wp_set_current_user( $author_id );
		$refused = $this->request( 'POST', '/cortext/v1/templates', $args );
		$this->assertSame( 'cortext_relation_target_forbidden', $refused->get_data()['code'] );

		// Saved while People was published, used once it's private again.
		wp_update_post(
			array(
				'ID'          => $people_id,
				'post_status' => 'publish',
			)
		);
		$template_id = $this->create_template( $args );
		wp_update_post(
			array(
				'ID'          => $people_id,
				'post_status' => 'private',
			)
		);
		// Renaming it keeps the link, and so does sending it back.
		$renamed = $this->request( 'POST', '/cortext/v1/templates/' . $template_id, array( 'title' => 'Task for Ada, renamed' ) );
		$this->assertSame( 200, $renamed->get_status(), wp_json_encode( $renamed->get_data() ) );
		$this->assertSame( array( 'field-' . $owner_id => array( $person_id ) ), get_post_meta( $template_id, TemplatePostType::META_FIELD_VALUES, true ) );
		$resent = $this->request( 'POST', '/cortext/v1/templates/' . $template_id, array( 'field_values' => $args['field_values'] ) );
		$this->assertSame( 200, $resent->get_status(), wp_json_encode( $resent->get_data() ) );

		// Core's route refuses a new link there, and takes the stored one back.
		$other_id = $this->create_row( $people_id, 'Grace' );
		$added    = $this->request( 'POST', '/wp/v2/crtxt_templates/' . $template_id, array( 'meta' => array( TemplatePostType::META_FIELD_VALUES => array( 'field-' . $owner_id => array( $person_id, $other_id ) ) ) ) );
		$this->assertSame( 'cortext_relation_target_forbidden', $added->get_data()['code'] );
		$kept = $this->request( 'POST', '/wp/v2/crtxt_templates/' . $template_id, array( 'meta' => array( TemplatePostType::META_FIELD_VALUES => $args['field_values'] ) ) );
		$this->assertSame( 200, $kept->get_status(), wp_json_encode( $kept->get_data() ) );

		// A copy leaves the link out.
		$copy = $this->request( 'POST', '/cortext/v1/templates/' . $template_id . '/duplicate' );
		$this->assertSame( 201, $copy->get_status(), wp_json_encode( $copy->get_data() ) );
		$this->assertSame( array(), $copy->get_data()['template']['field_values'] );

		$row = $this->request( 'POST', '/cortext/v1/templates/' . $template_id . '/instantiate' );
		$this->assertSame( 201, $row->get_status(), wp_json_encode( $row->get_data() ) );
		$this->assertSame( array(), Relations::relation_values( (int) $row->get_data()['document']['id'], $owner_id ) );
		$this->assertSame( array(), Relations::relation_values( $person_id, $tasks_rel ) );
	}

	public function test_row_from_template_fills_its_property_references(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		// WorDBless keeps posts slashed; unslash first, as in the backslash test.
		add_filter( 'wp_insert_post_data', 'wp_unslash', 9 );
		$collection_id = $this->create_collection( 'Bugs' );
		$severity_id   = $this->attach_field( $collection_id, 'Severity', 'text' );
		$notes_id      = $this->attach_field( $collection_id, 'Notes', 'text' );
		$reference     = static fn( int $id, string $name ): string => sprintf(
			'<span class="cortext-property" data-crtxt-property="%d" data-crtxt-empty="true">%s</span>',
			$id,
			$name
		);
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Bug report',
				'content'       => '<!-- wp:paragraph --><p>Severity ' . $reference( $severity_id, 'Severity' ) . ', notes ' . $reference( $notes_id, 'Notes' ) . '</p><!-- /wp:paragraph -->',
				'field_values'  => array( 'field-' . $severity_id => 'Major' ),
			)
		);

		$response = $this->request( 'POST', '/cortext/v1/templates/' . $template_id . '/instantiate' );

		remove_filter( 'wp_insert_post_data', 'wp_unslash', 9 );

		$this->assertSame( 201, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$content = get_post( (int) $response->get_data()['document']['id'] )->post_content;
		$this->assertStringContainsString(
			'<span class="cortext-property" data-crtxt-property="' . $severity_id . '">Major</span>',
			$content
		);
		// Notes has no value, so it keeps its name as a placeholder.
		$this->assertStringContainsString( $reference( $notes_id, 'Notes' ), $content );
	}

	public function test_instantiate_row_template_computes_formula_values(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );
		$score_id      = $this->attach_field( $collection_id, 'Score', 'number' );
		$total_id      = $this->attach_formula_field( $collection_id, 'field("Score") * 2' );
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Task starter',
				'field_values'  => array( 'field-' . $score_id => 21 ),
			)
		);

		$response = $this->request( 'POST', '/cortext/v1/templates/' . $template_id . '/instantiate' );

		$this->assertSame( 201, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$row_id = (int) $response->get_data()['document']['id'];
		$this->assertSame( 42.0, (float) get_post_meta( $row_id, Relations::meta_key( $total_id ), true ) );
	}

	public function test_checkbox_defaults_are_numbers(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );
		$key           = 'field-' . $this->attach_field( $collection_id, 'Done', 'checkbox' );
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Task starter',
			)
		);
		$path          = '/cortext/v1/templates/' . $template_id;

		$checked     = $this->request( 'POST', $path, array( 'field_values' => array( $key => true ) ) );
		$checked_row = $this->request( 'POST', $path . '/instantiate' );
		$unchecked   = $this->request( 'POST', $path, array( 'field_values' => array( $key => false ) ) );
		$row         = $this->request( 'POST', $path . '/instantiate' );

		$this->assertSame( 1, $checked->get_data()['template']['field_values'][ $key ] );
		$this->assertSame( 0, $unchecked->get_data()['template']['field_values'][ $key ] );
		$this->assertSame( '1', (string) get_post_meta( (int) $checked_row->get_data()['document']['id'], $key, true ) );
		// Unchecked rows store an empty value, which is what the "is
		// unchecked" filter matches.
		$this->assertSame( '', (string) get_post_meta( (int) $row->get_data()['document']['id'], $key, true ) );
	}

	public function test_instantiate_row_template_skips_relation_whose_target_takes_one_row(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks_id  = $this->create_collection( 'Tasks' );
		$people_id = $this->create_collection( 'People' );
		$owner_id  = $this->attach_field( $tasks_id, 'Owner', 'relation' );
		$owns_rel  = $this->attach_field( $people_id, 'Owns', 'relation' );
		$person_id = $this->create_row( $people_id, 'Ada' );
		update_post_meta( $owner_id, 'related_collection_id', (string) $people_id );
		update_post_meta( $owner_id, 'relation_reverse_field_id', (string) $owns_rel );
		update_post_meta( $owns_rel, 'related_collection_id', (string) $tasks_id );
		update_post_meta( $owns_rel, 'relation_reverse_field_id', (string) $owner_id );
		update_post_meta( $owns_rel, 'relation_multiple', '0' );
		$template_id = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $tasks_id,
				'title'         => 'Task starter',
				'field_values'  => array( 'field-' . $owner_id => array( $person_id ) ),
			)
		);

		$row = $this->request( 'POST', '/cortext/v1/templates/' . $template_id . '/instantiate' );

		$this->assertSame( 201, $row->get_status(), wp_json_encode( $row->get_data() ) );
		$this->assertSame( array(), Relations::relation_values( (int) $row->get_data()['document']['id'], $owner_id ) );
	}

	public function test_list_default_keeps_its_first_entry_after_the_property_changes_type(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );
		$field_id      = $this->attach_field( $collection_id, 'Tags', 'multiselect' );
		$key           = 'field-' . $field_id;
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Task starter',
				'field_values'  => array( $key => array( 'frontend', 'urgent' ) ),
			)
		);
		update_post_meta( $field_id, 'type', 'select' );

		$row = $this->request( 'POST', '/cortext/v1/templates/' . $template_id . '/instantiate' );

		$this->assertSame( 201, $row->get_status(), wp_json_encode( $row->get_data() ) );
		$this->assertSame( array( 'frontend' ), get_post_meta( (int) $row->get_data()['document']['id'], $key, false ) );
	}

	public function test_row_from_template_stays_out_of_the_tree_and_joins_parent_collections(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$people_id  = $this->create_collection( 'People' );
		$authors_id = $this->create_collection( 'Authors' );
		TraitHierarchy::set_parents( $authors_id, array( $people_id ) );
		$template_id = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $authors_id,
				'title'         => 'Author starter',
			)
		);

		$row = $this->request( 'POST', '/cortext/v1/templates/' . $template_id . '/instantiate' );

		$this->assertSame( 201, $row->get_status(), wp_json_encode( $row->get_data() ) );
		$row_id = (int) $row->get_data()['document']['id'];
		$this->assertFalse( DocumentPlacement::is_in_tree( $row_id ) );
		foreach ( array( $authors_id, $people_id ) as $collection_id ) {
			$this->assertTrue( has_term( TraitTaxonomy::term_id_for_trait( $collection_id ), TraitTaxonomy::TAXONOMY, $row_id ) );
		}
	}

	public function test_text_defaults_are_kept_as_typed(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );
		$key           = 'field-' . $this->attach_field( $collection_id, 'Notes', 'text' );
		$typed         = 'Ship 100% of <b>it</b> & "more"';
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Task starter',
				'field_values'  => array( $key => $typed ),
			)
		);

		$row = $this->request( 'POST', '/cortext/v1/templates/' . $template_id . '/instantiate' );

		$this->assertSame( $typed, get_post_meta( (int) $row->get_data()['document']['id'], $key, true ) );
	}

	public function test_instantiate_row_needs_edit_access_to_parent_collections(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks_id = $this->create_collection( 'Tasks' );

		wp_set_current_user( $this->create_user( 'author' ) );
		$bugs_id = $this->create_collection( 'Bugs' );
		TraitHierarchy::set_parents( $bugs_id, array( $tasks_id ) );
		$template_id = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $bugs_id,
				'title'         => 'Bug report',
			)
		);
		$before      = count(
			get_posts(
				array(
					'post_type'      => Document::POST_TYPE,
					'post_status'    => 'any',
					'posts_per_page' => -1,
					'fields'         => 'ids',
				)
			)
		);

		$response = $this->request( 'POST', '/cortext/v1/templates/' . $template_id . '/instantiate' );

		$this->assertSame( 403, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$this->assertSame( 'cortext_membership_collection_forbidden', $response->get_data()['code'] );
		$this->assertSame(
			$before,
			count(
				get_posts(
					array(
						'post_type'      => Document::POST_TYPE,
						'post_status'    => 'any',
						'posts_per_page' => -1,
						'fields'         => 'ids',
					)
				)
			)
		);
	}

	public function test_update_saves_the_defaults(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );
		$key           = 'field-' . $this->attach_field( $collection_id, 'Status', 'text' );
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Task starter',
			)
		);
		$response      = $this->request( 'POST', '/cortext/v1/templates/' . $template_id, array( 'field_values' => array( $key => 'hello' ) ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( $key => 'hello' ), $response->get_data()['template']['field_values'] );
		$this->assertSame( array( $key => 'hello' ), get_post_meta( $template_id, TemplatePostType::META_FIELD_VALUES, true ) );

		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$this->assertSame( 403, $this->request( 'POST', '/cortext/v1/templates/' . $template_id, array( 'title' => 'Nope' ) )->get_status() );
	}

	public function test_wp_v2_deletes_the_template_for_good(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$template_id = $this->create_template(
			array(
				'kind'  => Templates::KIND_PAGE,
				'title' => 'Project brief',
			)
		);

		$response = $this->request( 'DELETE', '/wp/v2/crtxt_templates/' . $template_id, array( 'force' => true ) );

		$this->assertSame( 200, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$this->assertNull( get_post( $template_id ) );
	}

	public function test_wp_v2_delete_requires_permission_to_delete_the_template(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$template_id = $this->create_template(
			array(
				'kind'  => Templates::KIND_PAGE,
				'title' => 'Project brief',
			)
		);
		wp_set_current_user( $this->create_user( 'author' ) );

		$response = $this->request( 'DELETE', '/wp/v2/crtxt_templates/' . $template_id, array( 'force' => true ) );

		$this->assertSame( 403, $response->get_status() );
		$this->assertInstanceOf( \WP_Post::class, get_post( $template_id ) );
	}

	public function test_duplicate_copies_title_content_and_current_defaults(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );
		$status_key    = 'field-' . $this->attach_field( $collection_id, 'Status', 'text' );
		$gone_id       = $this->attach_field( $collection_id, 'Gone', 'text' );
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Task starter',
				'content'       => '<!-- wp:paragraph --><p>Steps</p><!-- /wp:paragraph -->',
				'field_values'  => array(
					$status_key         => 'todo',
					'field-' . $gone_id => 'stale',
				),
			)
		);
		delete_post_meta( $collection_id, 'cortext_fields', (string) $gone_id );

		$response = $this->request( 'POST', '/cortext/v1/templates/' . $template_id . '/duplicate' );

		$this->assertSame( 201, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$copy = $response->get_data()['template'];
		$this->assertNotSame( $template_id, $copy['id'] );
		$this->assertSame( 'Copy of Task starter', $copy['title'] );
		$this->assertStringContainsString( 'Steps', $copy['content'] );
		$this->assertSame( Templates::KIND_ROW, $copy['kind'] );
		$this->assertSame( $collection_id, $copy['collection_id'] );
		$this->assertSame( array( $status_key => 'todo' ), $copy['field_values'] );
	}

	public function test_one_default_template_per_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks_id  = $this->create_collection( 'Tasks' );
		$people_id = $this->create_collection( 'People' );
		$first     = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $tasks_id,
				'title'         => 'Bug',
			)
		);
		$second    = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $tasks_id,
				'title'         => 'Chore',
			)
		);
		$person    = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $people_id,
				'title'         => 'Person',
			)
		);
		$page      = $this->create_template(
			array(
				'kind'  => Templates::KIND_PAGE,
				'title' => 'Brief',
			)
		);
		foreach ( array( $first, $person, $page ) as $id ) {
			$this->request( 'POST', '/cortext/v1/templates/' . $id, array( 'is_default' => true ) );
		}

		$response = $this->request( 'POST', '/cortext/v1/templates/' . $second, array( 'is_default' => true ) );

		$this->assertSame( 200, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$this->assertTrue( $response->get_data()['template']['is_default'] );
		$defaults = array();
		foreach ( array( $first, $second, $person, $page ) as $id ) {
			$defaults[ get_post_field( 'post_title', $id ) ] = '1' === get_post_meta( $id, TemplatePostType::META_IS_DEFAULT, true );
		}
		$this->assertSame(
			array(
				'Bug'    => false,
				'Chore'  => true,
				'Person' => true,
				'Brief'  => true,
			),
			$defaults
		);

		$this->request( 'POST', '/cortext/v1/templates/' . $second, array( 'is_default' => false ) );
		$this->assertSame( '', get_post_meta( $second, TemplatePostType::META_IS_DEFAULT, true ) );
	}

	public function test_only_editors_change_the_default(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$admin_template = $this->create_template(
			array(
				'kind'  => Templates::KIND_PAGE,
				'title' => 'Brief',
			)
		);
		$this->request( 'POST', '/cortext/v1/templates/' . $admin_template, array( 'is_default' => true ) );

		wp_set_current_user( $this->create_user( 'author' ) );
		$author_template = $this->create_template(
			array(
				'kind'  => Templates::KIND_PAGE,
				'title' => 'Notes',
			)
		);
		$response        = $this->request( 'POST', '/cortext/v1/templates/' . $author_template, array( 'is_default' => true ) );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'cortext_template_default_forbidden', $response->get_data()['code'] );
		$this->assertSame( '1', get_post_meta( $admin_template, TemplatePostType::META_IS_DEFAULT, true ) );
		$this->assertSame( '', get_post_meta( $author_template, TemplatePostType::META_IS_DEFAULT, true ) );

		wp_set_current_user( $this->create_user( 'editor' ) );
		$this->assertSame( 200, $this->request( 'POST', '/cortext/v1/templates/' . $admin_template, array( 'is_default' => false ) )->get_status() );
	}

	public function test_duplicate_is_not_the_default(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$template_id = $this->create_template(
			array(
				'kind'  => Templates::KIND_PAGE,
				'title' => 'Brief',
			)
		);
		$this->request( 'POST', '/cortext/v1/templates/' . $template_id, array( 'is_default' => true ) );

		$copy = $this->request( 'POST', '/cortext/v1/templates/' . $template_id . '/duplicate' )->get_data()['template'];

		$this->assertFalse( $copy['is_default'] );
	}

	public function test_rejects_row_template_defaults_for_fields_outside_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );

		$response = $this->request(
			'POST',
			'/cortext/v1/templates',
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Invalid row template',
				'field_values'  => array(
					'field-99999' => 'outside',
				),
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_template_field_invalid', $response->get_data()['code'] );
	}

	public function test_wp_v2_rejects_a_row_template_without_a_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$response = $this->request(
			'POST',
			'/wp/v2/crtxt_templates',
			array(
				'title'  => 'Loose row template',
				'status' => 'private',
				'meta'   => array(
					TemplatePostType::META_KIND          => Templates::KIND_ROW,
					TemplatePostType::META_COLLECTION_ID => 999999,
				),
			)
		);

		$this->assertSame( 404, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$this->assertSame( 'cortext_template_collection_not_found', $response->get_data()['code'] );
	}

	public function test_wp_v2_rejects_defaults_for_fields_outside_the_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );

		$response = $this->request(
			'POST',
			'/wp/v2/crtxt_templates',
			array(
				'title'  => 'Invalid row template',
				'status' => 'private',
				'meta'   => array(
					TemplatePostType::META_KIND          => Templates::KIND_ROW,
					TemplatePostType::META_COLLECTION_ID => $collection_id,
					TemplatePostType::META_FIELD_VALUES  => array( 'field-99999' => 'outside' ),
				),
			)
		);

		$this->assertSame( 400, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$this->assertSame( 'cortext_template_field_invalid', $response->get_data()['code'] );
	}

	public function test_wp_v2_saves_defaults_cleaned_like_the_templates_endpoint(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );
		$status_id     = $this->attach_field( $collection_id, 'Status', 'text' );
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Task starter',
			)
		);
		delete_post_meta( $collection_id, 'cortext_fields', (string) $status_id );
		$priority_id = $this->attach_field( $collection_id, 'Priority', 'text' );

		$response = $this->request(
			'POST',
			'/wp/v2/crtxt_templates/' . $template_id,
			array(
				'meta' => array(
					TemplatePostType::META_FIELD_VALUES => array(
						'field-' . $status_id   => 'todo',
						'field-' . $priority_id => 'high',
					),
				),
			)
		);

		$this->assertSame( 200, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$this->assertSame(
			array( 'field-' . $priority_id => 'high' ),
			get_post_meta( $template_id, TemplatePostType::META_FIELD_VALUES, true )
		);
	}

	public function test_wp_v2_leaves_template_meta_alone_when_only_the_title_changes(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$template_id = $this->create_template(
			array(
				'kind'  => Templates::KIND_PAGE,
				'title' => 'Project brief',
			)
		);

		$response = $this->request(
			'POST',
			'/wp/v2/crtxt_templates/' . $template_id,
			array( 'title' => 'Renamed brief' )
		);

		$this->assertSame( 200, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$this->assertSame( 'Renamed brief', get_post_field( 'post_title', $template_id ) );
		$this->assertSame( Templates::KIND_PAGE, get_post_meta( $template_id, TemplatePostType::META_KIND, true ) );
	}

	public function test_wp_v2_lists_templates_of_a_kind_and_collection(): void {
		$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_templates' );
		$request->set_param( 'cortext_kind', Templates::KIND_ROW );
		$request->set_param( 'cortext_collection', 42 );

		$args = $this->template_post_type->apply_query_filters( array(), $request );

		$this->assertSame(
			array(
				array(
					'key'   => TemplatePostType::META_KIND,
					'value' => Templates::KIND_ROW,
				),
				array(
					'key'   => TemplatePostType::META_COLLECTION_ID,
					'value' => '42',
				),
			),
			$args['meta_query']
		);
		$this->assertArrayNotHasKey( 'meta_query', $this->template_post_type->apply_query_filters( array(), new WP_REST_Request( 'GET', '/wp/v2/crtxt_templates' ) ) );
	}

	public function test_wp_v2_shows_which_template_is_the_default(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$template_id = $this->create_template(
			array(
				'kind'  => Templates::KIND_PAGE,
				'title' => 'Project brief',
			)
		);
		$this->request( 'POST', '/cortext/v1/templates/' . $template_id, array( 'is_default' => true ) );

		$response = $this->request( 'GET', '/wp/v2/crtxt_templates/' . $template_id, array( 'context' => 'edit' ) );

		$this->assertSame( 200, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$this->assertTrue( $response->get_data()[ TemplatePostType::IS_DEFAULT_REST_FIELD ] );
	}

	public function test_reorder_saves_the_menu_order_and_keeps_the_edit_date(): void {
		$user_id = $this->create_user( 'administrator' );
		$first   = $this->create_template_as( $user_id, 'Project brief' );
		$second  = $this->create_template_as( $user_id, 'Decision record' );
		$this->set_modified( $first, '2020-01-01 00:00:00' );

		$response = $this->request( 'POST', '/cortext/v1/templates/order', array( 'ids' => array( $second, $first ) ) );

		$this->assertSame( 200, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$this->assertSame( 0, (int) get_post_field( 'menu_order', $second ) );
		$this->assertSame( 1, (int) get_post_field( 'menu_order', $first ) );
		$this->assertSame( '2020-01-01 00:00:00', get_post_field( 'post_modified', $first ) );
	}

	public function test_reorder_refuses_what_isnt_a_template(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );

		$response = $this->request( 'POST', '/cortext/v1/templates/order', array( 'ids' => array( $collection_id ) ) );

		$this->assertSame( 404, $response->get_status() );
	}

	public function test_reorder_needs_rights_to_edit_each_template(): void {
		$admin_id = $this->create_user( 'administrator' );
		$first    = $this->create_template_as( $admin_id, 'Project brief' );
		$second   = $this->create_template_as( $admin_id, 'Decision record' );
		wp_set_current_user( $this->create_user( 'author' ) );

		$response = $this->request( 'POST', '/cortext/v1/templates/order', array( 'ids' => array( $second, $first ) ) );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 0, (int) get_post_field( 'menu_order', $first ) );
		$this->assertSame( 0, (int) get_post_field( 'menu_order', $second ) );
	}

	public function test_update_drops_defaults_for_fields_removed_from_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );
		$status_id     = $this->attach_field( $collection_id, 'Status', 'text' );
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Task starter',
				'field_values'  => array(
					'field-' . $status_id => 'todo',
				),
			)
		);

		delete_post_meta( $collection_id, 'cortext_fields', (string) $status_id );

		$response = $this->request(
			'POST',
			'/cortext/v1/templates/' . $template_id,
			array( 'title' => 'Renamed starter' )
		);

		$this->assertSame( 200, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$template = $response->get_data()['template'];
		$this->assertSame( 'Renamed starter', $template['title'] );
		$this->assertArrayNotHasKey( 'field-' . $status_id, $template['field_values'] );
	}

	public function test_update_with_only_defaults_does_not_rewrite_title_or_content(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );
		$status_id     = $this->attach_field( $collection_id, 'Status', 'text' );
		$template_id   = $this->create_template(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Task starter',
			)
		);

		$post_writes = 0;
		$count       = static function ( array $data ) use ( &$post_writes ): array {
			++$post_writes;
			return $data;
		};
		add_filter( 'wp_insert_post_data', $count );
		$response = $this->request(
			'POST',
			'/cortext/v1/templates/' . $template_id,
			array( 'field_values' => array( 'field-' . $status_id => 'todo' ) )
		);
		remove_filter( 'wp_insert_post_data', $count );

		$this->assertSame( 200, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$this->assertSame( 'todo', $response->get_data()['template']['field_values'][ 'field-' . $status_id ] );
		$this->assertSame( 0, $post_writes );
	}

	public function test_wp_v2_shows_how_a_template_starts(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$template_id = $this->create_template(
			array(
				'kind'    => Templates::KIND_PAGE,
				'title'   => 'Bug report',
				// As the editor saves it: a blank line between blocks.
				'content' => "<!-- wp:heading -->\n<h2>Steps to reproduce</h2>\n<!-- /wp:heading -->\n\n<!-- wp:paragraph -->\n<p>What did you <strong>do</strong>?</p>\n<!-- /wp:paragraph -->",
			)
		);
		$empty_id    = $this->create_template(
			array(
				'kind'  => Templates::KIND_PAGE,
				'title' => 'Blank',
			)
		);

		$response = $this->request(
			'GET',
			'/wp/v2/crtxt_templates',
			array(
				'context' => 'edit',
				'status'  => array( 'private', 'draft', 'publish' ),
				'_fields' => 'id,' . TemplatePostType::EXCERPT_REST_FIELD,
			)
		);

		$this->assertSame( 200, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$excerpts = array_column( $response->get_data(), TemplatePostType::EXCERPT_REST_FIELD, 'id' );
		$this->assertSame( 'Steps to reproduce What did you do?', $excerpts[ $template_id ] );
		$this->assertSame( '', $excerpts[ $empty_id ] );
	}

	private function request( string $method, string $path, array $params = array() ) {
		$request = new WP_REST_Request( $method, $path );
		foreach ( $params as $key => $value ) {
			$request->set_param( $key, $value );
		}
		if ( in_array( $method, array( 'POST', 'PUT', 'PATCH', 'DELETE' ), true ) ) {
			$request->set_body_params( $params );
		}
		return rest_do_request( $request );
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

	private function create_document( string $title ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
			)
		);
		$this->assertGreaterThan( 0, $id );
		return $id;
	}

	private function create_collection( string $title ): int {
		$collection_id = $this->create_document( $title );
		$this->attach_field( $collection_id, 'Title', 'text' );
		$this->assertGreaterThan( 0, TraitTaxonomy::term_id_for_trait( $collection_id ) );
		return $collection_id;
	}

	private function create_row( int $collection_id, string $title ): int {
		$row_id  = $this->create_document( $title );
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );
		wp_set_object_terms( $row_id, array( $term_id ), TraitTaxonomy::TAXONOMY, false );
		return $row_id;
	}

	private function attach_field( int $collection_id, string $title, string $type ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'meta_input'  => array( 'type' => $type ),
			)
		);
		$this->assertGreaterThan( 0, $field_id );
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		return $field_id;
	}

	private function attach_formula_field( int $collection_id, string $expression ): int {
		$field_id = $this->attach_field( $collection_id, 'Formula', 'formula' );
		$compiled = ( new FormulaCompiler() )->compile( $expression, $collection_id, $field_id );
		update_post_meta( $field_id, 'formula_ast', wp_json_encode( $compiled['ast'] ) );
		update_post_meta( $field_id, 'formula_dep_field_ids', wp_json_encode( $compiled['deps'] ) );
		return $field_id;
	}

	/**
	 * WorDBless keeps posts in memory and ignores `$wpdb->update` on the posts
	 * table, so the templates' order, written straight to its column, is
	 * applied to the stored post here. Core's own post saves stay as they are.
	 *
	 * @param int|false $result Rows changed.
	 * @param string    $table  Table.
	 * @param array     $data   Columns to write.
	 * @param array     $where  Which row.
	 * @return int|false Rows changed.
	 */
	public function update_post_columns_in_memory( $result, string $table, array $data, array $where ) {
		global $wpdb;
		$posts = WorDBlessPosts::init()->posts;
		$id    = (int) ( $where['ID'] ?? 0 );
		if ( $wpdb->posts !== $table || array( 'menu_order' ) !== array_keys( $data ) || ! isset( $posts[ $id ] ) ) {
			return $result;
		}
		$posts[ $id ]->menu_order = (int) $data['menu_order'];
		wp_cache_delete( $id, 'posts' );
		return 1;
	}

	private function set_modified( int $id, string $date ): void {
		$force = static function ( array $data ) use ( $date ): array {
			$data['post_modified']     = $date;
			$data['post_modified_gmt'] = $date;
			return $data;
		};
		add_filter( 'wp_insert_post_data', $force, 1 );
		wp_update_post( array( 'ID' => $id ) );
		remove_filter( 'wp_insert_post_data', $force, 1 );
	}

	private function create_template_as( int $user_id, string $title ): int {
		wp_set_current_user( $user_id );
		return $this->create_template(
			array(
				'kind'  => Templates::KIND_PAGE,
				'title' => $title,
			)
		);
	}

	private function instantiate_row_id( int $template_id, array $field_values ): int {
		$response = $this->request( 'POST', "/cortext/v1/templates/{$template_id}/instantiate", array( 'field_values' => $field_values ) );
		$this->assertSame( 201, $response->get_status(), wp_json_encode( $response->get_data() ) );
		return (int) $response->get_data()['document']['id'];
	}

	private function create_template( array $args ): int {
		$response = $this->request( 'POST', '/cortext/v1/templates', $args );
		$this->assertSame( 201, $response->get_status(), wp_json_encode( $response->get_data() ) );
		return (int) $response->get_data()['template']['id'];
	}
}
