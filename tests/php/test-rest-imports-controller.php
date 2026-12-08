<?php
/**
 * Tests for Cortext\Rest\ImportsController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Import\Report;
use Cortext\Import\ReportStore;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Rest\ImportsController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Imports_Controller extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		delete_option( ReportStore::OPTION );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new ImportsController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_requires_edit_posts_capability(): void {
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$this->assertSame( 403, $this->get_imports()->get_status() );
	}

	public function test_lists_imports_with_links_to_the_documents_by_reason(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection = $this->create_collection( 'Projects' );
		$row        = $this->create_row( $collection, 'Launch' );

		$report = new Report();
		$report->add( Report::PROPERTY_NOT_IMPORTED, 'relation', $collection, 1, 'Tasks', 'relation_target_not_imported', 'Tasks' );
		$report->add( Report::UNSUPPORTED_BLOCK, 'callout', $row, 2 );
		ReportStore::add(
			array(
				'id'          => 'job-1',
				'source'      => 'notion',
				'document_id' => $collection,
				'kind'        => 'database',
				'status'      => 'done',
				'message'     => null,
				'processed'   => 1,
				'skipped'     => $report->to_array(),
			)
		);

		$response = $this->get_imports();

		$this->assertSame( 200, $response->get_status() );
		$imports = $response->get_data()['imports'];
		$this->assertCount( 1, $imports );
		$this->assertSame( 'job-1', $imports[0]['id'] );
		$this->assertSame( 'notion', $imports[0]['source'] );
		$this->assertSame( 'done', $imports[0]['status'] );
		$this->assertSame( 1, $imports[0]['processed'] );
		$this->assertSame( $collection, $imports[0]['document']['id'] );
		$this->assertSame( "projects-{$collection}", $imports[0]['document']['path'] );

		$this->assertSame(
			array( Report::PROPERTY_NOT_IMPORTED, Report::UNSUPPORTED_BLOCK ),
			array_column( $imports[0]['skipped'], 'reason' )
		);
		$property = $imports[0]['skipped'][0];
		$this->assertSame( 1, $property['count'] );
		$this->assertSame( $collection, $property['documents'][0]['id'] );
		$this->assertSame( array( 'Tasks' ), $property['documents'][0]['labels'] );
		$this->assertSame(
			array(
				array(
					'cause'  => 'relation_target_not_imported',
					'label'  => 'Tasks',
					'detail' => 'Tasks',
				),
			),
			$property['documents'][0]['causes']
		);

		$blocks = $imports[0]['skipped'][1];
		$this->assertSame( 2, $blocks['count'] );
		$this->assertSame( array( 'callout' => 2 ), (array) $blocks['kinds'] );
		$this->assertSame( $row, $blocks['documents'][0]['id'] );
		$this->assertSame( 'Launch', $blocks['documents'][0]['title'] );
		$this->assertSame( "launch-{$row}", $blocks['documents'][0]['path'] );
		$this->assertSame( array( 'callout' => 2 ), (array) $blocks['documents'][0]['kinds'] );
		$this->assertSame( array(), $blocks['documents'][0]['causes'], 'A loss with no cause, like one saved before causes, has none.' );
	}

	public function test_documents_in_trash_are_not_linked_but_still_counted(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection = $this->create_collection( 'Projects' );
		$kept       = $this->create_row( $collection, 'Kept' );
		$trashed    = $this->create_row( $collection, 'Gone' );

		$report = new Report();
		$report->add( Report::UNREADABLE, 'page', $kept );
		$report->add( Report::UNREADABLE, 'page', $trashed );
		ReportStore::add(
			array(
				'id'          => 'job-1',
				'source'      => 'notion',
				'document_id' => $collection,
				'kind'        => 'database',
				'status'      => 'done',
				'message'     => null,
				'processed'   => 2,
				'skipped'     => $report->to_array(),
			)
		);
		wp_trash_post( $trashed );

		$unreadable = $this->get_imports()->get_data()['imports'][0]['skipped'][0];

		$this->assertSame( 2, $unreadable['count'] );
		$this->assertSame( array( $kept ), array_column( $unreadable['documents'], 'id' ) );
	}

	public function test_a_collection_in_trash_leaves_the_import_listed_without_a_link(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection = $this->create_collection( 'Projects' );
		ReportStore::add(
			array(
				'id'          => 'job-1',
				'source'      => 'notion',
				'document_id' => $collection,
				'kind'        => 'database',
				'status'      => 'error',
				'message'     => 'The collection was moved to Trash, so the import stopped.',
				'processed'   => 0,
				'skipped'     => array(),
			)
		);
		wp_trash_post( $collection );

		$import = $this->get_imports()->get_data()['imports'][0];

		$this->assertNull( $import['document'] );
		$this->assertSame( 'error', $import['status'] );
		$this->assertSame( 'The collection was moved to Trash, so the import stopped.', $import['message'] );
	}

	private function get_imports() {
		return rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/imports' ) );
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
				'post_name'   => sanitize_title( $title ),
			)
		);
		$this->assertGreaterThan( 0, $id );

		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Title',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		$this->assertGreaterThan( 0, $field_id );
		add_post_meta( $id, 'cortext_fields', (string) $field_id );

		return $id;
	}

	private function create_row( int $collection_id, string $title ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'post_name'   => sanitize_title( $title ),
			)
		);
		$this->assertGreaterThan( 0, $id );

		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );
		wp_set_object_terms( $id, array( $term_id ), TraitTaxonomy::TAXONOMY, false );
		DocumentPlacement::place_outside_tree( $id );

		return $id;
	}
}
