<?php
/**
 * Tests for Cortext\Abilities\Abilities.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Abilities\Abilities;
use Cortext\Documents;
use Cortext\FieldValues\PlaceValue;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Rest\RowsController;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Abilities_Registry;
use WP_Error;
use WP_REST_Server;

final class Test_Abilities extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private const ABILITIES = array(
		'cortext/documents-query',
		'cortext/collections-query',
		'cortext/collection-documents-query',
	);

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new DocumentIdentity() )->register();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new RowsController() )->register();
		do_action( 'rest_api_init' );

		// The registry fires its init hooks once, the first time it's used.
		( new Abilities() )->register();
		WP_Abilities_Registry::get_instance();
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_registers_read_only_abilities_in_the_cortext_category(): void {
		$this->assertTrue( wp_has_ability_category( Abilities::CATEGORY ) );

		foreach ( self::ABILITIES as $name ) {
			$ability = wp_get_ability( $name );
			$this->assertNotNull( $ability, $name );
			$this->assertSame( Abilities::CATEGORY, $ability->get_category() );
			$this->assertTrue( $ability->get_meta_item( 'show_in_rest' ) );
			$this->assertSame(
				array(
					'readonly'    => true,
					'destructive' => false,
					'idempotent'  => true,
				),
				$ability->get_meta_item( 'annotations' )
			);
		}
	}

	public function test_roles_that_cannot_publish_cannot_run_any_ability(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Projects' );

		$inputs = array(
			'cortext/documents-query'            => null,
			'cortext/collections-query'          => null,
			'cortext/collection-documents-query' => array( 'collection' => $collection_id ),
		);

		foreach ( array( 'subscriber', 'contributor', 'logged out' ) as $role ) {
			wp_set_current_user( 'logged out' === $role ? 0 : $this->create_user( $role ) );
			foreach ( $inputs as $name => $input ) {
				$result = wp_get_ability( $name )->execute( $input );
				$this->assertInstanceOf( WP_Error::class, $result, "{$role} {$name}" );
				$this->assertSame( 'ability_invalid_permissions', $result->get_error_code(), "{$role} {$name}" );
			}
		}
	}

	public function test_search_documents_finds_pages_by_title(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$match     = $this->create_document( 'Quarterly report' );
		$unrelated = $this->create_document( 'Unrelated' );

		$result = wp_get_ability( 'cortext/documents-query' )->execute( array( 'search' => 'quarterly' ) );

		$ids = array_column( $result['items'], 'id' );
		$this->assertContains( $match, $ids );
		$this->assertNotContains( $unrelated, $ids );
	}

	public function test_search_documents_leaves_out_documents_the_user_cannot_edit(): void {
		$author = $this->create_user( 'author' );
		$other  = $this->create_document( 'Roadmap by someone else', $this->create_user( 'editor' ) );
		$own    = $this->create_document( 'Roadmap of mine', $author );
		wp_set_current_user( $author );

		$result = wp_get_ability( 'cortext/documents-query' )->execute( array( 'search' => 'roadmap' ) );

		$ids = array_column( $result['items'], 'id' );
		$this->assertContains( $own, $ids );
		$this->assertNotContains( $other, $ids );
	}

	public function test_search_documents_leaves_out_archived_and_trashed_documents(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$live     = $this->create_document( 'Roadmap' );
		$archived = $this->create_document( 'Roadmap of last year' );
		$trashed  = $this->create_document( 'Roadmap draft' );
		wp_update_post(
			array(
				'ID'          => $archived,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);
		wp_trash_post( $trashed );

		$result = wp_get_ability( 'cortext/documents-query' )->execute( array( 'search' => 'roadmap' ) );

		$this->assertSame( array( $live ), array_column( $result['items'], 'id' ) );
	}

	public function test_list_collections_returns_properties_with_operators(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Projects' );
		$field_id      = $this->add_field( $collection_id, 'Score', 'number' );

		$result = wp_get_ability( 'cortext/collections-query' )->execute( array( 'fields' => array( 'title', 'properties' ) ) );

		$collection = $this->find_by_id( $result['items'], $collection_id );
		$this->assertSame( 'Projects', $collection['title'] );

		$properties = array_column( $collection['properties'], null, 'key' );
		$this->assertArrayNotHasKey( 'manual', $properties );
		$this->assertSame( 'Title', $properties['title']['label'] );
		$this->assertSame( 'Created by', $properties['created_by']['label'] );
		$this->assertSame( 'Last edited by', $properties['modified_by']['label'] );
		$this->assertSame( 'Score', $properties[ "field-{$field_id}" ]['label'] );
		$this->assertSame( 'number', $properties[ "field-{$field_id}" ]['type'] );
		$this->assertTrue( $properties[ "field-{$field_id}" ]['filterable'] );
		$this->assertNotEmpty( $properties[ "field-{$field_id}" ]['operators'] );
		$this->assertArrayNotHasKey( 'coords_key', $properties[ "field-{$field_id}" ] );
	}

	public function test_list_collections_gives_a_place_the_key_of_its_coordinates(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Trips' );
		$place_id      = $this->add_field( $collection_id, 'Where', PlaceValue::TYPE );

		$result = wp_get_ability( 'cortext/collections-query' )->execute( array( 'fields' => array( 'title', 'properties' ) ) );

		$properties = array_column( $this->find_by_id( $result['items'], $collection_id )['properties'], null, 'key' );
		$this->assertSame( 'text', $properties[ "field-{$place_id}" ]['type'] );
		$this->assertSame( PlaceValue::coords_key( $place_id ), $properties[ "field-{$place_id}" ]['coords_key'] );
	}

	public function test_list_collections_returns_a_summary_by_default(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Projects' );
		$ability       = wp_get_ability( 'cortext/collections-query' );
		update_post_meta( $collection_id, DocumentIdentity::META_KEY, '{"type":"emoji","value":"📘"}' );

		foreach ( array( null, array( 'fields' => array() ) ) as $input ) {
			$collection = $this->find_by_id( $ability->execute( $input )['items'], $collection_id );
			$this->assertSame( array( 'id', 'title', 'path', 'parent', 'icon', 'kind_of' ), array_keys( $collection ) );
		}
	}

	public function test_list_collections_limits_the_list_and_its_fields(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks = $this->create_collection( 'Tasks' );
		$bugs  = $this->create_collection( 'Bugs' );
		TraitHierarchy::set_parents( $bugs, array( $tasks ) );

		$result = wp_get_ability( 'cortext/collections-query' )->execute(
			array(
				'where'  => array( 'ids' => array( $bugs, 999999 ) ),
				'fields' => array( 'kind_of' ),
			)
		);

		$this->assertSame(
			array(
				'items'      => array(
					array(
						'id'      => $bugs,
						'kind_of' => array( $tasks ),
					),
				),
				'pagination' => array(
					'total'       => 1,
					'total_pages' => 1,
				),
			),
			$result
		);
	}

	public function test_queries_count_every_page(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Projects' );
		foreach ( array( 'Plan one', 'Plan two', 'Plan three' ) as $title ) {
			$this->create_row( $collection_id, $title );
		}
		$expected = array(
			'total'       => 3,
			'total_pages' => 2,
		);

		$documents = wp_get_ability( 'cortext/documents-query' )->execute(
			array(
				'search'     => 'plan',
				'pagination' => array(
					'page'     => 2,
					'per_page' => 2,
				),
			)
		);
		$this->assertCount( 1, $documents['items'] );
		$this->assertSame( $expected, $documents['pagination'] );

		$rows = wp_get_ability( 'cortext/collection-documents-query' )->execute(
			array(
				'collection' => $collection_id,
				'pagination' => array(
					'page'     => 2,
					'per_page' => 2,
				),
			)
		);
		$this->assertCount( 1, $rows['items'] );
		$this->assertSame( $expected, $rows['pagination'] );
		$this->assertSame( array( 'items', 'pagination', 'collection', 'fields' ), array_keys( $rows ) );
	}

	public function test_list_collections_leaves_out_collections_the_user_cannot_edit(): void {
		$author = $this->create_user( 'author' );
		$other  = $this->create_collection( 'Not mine', $this->create_user( 'editor' ) );
		$own    = $this->create_collection( 'Mine', $author );
		wp_set_current_user( $author );

		$result = wp_get_ability( 'cortext/collections-query' )->execute();

		$ids = array_column( $result['items'], 'id' );
		$this->assertContains( $own, $ids );
		$this->assertNotContains( $other, $ids );

		$this->assertSame(
			array(
				'items'      => array(),
				'pagination' => array(
					'total'       => 0,
					'total_pages' => 0,
				),
			),
			wp_get_ability( 'cortext/collections-query' )->execute( array( 'where' => array( 'ids' => array( $other ) ) ) )
		);
	}

	public function test_list_collections_lists_the_collections_each_one_is_a_kind_of(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$work  = $this->create_collection( 'Work' );
		$tasks = $this->create_collection( 'Tasks' );
		$bugs  = $this->create_collection( 'Bugs' );
		TraitHierarchy::set_parents( $tasks, array( $work ) );
		TraitHierarchy::set_parents( $bugs, array( $tasks ) );

		$result = wp_get_ability( 'cortext/collections-query' )->execute();

		$this->assertSame( array( $tasks, $work ), $this->find_by_id( $result['items'], $bugs )['kind_of'] );
		$this->assertSame( array( $work ), $this->find_by_id( $result['items'], $tasks )['kind_of'] );
		$this->assertSame( array(), $this->find_by_id( $result['items'], $work )['kind_of'] );
	}

	public function test_list_collections_leaves_out_kind_of_collections_the_user_cannot_edit(): void {
		$author = $this->create_user( 'author' );
		$tasks  = $this->create_collection( 'Tasks', $this->create_user( 'editor' ) );
		$bugs   = $this->create_collection( 'Bugs', $author );
		TraitHierarchy::set_parents( $bugs, array( $tasks ) );
		wp_set_current_user( $author );

		$result = wp_get_ability( 'cortext/collections-query' )->execute();

		$this->assertSame( array(), $this->find_by_id( $result['items'], $bugs )['kind_of'] );
	}

	public function test_list_collections_leaves_out_archived_kind_of_collections(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$work  = $this->create_collection( 'Work' );
		$tasks = $this->create_collection( 'Tasks' );
		$bugs  = $this->create_collection( 'Bugs' );
		TraitHierarchy::set_parents( $tasks, array( $work ) );
		TraitHierarchy::set_parents( $bugs, array( $tasks ) );
		wp_update_post(
			array(
				'ID'          => $tasks,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$result = wp_get_ability( 'cortext/collections-query' )->execute();

		$this->assertSame( array( $work ), $this->find_by_id( $result['items'], $bugs )['kind_of'] );
	}

	public function test_list_collections_leaves_out_archived_and_trashed_collections(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$live     = $this->create_collection( 'Live' );
		$archived = $this->create_collection( 'Archived' );
		$trashed  = $this->create_collection( 'Trashed' );
		wp_update_post(
			array(
				'ID'          => $archived,
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);
		wp_trash_post( $trashed );

		$result = wp_get_ability( 'cortext/collections-query' )->execute();

		$ids = array_column( $result['items'], 'id' );
		$this->assertContains( $live, $ids );
		$this->assertNotContains( $archived, $ids );
		$this->assertNotContains( $trashed, $ids );
	}

	public function test_query_rows_returns_rows_of_the_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Projects' );
		$row_id        = $this->create_row( $collection_id, 'Launch plan' );

		$result = wp_get_ability( 'cortext/collection-documents-query' )->execute( array( 'collection' => $collection_id ) );

		$this->assertNotInstanceOf( WP_Error::class, $result );
		$this->assertSame( 1, $result['pagination']['total'] );
		$this->assertSame( array( $row_id ), array_column( $result['items'], 'id' ) );
	}

	public function test_query_rows_refuses_a_collection_the_user_cannot_read(): void {
		$collection_id = $this->create_collection( 'Salaries', $this->create_user( 'editor' ) );
		$this->create_row( $collection_id, 'Ada' );
		wp_set_current_user( $this->create_user( 'author' ) );

		$result = wp_get_ability( 'cortext/collection-documents-query' )->execute( array( 'collection' => $collection_id ) );

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( 'rest_forbidden', $result->get_error_code() );
	}

	public function test_query_rows_shows_nothing_from_a_related_collection_the_user_cannot_read(): void {
		$author        = $this->create_user( 'author' );
		$editor        = $this->create_user( 'editor' );
		$related_id    = $this->create_collection( 'Salaries', $editor );
		$target_id     = $this->create_row( $related_id, 'Ada' );
		$collection_id = $this->create_collection( 'Team', $author );
		$relation_id   = $this->add_field( $collection_id, 'People', 'relation' );
		update_post_meta( $relation_id, 'related_collection_id', (string) $related_id );
		$row_id = $this->create_row( $collection_id, 'Notes' );
		add_post_meta( $row_id, "field-{$relation_id}", (string) $target_id );

		foreach ( array( $editor, $author ) as $user_id ) {
			wp_set_current_user( $user_id );
			$result = wp_get_ability( 'cortext/collection-documents-query' )->execute( array( 'collection' => $collection_id ) );
			$json   = (string) wp_json_encode( $result );
			$this->assertStringContainsString( 'Notes', $json );
			$this->assertSame( $editor === $user_id, str_contains( $json, 'Ada' ) );
		}
	}

	public function test_query_rows_returns_the_route_error_for_an_unknown_filter_field(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Projects' );

		$result = wp_get_ability( 'cortext/collection-documents-query' )->execute(
			array(
				'collection' => $collection_id,
				'filters'    => array(
					array(
						'field'    => 'field-999999',
						'operator' => 'is',
						'value'    => 'x',
					),
				),
			)
		);

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertStringStartsWith( 'cortext_', $result->get_error_code() );
	}

	private function find_by_id( array $items, int $id ): array {
		foreach ( $items as $item ) {
			if ( $id === $item['id'] ) {
				return $item;
			}
		}
		$this->fail( "No item with id {$id}." );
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

	private function create_document( string $title, int $author = 0 ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'post_author' => $author,
			)
		);
		$this->assertGreaterThan( 0, $id );
		return $id;
	}

	private function create_collection( string $title, int $author = 0 ): int {
		$id = $this->create_document( $title, $author );
		$this->add_field( $id, 'Name', 'text' );
		return $id;
	}

	private function add_field( int $collection_id, string $title, string $type ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'meta_input'  => array( 'type' => $type ),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		return $field_id;
	}

	private function create_row( int $collection_id, string $title ): int {
		$id = $this->create_document( $title );
		wp_set_object_terms( $id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, false );
		DocumentPlacement::place_outside_tree( $id );
		return $id;
	}
}
