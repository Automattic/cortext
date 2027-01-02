<?php
/**
 * Tests for the collection-to-row leg of Cortext\PostType\TrashCascade.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\FieldValues\FieldValueIndex;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\PostType\TrashCascade;
use Cortext\Relations;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class Test_Row_Trash_Cascade extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryReversePointerDelete;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );
		( new Field() )->register_post_type();

		remove_all_actions( 'wp_trash_post' );
		remove_all_actions( 'untrashed_post' );
		remove_all_actions( 'before_delete_post' );

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->install_in_memory_reverse_pointer_delete();

		( new TrashCascade() )->register();
	}

	public function tear_down(): void {
		FieldValueIndex::flush_runtime_caches();
		delete_option( 'cortext_field_values_index_state' );
		remove_all_filters( 'wordbless_wpdb_delete' );
		$this->uninstall_in_memory_reverse_pointer_delete();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		parent::tear_down();
	}

	public function test_register_hooks_trash_untrash_and_delete_actions(): void {
		$this->assertNotFalse( has_action( 'wp_trash_post' ) );
		$this->assertNotFalse( has_action( 'untrashed_post' ) );
		$this->assertNotFalse( has_action( 'before_delete_post' ) );
	}

	public function test_trashing_a_row_takes_its_sub_items_and_restoring_brings_them_back(): void {
		[ $collection_id, $row_ids ]              = $this->create_collection_with_rows( 4 );
		[ $parent_id, $child_id, $grandchild_id ] = $row_ids;
		$hierarchy                                = $this->turn_on_sub_items( $collection_id );
		$this->put_under( $child_id, $parent_id, $hierarchy );
		$this->put_under( $grandchild_id, $child_id, $hierarchy );

		wp_trash_post( $parent_id );

		$this->assertSame( 'trash', get_post_status( $child_id ) );
		$this->assertSame( 'trash', get_post_status( $grandchild_id ) );
		$this->assertSame( 'private', get_post_status( $row_ids[3] ) );
		$this->assertSame( $parent_id, (int) get_post_meta( $child_id, TrashCascade::PARENT_MARKER_META, true ) );

		wp_untrash_post( $parent_id );

		$this->assertNotSame( 'trash', get_post_status( $child_id ) );
		$this->assertNotSame( 'trash', get_post_status( $grandchild_id ) );
		$this->assertSame( array( $parent_id ), Relations::relation_values( $child_id, $hierarchy[0] ) );
	}

	public function test_permanent_delete_walks_the_sub_items_trashed_with_their_parent(): void {
		[ $collection_id, $row_ids ]              = $this->create_collection_with_rows( 3 );
		[ $parent_id, $child_id, $grandchild_id ] = $row_ids;
		$hierarchy                                = $this->turn_on_sub_items( $collection_id );
		$this->put_under( $child_id, $parent_id, $hierarchy );
		$this->put_under( $grandchild_id, $child_id, $hierarchy );
		wp_trash_post( $parent_id );

		// `DocumentsController` deletes this list before the root.
		$descendants = ( new TrashCascade() )->descendants_for_root( $parent_id );

		$this->assertEqualsCanonicalizing( array( $child_id, $grandchild_id ), $descendants );
	}

	public function test_trashing_and_restoring_a_collection_carries_rows_and_their_sub_items(): void {
		[ $collection_id, $row_ids ] = $this->create_collection_with_rows( 2 );
		[ $parent_id, $child_id ]    = $row_ids;
		$this->put_under( $child_id, $parent_id, $this->turn_on_sub_items( $collection_id ) );

		wp_trash_post( $collection_id );

		$this->assertSame( 'trash', get_post_status( $parent_id ) );
		$this->assertSame( 'trash', get_post_status( $child_id ) );

		wp_untrash_post( $collection_id );

		$this->assertSame( 'private', get_post_status( $parent_id ) );
		$this->assertSame( 'private', get_post_status( $child_id ) );
		$this->assertSame( '', (string) get_post_meta( $child_id, TrashCascade::PARENT_MARKER_META, true ) );
		$this->assertSame( '', (string) get_post_meta( $child_id, TrashCascade::COLLECTION_MARKER_META, true ) );
	}

	public function test_documents_that_are_each_others_sub_item_in_two_collections_trash_once(): void {
		[ $first_collection, $row_ids ] = $this->create_collection_with_rows( 2 );
		$second_collection              = $this->create_collection();
		[ $one, $other ]                = $row_ids;
		$this->add_membership( $one, $second_collection );
		$this->add_membership( $other, $second_collection );
		$this->put_under( $other, $one, $this->turn_on_sub_items( $first_collection ) );
		$this->put_under( $one, $other, $this->turn_on_sub_items( $second_collection ) );

		// Trash cascades before the status changes, so each document still
		// looks active to the other.
		wp_trash_post( $one );

		$this->assertSame( 'trash', get_post_status( $one ) );
		$this->assertSame( 'trash', get_post_status( $other ) );
		$this->assertSame( $one, (int) get_post_meta( $other, TrashCascade::PARENT_MARKER_META, true ) );
		$this->assertSame( '', (string) get_post_meta( $one, TrashCascade::PARENT_MARKER_META, true ) );
	}

	public function test_a_page_in_the_tree_stays_when_its_parent_in_a_collection_is_trashed(): void {
		[ $collection_id, $row_ids ] = $this->create_collection_with_rows( 2 );
		[ $parent_id, $page_id ]     = $row_ids;
		delete_post_meta( $page_id, DocumentPlacement::OUTSIDE_TREE_META );
		$this->put_under( $page_id, $parent_id, $this->turn_on_sub_items( $collection_id ) );

		wp_trash_post( $parent_id );

		$this->assertSame( 'private', get_post_status( $page_id ) );
	}

	public function test_trashing_collection_trashes_its_rows_and_stamps_marker(): void {
		[ $collection_id, $row_ids ] = $this->create_collection_with_rows( 3 );

		wp_trash_post( $collection_id );

		foreach ( $row_ids as $row_id ) {
			$this->assertSame( 'trash', get_post_status( $row_id ) );
			$this->assertSame(
				(string) $collection_id,
				(string) get_post_meta( $row_id, TrashCascade::COLLECTION_MARKER_META, true ),
				'Each row trashed by the cascade carries the collection id as its owner marker.'
			);
		}
	}

	public function test_restoring_collection_revives_only_rows_its_cascade_trashed(): void {
		[ $collection_id, $row_ids ] = $this->create_collection_with_rows( 2 );
		$independently_trashed       = $this->create_row_for_collection( $collection_id );

		// Trash one row independently. It carries no marker.
		wp_trash_post( $independently_trashed );

		wp_trash_post( $collection_id );
		wp_untrash_post( $collection_id );

		foreach ( $row_ids as $row_id ) {
			$this->assertNotSame( 'trash', get_post_status( $row_id ), 'Cascade-trashed rows come back on restore.' );
			$this->assertSame(
				'',
				(string) get_post_meta( $row_id, TrashCascade::COLLECTION_MARKER_META, true ),
				'Marker is cleared so a future cascade restore does not revive the row twice.'
			);
		}

		$this->assertSame(
			'trash',
			get_post_status( $independently_trashed ),
			'Rows that were already in trash without the marker stay there after the collection restore.'
		);
	}

	public function test_restore_is_rejected_while_the_rows_only_collection_is_in_trash(): void {
		[ $collection_id, $row_ids ] = $this->create_collection_with_rows( 1 );
		wp_trash_post( $row_ids[0] );
		wp_trash_post( $collection_id );

		$error = ( new TrashCascade() )->restore_container_error( $row_ids[0] );

		$this->assertInstanceOf( WP_Error::class, $error );
		$this->assertSame( 'cortext_document_trashed_container', $error->get_error_code() );
		$this->assertSame( 409, $error->get_error_data()['status'] );
		$this->assertSame( "Couldn't restore this document. Restore its collection first.", $error->get_error_message() );
	}

	public function test_restore_is_allowed_while_another_collection_of_the_row_is_live(): void {
		[ $collection_a, $row_ids ] = $this->create_collection_with_rows( 1 );
		$collection_b               = $this->create_collection();
		$this->add_membership( $row_ids[0], $collection_b );
		wp_trash_post( $row_ids[0] );
		wp_trash_post( $collection_a );

		$this->assertNull( ( new TrashCascade() )->restore_container_error( $row_ids[0] ) );
	}

	public function test_permanent_delete_of_collection_removes_all_rows(): void {
		[ $collection_id, $row_ids ] = $this->create_collection_with_rows( 2 );

		wp_delete_post( $collection_id, true );

		foreach ( $row_ids as $row_id ) {
			$this->assertNull( get_post( $row_id ), 'Rows must be gone after a collection force-delete.' );
		}
	}

	public function test_permanent_delete_keeps_priority_lead_over_trait_term_sync(): void {
		// Production wires TraitTaxonomy::sync_term_on_delete at priority 10
		// on `before_delete_post`, and registers it BEFORE TrashCascade. If
		// TrashCascade::on_delete ran at the same priority, the trait term
		// would be deleted first and `all_row_ids` (which queries by term)
		// would return empty, leaving the rows orphaned. Re-add the term sync
		// hook on top of the test's clean slate to reproduce the production
		// order, then assert the cascade still finds and deletes the rows.
		( new TraitTaxonomy() )->register_taxonomy();
		add_action(
			'before_delete_post',
			array( new TraitTaxonomy(), 'sync_term_on_delete' ),
			10,
			2
		);

		[ $collection_id, $row_ids ] = $this->create_collection_with_rows( 2 );

		wp_delete_post( $collection_id, true );

		foreach ( $row_ids as $row_id ) {
			$this->assertNull(
				get_post( $row_id ),
				'TrashCascade::on_delete must run before TraitTaxonomy::sync_term_on_delete, otherwise the row lookup loses its key.'
			);
		}
	}

	public function test_permanent_delete_of_already_trashed_collection_still_force_deletes_rows(): void {
		[ $collection_id, $row_ids ] = $this->create_collection_with_rows( 2 );

		wp_trash_post( $collection_id );

		wp_delete_post( $collection_id, true );

		foreach ( $row_ids as $row_id ) {
			$this->assertNull( get_post( $row_id ) );
		}
	}

	public function test_trashing_collection_keeps_rows_shared_with_another_collection(): void {
		[ $collection_a, $row_ids ] = $this->create_collection_with_rows( 2 );
		$collection_b               = $this->create_collection();
		$shared_row                 = $row_ids[0];
		$this->add_membership( $shared_row, $collection_b );

		wp_trash_post( $collection_a );

		$this->assertNotSame(
			'trash',
			get_post_status( $shared_row ),
			'A row that also belongs to another collection survives trashing one of its collections.'
		);
		$this->assertSame(
			'',
			(string) get_post_meta( $shared_row, TrashCascade::COLLECTION_MARKER_META, true ),
			'A surviving shared row carries no cascade marker.'
		);
		$this->assertSame(
			'trash',
			get_post_status( $row_ids[1] ),
			'Rows exclusive to the trashed collection still follow it to trash.'
		);
	}

	public function test_restoring_collection_leaves_shared_rows_untouched(): void {
		[ $collection_a, $row_ids ] = $this->create_collection_with_rows( 2 );
		$collection_b               = $this->create_collection();
		$shared_row                 = $row_ids[0];
		$this->add_membership( $shared_row, $collection_b );

		wp_trash_post( $collection_a );
		wp_untrash_post( $collection_a );

		$this->assertNotSame( 'trash', get_post_status( $shared_row ), 'The shared row was never trashed.' );
		$this->assertNotSame( 'trash', get_post_status( $row_ids[1] ), 'The exclusive row comes back on restore.' );
		$this->assertTrue(
			has_term( TraitTaxonomy::term_id_for_trait( $collection_b ), TraitTaxonomy::TAXONOMY, $shared_row ),
			'The shared row keeps its other membership across the trash/restore.'
		);
	}

	public function test_trashing_last_active_collection_trashes_shared_row(): void {
		[ $collection_a, $row_ids ] = $this->create_collection_with_rows( 1 );
		$collection_b               = $this->create_collection();
		$shared_row                 = $row_ids[0];
		$this->add_membership( $shared_row, $collection_b );

		wp_trash_post( $collection_a );

		$this->assertNotSame(
			'trash',
			get_post_status( $shared_row ),
			'The row stays live while its second collection is active.'
		);

		wp_trash_post( $collection_b );

		$this->assertSame(
			'trash',
			get_post_status( $shared_row ),
			'Trashing the last active collection must not leave a live row with only trashed memberships.'
		);
		$this->assertSame(
			(string) $collection_b,
			(string) get_post_meta( $shared_row, TrashCascade::COLLECTION_MARKER_META, true ),
			'The final active collection owns the cascade marker.'
		);

		$response = ( new TrashCascade() )->extend_trash_response(
			new WP_REST_Response( array() ),
			get_post( $collection_b ),
			new WP_REST_Request( 'DELETE', '/' )
		);
		$this->assertContains(
			$shared_row,
			$response->get_data()['cascade_deleted'],
			'The trash response includes the shared row that the last active collection cascaded.'
		);
	}

	public function test_restoring_any_member_collection_revives_cascade_trashed_shared_row(): void {
		[ $collection_a, $row_ids ] = $this->create_collection_with_rows( 1 );
		$collection_b               = $this->create_collection();
		$shared_row                 = $row_ids[0];
		$this->add_membership( $shared_row, $collection_b );

		wp_trash_post( $collection_a );
		wp_trash_post( $collection_b );
		$this->assertSame( (string) $collection_b, (string) get_post_meta( $shared_row, TrashCascade::COLLECTION_MARKER_META, true ) );
		$this->assertContains(
			$shared_row,
			( new TrashCascade() )->restore_candidates_for_root( $collection_a ),
			'The restore snapshot includes rows marked by a different member collection.'
		);

		wp_untrash_post( $collection_a );

		$this->assertNotSame(
			'trash',
			get_post_status( $shared_row ),
			'Restoring collection A revives the row even though collection B caused the cascade.'
		);
		$this->assertSame( 'trash', get_post_status( $collection_b ) );
		$this->assertSame( '', (string) get_post_meta( $shared_row, TrashCascade::COLLECTION_MARKER_META, true ) );
	}

	public function test_restoring_collection_does_not_revive_manually_trashed_shared_row(): void {
		[ $collection_a, $row_ids ] = $this->create_collection_with_rows( 1 );
		$collection_b               = $this->create_collection();
		$shared_row                 = $row_ids[0];
		$this->add_membership( $shared_row, $collection_b );

		wp_trash_post( $shared_row );
		wp_trash_post( $collection_a );
		wp_trash_post( $collection_b );
		$this->assertSame( '', (string) get_post_meta( $shared_row, TrashCascade::COLLECTION_MARKER_META, true ) );

		wp_untrash_post( $collection_a );

		$this->assertSame(
			'trash',
			get_post_status( $shared_row ),
			'A row sent to trash directly has no cascade marker and must stay there.'
		);
	}

	public function test_permanent_delete_of_last_active_collection_preserves_row_for_trashed_membership(): void {
		$this->register_term_delete_hook();

		[ $collection_a, $row_ids ] = $this->create_collection_with_rows( 1 );
		$collection_b               = $this->create_collection();
		$shared_row                 = $row_ids[0];
		$this->add_membership( $shared_row, $collection_b );

		wp_trash_post( $collection_b );
		wp_trash_post( $collection_a );
		$this->assertSame( (string) $collection_a, (string) get_post_meta( $shared_row, TrashCascade::COLLECTION_MARKER_META, true ) );

		// Match DocumentsController's permanent-delete walk. A shared row is
		// not an owned descendant of A because B still retains it for restore.
		$descendants = ( new TrashCascade() )->descendants_for_root( $collection_a );
		$this->assertNotContains( $shared_row, $descendants );
		foreach ( array_reverse( $descendants ) as $descendant_id ) {
			wp_delete_post( $descendant_id, true );
		}
		wp_delete_post( $collection_a, true );

		$this->assertNotNull( get_post( $shared_row ) );
		$this->assertSame( 'trash', get_post_status( $shared_row ) );

		wp_untrash_post( $collection_b );

		$this->assertNotSame( 'trash', get_post_status( $shared_row ) );
		$this->assertSame( '', (string) get_post_meta( $shared_row, TrashCascade::COLLECTION_MARKER_META, true ) );
	}

	public function test_direct_force_delete_of_last_active_collection_trashes_shared_row_until_restore(): void {
		$this->register_term_delete_hook();

		[ $collection_a, $row_ids ] = $this->create_collection_with_rows( 1 );
		$collection_b               = $this->create_collection();
		$shared_row                 = $row_ids[0];
		$this->add_membership( $shared_row, $collection_b );

		wp_trash_post( $collection_b );
		$this->assertNotSame( 'trash', get_post_status( $shared_row ) );

		wp_delete_post( $collection_a, true );

		$this->assertSame(
			'trash',
			get_post_status( $shared_row ),
			'A force-delete of the last active membership mirrors the last-active trash cascade.'
		);
		$this->assertSame( (string) $collection_a, (string) get_post_meta( $shared_row, TrashCascade::COLLECTION_MARKER_META, true ) );

		wp_untrash_post( $collection_b );

		$this->assertNotSame( 'trash', get_post_status( $shared_row ) );
		$this->assertSame( '', (string) get_post_meta( $shared_row, TrashCascade::COLLECTION_MARKER_META, true ) );
	}

	public function test_permanent_delete_keeps_rows_shared_with_another_collection(): void {
		// Reproduce the production hook order so the term is deleted after the
		// cascade decides which rows to keep.
		( new TraitTaxonomy() )->register_taxonomy();
		add_action(
			'before_delete_post',
			array( new TraitTaxonomy(), 'sync_term_on_delete' ),
			10,
			2
		);

		[ $collection_a, $row_ids ] = $this->create_collection_with_rows( 2 );
		$collection_b               = $this->create_collection();
		$shared_row                 = $row_ids[0];
		$this->add_membership( $shared_row, $collection_b );

		wp_delete_post( $collection_a, true );

		$this->assertNotNull(
			get_post( $shared_row ),
			'A row shared with another collection survives a permanent delete of one collection.'
		);
		$remaining = wp_get_object_terms( $shared_row, TraitTaxonomy::TAXONOMY, array( 'fields' => 'slugs' ) );
		$this->assertSame(
			array( (string) $collection_b ),
			is_array( $remaining ) ? array_values( $remaining ) : array(),
			'The surviving row keeps only its membership in the other collection; the deleted one is dropped.'
		);
		$this->assertNull( get_post( $row_ids[1] ), 'Rows exclusive to the deleted collection are still removed.' );
	}

	public function test_permanent_delete_detaches_collection_relations_from_surviving_shared_rows(): void {
		$this->register_term_delete_hook();

		[ $collection_a, $row_ids ] = $this->create_collection_with_rows( 1 );
		$collection_b               = $this->create_collection();
		$target_collection          = $this->create_collection();
		$shared_row                 = $row_ids[0];
		$target_row                 = $this->create_row_for_collection( $target_collection );
		$this->add_membership( $shared_row, $collection_b );

		$forward_field = $this->create_relation_field( $collection_a, 'Related', $target_collection );
		$reverse_field = $this->create_relation_field( $target_collection, 'Backlinks', $collection_a );
		update_post_meta( $forward_field, 'relation_reverse_field_id', (string) $reverse_field );
		update_post_meta( $reverse_field, 'relation_reverse_field_id', (string) $forward_field );

		add_post_meta( $shared_row, Relations::meta_key( $forward_field ), (string) $target_row );
		add_post_meta( $target_row, Relations::meta_key( $reverse_field ), (string) $shared_row );
		$this->assertSame( array( $shared_row ), Relations::relation_values( $target_row, $reverse_field ) );

		wp_delete_post( $collection_a, true );

		$this->assertNotNull( get_post( $shared_row ) );
		$this->assertSame(
			array(),
			Relations::relation_values( $target_row, $reverse_field ),
			'A surviving row must not leave reverse pointers from the deleted collection behind.'
		);
	}

	public function test_permanent_delete_keeps_relation_field_owned_by_surviving_membership(): void {
		$this->register_term_delete_hook();

		[ $collection_a, $row_ids ] = $this->create_collection_with_rows( 1 );
		$collection_b               = $this->create_collection();
		$target_collection          = $this->create_collection();
		$shared_row                 = $row_ids[0];
		$target_row                 = $this->create_row_for_collection( $target_collection );
		$this->add_membership( $shared_row, $collection_b );

		$forward_field = $this->create_relation_field( $collection_a, 'Related', $target_collection );
		$reverse_field = $this->create_relation_field( $target_collection, 'Backlinks', $collection_b );
		add_post_meta( $collection_b, 'cortext_fields', (string) $forward_field );
		update_post_meta( $forward_field, 'relation_reverse_field_id', (string) $reverse_field );
		update_post_meta( $reverse_field, 'relation_reverse_field_id', (string) $forward_field );

		add_post_meta( $shared_row, Relations::meta_key( $forward_field ), (string) $target_row );
		add_post_meta( $target_row, Relations::meta_key( $reverse_field ), (string) $shared_row );

		wp_delete_post( $collection_a, true );

		$this->assertNotNull( get_post( $shared_row ) );
		$this->assertSame(
			array( $shared_row ),
			Relations::relation_values( $target_row, $reverse_field ),
			'A shared relation field remains valid through the surviving collection.'
		);
	}

	public function test_removing_row_references_drops_only_its_own_reverse_pointers(): void {
		[ $source_collection, $row_ids ] = $this->create_collection_with_rows( 3 );
		$target_collection               = $this->create_collection();
		$target_row                      = $this->create_row_for_collection( $target_collection );
		$other_target                    = $this->create_row_for_collection( $target_collection );

		$forward_field = $this->create_relation_field( $source_collection, 'Related', $target_collection );
		$reverse_field = $this->create_relation_field( $target_collection, 'Backlinks', $source_collection );
		update_post_meta( $forward_field, 'relation_reverse_field_id', (string) $reverse_field );
		update_post_meta( $reverse_field, 'relation_reverse_field_id', (string) $forward_field );

		foreach ( $row_ids as $row_id ) {
			add_post_meta( $row_id, Relations::meta_key( $forward_field ), (string) $target_row );
			add_post_meta( $target_row, Relations::meta_key( $reverse_field ), (string) $row_id );
		}
		add_post_meta( $row_ids[1], Relations::meta_key( $forward_field ), (string) $other_target );
		add_post_meta( $other_target, Relations::meta_key( $reverse_field ), (string) $row_ids[1] );
		add_post_meta( $row_ids[2], Relations::meta_key( $forward_field ), (string) $other_target );
		add_post_meta( $other_target, Relations::meta_key( $reverse_field ), (string) $row_ids[2] );

		// WorDBless returns no meta for a key-less `get_post_meta()`, so pass
		// the field ids the way the membership paths do.
		Relations::remove_deleted_row_references( $row_ids[1], array( $forward_field ) );

		$this->assertSame(
			array( $row_ids[0], $row_ids[2] ),
			Relations::relation_values( $target_row, $reverse_field ),
			'The target drops the deleted row and keeps the others in order.'
		);
		$this->assertSame(
			array( $row_ids[2] ),
			Relations::relation_values( $other_target, $reverse_field ),
			'Every target of the deleted row loses its pointer.'
		);
	}

	public function test_removing_row_references_frees_a_single_valued_reverse_slot_it_holds(): void {
		[ $source_collection, $row_ids ] = $this->create_collection_with_rows( 3 );
		$target_collection               = $this->create_collection();
		$claimed_target                  = $this->create_row_for_collection( $target_collection );
		$held_target                     = $this->create_row_for_collection( $target_collection );

		$forward_field = $this->create_relation_field( $source_collection, 'Related', $target_collection );
		$reverse_field = $this->create_relation_field( $target_collection, 'Owner', $source_collection );
		update_post_meta( $reverse_field, 'relation_multiple', '0' );
		update_post_meta( $forward_field, 'relation_reverse_field_id', (string) $reverse_field );
		update_post_meta( $reverse_field, 'relation_reverse_field_id', (string) $forward_field );

		// The first row holds the claimed target's only slot; the second still
		// points at it but lost the slot. The third holds the other target.
		add_post_meta( $row_ids[0], Relations::meta_key( $forward_field ), (string) $claimed_target );
		add_post_meta( $row_ids[1], Relations::meta_key( $forward_field ), (string) $claimed_target );
		add_post_meta( $claimed_target, Relations::meta_key( $reverse_field ), (string) $row_ids[0] );
		add_post_meta( $row_ids[2], Relations::meta_key( $forward_field ), (string) $held_target );
		add_post_meta( $held_target, Relations::meta_key( $reverse_field ), (string) $row_ids[2] );

		Relations::remove_deleted_row_references( $row_ids[1], array( $forward_field ) );
		Relations::remove_deleted_row_references( $row_ids[2], array( $forward_field ) );

		$this->assertSame(
			array( $row_ids[0] ),
			Relations::relation_values( $claimed_target, $reverse_field ),
			'A row that does not hold the slot leaves it alone.'
		);
		$this->assertSame(
			array(),
			Relations::relation_values( $held_target, $reverse_field ),
			'The row that held the slot frees it.'
		);
	}

	public function test_permanent_delete_cleans_collection_sidecar_before_term_deletion(): void {
		$this->register_term_delete_hook();

		$index       = new FieldValueIndex();
		$reflection  = new \ReflectionClass( FieldValueIndex::class );
		$table_cache = $reflection->getProperty( 'table_exists_cache' );
		$table_cache->setAccessible( true );
		$table_cache->setValue( null, array( $index->table_name() => true ) );

		$deleted_collection_ids = array();
		add_filter(
			'wordbless_wpdb_delete',
			static function ( $result, string $table, array $where ) use ( &$deleted_collection_ids, $index ) {
				if ( $index->table_name() === $table && isset( $where['collection_id'] ) ) {
					$deleted_collection_ids[] = (int) $where['collection_id'];
				}
				return $result;
			},
			10,
			3
		);

		[ $collection_a, $row_ids ] = $this->create_collection_with_rows( 1 );
		$collection_b               = $this->create_collection();
		$this->add_membership( $row_ids[0], $collection_b );

		wp_delete_post( $collection_a, true );

		$this->assertContains(
			$collection_a,
			$deleted_collection_ids,
			'The sidecar must be cleared while the mirror term still identifies the post as a collection.'
		);
		$this->assertNotNull( get_post( $row_ids[0] ) );
	}

	public function test_permanent_delete_finalizes_sidecar_cleanup_after_self_relation_reindex(): void {
		$this->register_term_delete_hook();

		$index       = new FieldValueIndex();
		$reflection  = new \ReflectionClass( FieldValueIndex::class );
		$table_cache = $reflection->getProperty( 'table_exists_cache' );
		$table_cache->setAccessible( true );
		$table_cache->setValue( null, array( $index->table_name() => true ) );
		update_option(
			'cortext_field_values_index_state',
			array(
				'status' => FieldValueIndex::STATUS_READY,
				'schema' => FieldValueIndex::SCHEMA_VERSION,
			)
		);

		[ $collection_a, $row_ids ] = $this->create_collection_with_rows( 2 );
		$collection_b               = $this->create_collection();
		$source_row                 = $row_ids[0];
		$target_row                 = $row_ids[1];
		$this->add_membership( $source_row, $collection_b );
		$this->add_membership( $target_row, $collection_b );

		$forward_field = $this->create_relation_field( $collection_a, 'Related', $collection_a );
		$reverse_field = $this->create_relation_field( $collection_a, 'Backlinks', $collection_a );
		update_post_meta( $forward_field, 'relation_reverse_field_id', (string) $reverse_field );
		update_post_meta( $reverse_field, 'relation_reverse_field_id', (string) $forward_field );
		add_post_meta( $source_row, Relations::meta_key( $forward_field ), (string) $target_row );
		add_post_meta( $target_row, Relations::meta_key( $reverse_field ), (string) $source_row );

		// Relation re-indexing writes raw SQL and collection cleanup goes
		// through `$wpdb->delete`, so log both in the order they run.
		$sidecar_deletes = array();
		add_filter(
			'wordbless_wpdb_delete',
			static function ( $result, string $table, array $where ) use ( &$sidecar_deletes, $index ) {
				if ( $index->table_name() === $table ) {
					$sidecar_deletes[] = $where;
					return 1;
				}
				return $result;
			},
			10,
			3
		);
		$log_raw_deletes = static function ( $results, string $query ) use ( &$sidecar_deletes, $index ) {
			if ( str_starts_with( $query, 'DELETE FROM ' . $index->table_name() ) ) {
				$sidecar_deletes[] = $query;
			}
			return $results;
		};
		add_filter( 'wordbless_wpdb_query_results', $log_raw_deletes, 10, 2 );

		wp_delete_post( $collection_a, true );
		remove_filter( 'wordbless_wpdb_query_results', $log_raw_deletes, 10 );

		$this->assertNotNull( get_post( $source_row ) );
		$this->assertNotNull( get_post( $target_row ) );
		$this->assertNotEmpty( $sidecar_deletes );
		$this->assertContains(
			"DELETE FROM {$index->table_name()} WHERE field_id = {$reverse_field} AND ((collection_id = {$collection_a} AND row_id IN ({$target_row})))",
			$sidecar_deletes,
			'The relation detach re-indexes the shared self-relation target before final cleanup.'
		);
		$this->assertSame(
			array( 'collection_id' => $collection_a ),
			$sidecar_deletes[ count( $sidecar_deletes ) - 1 ],
			'The final sidecar operation removes the entire deleted collection after relation re-indexing.'
		);
	}

	public function test_trashing_a_non_collection_post_is_a_noop(): void {
		// The collection-to-row cascade only fires when the trashed document
		// carries `cortext_fields`. Trashing anything else (pages, regular WP
		// posts) should not invoke the row walk.
		register_post_type(
			'some_other_post_type',
			array(
				'public'   => false,
				'supports' => array( 'title' ),
			)
		);

		$post_id = wp_insert_post(
			array(
				'post_type'   => 'some_other_post_type',
				'post_status' => 'private',
				'post_title'  => 'Not a collection',
			)
		);

		$this->assertIsInt( $post_id );
		wp_trash_post( $post_id );

		$this->assertSame( 'trash', get_post_status( $post_id ), 'Trash itself still applies.' );
	}

	public function test_editing_a_relation_keeps_a_target_in_trash_until_it_is_restored(): void {
		[ $meetings, $meeting_ids ] = $this->create_collection_with_rows( 1 );
		$people                     = $this->create_collection();
		$meeting                    = $meeting_ids[0];
		$first                      = $this->create_row_for_collection( $people );
		$second                     = $this->create_row_for_collection( $people );
		$third                      = $this->create_row_for_collection( $people );

		$attendees = $this->create_relation_field( $meetings, 'Attendees', $people );
		$attended  = $this->create_relation_field( $people, 'Meetings', $meetings );
		update_post_meta( $attendees, 'relation_reverse_field_id', (string) $attended );
		update_post_meta( $attended, 'relation_reverse_field_id', (string) $attendees );

		// WorDBless drops the reverse-pointer INSERT, so seed both sides.
		foreach ( array( $first, $second ) as $person ) {
			add_post_meta( $meeting, Relations::meta_key( $attendees ), (string) $person );
			add_post_meta( $person, Relations::meta_key( $attended ), (string) $meeting );
		}
		wp_trash_post( $first );

		// Rows hide the target in Trash, so the client sends the rest.
		$this->assertTrue( Relations::sync_relation_value( $meeting, $attendees, array( $second, $third ) ) );

		$this->assertSame( array( $second, $third, $first ), Relations::relation_values( $meeting, $attendees ) );
		$this->assertSame( array( $meeting ), Relations::relation_values( $first, $attended ) );

		wp_untrash_post( $first );

		$this->assertSame( 'private', get_post_status( $first ) );
		$this->assertSame( array( $second, $third, $first ), Relations::relation_values( $meeting, $attendees ) );
		$this->assertSame( array( $meeting ), Relations::relation_values( $first, $attended ) );
	}

	public function test_choosing_another_single_target_replaces_one_in_trash(): void {
		[ $tasks, $task_ids ] = $this->create_collection_with_rows( 1 );
		$people               = $this->create_collection();
		$task                 = $task_ids[0];
		$trashed              = $this->create_row_for_collection( $people );
		$chosen               = $this->create_row_for_collection( $people );

		$owner = $this->create_relation_field( $tasks, 'Owner', $people );
		$owns  = $this->create_relation_field( $people, 'Tasks', $tasks );
		update_post_meta( $owner, 'relation_multiple', '0' );
		update_post_meta( $owner, 'relation_reverse_field_id', (string) $owns );
		update_post_meta( $owns, 'relation_reverse_field_id', (string) $owner );

		// WorDBless drops the reverse-pointer INSERT, so seed both sides.
		add_post_meta( $task, Relations::meta_key( $owner ), (string) $trashed );
		add_post_meta( $trashed, Relations::meta_key( $owns ), (string) $task );
		wp_trash_post( $trashed );

		$this->assertTrue( Relations::sync_relation_value( $task, $owner, array( $chosen ) ) );

		$this->assertSame( array( $chosen ), Relations::relation_values( $task, $owner ) );
		$this->assertSame( array(), Relations::relation_values( $trashed, $owns ) );
	}

	public function test_emptying_a_single_relation_clears_a_target_in_trash(): void {
		[ $tasks, $task_ids ] = $this->create_collection_with_rows( 1 );
		$people               = $this->create_collection();
		$task                 = $task_ids[0];
		$trashed              = $this->create_row_for_collection( $people );

		$owner = $this->create_relation_field( $tasks, 'Owner', $people );
		$owns  = $this->create_relation_field( $people, 'Tasks', $tasks );
		update_post_meta( $owner, 'relation_multiple', '0' );
		update_post_meta( $owner, 'relation_reverse_field_id', (string) $owns );
		update_post_meta( $owns, 'relation_reverse_field_id', (string) $owner );

		// WorDBless drops the reverse-pointer INSERT, so seed both sides.
		add_post_meta( $task, Relations::meta_key( $owner ), (string) $trashed );
		add_post_meta( $trashed, Relations::meta_key( $owns ), (string) $task );
		wp_trash_post( $trashed );

		$this->assertTrue( Relations::sync_relation_value( $task, $owner, array() ) );

		$this->assertSame( array(), Relations::relation_values( $task, $owner ) );
		$this->assertSame( array(), Relations::relation_values( $trashed, $owns ) );
	}

	/**
	 * Creates a collection (`crtxt_document` with `cortext_fields` meta) and
	 * a set of rows tagged with its mirror trait term.
	 *
	 * @param int $row_count Number of rows to create.
	 *
	 * @return array{0:int,1:int[]} Collection id, row ids.
	 */
	private function create_collection_with_rows( int $row_count ): array {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Collection ' . wp_generate_uuid4(),
			)
		);
		$this->assertGreaterThan( 0, $collection_id );

		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Title',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		$this->assertGreaterThan( 0, $field_id );
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );

		$row_ids = array();
		for ( $i = 0; $i < $row_count; $i++ ) {
			$row_ids[] = $this->create_row_for_collection( $collection_id );
		}

		return array( $collection_id, $row_ids );
	}

	/**
	 * Creates a collection (`crtxt_document` with `cortext_fields` meta) with no
	 * rows, used as the second collection a shared row belongs to.
	 */
	private function create_collection(): int {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Collection ' . wp_generate_uuid4(),
			)
		);
		$this->assertGreaterThan( 0, $collection_id );

		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Title',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		$this->assertGreaterThan( 0, $field_id );
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );

		return $collection_id;
	}

	/**
	 * Adds a collection membership without dropping the row's existing ones.
	 *
	 * @param int $row_id        Row document id.
	 * @param int $collection_id Collection document id.
	 */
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

	/**
	 * Gives a collection a parent property and its reverse, and names the
	 * first one as its hierarchy.
	 *
	 * @param int $collection_id Collection document id.
	 * @return array{0:int,1:int} Parent and sub-items property ids.
	 */
	private function turn_on_sub_items( int $collection_id ): array {
		$parent_field_id   = $this->create_relation_field( $collection_id, 'Parent', $collection_id );
		$children_field_id = $this->create_relation_field( $collection_id, 'Sub-items', $collection_id );
		update_post_meta( $parent_field_id, 'relation_multiple', '0' );
		update_post_meta( $parent_field_id, 'relation_reverse_field_id', (string) $children_field_id );
		update_post_meta( $children_field_id, 'relation_reverse_field_id', (string) $parent_field_id );
		SubItems::turn_on( $collection_id, $parent_field_id );

		return array( $parent_field_id, $children_field_id );
	}

	/**
	 * Writes both sides of a sub-item link the way `Relations` stores them.
	 *
	 * @param int   $child_id  Document that becomes the sub-item.
	 * @param int   $parent_id Its parent.
	 * @param int[] $hierarchy Property ids from `turn_on_sub_items()`.
	 */
	private function put_under( int $child_id, int $parent_id, array $hierarchy ): void {
		add_post_meta( $child_id, "field-{$hierarchy[0]}", (string) $parent_id );
		add_post_meta( $parent_id, "field-{$hierarchy[1]}", (string) $child_id );
	}

	/**
	 * Creates and attaches one side of a relation field pair.
	 *
	 * @param int    $collection_id        Owning collection document id.
	 * @param string $title                Field title.
	 * @param int    $related_collection_id Related collection document id.
	 */
	private function create_relation_field( int $collection_id, string $title, int $related_collection_id ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'meta_input'  => array(
					'type'                  => 'relation',
					'relation_multiple'     => '1',
					'related_collection_id' => (string) $related_collection_id,
				),
			)
		);
		$this->assertGreaterThan( 0, $field_id );
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		return $field_id;
	}

	/**
	 * Reinstalls the production mirror-term deletion hook after test setup clears it.
	 */
	private function register_term_delete_hook(): void {
		( new TraitTaxonomy() )->register_taxonomy();
		add_action(
			'before_delete_post',
			array( new TraitTaxonomy(), 'sync_term_on_delete' ),
			10,
			2
		);
	}

	private function create_row_for_collection( int $collection_id ): int {
		$id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Row ' . wp_generate_uuid4(),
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
