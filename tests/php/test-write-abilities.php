<?php
/**
 * Tests for Cortext\Abilities\WriteAbilities.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Abilities\Abilities;
use Cortext\Abilities\WriteAbilities;
use Cortext\Documents;
use Cortext\Editor\DocumentCoverBlock;
use Cortext\Editor\DocumentIconBlock;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\FieldValues\PlaceValue;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\DocumentWriteGuard;
use Cortext\PostType\Field;
use Cortext\PostType\PublishedOnPages;
use Cortext\PostType\TrashCascade;
use Cortext\Rest\DocumentsController;
use Cortext\Rest\FavoritesController;
use Cortext\Rest\FieldsController;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Abilities_Registry;
use WP_Error;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Write_Abilities extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private Document $document;

	public function set_up(): void {
		parent::set_up();

		$this->document = new Document();
		$this->document->register_post_type();
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $this->document, 'prepare_meta_updates' ), 10, 2 );
		add_action( 'rest_after_insert_' . Document::POST_TYPE, array( $this->document, 'assign_trait_from_request' ), 10, 3 );
		add_action( 'rest_after_insert_' . Document::POST_TYPE, array( $this->document, 'apply_meta_updates' ), 20, 3 );
		( new DocumentIdentity() )->register();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		( new Field() )->register_post_type();

		remove_all_actions( 'wp_trash_post' );
		remove_all_actions( 'untrashed_post' );
		remove_all_actions( 'transition_post_status' );
		remove_all_filters( 'wp_untrash_post_status' );

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		( new DocumentWriteGuard() )->register();
		( new DocumentFreeze() )->register();
		( new PublishedOnPages() )->register();

		$archive_cascade = new ArchiveCascade();
		$archive_cascade->register_status();
		$archive_cascade->register_meta();
		$archive_cascade->register();

		$trash_cascade = new TrashCascade();
		$trash_cascade->register();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new DocumentsController( null, $trash_cascade, $archive_cascade ) )->register();
		( new FavoritesController() )->register();
		( new FieldsController() )->register();
		do_action( 'rest_api_init' );

		// The registry fires its init hooks once per process, so another test
		// class may have built it without the write abilities.
		( new Abilities() )->register();
		$registry = WP_Abilities_Registry::get_instance();
		if ( ! wp_has_ability( 'cortext/document-create' ) ) {
			remove_all_actions( 'wp_abilities_api_init' );
			( new WriteAbilities() )->register();
			do_action( 'wp_abilities_api_init', $registry );
		}
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_annotations_say_what_each_ability_does(): void {
		$expected = array(
			'cortext/document-create'            => array( false, false, false ),
			'cortext/collection-create'          => array( false, false, false ),
			'cortext/collection-document-create' => array( false, false, false ),
			'cortext/document-update'            => array( false, false, true ),
			'cortext/document-rename'            => array( false, false, true ),
			'cortext/document-move'              => array( false, false, true ),
			'cortext/document-archive'           => array( false, false, true ),
			'cortext/document-unarchive'         => array( false, false, true ),
			'cortext/document-trash'             => array( false, true, true ),
			'cortext/document-restore'           => array( false, false, true ),
			'cortext/document-duplicate'         => array( false, false, false ),
			'cortext/document-lock'              => array( false, false, true ),
			'cortext/document-unlock'            => array( false, false, true ),
			'cortext/document-favorite'          => array( false, false, true ),
			'cortext/document-unfavorite'        => array( false, false, true ),
			'cortext/document-publish'           => array( false, false, true ),
			'cortext/document-unpublish'         => array( false, false, true ),
			'cortext/document-icon-update'       => array( false, false, true ),
			'cortext/document-cover-update'      => array( false, false, true ),
			'cortext/property-create'            => array( false, false, false ),
		);

		foreach ( $expected as $name => list( $readonly, $destructive, $idempotent ) ) {
			$ability = wp_get_ability( $name );
			$this->assertNotNull( $ability, $name );
			$this->assertSame( Abilities::CATEGORY, $ability->get_category(), $name );
			$this->assertTrue( $ability->get_meta_item( 'show_in_rest' ), $name );
			$this->assertSame(
				compact( 'readonly', 'destructive', 'idempotent' ),
				$ability->get_meta_item( 'annotations' ),
				$name
			);
		}
	}

	public function test_create_page_adds_a_private_page_under_the_parent(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$parent_id = $this->create_document( 'Parent' );

		$result = $this->run_ability(
			'cortext/document-create',
			array(
				'title'   => 'Meeting notes',
				'content' => '<!-- wp:paragraph --><p>Agenda</p><!-- /wp:paragraph -->',
				'parent'  => $parent_id,
			)
		);

		$post = get_post( $result['id'] );
		$this->assertSame( 'Meeting notes', $result['title'] );
		$this->assertSame( $parent_id, $result['parent'] );
		$this->assertSame( "meeting-notes-{$result['id']}", $result['path'] );
		$this->assertSame( 'private', $post->post_status );
		$this->assertStringContainsString( 'Agenda', $post->post_content );
	}

	public function test_create_page_without_a_title_starts_as_a_draft(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$result = $this->run_ability( 'cortext/document-create' );

		$this->assertSame( 'draft', get_post_status( $result['id'] ) );
		$this->assertSame( 0, $result['parent'] );
	}

	public function test_move_document_puts_it_last_only_when_the_parent_changes(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$parent_id   = $this->create_document( 'Parent' );
		$sibling_id  = $this->create_document( 'Sibling' );
		$document_id = $this->create_document( 'Child' );
		wp_update_post(
			array(
				'ID'          => $sibling_id,
				'post_parent' => $parent_id,
				'menu_order'  => 5,
			)
		);
		wp_update_post(
			array(
				'ID'         => $document_id,
				'menu_order' => 7,
			)
		);

		$this->run_ability(
			'cortext/document-move',
			array(
				'id'     => $document_id,
				'parent' => 0,
			)
		);
		$this->assertSame( 7, (int) get_post_field( 'menu_order', $document_id ) );

		// WorDBless runs no SQL, so answer the MAX() from the stored posts.
		$max_menu_order = static function ( array $results, string $query ): array {
			if ( ! preg_match( '/SELECT MAX\(menu_order\) .* post_parent = (\d+)/', $query, $matches ) ) {
				return $results;
			}
			$siblings = get_posts(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_parent' => (int) $matches[1],
					'post_status' => 'any',
					'numberposts' => -1,
				)
			);
			$orders   = array_map( static fn( $post ) => (int) $post->menu_order, $siblings );
			return array( (object) array( 'max' => $orders ? max( $orders ) : null ) );
		};
		add_filter( 'wordbless_wpdb_query_results', $max_menu_order, 10, 2 );

		$this->run_ability(
			'cortext/document-move',
			array(
				'id'     => $document_id,
				'parent' => $parent_id,
			)
		);
		remove_filter( 'wordbless_wpdb_query_results', $max_menu_order );
		$this->assertSame( 6, (int) get_post_field( 'menu_order', $document_id ) );
	}

	public function test_create_page_and_move_refuse_a_parent_that_is_not_a_live_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$document_id = $this->create_document( 'Child' );
		$trashed_id  = $this->create_document( 'Trashed' );
		wp_trash_post( $trashed_id );
		$post_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'A blog post',
			)
		);

		foreach ( array( $trashed_id, $post_id, 999999 ) as $parent_id ) {
			$created = wp_get_ability( 'cortext/document-create' )->execute(
				array(
					'title'  => 'New',
					'parent' => $parent_id,
				)
			);
			$moved   = wp_get_ability( 'cortext/document-move' )->execute(
				array(
					'id'     => $document_id,
					'parent' => $parent_id,
				)
			);

			$this->assertSame( 'cortext_parent_not_found', $created->get_error_code(), (string) $parent_id );
			$this->assertSame( 'cortext_parent_not_found', $moved->get_error_code(), (string) $parent_id );
		}
		$this->assertSame( 0, (int) get_post_field( 'post_parent', $document_id ) );
	}

	public function test_create_page_and_move_refuse_a_collection_as_parent(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$document_id   = $this->create_document( 'Child' );
		$collection_id = $this->create_document( 'Projects' );
		$this->add_field( $collection_id, 'Owner' );

		$created = wp_get_ability( 'cortext/document-create' )->execute(
			array(
				'title'  => 'New',
				'parent' => $collection_id,
			)
		);
		$moved   = wp_get_ability( 'cortext/document-move' )->execute(
			array(
				'id'     => $document_id,
				'parent' => $collection_id,
			)
		);

		$this->assertSame( 'cortext_invalid_parent', $created->get_error_code() );
		$this->assertSame( 'cortext_invalid_parent', $moved->get_error_code() );
	}

	public function test_create_page_and_move_put_a_page_under_a_document_in_a_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$document_id   = $this->create_document( 'Child' );
		$collection_id = $this->create_document( 'Projects' );
		$this->add_field( $collection_id, 'Owner' );
		$row_id = $this->create_row( $collection_id, 'Launch' );

		$created = $this->run_ability(
			'cortext/document-create',
			array(
				'title'  => 'Checklist',
				'parent' => $row_id,
			)
		);
		$moved   = $this->run_ability(
			'cortext/document-move',
			array(
				'id'     => $document_id,
				'parent' => $row_id,
			)
		);

		$this->assertSame( $row_id, $created['parent'] );
		$this->assertSame( $row_id, $moved['parent'] );
	}

	public function test_duplicate_document_copies_it_next_to_the_original(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$parent_id   = $this->create_document( 'Parent' );
		$document_id = $this->create_document( 'Notes', 0, 'private', $parent_id );

		$result = $this->run_ability( 'cortext/document-duplicate', array( 'id' => $document_id ) );

		$this->assertNotSame( $document_id, $result['id'] );
		$this->assertSame( $parent_id, $result['parent'] );
		$this->assertSame( array(), $result['skipped_fields'] );
	}

	public function test_lock_and_unlock_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$document_id = $this->create_document( 'Notes' );

		$locked = $this->run_ability( 'cortext/document-lock', array( 'id' => $document_id ) );
		$this->assertTrue( $locked['locked'] );
		$this->assertTrue( DocumentFreeze::is_frozen( $document_id ) );
		$renamed = wp_get_ability( 'cortext/document-rename' )->execute(
			array(
				'id'    => $document_id,
				'title' => 'Changed',
			)
		);
		$this->assertSame( 'cortext_document_frozen', $renamed->get_error_code() );

		$unlocked = $this->run_ability( 'cortext/document-unlock', array( 'id' => $document_id ) );
		$this->assertFalse( $unlocked['locked'] );
		$this->assertFalse( DocumentFreeze::is_frozen( $document_id ) );
	}

	public function test_favorite_adds_to_the_end_once_and_unfavorite_removes(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$first  = $this->create_document( 'First' );
		$second = $this->create_document( 'Second' );

		$this->run_ability( 'cortext/document-favorite', array( 'id' => $first ) );
		$this->run_ability( 'cortext/document-favorite', array( 'id' => $second ) );
		$again = $this->run_ability( 'cortext/document-favorite', array( 'id' => $first ) );
		$this->assertSame( array( $first, $second ), array_column( $again['favorites'], 'id' ) );

		$removed = $this->run_ability( 'cortext/document-unfavorite', array( 'id' => $first ) );
		$this->assertSame( array( $second ), array_column( $removed['favorites'], 'id' ) );
	}

	public function test_a_role_without_access_to_cortext_cannot_favorite_or_unfavorite(): void {
		$document_id = $this->create_document( 'Shared' );

		foreach ( array( 'subscriber', 'contributor' ) as $role ) {
			wp_set_current_user( $this->create_user( $role ) );
			foreach ( array( 'cortext/document-favorite', 'cortext/document-unfavorite' ) as $name ) {
				$this->assertPermissionDenied( wp_get_ability( $name )->execute( array( 'id' => $document_id ) ), "$name as $role" );
			}
		}
	}

	public function test_a_user_who_cannot_edit_the_document_cannot_duplicate_or_lock_it(): void {
		$document_id = $this->create_document( 'Theirs', $this->create_user( 'editor' ) );
		wp_set_current_user( $this->create_user( 'author' ) );

		foreach ( array( 'cortext/document-duplicate', 'cortext/document-lock', 'cortext/document-unlock' ) as $name ) {
			$this->assertPermissionDenied( wp_get_ability( $name )->execute( array( 'id' => $document_id ) ), $name );
		}
		$this->assertFalse( DocumentFreeze::is_frozen( $document_id ) );
	}

	public function test_create_collection_adds_an_empty_collection_under_the_parent(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$parent_id = $this->create_document( 'Parent' );

		$result = $this->run_ability(
			'cortext/collection-create',
			array(
				'title'  => 'Projects',
				'parent' => $parent_id,
			)
		);

		$this->assertSame( 'Projects', $result['title'] );
		$this->assertSame( $parent_id, $result['parent'] );
		$this->assertSame( 'private', get_post_status( $result['id'] ) );
		$this->assertTrue( Document::is_collection( $result['id'] ) );
		$this->assertTrue( DocumentPlacement::is_in_tree( $result['id'] ) );
		$this->assertSame( array(), Document::collection_field_ids( $result['id'] ) );
	}

	public function test_create_collection_without_a_title_starts_as_a_draft_at_the_top_level(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$result = $this->run_ability( 'cortext/collection-create' );

		$this->assertSame( 'draft', get_post_status( $result['id'] ) );
		$this->assertSame( 0, $result['parent'] );
		$this->assertTrue( Document::is_collection( $result['id'] ) );
	}

	public function test_create_collection_refuses_a_collection_or_missing_parent_and_accepts_a_document_in_one(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Projects' );
		$this->add_field( $collection_id, 'Owner' );
		$row_id     = $this->create_row( $collection_id, 'Launch' );
		$trashed_id = $this->create_document( 'Trashed' );
		wp_trash_post( $trashed_id );

		$expected = array(
			$collection_id => 'cortext_invalid_parent',
			$trashed_id    => 'cortext_parent_not_found',
			999999         => 'cortext_parent_not_found',
		);
		foreach ( $expected as $parent_id => $code ) {
			$created = wp_get_ability( 'cortext/collection-create' )->execute(
				array(
					'title'  => 'Nested',
					'parent' => $parent_id,
				)
			);

			$this->assertInstanceOf( WP_Error::class, $created, (string) $parent_id );
			$this->assertSame( $code, $created->get_error_code(), (string) $parent_id );
		}

		$created = wp_get_ability( 'cortext/collection-create' )->execute(
			array(
				'title'  => 'Tasks',
				'parent' => $row_id,
			)
		);

		$this->assertIsArray( $created );
		$this->assertSame( $row_id, $created['parent'] );
		$this->assertTrue( Document::is_collection( $created['id'] ) );
	}

	public function test_create_collection_needs_permission_to_create_documents(): void {
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$this->assertPermissionDenied( wp_get_ability( 'cortext/collection-create' )->execute( array( 'title' => 'Nope' ) ) );
	}

	public function test_create_page_needs_permission_to_create_documents(): void {
		foreach ( array( 'subscriber', 'contributor' ) as $role ) {
			wp_set_current_user( $this->create_user( $role ) );

			$this->assertPermissionDenied( wp_get_ability( 'cortext/document-create' )->execute( array( 'title' => 'Nope' ) ) );
		}
	}

	public function test_create_row_adds_it_to_the_collection_with_its_property_values(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Projects' );
		$field_id      = $this->add_field( $collection_id, 'Owner' );

		$result = $this->run_ability(
			'cortext/collection-document-create',
			array(
				'collection' => $collection_id,
				'title'      => 'Launch',
				'properties' => array( "field-{$field_id}" => 'Ana' ),
			)
		);

		$this->assertSame( 'Launch', $result['title'] );
		$this->assertSame( $collection_id, $result['collection']['id'] );
		$this->assertSame( Documents::KIND_ROW, Documents::kind_for_document( get_post( $result['id'] ) ) );
		$this->assertSame( 'private', get_post_status( $result['id'] ) );
		$this->assertSame( 'Ana', get_post_meta( $result['id'], "field-{$field_id}", true ) );
	}

	public function test_create_row_takes_properties_of_the_collections_its_collection_is_a_kind_of(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks     = $this->create_document( 'Tasks' );
		$bugs      = $this->create_document( 'Bugs' );
		$status_id = $this->add_field( $tasks, 'Status' );
		$found_id  = $this->add_field( $bugs, 'Found in' );
		TraitHierarchy::set_parents( $bugs, array( $tasks ) );

		$result = $this->run_ability(
			'cortext/collection-document-create',
			array(
				'collection' => $bugs,
				'title'      => 'Crash on save',
				'properties' => array(
					"field-{$status_id}" => 'Open',
					"field-{$found_id}"  => '0.5',
				),
			)
		);

		$this->assertSame( array( $bugs, $tasks ), ( new Documents() )->membership_ids( $result['id'] ) );
		$this->assertSame( 'Open', get_post_meta( $result['id'], "field-{$status_id}", true ) );
		$this->assertSame( '0.5', get_post_meta( $result['id'], "field-{$found_id}", true ) );
	}

	public function test_create_row_refuses_properties_of_a_collection_the_user_cannot_edit(): void {
		$tasks     = $this->create_document( 'Tasks', $this->create_user( 'editor' ) );
		$status_id = $this->add_field( $tasks, 'Status' );
		$author    = $this->create_user( 'author' );
		$bugs      = $this->create_document( 'Bugs', $author );
		$this->add_field( $bugs, 'Found in' );
		TraitHierarchy::set_parents( $bugs, array( $tasks ) );
		wp_set_current_user( $author );

		$result = wp_get_ability( 'cortext/collection-document-create' )->execute(
			array(
				'collection' => $bugs,
				'title'      => 'Crash on save',
				'properties' => array( "field-{$status_id}" => 'Open' ),
			)
		);

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( 'cortext_field_collection_forbidden', $result->get_error_code() );
		$this->assertSame( 403, $result->get_error_data()['status'] );
	}

	public function test_create_row_refuses_a_document_that_is_not_a_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$page_id = $this->create_document( 'Just a page' );

		$result = wp_get_ability( 'cortext/collection-document-create' )->execute( array( 'collection' => $page_id ) );

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( 'cortext_collection_not_found', $result->get_error_code() );
	}

	public function test_create_row_refuses_keys_that_are_not_properties_of_the_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Projects' );
		$this->add_field( $collection_id, 'Owner' );
		$other_field = $this->add_field( $this->create_document( 'Other' ), 'Elsewhere' );

		foreach ( array( "field-{$other_field}", 'Owner', 'cortext_fields' ) as $key ) {
			$result = wp_get_ability( 'cortext/collection-document-create' )->execute(
				array(
					'collection' => $collection_id,
					'properties' => array( $key => 'x' ),
				)
			);

			$this->assertInstanceOf( WP_Error::class, $result, $key );
			$this->assertSame( 'cortext_unknown_property', $result->get_error_code(), $key );
		}
	}

	public function test_create_row_refuses_a_collection_in_trash(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Projects' );
		$this->add_field( $collection_id, 'Owner' );
		wp_trash_post( $collection_id );

		$result = wp_get_ability( 'cortext/collection-document-create' )->execute( array( 'collection' => $collection_id ) );

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( 'cortext_collection_not_found', $result->get_error_code() );
	}

	public function test_create_row_needs_permission_to_edit_the_collection(): void {
		$collection_id = $this->create_document( 'Not mine', $this->create_user( 'editor' ) );
		$this->add_field( $collection_id, 'Owner' );
		wp_set_current_user( $this->create_user( 'author' ) );

		$this->assertPermissionDenied( wp_get_ability( 'cortext/collection-document-create' )->execute( array( 'collection' => $collection_id ) ) );
	}

	public function test_update_document_changes_only_the_given_properties(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Projects' );
		$owner_id      = $this->add_field( $collection_id, 'Owner' );
		$stage_id      = $this->add_field( $collection_id, 'Stage' );
		$row_id        = $this->create_row( $collection_id, 'Launch' );
		update_post_meta( $row_id, "field-{$stage_id}", 'Planning' );

		$result = $this->run_ability(
			'cortext/document-update',
			array(
				'id'         => $row_id,
				'properties' => array( "field-{$owner_id}" => 'Ana' ),
			)
		);

		$this->assertSame( $row_id, $result['id'] );
		$this->assertSame( 'Ana', get_post_meta( $row_id, "field-{$owner_id}", true ) );
		$this->assertSame( 'Planning', get_post_meta( $row_id, "field-{$stage_id}", true ) );
		$this->assertSame( 'Launch', get_post_field( 'post_title', $row_id ) );
	}

	public function test_update_document_changes_properties_of_every_collection_it_is_in(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$projects = $this->create_document( 'Projects' );
		$people   = $this->create_document( 'People' );
		$owner_id = $this->add_field( $projects, 'Owner' );
		$email_id = $this->add_field( $people, 'Email' );
		$row_id   = $this->create_row( $projects, 'Launch' );
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $people ) ), TraitTaxonomy::TAXONOMY, true );

		$result = $this->run_ability(
			'cortext/document-update',
			array(
				'id'         => $row_id,
				'properties' => array(
					"field-{$owner_id}" => 'Ana',
					"field-{$email_id}" => 'ana@example.com',
				),
			)
		);

		$this->assertSame( $row_id, $result['id'] );
		$this->assertSame( 'Ana', get_post_meta( $row_id, "field-{$owner_id}", true ) );
		$this->assertSame( 'ana@example.com', get_post_meta( $row_id, "field-{$email_id}", true ) );
	}

	public function test_update_document_changes_properties_of_a_collection_its_collection_is_a_kind_of(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks     = $this->create_document( 'Tasks' );
		$bugs      = $this->create_document( 'Bugs' );
		$status_id = $this->add_field( $tasks, 'Status' );
		$this->add_field( $bugs, 'Found in' );
		TraitHierarchy::set_parents( $bugs, array( $tasks ) );
		$row_id = $this->create_row( $bugs, 'Crash on save' );
		( new Documents() )->set_memberships( $row_id, array( $bugs ) );

		$this->run_ability(
			'cortext/document-update',
			array(
				'id'         => $row_id,
				'properties' => array( "field-{$status_id}" => 'Done' ),
			)
		);

		$this->assertSame( 'Done', get_post_meta( $row_id, "field-{$status_id}", true ) );
	}

	public function test_update_document_changes_properties_of_a_page_with_a_trait(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$meetings = $this->create_document( 'Meetings' );
		$when_id  = $this->add_field( $meetings, 'When' );
		$page_id  = $this->create_document( 'Weekly sync' );
		( new Documents() )->set_memberships( $page_id, array( $meetings ) );
		$this->assertTrue( DocumentPlacement::is_in_tree( $page_id ) );

		$this->run_ability(
			'cortext/document-update',
			array(
				'id'         => $page_id,
				'properties' => array( "field-{$when_id}" => 'Monday' ),
			)
		);

		$this->assertSame( 'Monday', get_post_meta( $page_id, "field-{$when_id}", true ) );
	}

	public function test_update_document_refuses_properties_of_a_collection_the_user_cannot_edit(): void {
		$theirs   = $this->create_document( 'Theirs', $this->create_user( 'editor' ) );
		$hidden   = $this->add_field( $theirs, 'Budget' );
		$author   = $this->create_user( 'author' );
		$mine     = $this->create_document( 'Mine', $author );
		$owner_id = $this->add_field( $mine, 'Owner' );
		$row_id   = $this->create_document( 'Launch', $author );
		wp_set_object_terms(
			$row_id,
			array( TraitTaxonomy::term_id_for_trait( $mine ), TraitTaxonomy::term_id_for_trait( $theirs ) ),
			TraitTaxonomy::TAXONOMY
		);
		DocumentPlacement::place_outside_tree( $row_id );
		wp_set_current_user( $author );

		$result = wp_get_ability( 'cortext/document-update' )->execute(
			array(
				'id'         => $row_id,
				'properties' => array(
					"field-{$owner_id}" => 'Ana',
					"field-{$hidden}"   => '100',
				),
			)
		);

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( 'cortext_field_collection_forbidden', $result->get_error_code() );
		$this->assertSame( '', get_post_meta( $row_id, "field-{$owner_id}", true ) );
		$this->assertSame( '', get_post_meta( $row_id, "field-{$hidden}", true ) );
	}

	public function test_update_document_changes_a_place_with_its_coordinates(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Trips' );
		$place_id      = $this->add_field( $collection_id, 'Where', PlaceValue::TYPE );
		$row_id        = $this->create_row( $collection_id, 'Lisbon' );

		$this->run_ability(
			'cortext/document-update',
			array(
				'id'         => $row_id,
				'properties' => array(
					"field-{$place_id}"                 => 'Lisbon',
					PlaceValue::coords_key( $place_id ) => '38.7223,-9.1393',
				),
			)
		);

		$this->assertSame( 'Lisbon', get_post_meta( $row_id, "field-{$place_id}", true ) );
		$this->assertSame( '38.7223,-9.1393', get_post_meta( $row_id, PlaceValue::coords_key( $place_id ), true ) );
	}

	public function test_update_document_rejects_a_property_of_another_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Projects' );
		$this->add_field( $collection_id, 'Owner' );
		$other_field = $this->add_field( $this->create_document( 'Other' ), 'Elsewhere' );
		$row_id      = $this->create_row( $collection_id, 'Launch' );

		$result = wp_get_ability( 'cortext/document-update' )->execute(
			array(
				'id'         => $row_id,
				'properties' => array( "field-{$other_field}" => 'x' ),
			)
		);

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( 'cortext_unknown_property', $result->get_error_code() );
		$this->assertSame( '', get_post_meta( $row_id, "field-{$other_field}", true ) );
	}

	public function test_update_document_refuses_content_and_keys_that_are_not_properties(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Projects' );
		$this->add_field( $collection_id, 'Owner' );
		$row_id  = $this->create_row( $collection_id, 'Launch' );
		$page_id = $this->create_document( 'Just a page' );

		$with_content = wp_get_ability( 'cortext/document-update' )->execute(
			array(
				'id'         => $row_id,
				'content'    => 'Replaced',
				'properties' => array(),
			)
		);
		$other_meta   = wp_get_ability( 'cortext/document-update' )->execute(
			array(
				'id'         => $row_id,
				'properties' => array( 'cortext_fields' => '1' ),
			)
		);
		$on_a_page    = wp_get_ability( 'cortext/document-update' )->execute(
			array(
				'id'         => $page_id,
				'properties' => array( 'cortext_fields' => '1' ),
			)
		);

		$this->assertSame( 'ability_invalid_input', $with_content->get_error_code() );
		$this->assertSame( 'cortext_unknown_property', $other_meta->get_error_code() );
		$this->assertSame( 'cortext_unknown_property', $on_a_page->get_error_code() );
		$this->assertSame( array(), get_post_meta( $page_id, 'cortext_fields', false ) );
	}

	public function test_properties_set_automatically_cannot_be_set(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Projects' );
		$field_ids     = array(
			'rollup'    => $this->add_field( $collection_id, 'Total', 'rollup' ),
			'formula'   => $this->add_field( $collection_id, 'Margin', 'formula' ),
			'unique_id' => $this->add_field( $collection_id, 'ID', 'unique_id' ),
		);
		$row_id        = $this->create_row( $collection_id, 'Launch' );

		foreach ( $field_ids as $type => $field_id ) {
			$properties = array( "field-{$field_id}" => '5' );

			$created = wp_get_ability( 'cortext/collection-document-create' )->execute(
				array(
					'collection' => $collection_id,
					'properties' => $properties,
				)
			);
			$updated = wp_get_ability( 'cortext/document-update' )->execute(
				array(
					'id'         => $row_id,
					'properties' => $properties,
				)
			);

			$this->assertInstanceOf( WP_Error::class, $created, $type );
			$this->assertSame( 'cortext_calculated_property', $created->get_error_code(), $type );
			$this->assertInstanceOf( WP_Error::class, $updated, $type );
			$this->assertSame( 'cortext_calculated_property', $updated->get_error_code(), $type );
		}
	}

	public function test_a_user_who_cannot_edit_the_document_cannot_change_it(): void {
		$document_id = $this->create_document( 'Theirs', $this->create_user( 'editor' ) );
		wp_set_current_user( $this->create_user( 'author' ) );

		$inputs = array(
			'cortext/document-update'       => array( 'properties' => array() ),
			'cortext/document-rename'       => array( 'title' => 'Mine now' ),
			'cortext/document-move'         => array( 'parent' => 0 ),
			'cortext/document-archive'      => array(),
			'cortext/document-trash'        => array(),
			'cortext/document-icon-update'  => array( 'icon' => null ),
			'cortext/document-cover-update' => array( 'cover' => 0 ),
		);

		foreach ( $inputs as $name => $input ) {
			$this->assertPermissionDenied( wp_get_ability( $name )->execute( array( 'id' => $document_id ) + $input ), $name );
		}
		$this->assertSame( 'Theirs', get_post_field( 'post_title', $document_id ) );
		$this->assertSame( 'private', get_post_status( $document_id ) );
	}

	public function test_unarchive_needs_permission_to_edit_the_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$document_id = $this->create_document( 'Old' );
		$this->run_ability( 'cortext/document-archive', array( 'id' => $document_id ) );
		wp_set_current_user( $this->create_user( 'author' ) );

		$this->assertPermissionDenied( wp_get_ability( 'cortext/document-unarchive' )->execute( array( 'id' => $document_id ) ) );
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $document_id ) );
	}

	public function test_archived_and_locked_documents_refuse_edits(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Projects' );
		$owner_id      = $this->add_field( $collection_id, 'Owner' );
		$archived_id   = $this->create_row( $collection_id, 'Archived' );
		$this->run_ability( 'cortext/document-archive', array( 'id' => $archived_id ) );
		$frozen_id = $this->create_row( $collection_id, 'Locked' );
		DocumentFreeze::freeze( $frozen_id );

		$expected = array(
			$archived_id => 'cortext_document_archived',
			$frozen_id   => 'cortext_document_frozen',
		);
		foreach ( $expected as $id => $code ) {
			$updated = wp_get_ability( 'cortext/document-update' )->execute(
				array(
					'id'         => $id,
					'properties' => array( "field-{$owner_id}" => 'Changed' ),
				)
			);
			$renamed = wp_get_ability( 'cortext/document-rename' )->execute(
				array(
					'id'    => $id,
					'title' => 'Changed',
				)
			);

			$this->assertInstanceOf( WP_Error::class, $updated );
			$this->assertSame( $code, $updated->get_error_code() );
			$this->assertInstanceOf( WP_Error::class, $renamed );
			$this->assertSame( $code, $renamed->get_error_code() );
			$this->assertSame( '', get_post_meta( $id, "field-{$owner_id}", true ) );
		}
	}

	public function test_rename_document_changes_the_title_and_names_a_draft(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$draft_id = $this->create_document( '', 0, 'draft' );

		$result = $this->run_ability(
			'cortext/document-rename',
			array(
				'id'    => $draft_id,
				'title' => 'Roadmap',
			)
		);

		$this->assertSame( 'Roadmap', $result['title'] );
		$this->assertSame( "roadmap-{$draft_id}", $result['path'] );
		$this->assertSame( 'private', get_post_status( $draft_id ) );
	}

	public function test_move_document_changes_the_parent(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$parent_id   = $this->create_document( 'Parent' );
		$document_id = $this->create_document( 'Child' );

		$result = $this->run_ability(
			'cortext/document-move',
			array(
				'id'     => $document_id,
				'parent' => $parent_id,
			)
		);

		$this->assertSame( $parent_id, $result['parent'] );

		$result = $this->run_ability(
			'cortext/document-move',
			array(
				'id'     => $document_id,
				'parent' => 0,
			)
		);

		$this->assertSame( 0, $result['parent'] );
	}

	public function test_move_document_still_moves_a_locked_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$parent_id   = $this->create_document( 'Parent' );
		$document_id = $this->create_document( 'Locked' );
		DocumentFreeze::freeze( $document_id );

		$result = $this->run_ability(
			'cortext/document-move',
			array(
				'id'     => $document_id,
				'parent' => $parent_id,
			)
		);

		$this->assertSame( $parent_id, $result['parent'] );
	}

	public function test_move_document_refuses_to_move_a_document_under_its_subpage(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$parent_id = $this->create_document( 'Parent' );
		$child_id  = $this->create_document( 'Child', 0, 'private', $parent_id );

		foreach ( array( $parent_id, $child_id ) as $target ) {
			$result = wp_get_ability( 'cortext/document-move' )->execute(
				array(
					'id'     => $parent_id,
					'parent' => $target,
				)
			);

			$this->assertInstanceOf( WP_Error::class, $result );
			$this->assertSame( 'cortext_invalid_parent', $result->get_error_code() );
		}
		$this->assertSame( 0, (int) get_post_field( 'post_parent', $parent_id ) );
	}

	public function test_move_document_to_the_top_level_after_saving_one_of_its_subpages(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$grandparent_id = $this->create_document( 'Grandparent' );
		$parent_id      = $this->create_document( 'Parent', 0, 'private', $grandparent_id );
		// The documents route leaves the subpage it just saved as the global post.
		$this->run_ability(
			'cortext/document-create',
			array(
				'title'  => 'Child',
				'parent' => $parent_id,
			)
		);

		$result = $this->run_ability(
			'cortext/document-move',
			array(
				'id'     => $parent_id,
				'parent' => 0,
			)
		);

		$this->assertSame( 0, $result['parent'] );
	}

	public function test_archive_and_unarchive_document_with_its_subpages(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$parent_id = $this->create_document( 'Parent' );
		$child_id  = $this->create_document( 'Child', 0, 'private', $parent_id );

		$result = $this->run_ability( 'cortext/document-archive', array( 'id' => $parent_id ) );

		$this->assertEqualsCanonicalizing( array( $parent_id, $child_id ), $result['archived'] );
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $parent_id ) );
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $child_id ) );

		$result = $this->run_ability( 'cortext/document-unarchive', array( 'id' => $parent_id ) );

		$this->assertEqualsCanonicalizing( array( $parent_id, $child_id ), $result['restored'] );
		$this->assertSame( 'private', get_post_status( $parent_id ) );
		$this->assertSame( 'private', get_post_status( $child_id ) );
	}

	public function test_unarchive_reports_the_status_and_the_documents_public_again(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$document_id = $this->create_document( 'Published', 0, 'publish' );
		$this->run_ability( 'cortext/document-archive', array( 'id' => $document_id ) );

		$result = $this->run_ability( 'cortext/document-unarchive', array( 'id' => $document_id ) );

		$this->assertSame( 'publish', $result['status'] );
		$this->assertSame( array( $document_id ), $result['published'] );
	}

	public function test_trash_document_moves_it_to_trash_without_deleting_it(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$parent_id = $this->create_document( 'Parent' );
		$child_id  = $this->create_document( 'Child', 0, 'private', $parent_id );

		$result = $this->run_ability( 'cortext/document-trash', array( 'id' => $parent_id ) );

		$this->assertSame( $parent_id, $result['trashed'][0] );
		$this->assertEqualsCanonicalizing( array( $parent_id, $child_id ), $result['trashed'] );
		$this->assertNotNull( get_post( $parent_id ) );
		$this->assertSame( Documents::STATUS_TRASH, get_post_status( $parent_id ) );
		$this->assertSame( Documents::STATUS_TRASH, get_post_status( $child_id ) );

		$again = wp_get_ability( 'cortext/document-trash' )->execute( array( 'id' => $parent_id ) );

		$this->assertInstanceOf( WP_Error::class, $again );
		$this->assertNotNull( get_post( $parent_id ) );
	}

	public function test_restore_document_brings_it_back_live_with_its_subpages(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$parent_id = $this->create_document( 'Parent', 0, 'publish' );
		$child_id  = $this->create_document( 'Child', 0, 'private', $parent_id );
		$this->run_ability( 'cortext/document-trash', array( 'id' => $parent_id ) );

		$result = $this->run_ability( 'cortext/document-restore', array( 'id' => $parent_id ) );

		$this->assertEqualsCanonicalizing( array( $parent_id, $child_id ), $result['restored'] );
		$this->assertSame( array( $parent_id ), $result['published'] );
		$this->assertSame( 'publish', $result['status'] );
		$this->assertSame( 'publish', get_post_status( $parent_id ) );
		$this->assertSame( 'private', get_post_status( $child_id ) );

		$again = wp_get_ability( 'cortext/document-restore' )->execute( array( 'id' => $parent_id ) );

		$this->assertInstanceOf( WP_Error::class, $again );
		$this->assertSame( 'cortext_document_not_trashed', $again->get_error_code() );
	}

	public function test_restore_document_needs_permission_to_delete_the_document(): void {
		$document_id = $this->create_document( 'Theirs', $this->create_user( 'editor' ) );
		wp_trash_post( $document_id );
		wp_set_current_user( $this->create_user( 'author' ) );

		$this->assertPermissionDenied( wp_get_ability( 'cortext/document-restore' )->execute( array( 'id' => $document_id ) ) );
		$this->assertSame( Documents::STATUS_TRASH, get_post_status( $document_id ) );
	}

	public function test_publish_document_publishes_the_collections_it_shows(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$private_id = $this->create_collection( 'Tasks' );
		$public_id  = $this->create_collection( 'Projects', 'publish' );
		$page_id    = $this->create_document( 'Plan' );
		$not_one_id = $this->create_document( 'Not a collection' );
		$this->show_collections( $page_id, array( $private_id, $public_id, $not_one_id, 999999 ) );

		$result = $this->run_ability( 'cortext/document-publish', array( 'id' => $page_id ) );

		$this->assertSame( 'publish', $result['status'] );
		$this->assertSame( get_permalink( $page_id ), $result['link'] );
		$this->assertSame( array( $private_id ), $result['collections'] );
		$this->assertSame( 'publish', get_post_status( $page_id ) );
		$this->assertSame( 'publish', get_post_status( $private_id ) );
		$this->assertSame( 'private', get_post_status( $not_one_id ) );
	}

	public function test_a_collection_published_with_a_page_has_no_address_until_it_is_published_itself(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$private_id = $this->create_collection( 'Tasks' );
		$public_id  = $this->create_collection( 'Projects', 'publish' );
		$page_id    = $this->create_document( 'Plan' );
		$this->show_collections( $page_id, array( $private_id, $public_id ) );

		$this->run_ability( 'cortext/document-publish', array( 'id' => $page_id ) );

		$this->assertTrue( PublishedOnPages::is_only_on_pages( $private_id ) );
		$this->assertFalse( PublishedOnPages::has_address( get_post( $private_id ) ) );
		// It was public already, and the page is public by itself.
		$this->assertTrue( PublishedOnPages::has_address( get_post( $public_id ) ) );
		$this->assertTrue( PublishedOnPages::has_address( get_post( $page_id ) ) );

		$this->run_ability( 'cortext/document-publish', array( 'id' => $private_id ) );
		$this->assertTrue( PublishedOnPages::has_address( get_post( $private_id ) ) );

		// Publishing the page again doesn't close it.
		$this->run_ability( 'cortext/document-unpublish', array( 'id' => $page_id ) );
		$this->run_ability( 'cortext/document-publish', array( 'id' => $page_id ) );
		$this->assertTrue( PublishedOnPages::has_address( get_post( $private_id ) ) );
	}

	public function test_a_collection_without_an_address_keeps_that_through_archive_and_trash(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );
		$page_id       = $this->create_document( 'Plan' );
		$this->show_collections( $page_id, array( $collection_id ) );
		$this->run_ability( 'cortext/document-publish', array( 'id' => $page_id ) );

		foreach ( array( 'archive' => 'unarchive', 'trash' => 'restore' ) as $away => $back ) {
			$this->run_ability( "cortext/document-{$away}", array( 'id' => $collection_id ) );
			$this->run_ability( "cortext/document-{$back}", array( 'id' => $collection_id ) );
			$this->assertSame( 'publish', get_post_status( $collection_id ), $back );
			$this->assertFalse( PublishedOnPages::has_address( get_post( $collection_id ) ), $back );
		}

		// Unpublishing it forgets the page.
		$this->run_ability( 'cortext/document-unpublish', array( 'id' => $collection_id ) );
		$this->assertFalse( PublishedOnPages::is_only_on_pages( $collection_id ) );
		wp_update_post(
			array(
				'ID'          => $collection_id,
				'post_status' => 'publish',
			)
		);
		$this->assertTrue( PublishedOnPages::has_address( get_post( $collection_id ) ) );
	}

	public function test_only_people_who_use_cortext_read_a_collection_without_an_address(): void {
		$collection_id = $this->create_collection( 'Tasks' );
		$publish       = array(
			'ID'          => $collection_id,
			'post_status' => 'publish',
		);
		PublishedOnPages::publish_with_page( static fn() => wp_update_post( $publish ) );
		$request = new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/{$collection_id}" );

		foreach ( array( 0, $this->create_user( 'subscriber' ), $this->create_user( 'contributor' ) ) as $user_id ) {
			wp_set_current_user( $user_id );
			$this->assertFalse( current_user_can( 'read_post', $collection_id ) );
			$this->assertContains( rest_do_request( $request )->get_status(), array( 401, 403 ) );
		}
		wp_set_current_user( $this->create_user( 'author' ) );
		$this->assertTrue( current_user_can( 'read_post', $collection_id ) );
		$this->assertSame( 200, rest_do_request( $request )->get_status() );
		$request->set_param( 'context', 'edit' );
		wp_set_current_user( $this->create_user( 'editor' ) );
		$this->assertTrue( rest_do_request( $request )->get_data()[ PublishedOnPages::REST_FIELD ] );
	}

	public function test_publish_document_refuses_when_a_collection_it_shows_is_archived(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$private_id  = $this->create_collection( 'Tasks' );
		$archived_id = $this->create_collection( 'Old projects' );
		$this->run_ability( 'cortext/document-archive', array( 'id' => $archived_id ) );
		$page_id = $this->create_document( 'Plan' );
		$this->show_collections( $page_id, array( $private_id, $archived_id ) );

		$result = wp_get_ability( 'cortext/document-publish' )->execute( array( 'id' => $page_id ) );

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( 'cortext_collection_archived', $result->get_error_code() );
		$this->assertStringStartsWith( 'Couldn\'t publish', $result->get_error_message() );
		$this->assertSame( 'private', get_post_status( $page_id ) );
		$this->assertSame( 'private', get_post_status( $private_id ) );
	}

	public function test_publish_document_refuses_when_a_collection_it_shows_cannot_be_published(): void {
		$editor_id = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );
		$collection_id = $this->create_collection( 'Theirs', 'private', $editor_id );
		$author_id     = $this->create_user( 'author' );
		$page_id       = $this->create_document( 'Mine', $author_id );
		$this->show_collections( $page_id, array( $collection_id ) );
		wp_set_current_user( $author_id );

		$result = wp_get_ability( 'cortext/document-publish' )->execute( array( 'id' => $page_id ) );

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( 'cortext_collections_not_published', $result->get_error_code() );
		$this->assertSame( 'private', get_post_status( $page_id ) );
		$this->assertSame( 'private', get_post_status( $collection_id ) );
	}

	public function test_unpublish_document_makes_it_private_and_leaves_a_draft_alone(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks', 'publish' );
		$page_id       = $this->create_document( 'Plan', 0, 'publish' );
		$this->show_collections( $page_id, array( $collection_id ) );
		$draft_id = $this->create_document( '', 0, 'draft' );

		$result = $this->run_ability( 'cortext/document-unpublish', array( 'id' => $page_id ) );
		$draft  = $this->run_ability( 'cortext/document-unpublish', array( 'id' => $draft_id ) );

		$this->assertSame( 'private', $result['status'] );
		$this->assertSame( 'private', get_post_status( $page_id ) );
		$this->assertSame( 'publish', get_post_status( $collection_id ) );
		$this->assertSame( 'draft', $draft['status'] );
		$this->assertSame( 'draft', get_post_status( $draft_id ) );
	}

	public function test_publish_and_unpublish_need_permission_to_publish_the_document(): void {
		$theirs_id = $this->create_document( 'Theirs', $this->create_user( 'editor' ) );
		wp_set_current_user( $this->create_user( 'author' ) );
		$this->assertPermissionDenied( wp_get_ability( 'cortext/document-publish' )->execute( array( 'id' => $theirs_id ) ) );

		$contributor_id = $this->create_user( 'contributor' );
		$own_draft_id   = $this->create_document( 'Draft', $contributor_id, 'draft' );
		wp_set_current_user( $contributor_id );
		foreach ( array( 'cortext/document-publish', 'cortext/document-unpublish' ) as $name ) {
			$this->assertPermissionDenied( wp_get_ability( $name )->execute( array( 'id' => $own_draft_id ) ), $name );
		}

		$this->assertSame( 'private', get_post_status( $theirs_id ) );
		$this->assertSame( 'draft', get_post_status( $own_draft_id ) );
	}

	public function test_publishing_is_off_without_the_public_web_features_but_unpublishing_is_not(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$page_id   = $this->create_document( 'Plan' );
		$public_id = $this->create_document( 'Published before', 0, 'publish' );
		add_filter( 'cortext_public_web_affordances_enabled', '__return_false' );

		try {
			$this->assertPermissionDenied( wp_get_ability( 'cortext/document-publish' )->execute( array( 'id' => $page_id ) ) );
			$result = $this->run_ability( 'cortext/document-unpublish', array( 'id' => $public_id ) );
		} finally {
			remove_filter( 'cortext_public_web_affordances_enabled', '__return_false' );
		}
		$this->assertSame( 'private', get_post_status( $page_id ) );
		$this->assertSame( 'private', $result['status'] );
		$this->assertSame( 'private', get_post_status( $public_id ) );
	}

	public function test_publish_and_unpublish_refuse_what_is_not_a_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$private_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'private',
				'post_title'  => 'Blog post',
			)
		);
		$public_id  = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Public blog post',
			)
		);

		$published   = wp_get_ability( 'cortext/document-publish' )->execute( array( 'id' => $private_id ) );
		$unpublished = wp_get_ability( 'cortext/document-unpublish' )->execute( array( 'id' => $public_id ) );

		$this->assertSame( 'cortext_document_not_found', $published->get_error_code() );
		$this->assertSame( 'cortext_document_not_found', $unpublished->get_error_code() );
		$this->assertSame( 'private', get_post_status( $private_id ) );
		$this->assertSame( 'publish', get_post_status( $public_id ) );
	}

	public function test_publish_document_refuses_one_without_a_title_and_publishes_a_document_in_a_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$draft_id = $this->create_document( '', 0, 'draft' );
		$row_id   = $this->create_row( $this->create_collection( 'Tasks' ), 'Write the plan' );

		$new_row_id = $this->create_row( $this->create_collection( 'Gifts' ), '' );
		$new_row    = wp_get_ability( 'cortext/document-publish' )->execute( array( 'id' => $new_row_id ) );
		$this->assertInstanceOf( WP_Error::class, $new_row );
		$this->assertSame( 'cortext_untitled_not_published', $new_row->get_error_code() );

		$draft = wp_get_ability( 'cortext/document-publish' )->execute( array( 'id' => $draft_id ) );
		$row   = $this->run_ability( 'cortext/document-publish', array( 'id' => $row_id ) );

		$this->assertInstanceOf( WP_Error::class, $draft );
		$this->assertSame( 'cortext_untitled_not_published', $draft->get_error_code() );
		$this->assertSame( 'draft', get_post_status( $draft_id ) );
		$this->assertSame( 'publish', $row['status'] );
		$this->assertSame( 'publish', get_post_status( $row_id ) );
	}

	public function test_publish_document_publishes_a_collection_that_shows_itself(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );
		$this->show_collections( $collection_id, array( $collection_id ) );

		$result = $this->run_ability( 'cortext/document-publish', array( 'id' => $collection_id ) );

		$this->assertSame( 'publish', $result['status'] );
		$this->assertSame( array(), $result['collections'] );
		$this->assertSame( 'publish', get_post_status( $collection_id ) );
	}

	public function test_publish_document_refuses_when_a_collection_it_shows_is_in_trash_or_locked(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$trashed_id = $this->create_collection( 'Old tasks' );
		$locked_id  = $this->create_collection( 'Projects' );
		wp_trash_post( $trashed_id );
		DocumentFreeze::freeze( $locked_id );

		foreach ( array( $trashed_id, $locked_id ) as $collection_id ) {
			$page_id = $this->create_document( 'Plan' );
			$this->show_collections( $page_id, array( $collection_id ) );

			$result = wp_get_ability( 'cortext/document-publish' )->execute( array( 'id' => $page_id ) );

			$this->assertInstanceOf( WP_Error::class, $result );
			$this->assertSame( 'cortext_collections_not_published', $result->get_error_code() );
			$this->assertSame( 'private', get_post_status( $page_id ) );
		}
		$this->assertSame( Documents::STATUS_TRASH, get_post_status( $trashed_id ) );
		$this->assertSame( 'private', get_post_status( $locked_id ) );
	}

	public function test_publish_document_refuses_a_locked_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_collection( 'Tasks' );
		$page_id       = $this->create_document( 'Plan' );
		$this->show_collections( $page_id, array( $collection_id ) );
		DocumentFreeze::freeze( $page_id );

		$result = wp_get_ability( 'cortext/document-publish' )->execute( array( 'id' => $page_id ) );

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( 'cortext_document_frozen', $result->get_error_code() );
		$this->assertSame( 'private', get_post_status( $collection_id ) );
	}

	public function test_set_document_icon_saves_it_with_its_block_and_removes_both(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$document_id = $this->create_document( 'Launch plan' );
		$body        = '<!-- wp:paragraph --><p>Body</p><!-- /wp:paragraph -->';
		wp_update_post(
			array(
				'ID'           => $document_id,
				'post_content' => get_post_field( 'post_content', $document_id ) . $body,
			)
		);

		$result = $this->run_ability(
			'cortext/document-icon-update',
			array(
				'id'   => $document_id,
				'icon' => array(
					'type'  => 'emoji',
					'value' => '🚀',
				),
			)
		);

		$this->assertSame( '{"type":"emoji","value":"🚀"}', $result['icon'] );
		$this->assertSame( '{"type":"emoji","value":"🚀"}', get_post_meta( $document_id, DocumentIdentity::META_KEY, true ) );
		$content = (string) get_post_field( 'post_content', $document_id );
		$this->assertTrue( has_block( DocumentIconBlock::BLOCK_NAME, $content ) );
		$this->assertLessThan( strpos( $content, 'wp:post-title' ), strpos( $content, 'wp:' . DocumentIconBlock::BLOCK_NAME ) );

		$result = $this->run_ability(
			'cortext/document-icon-update',
			array(
				'id'   => $document_id,
				'icon' => array(
					'type'  => 'wp',
					'name'  => 'home',
					'color' => 'blue',
				),
			)
		);
		$this->assertSame( '{"type":"wp","name":"home","color":"blue"}', $result['icon'] );
		$this->assertSame( 1, substr_count( (string) get_post_field( 'post_content', $document_id ), 'wp:' . DocumentIconBlock::BLOCK_NAME ) );

		$result = $this->run_ability(
			'cortext/document-icon-update',
			array(
				'id'   => $document_id,
				'icon' => null,
			)
		);

		$this->assertArrayNotHasKey( 'icon', $result );
		$this->assertSame( '', get_post_meta( $document_id, DocumentIdentity::META_KEY, true ) );
		$content = (string) get_post_field( 'post_content', $document_id );
		$this->assertFalse( has_block( DocumentIconBlock::BLOCK_NAME, $content ) );
		$this->assertTrue( has_block( 'core/post-title', $content ) );
		$this->assertStringEndsWith( $body, $content );
	}

	public function test_set_document_icon_refuses_an_icon_it_does_not_know(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$document_id = $this->create_document( 'Launch plan' );
		update_post_meta( $document_id, DocumentIdentity::META_KEY, '{"type":"emoji","value":"📘"}' );

		$icons = array(
			array( 'type' => 'sticker' ),
			array(
				'type'  => 'emoji',
				'value' => '',
			),
			array(
				'type' => 'wp',
				'name' => '<script>',
			),
		);
		foreach ( $icons as $icon ) {
			$result = wp_get_ability( 'cortext/document-icon-update' )->execute(
				array(
					'id'   => $document_id,
					'icon' => $icon,
				)
			);

			$this->assertInstanceOf( WP_Error::class, $result );
			$this->assertSame( 'cortext_invalid_icon', $result->get_error_code() );
		}
		$this->assertSame( '{"type":"emoji","value":"📘"}', get_post_meta( $document_id, DocumentIdentity::META_KEY, true ) );
	}

	public function test_set_document_cover_saves_it_with_its_block_and_removes_both(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$document_id = $this->create_document( 'Launch plan' );
		$image_id    = $this->create_attachment( 'cover.jpg', 'image/jpeg' );

		$result = $this->with_image_sizes(
			fn() => $this->run_ability(
				'cortext/document-cover-update',
				array(
					'id'    => $document_id,
					'cover' => $image_id,
				)
			)
		);

		$this->assertSame( $image_id, $result['cover'] );
		$this->assertSame( $image_id, (int) get_post_thumbnail_id( $document_id ) );
		$content = (string) get_post_field( 'post_content', $document_id );
		$this->assertStringStartsWith( '<!-- wp:' . DocumentCoverBlock::BLOCK_NAME, $content );

		$result = $this->run_ability(
			'cortext/document-cover-update',
			array(
				'id'    => $document_id,
				'cover' => 0,
			)
		);

		$this->assertSame( 0, $result['cover'] );
		$this->assertSame( 0, (int) get_post_thumbnail_id( $document_id ) );
		$this->assertFalse( has_block( DocumentCoverBlock::BLOCK_NAME, (string) get_post_field( 'post_content', $document_id ) ) );
	}

	public function test_cover_and_image_icon_refuse_files_that_are_not_images_the_user_can_see(): void {
		$editor_id = $this->create_user( 'editor' );
		wp_set_current_user( $editor_id );
		$hidden_id = $this->create_attachment( 'secret.jpg', 'image/jpeg', $this->create_document( 'Theirs', $editor_id ) );
		wp_set_current_user( $this->create_user( 'author' ) );
		$document_id = $this->create_document( 'Mine', get_current_user_id() );
		$pdf_id      = $this->create_attachment( 'contract.pdf', 'application/pdf' );

		$expected = array(
			$pdf_id             => 'cortext_not_an_image',
			$hidden_id          => 'cortext_image_not_found',
			$document_id        => 'cortext_image_not_found',
			$document_id + 1000 => 'cortext_image_not_found',
		);
		foreach ( $expected as $attachment_id => $code ) {
			$cover = wp_get_ability( 'cortext/document-cover-update' )->execute(
				array(
					'id'    => $document_id,
					'cover' => $attachment_id,
				)
			);
			$icon  = wp_get_ability( 'cortext/document-icon-update' )->execute(
				array(
					'id'   => $document_id,
					'icon' => array(
						'type' => 'image',
						'id'   => $attachment_id,
					),
				)
			);

			$this->assertInstanceOf( WP_Error::class, $cover, (string) $attachment_id );
			$this->assertSame( $code, $cover->get_error_code(), (string) $attachment_id );
			$this->assertInstanceOf( WP_Error::class, $icon, (string) $attachment_id );
			$this->assertSame( $code, $icon->get_error_code(), (string) $attachment_id );
		}
		$this->assertSame( 0, (int) get_post_thumbnail_id( $document_id ) );
		$this->assertSame( '', get_post_meta( $document_id, DocumentIdentity::META_KEY, true ) );
	}

	public function test_archived_and_locked_documents_refuse_icon_and_cover_changes(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$archived_id = $this->create_document( 'Archived' );
		$this->run_ability( 'cortext/document-archive', array( 'id' => $archived_id ) );
		$frozen_id = $this->create_document( 'Locked' );
		DocumentFreeze::freeze( $frozen_id );
		$image_id = $this->create_attachment( 'cover.jpg', 'image/jpeg' );

		$expected = array(
			$archived_id => 'cortext_document_archived',
			$frozen_id   => 'cortext_document_frozen',
		);
		foreach ( $expected as $id => $code ) {
			$content = get_post_field( 'post_content', $id );
			$icon    = wp_get_ability( 'cortext/document-icon-update' )->execute(
				array(
					'id'   => $id,
					'icon' => array(
						'type'  => 'emoji',
						'value' => '🚀',
					),
				)
			);
			$cover   = $this->with_image_sizes(
				fn() => wp_get_ability( 'cortext/document-cover-update' )->execute(
					array(
						'id'    => $id,
						'cover' => $image_id,
					)
				)
			);

			$this->assertInstanceOf( WP_Error::class, $icon );
			$this->assertSame( $code, $icon->get_error_code() );
			$this->assertInstanceOf( WP_Error::class, $cover );
			$this->assertSame( $code, $cover->get_error_code() );
			$this->assertSame( '', get_post_meta( $id, DocumentIdentity::META_KEY, true ) );
			$this->assertSame( 0, (int) get_post_thumbnail_id( $id ) );
			$this->assertSame( $content, get_post_field( 'post_content', $id ) );
		}
	}

	public function test_add_property_adds_it_after_the_collection_properties(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Projects' );
		$owner_id      = $this->add_field( $collection_id, 'Owner' );

		$result = $this->run_ability(
			'cortext/property-create',
			array(
				'collection' => $collection_id,
				'name'       => ' Budget ',
				'type'       => 'number',
			)
		);

		$this->assertSame(
			array(
				'id'   => $result['id'],
				'key'  => "field-{$result['id']}",
				'name' => 'Budget',
				'type' => 'number',
			),
			$result
		);
		$this->assertSame( array( $owner_id, $result['id'] ), Document::collection_field_ids( $collection_id ) );
		$this->assertSame( 'number', get_post_meta( $result['id'], 'type', true ) );
	}

	public function test_add_property_takes_the_same_settings_as_the_fields_route(): void {
		$route    = rest_get_server()->get_routes()['/cortext/v1/collections/(?P<collection_id>\d+)/fields'];
		$post     = current( array_filter( $route, static fn( array $handler ) => isset( $handler['methods']['POST'] ) ) );
		$settings = array_diff_key( $post['args'], array_flip( array( 'collection_id', 'title', 'type' ) ) );

		$input = wp_get_ability( 'cortext/property-create' )->get_input_schema()['properties'];

		$this->assertSame( $post['args']['type']['enum'], $input['type']['enum'] );
		$this->assertSame( $settings, array_diff_key( $input, array_flip( array( 'collection', 'name', 'type' ) ) ) );
	}

	/**
	 * Every type and setting ends up saved the same way from both.
	 *
	 * @dataProvider property_types
	 *
	 * @param string $type Property type.
	 */
	public function test_add_property_saves_what_the_fields_route_saves( string $type ): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$books_id   = $this->create_collection( 'Books' );
		$authors_id = $this->create_collection( 'Authors' );
		$country_id = $this->add_field( $authors_id, 'Country' );
		$author     = $this->run_ability(
			'cortext/property-create',
			array(
				'collection'            => $books_id,
				'name'                  => 'Author',
				'type'                  => 'relation',
				'related_collection_id' => $authors_id,
			)
		);

		$options = array(
			array(
				'value' => 'done',
				'label' => 'Done',
				'color' => 'green',
				'group' => 'done',
				'icon'  => 'check',
			),
		);
		$rollup  = array( 'rollup_relation_field_id' => $author['id'] );

		$variants = match ( $type ) {
			'select'      => array(
				array(),
				array( 'options' => $options ),
				array(
					'options'       => $options,
					'status_groups' => true,
				),
			),
			'multiselect' => array( array(), array( 'options' => $options ) ),
			'person'      => array( array(), array( 'person_single' => true ) ),
			'unique_id'   => array( array(), array( 'id_prefix' => 'BOOK' ) ),
			'formula'     => array( array( 'expression' => '1 + 2' ) ),
			'relation'    => array(
				array( 'related_collection_id' => $authors_id ),
				array(
					'related_collection_id' => $authors_id,
					'relation_multiple'     => false,
					'reverse_title'         => 'Books',
					'reverse_multiple'      => false,
				),
			),
			'rollup'      => array(
				$rollup,
				$rollup + array(
					'rollup_target_field_id' => $country_id,
					'rollup_aggregator'      => 'show_unique',
				),
				$rollup + array(
					'rollup_target_field_id' => 'title',
					'rollup_aggregator'      => 'show_original',
				),
			),
			default       => array( array() ),
		};

		foreach ( $variants as $variant ) {
			$label      = (string) wp_json_encode( $variant );
			$by_route   = Abilities::dispatch(
				'POST',
				"/cortext/v1/collections/{$books_id}/fields",
				array(
					'title' => 'Property',
					'type'  => $type,
				) + $variant
			);
			$by_ability = wp_get_ability( 'cortext/property-create' )->execute(
				array(
					'collection' => $books_id,
					'name'       => 'Property',
					'type'       => $type,
				) + $variant
			);

			$this->assertIsArray( $by_route, $label );
			$this->assertIsArray( $by_ability, $label );
			$this->assertSame( $this->saved_settings( $by_route['id'] ), $this->saved_settings( $by_ability['id'] ), $label );
		}
	}

	/**
	 * Every property type, keyed by its name.
	 *
	 * @return array<string,array{0: string}>
	 */
	public function property_types(): array {
		$types = FieldTypeRegistry::types();
		return array_combine( $types, array_map( static fn( string $type ): array => array( $type ), $types ) );
	}

	public function test_add_property_adds_an_id_with_its_prefix(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Tasks' );
		$this->add_field( $collection_id, 'Owner' );

		$result = $this->run_ability(
			'cortext/property-create',
			array(
				'collection' => $collection_id,
				'name'       => 'ID',
				'type'       => 'unique_id',
				'id_prefix'  => 'TASK',
			)
		);

		$this->assertSame( 'unique_id', $result['type'] );
		$this->assertSame( 'TASK', get_post_meta( $result['id'], 'id_prefix', true ) );
	}

	public function test_add_property_adds_a_relation_and_the_property_pointing_back(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$tasks_id    = $this->create_collection( 'Tasks' );
		$projects_id = $this->create_collection( 'Projects' );

		$result = $this->run_ability(
			'cortext/property-create',
			array(
				'collection'            => $tasks_id,
				'name'                  => 'Project',
				'type'                  => 'relation',
				'related_collection_id' => $projects_id,
				'reverse_title'         => 'Tasks',
			)
		);

		$this->assertSame( 'relation', $result['type'] );
		$this->assertSame( (string) $projects_id, get_post_meta( $result['id'], 'related_collection_id', true ) );
		$reverse_id = (int) get_post_meta( $result['id'], 'relation_reverse_field_id', true );
		$this->assertContains( $reverse_id, Document::collection_field_ids( $projects_id ) );
		$this->assertSame( 'Tasks', get_post_field( 'post_title', $reverse_id ) );
	}

	public function test_add_property_saves_the_choices_of_a_status(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Tasks' );
		$this->add_field( $collection_id, 'Owner' );

		$result = $this->run_ability(
			'cortext/property-create',
			array(
				'collection'    => $collection_id,
				'name'          => 'Status',
				'type'          => 'select',
				'status_groups' => true,
				'options'       => array(
					array(
						'value' => 'not-started',
						'label' => 'Not started',
						'group' => 'todo',
					),
					array(
						'value' => 'done',
						'label' => 'Done',
						'group' => 'done',
					),
				),
			)
		);

		$options = json_decode( (string) get_post_meta( $result['id'], 'options', true ), true );
		$this->assertSame( array( 'not-started', 'done' ), array_column( $options, 'value' ) );
		$this->assertSame( array( 'todo', 'done' ), array_column( $options, 'group' ) );
	}

	public function test_add_property_refuses_an_unknown_type_or_an_empty_name(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$collection_id = $this->create_document( 'Projects' );
		$owner_id      = $this->add_field( $collection_id, 'Owner' );

		$unknown = wp_get_ability( 'cortext/property-create' )->execute(
			array(
				'collection' => $collection_id,
				'name'       => 'Budget',
				'type'       => 'currency',
			)
		);
		$empty   = wp_get_ability( 'cortext/property-create' )->execute(
			array(
				'collection' => $collection_id,
				'name'       => '  ',
				'type'       => 'text',
			)
		);

		$this->assertInstanceOf( WP_Error::class, $unknown );
		$this->assertSame( 'ability_invalid_input', $unknown->get_error_code() );
		$this->assertInstanceOf( WP_Error::class, $empty );
		$this->assertSame( 'cortext_field_title_required', $empty->get_error_code() );
		$this->assertSame( array( $owner_id ), Document::collection_field_ids( $collection_id ) );
	}

	public function test_add_property_refuses_a_document_that_is_not_a_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$page_id = $this->create_document( 'Just a page' );

		$result = wp_get_ability( 'cortext/property-create' )->execute(
			array(
				'collection' => $page_id,
				'name'       => 'Budget',
				'type'       => 'number',
			)
		);

		$this->assertInstanceOf( WP_Error::class, $result );
		$this->assertSame( 'cortext_collection_not_found', $result->get_error_code() );
		$this->assertFalse( Document::is_collection( $page_id ) );
	}

	public function test_add_property_needs_permission_to_edit_the_collection(): void {
		$collection_id = $this->create_document( 'Not mine', $this->create_user( 'editor' ) );
		$this->add_field( $collection_id, 'Owner' );
		wp_set_current_user( $this->create_user( 'author' ) );

		$this->assertPermissionDenied(
			wp_get_ability( 'cortext/property-create' )->execute(
				array(
					'collection' => $collection_id,
					'name'       => 'Budget',
					'type'       => 'number',
				)
			)
		);
	}

	public function test_add_property_refuses_an_archived_or_locked_collection(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$archived_id = $this->create_document( 'Old projects' );
		$this->add_field( $archived_id, 'Owner' );
		$this->run_ability( 'cortext/document-archive', array( 'id' => $archived_id ) );
		$locked_id = $this->create_document( 'Projects' );
		$this->add_field( $locked_id, 'Owner' );
		DocumentFreeze::freeze( $locked_id );

		$expected = array(
			$archived_id => 'cortext_collection_archived',
			$locked_id   => 'cortext_collection_frozen',
		);
		foreach ( $expected as $id => $code ) {
			$result = wp_get_ability( 'cortext/property-create' )->execute(
				array(
					'collection' => $id,
					'name'       => 'Budget',
					'type'       => 'number',
				)
			);

			$this->assertInstanceOf( WP_Error::class, $result, $code );
			$this->assertSame( $code, $result->get_error_code() );
			$this->assertCount( 1, Document::collection_field_ids( $id ), $code );
		}
	}

	/**
	 * Runs an ability that has to succeed.
	 *
	 * @param string                   $name  Ability name.
	 * @param array<string,mixed>|null $input Ability input.
	 * @return array<string,mixed>
	 */
	private function run_ability( string $name, ?array $input = null ): array {
		$result = wp_get_ability( $name )->execute( $input );
		$this->assertIsArray( $result, is_wp_error( $result ) ? $result->get_error_message() : $name );
		return $result;
	}

	private function assertPermissionDenied( $result, string $message = '' ): void {
		$this->assertInstanceOf( WP_Error::class, $result, $message );
		$this->assertSame( 'ability_invalid_permissions', $result->get_error_code(), $message );
	}

	private function create_attachment( string $filename, string $mime, int $parent_id = 0 ): int {
		$attachment_id = (int) wp_insert_post(
			array(
				'post_type'      => 'attachment',
				'post_parent'    => $parent_id,
				'post_status'    => 'inherit',
				'post_mime_type' => $mime,
				'post_title'     => pathinfo( $filename, PATHINFO_FILENAME ),
			)
		);
		update_post_meta( $attachment_id, '_wp_attached_file', "2026/12/{$filename}" );
		return $attachment_id;
	}

	/**
	 * Runs `$callback` with every image reporting a size, since there are no
	 * files on disk and core only sets a featured image that has one.
	 *
	 * @param callable $callback Code to run.
	 * @return mixed What the callback returns.
	 */
	private function with_image_sizes( callable $callback ) {
		$downsize = static fn() => array( 'https://example.test/cover.jpg', 1200, 800, false );
		add_filter( 'image_downsize', $downsize );
		try {
			return $callback();
		} finally {
			remove_filter( 'image_downsize', $downsize );
		}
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

	private function create_document( string $title, int $author = 0, string $status = 'private', int $parent_id = 0 ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => $title,
				'post_author' => $author,
				'post_parent' => $parent_id,
			)
		);
		$this->assertGreaterThan( 0, $id );
		return $id;
	}

	/**
	 * A property's saved settings, and for a relation those of the property
	 * pointing back, without the IDs that tell the two apart.
	 *
	 * @param int $field_id Property post ID.
	 * @return array<string,mixed>
	 */
	private function saved_settings( int $field_id ): array {
		$meta       = get_post_meta( $field_id );
		$reverse_id = (int) ( $meta['relation_reverse_field_id'][0] ?? 0 );
		unset( $meta['relation_reverse_field_id'] );
		ksort( $meta );
		if ( $reverse_id > 0 ) {
			$reverse = get_post_meta( $reverse_id );
			unset( $reverse['relation_reverse_field_id'] );
			ksort( $reverse );
			$meta['reverse'] = array( get_post_field( 'post_title', $reverse_id ), $reverse );
		}
		return $meta;
	}

	/**
	 * Adds a property and registers its meta, so REST writes accept it.
	 *
	 * @param int    $collection_id Collection post ID.
	 * @param string $title         Property name.
	 * @param string $type          Property type.
	 */
	private function add_field( int $collection_id, string $title, string $type = 'text' ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'meta_input'  => array( 'type' => $type ),
			)
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		$this->document->register_field_meta();
		return $field_id;
	}

	private function create_collection( string $title, string $status = 'private', int $author = 0 ): int {
		$id = $this->create_document( $title, $author, $status );
		$this->add_field( $id, 'Owner' );
		$this->assertTrue( Document::is_collection( $id ) );
		return $id;
	}

	/**
	 * Puts a data-view block for each collection in the document, the first
	 * one inside a group.
	 *
	 * @param int   $document_id    Document ID.
	 * @param int[] $collection_ids Collection IDs.
	 */
	private function show_collections( int $document_id, array $collection_ids ): void {
		$blocks = array_map(
			static fn( int $collection_id ): string => sprintf( '<!-- wp:cortext/data-view {"collectionId":%d} /-->', $collection_id ),
			$collection_ids
		);

		$blocks[0] = '<!-- wp:group --><div class="wp-block-group">' . $blocks[0] . '</div><!-- /wp:group -->';
		wp_update_post(
			array(
				'ID'           => $document_id,
				'post_content' => implode( "\n", $blocks ),
			)
		);
	}

	private function create_row( int $collection_id, string $title ): int {
		$id = $this->create_document( $title );
		wp_set_object_terms( $id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, false );
		DocumentPlacement::place_outside_tree( $id );
		return $id;
	}
}
