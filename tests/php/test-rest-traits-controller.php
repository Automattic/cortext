<?php
/**
 * Tests for Cortext\Rest\TraitsController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Rest\TraitsController;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Traits_Controller extends BaseTestCase {

	use InMemoryTermStore;
	use InMemoryPostsQuery;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new Document() )->register_collection_meta();
		( new TraitTaxonomy() )->register_taxonomy();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new TraitsController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_new_collections_take_the_hues_in_order(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		delete_option( Document::NEXT_COLLECTION_COLOR_OPTION );
		$stored = array();
		$shown  = array();
		for ( $index = 0; $index < 7; $index++ ) {
			$collection = $this->create_collection( "Collection $index" );
			$stored[]   = get_post_meta( $collection, Document::COLLECTION_COLOR_META, true );
			$shown[]    = $this->trait_by_id( $collection )['color'];
		}

		// Six hues, then around again, stored with each collection.
		$this->assertSame( array( 0, 1, 2, 3, 4, 5, 0 ), array_map( 'intval', $stored ) );
		$this->assertSame( array( 0, 1, 2, 3, 4, 5, 0 ), $shown );
	}

	public function test_a_collection_keeps_its_color_and_one_from_before_takes_its_ids(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks = $this->create_collection( 'Tasks' );
		update_post_meta( $tasks, Document::COLLECTION_COLOR_META, 4 );
		// Making it a collection again doesn't pick another.
		( new TraitTaxonomy() )->ensure_mirror_term( $tasks );
		$this->assertSame( 4, $this->trait_by_id( $tasks )['color'] );

		delete_post_meta( $tasks, Document::COLLECTION_COLOR_META );
		$this->assertSame( $tasks % 6, $this->trait_by_id( $tasks )['color'] );
	}

	public function test_counts_documents_in_every_live_status(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks = $this->create_collection( 'Tasks' );
		$this->create_row_in( array( $tasks ), 'draft' );
		$this->create_row_in( array( $tasks ), 'private' );
		$this->create_row_in( array( $tasks ), 'publish' );

		$trait = $this->trait_by_id( $tasks );

		$this->assertSame( 'Tasks', $trait['title'] );
		$this->assertSame( 3, $trait['documents'] );
	}

	public function test_skips_trashed_and_archived_documents(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks = $this->create_collection( 'Tasks' );
		$this->create_row_in( array( $tasks ) );
		$this->create_row_in( array( $tasks ), 'trash' );
		$this->create_row_in( array( $tasks ), Documents::STATUS_ARCHIVED );

		$this->assertSame( 1, $this->trait_by_id( $tasks )['documents'] );
	}

	public function test_lists_only_live_collections(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$live     = $this->create_collection( 'Live' );
		$trashed  = $this->create_collection( 'Trashed' );
		$archived = $this->create_collection( 'Archived' );
		wp_update_post(
			array(
				'ID'          => $trashed,
				'post_status' => 'trash',
			)
		);
		wp_update_post(
			array(
				'ID'          => $archived,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$ids = array_column( $this->get_traits()->get_data()['traits'], 'id' );

		$this->assertSame( array( $live ), $ids );
	}

	public function test_counts_a_document_once_per_trait_it_carries(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks    = $this->create_collection( 'Tasks' );
		$projects = $this->create_collection( 'Projects' );
		$this->create_row_in( array( $tasks, $projects ) );
		$this->create_row_in( array( $tasks ) );

		$this->assertSame( 2, $this->trait_by_id( $tasks )['documents'] );
		$this->assertSame( 1, $this->trait_by_id( $projects )['documents'] );
	}

	public function test_reports_how_many_properties_a_trait_defines(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks = $this->create_collection( 'Tasks' );
		$this->create_field( $tasks, 'Status' );
		$this->create_field( $tasks, 'Due' );

		$this->assertSame( 2, $this->trait_by_id( $tasks )['properties'] );
		$this->assertSame( 0, $this->trait_by_id( $this->create_collection( 'Tag' ) )['properties'] );
	}

	public function test_lists_the_traits_it_is_a_kind_of(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$people  = $this->create_collection( 'People' );
		$authors = $this->create_collection( 'Authors' );
		TraitHierarchy::set_parents( $authors, array( $people ) );

		$this->assertSame( array( $people ), $this->trait_by_id( $authors )['kind_of'] );
		$this->assertSame( array(), $this->trait_by_id( $people )['kind_of'] );
	}

	public function test_lists_the_traits_its_relations_point_at_with_the_property_names(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$projects = $this->create_collection( 'Projects' );
		$people   = $this->create_collection( 'People' );
		$tasks    = $this->create_collection( 'Tasks' );
		$this->create_field( $projects, 'Status' );
		$this->create_relation( $projects, 'Owner', $people );
		$this->create_relation( $projects, 'Reviewer', $people );
		$this->create_relation( $projects, 'Tasks', $tasks );
		$this->create_relation( $people, 'Owned projects', $projects );

		$this->assertSame(
			array(
				array(
					'id'         => $people,
					'properties' => array( 'Owner', 'Reviewer' ),
				),
				array(
					'id'         => $tasks,
					'properties' => array( 'Tasks' ),
				),
			),
			$this->trait_by_id( $projects )['related']
		);
		$this->assertSame(
			array(
				array(
					'id'         => $projects,
					'properties' => array( 'Owned projects' ),
				),
			),
			$this->trait_by_id( $people )['related']
		);
		$this->assertSame( array(), $this->trait_by_id( $tasks )['related'] );
	}

	public function test_hides_collections_the_user_cannot_read(): void {
		$author_id = $this->create_user( 'contributor' );
		$other_id  = $this->create_user( 'contributor' );
		$mine      = $this->create_collection( 'Mine', $author_id );
		$theirs    = $this->create_collection( 'Theirs', $other_id );
		$this->create_row_in( array( $mine, $theirs ) );
		$this->create_relation( $mine, 'Theirs', $theirs );
		TraitHierarchy::set_parents( $mine, array( $theirs ) );
		wp_set_current_user( $author_id );

		$traits = $this->get_traits()->get_data()['traits'];

		$this->assertSame( array( $mine ), array_column( $traits, 'id' ) );
		$this->assertSame( 1, $traits[0]['documents'] );
		$this->assertSame( array(), $traits[0]['kind_of'] );
		$this->assertSame( array(), $traits[0]['related'] );
	}

	public function test_requires_a_user_who_can_edit_posts(): void {
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$this->assertSame( 403, $this->get_traits()->get_status() );
	}

	private function trait_by_id( int $id ): array {
		foreach ( $this->get_traits()->get_data()['traits'] as $trait ) {
			if ( $id === $trait['id'] ) {
				return $trait;
			}
		}
		$this->fail( "Trait {$id} is not listed." );
	}

	private function get_traits() {
		return rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/traits' ) );
	}

	private function create_collection( string $title, int $author_id = 0 ): int {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'post_author' => $author_id ? $author_id : get_current_user_id(),
			)
		);
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );
		return $collection_id;
	}

	private function create_field( int $collection_id, string $title, array $meta = array() ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => $title,
				'meta_input'  => $meta + array( 'type' => 'text' ),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', $field_id );
		return $field_id;
	}

	private function create_relation( int $collection_id, string $title, int $target_id ): int {
		return $this->create_field(
			$collection_id,
			$title,
			array(
				'type'                  => 'relation',
				'related_collection_id' => (string) $target_id,
			)
		);
	}

	private function create_row_in( array $collection_ids, string $status = 'private' ): int {
		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => 'Row',
			)
		);
		wp_set_object_terms(
			$row_id,
			array_map( array( TraitTaxonomy::class, 'term_id_for_trait' ), $collection_ids ),
			TraitTaxonomy::TAXONOMY,
			false
		);
		return $row_id;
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
}
