<?php
/**
 * Tests for Cortext\Rest\RestoreRevisionController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\Editor\RevisionMetaFormat;
use Cortext\Editor\RevisionThrottle;
use Cortext\FieldValues\PersonGuests;
use Cortext\FieldValues\PlaceValue;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\Rest\RestoreRevisionController;
use Cortext\Rest\RowsController;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Restore_Revision_Controller extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new Document() )->register_collection_meta();
		( new DocumentIdentity() )->register();
		( new RevisionMetaFormat() )->register();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new RestoreRevisionController() )->register();
		( new RowsController() )->register();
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

		$this->assertArrayHasKey( '/cortext/v1/documents/(?P<id>\d+)/restore-revision', $routes );
	}

	public function test_restores_document_content_and_field_meta(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$collection_id = $this->create_collection();
		$field_id      = (int) get_post_meta( $collection_id, 'cortext_fields', true );
		$row_id        = $this->create_row( $collection_id );
		update_post_meta( $row_id, "field-{$field_id}", 'new value' );

		$revision_id = $this->create_revision(
			$row_id,
			array(
				'post_title'   => 'Old title',
				'post_content' => '<!-- wp:paragraph --><p>Old body</p><!-- /wp:paragraph -->',
			)
		);
		$this->add_revision_meta( $revision_id, "field-{$field_id}", 'old value' );

		$response = $this->restore_revision( $row_id, $revision_id );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'Old title', get_post( $row_id )->post_title );
		$this->assertStringContainsString( 'Old body', get_post( $row_id )->post_content );
		$this->assertSame( 'old value', get_post_meta( $row_id, "field-{$field_id}", true ) );
		$this->assertSame( $revision_id, $response->get_data()['revision'] );
		// A pre-restore snapshot is reported so the restore stays reversible.
		$this->assertArrayHasKey( 'snapshot', $response->get_data() );
		// The restored state is also revisioned so history can keep treating
		// the latest revision as the current visual version.
		$this->assertArrayHasKey( 'restoredSnapshot', $response->get_data() );
	}

	public function test_restore_creates_current_revision_for_restored_state(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$page_id = $this->create_page(
			array(
				'post_title'   => 'Current title',
				'post_content' => '<!-- wp:paragraph --><p>Current body</p><!-- /wp:paragraph -->',
			)
		);

		$revision_id = $this->create_revision(
			$page_id,
			array(
				'post_title'   => 'Old title',
				'post_content' => '<!-- wp:paragraph --><p>Old body</p><!-- /wp:paragraph -->',
			)
		);

		$response = $this->restore_revision( $page_id, $revision_id );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertGreaterThan( 0, (int) $data['snapshot'] );
		$this->assertGreaterThan( 0, (int) $data['restoredSnapshot'] );
		$this->assertSame( 'Current title', get_post( (int) $data['snapshot'] )->post_title );
		$this->assertSame( 'Old title', get_post( (int) $data['restoredSnapshot'] )->post_title );

		$this->assertArrayHasKey(
			(int) $data['restoredSnapshot'],
			wp_get_post_revisions( $page_id )
		);
	}

	public function test_restore_reports_the_saved_current_state_when_nothing_changed_since(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$page_id     = $this->create_page( array( 'post_title' => 'Current title' ) );
		$revision_id = $this->create_revision( $page_id, array( 'post_title' => 'Old title' ) );
		// A save right before the restore leaves a revision of the current
		// state, so the restore has nothing new to save first.
		$saved_id = (int) RevisionThrottle::with_bypass(
			static fn() => wp_save_post_revision( $page_id )
		);
		$this->assertGreaterThan( 0, $saved_id );
		// How WordPress tells there's nothing new to save; WorDBless doesn't
		// compare revisions on its own.
		add_filter( 'wp_save_post_revision_post_has_changed', '__return_false', PHP_INT_MAX );

		$data = $this->restore_revision( $page_id, $revision_id )->get_data();
		remove_filter( 'wp_save_post_revision_post_has_changed', '__return_false', PHP_INT_MAX );

		$this->assertSame( $saved_id, (int) $data['snapshot'] );
		$this->assertSame( 'Current title', get_post( (int) $data['snapshot'] )->post_title );
	}

	public function test_history_learns_which_versions_a_restore_made(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$page_id     = $this->create_page( array( 'post_title' => 'Current title' ) );
		$revision_id = $this->create_revision( $page_id, array( 'post_title' => 'Old title' ) );

		$data = $this->restore_revision( $page_id, $revision_id )->get_data();

		$read     = static function ( int $id ) use ( $page_id ): array {
			$request = new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/$page_id/revisions/$id" );
			$request->set_param( 'context', 'edit' );
			$request->set_param( '_fields', 'id,cortext_restored_from,cortext_before_restore' );
			return rest_get_server()->dispatch( $request )->get_data();
		};
		$restored = $read( (int) $data['restoredSnapshot'] );
		$before   = $read( (int) $data['snapshot'] );
		$original = $read( $revision_id );

		$this->assertSame( $revision_id, $restored['cortext_restored_from'] );
		$this->assertFalse( $restored['cortext_before_restore'] );
		$this->assertTrue( $before['cortext_before_restore'] );
		$this->assertNull( $before['cortext_restored_from'] );
		// The restored version itself is left as it was.
		$this->assertNull( $original['cortext_restored_from'] );
		$this->assertFalse( $original['cortext_before_restore'] );
		// Nothing of it reaches the document.
		$this->assertSame( '', get_post_meta( $page_id, RestoreRevisionController::RESTORED_FROM_META, true ) );
	}

	public function test_a_restore_marks_the_version_saved_before_it_when_it_saves_none_first(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$page_id     = $this->create_page( array( 'post_title' => 'Current title' ) );
		$revision_id = $this->create_revision( $page_id, array( 'post_title' => 'Old title' ) );
		$saved_id    = (int) RevisionThrottle::with_bypass(
			static fn() => wp_save_post_revision( $page_id )
		);
		// Nothing new to save before the restore, then the restored state is
		// new; WorDBless doesn't compare revisions on its own.
		$saves      = 0;
		$has_change = static function () use ( &$saves ): bool {
			return ++$saves > 1;
		};
		add_filter( 'wp_save_post_revision_post_has_changed', $has_change, PHP_INT_MAX );

		$data = $this->restore_revision( $page_id, $revision_id )->get_data();
		remove_filter( 'wp_save_post_revision_post_has_changed', $has_change, PHP_INT_MAX );

		$this->assertSame( $saved_id, (int) $data['snapshot'] );
		$this->assertGreaterThan( 0, (int) $data['restoredSnapshot'] );
		$this->assertSame( 1, (int) get_metadata( 'post', $saved_id, RestoreRevisionController::BEFORE_RESTORE_META, true ) );
	}

	public function test_undoing_a_restore_marks_it_as_restored_from_the_version_before(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$page_id     = $this->create_page( array( 'post_title' => 'Current title' ) );
		$revision_id = $this->create_revision( $page_id, array( 'post_title' => 'Old title' ) );
		$restore     = $this->restore_revision( $page_id, $revision_id )->get_data();

		// Undo restores the version saved just before the restore.
		$undo = $this->restore_revision( $page_id, (int) $restore['snapshot'] )->get_data();

		$this->assertSame( 'Current title', get_post_field( 'post_title', $page_id ) );
		$this->assertSame( (int) $restore['snapshot'], (int) get_metadata( 'post', (int) $undo['restoredSnapshot'], RestoreRevisionController::RESTORED_FROM_META, true ) );
		// The restore it undid keeps its own label.
		$this->assertSame( $revision_id, (int) get_metadata( 'post', (int) $restore['restoredSnapshot'], RestoreRevisionController::RESTORED_FROM_META, true ) );
	}

	public function test_a_restore_that_changes_nothing_marks_no_version(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$page_id     = $this->create_page( array( 'post_title' => 'Current title' ) );
		$revision_id = $this->create_revision( $page_id, array( 'post_title' => 'Current title' ) );
		$latest_id   = (int) RevisionThrottle::with_bypass(
			static fn() => wp_save_post_revision( $page_id )
		);
		// Nothing to save on either side of the restore; WorDBless doesn't
		// compare revisions on its own.
		add_filter( 'wp_save_post_revision_post_has_changed', '__return_false', PHP_INT_MAX );

		$data = $this->restore_revision( $page_id, $revision_id )->get_data();
		remove_filter( 'wp_save_post_revision_post_has_changed', '__return_false', PHP_INT_MAX );

		$this->assertSame( 0, (int) $data['restoredSnapshot'] );
		// The version it would undo to is the one saved before, left unmarked.
		$this->assertSame( $latest_id, (int) $data['snapshot'] );
		$this->assertSame( '', get_metadata( 'post', $latest_id, RestoreRevisionController::BEFORE_RESTORE_META, true ) );
	}

	public function test_restores_icon_and_cover_identity(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$page_id      = $this->create_page();
		$current_icon = '{"type":"wp","name":"star","color":"red"}';
		$old_icon     = '{"type":"wp","name":"home","color":"blue"}';
		update_post_meta( $page_id, DocumentIdentity::META_KEY, $current_icon );
		update_post_meta( $page_id, '_thumbnail_id', '222' );

		$revision_id = $this->create_revision( $page_id );
		$this->add_revision_meta( $revision_id, DocumentIdentity::META_KEY, $old_icon );
		$this->add_revision_meta( $revision_id, '_thumbnail_id', '111' );

		$response = $this->restore_revision( $page_id, $revision_id );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( $old_icon, get_post_meta( $page_id, DocumentIdentity::META_KEY, true ) );
		$this->assertSame( 111, (int) get_post_thumbnail_id( $page_id ) );
		$this->assertSame( 111, (int) ( $data['post']['featured_media'] ?? 0 ) );
		$this->assertSame( 2, $data['metaRestored']['identity'] );
	}

	public function test_restore_clears_icon_and_cover_when_revision_has_none(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$page_id = $this->create_page();
		update_post_meta( $page_id, DocumentIdentity::META_KEY, '{"type":"wp","name":"star"}' );
		update_post_meta( $page_id, '_thumbnail_id', '222' );

		$revision_id = $this->create_revision( $page_id );
		$response    = $this->restore_revision( $page_id, $revision_id );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( '', get_post_meta( $page_id, DocumentIdentity::META_KEY, true ) );
		$this->assertSame( 0, (int) get_post_thumbnail_id( $page_id ) );
	}

	public function test_restore_of_unmarked_revision_leaves_every_meta_value_alone(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$collection_id = $this->create_collection();
		$field_id      = (int) get_post_meta( $collection_id, 'cortext_fields', true );
		$row_id        = $this->create_row( $collection_id );
		$icon          = '{"type":"wp","name":"star"}';
		update_post_meta( $row_id, DocumentIdentity::META_KEY, $icon );
		update_post_meta( $row_id, '_thumbnail_id', '222' );
		update_post_meta( $row_id, Relations::meta_key( $field_id ), 'live value' );

		// Written by a build that did not revision metadata yet, so its silence
		// about the icon, cover and field values means "unknown", not "empty".
		$revision_id = $this->create_legacy_revision(
			$row_id,
			array( 'post_title' => 'Old title' )
		);

		$response = $this->restore_revision( $row_id, $revision_id );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertTrue( $data['contentOnly'] );
		$this->assertSame( 'Old title', get_post( $row_id )->post_title );
		$this->assertSame( $icon, get_post_meta( $row_id, DocumentIdentity::META_KEY, true ) );
		$this->assertSame( 222, (int) get_post_thumbnail_id( $row_id ) );
		$this->assertSame( 'live value', get_post_meta( $row_id, Relations::meta_key( $field_id ), true ) );
		$this->assertSame(
			array(
				'fields'    => 0,
				'relations' => 0,
				'schema'    => 0,
				'identity'  => 0,
				'formulas'  => 0,
			),
			$data['metaRestored']
		);
	}

	public function test_restore_of_marked_revision_is_not_content_only(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$page_id     = $this->create_page();
		$revision_id = $this->create_revision( $page_id );

		$response = $this->restore_revision( $page_id, $revision_id );

		$this->assertSame( 200, $response->get_status() );
		$this->assertFalse( $response->get_data()['contentOnly'] );
	}

	public function test_restore_snapshot_keeps_current_icon_and_cover_reversible(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$page_id      = $this->create_page();
		$current_icon = '{"type":"wp","name":"star","color":"red"}';
		$old_icon     = '{"type":"wp","name":"home","color":"blue"}';
		update_post_meta( $page_id, DocumentIdentity::META_KEY, $current_icon );
		update_post_meta( $page_id, '_thumbnail_id', '222' );

		$revision_id = $this->create_revision( $page_id );
		$this->add_revision_meta( $revision_id, DocumentIdentity::META_KEY, $old_icon );
		$this->add_revision_meta( $revision_id, '_thumbnail_id', '111' );

		$response    = $this->restore_revision( $page_id, $revision_id );
		$snapshot_id = (int) ( $response->get_data()['snapshot'] ?? 0 );

		$this->assertGreaterThan( 0, $snapshot_id );
		$this->assertSame( $current_icon, get_post_meta( $snapshot_id, DocumentIdentity::META_KEY, true ) );
		$this->assertSame( 222, (int) get_post_meta( $snapshot_id, '_thumbnail_id', true ) );
	}

	public function test_requires_edit_permission(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$page_id     = $this->create_page();
		$revision_id = $this->create_revision( $page_id );

		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$response = $this->restore_revision( $page_id, $revision_id );

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_settling_saves_the_document_as_its_latest_revision_for_editors_only(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$page_id = $this->create_page( array( 'post_content' => 'Settled body' ) );
		$settle  = static fn() => rest_do_request(
			new WP_REST_Request( 'POST', '/cortext/v1/documents/' . $page_id . '/settle-revisions' )
		);

		$response = $settle();

		$this->assertSame( 200, $response->get_status() );
		$this->assertTrue( $response->get_data()['saved'] );
		$revisions = array_values( wp_get_post_revisions( $page_id ) );
		$this->assertCount( 1, $revisions );
		$this->assertSame( 'Settled body', $revisions[0]->post_content );

		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$this->assertSame( 403, $settle()->get_status() );
	}

	public function test_rejects_restore_when_another_user_holds_post_lock(): void {
		require_once ABSPATH . 'wp-admin/includes/post.php';

		$owner_id = $this->create_user( 'administrator' );
		wp_set_current_user( $owner_id );
		$page_id = $this->create_page( array( 'post_title' => 'Current title' ) );
		wp_set_post_lock( $page_id );

		$revision_id = $this->create_revision(
			$page_id,
			array( 'post_title' => 'Old title' )
		);

		wp_set_current_user( $this->create_user( 'administrator' ) );
		$response = $this->restore_revision( $page_id, $revision_id );

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame(
			'cortext_revision_restore_locked_document',
			$response->get_data()['code']
		);
		$this->assertSame( 'Current title', get_post( $page_id )->post_title );
	}

	public function test_invalid_relation_revision_is_rejected_before_any_restore_writes(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$source_collection_id = $this->create_collection();
		$target_collection_id = $this->create_collection();
		$relation_id          = $this->create_field(
			'Relation',
			'relation',
			array(
				'related_collection_id'     => (string) $target_collection_id,
				'relation_reverse_field_id' => '999999',
			)
		);
		add_post_meta( $source_collection_id, 'cortext_fields', (string) $relation_id );

		$row_id    = $this->create_row( $source_collection_id );
		$target_id = $this->create_row( $target_collection_id );
		update_post_meta( $row_id, Relations::meta_key( $relation_id ), (string) $target_id );
		$current_icon = '{"type":"wp","name":"star"}';
		$old_icon     = '{"type":"wp","name":"home"}';
		update_post_meta( $row_id, DocumentIdentity::META_KEY, $current_icon );

		$revision_id = $this->create_revision(
			$row_id,
			array( 'post_title' => 'Old title' )
		);
		$this->add_revision_meta( $revision_id, Relations::meta_key( $relation_id ), (string) $target_id );
		$this->add_revision_meta( $revision_id, DocumentIdentity::META_KEY, $old_icon );
		$revision_count = count( wp_get_post_revisions( $row_id ) );

		$response = $this->restore_revision( $row_id, $revision_id );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_relation_reverse_missing', $response->get_data()['code'] );
		$this->assertSame( 'Page', get_post( $row_id )->post_title );
		$this->assertSame( $current_icon, get_post_meta( $row_id, DocumentIdentity::META_KEY, true ) );
		$this->assertSame(
			array( (string) $target_id ),
			get_post_meta( $row_id, Relations::meta_key( $relation_id ), false )
		);
		$this->assertCount( $revision_count, wp_get_post_revisions( $row_id ) );
	}

	public function test_restoring_both_halves_of_a_hierarchy_cannot_close_a_loop(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$collection_id = $this->create_collection();
		$parent_field  = $this->create_field(
			'Parent',
			'relation',
			array(
				'related_collection_id' => (string) $collection_id,
				'relation_multiple'     => '0',
			)
		);
		$sub_items     = $this->create_field(
			'Sub-items',
			'relation',
			array(
				'related_collection_id'     => (string) $collection_id,
				'relation_reverse_field_id' => (string) $parent_field,
			)
		);
		update_post_meta( $parent_field, 'relation_reverse_field_id', (string) $sub_items );
		add_post_meta( $collection_id, 'cortext_fields', (string) $parent_field );
		add_post_meta( $collection_id, 'cortext_fields', (string) $sub_items );
		SubItems::turn_on( $collection_id, $parent_field );

		$row    = $this->create_row( $collection_id );
		$parent = $this->create_row( $collection_id );
		$child  = $this->create_row( $collection_id );

		// The revision has the row between the two. Since then the row left
		// both, and its old parent went under its old sub-item.
		$revision_id = $this->create_revision( $row );
		$this->add_revision_meta( $revision_id, Relations::meta_key( $parent_field ), (string) $parent );
		$this->add_revision_meta( $revision_id, Relations::meta_key( $sub_items ), (string) $child );
		add_post_meta( $parent, Relations::meta_key( $parent_field ), (string) $child );
		add_post_meta( $child, Relations::meta_key( $sub_items ), (string) $parent );

		$response = $this->restore_revision( $row, $revision_id );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_sub_item_cycle', $response->get_data()['code'] );
		$this->assertSame( array(), Relations::relation_values( $row, $parent_field ) );
	}

	public function test_restore_drops_relation_targets_that_were_deleted(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		[ $row_id, $relation_id, $target_collection_id ] = $this->create_relation_fixture();
		$kept_id     = $this->create_row( $target_collection_id );
		$deleted_id  = $this->create_row( $target_collection_id );
		$revision_id = $this->create_revision(
			$row_id,
			array( 'post_title' => 'Old title' )
		);
		$this->add_revision_meta( $revision_id, Relations::meta_key( $relation_id ), (string) $kept_id );
		$this->add_revision_meta( $revision_id, Relations::meta_key( $relation_id ), (string) $deleted_id );
		wp_delete_post( $deleted_id, true );

		$response = $this->restore_revision( $row_id, $revision_id );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'Old title', get_post( $row_id )->post_title );
		$this->assertSame(
			array( (string) $kept_id ),
			get_post_meta( $row_id, Relations::meta_key( $relation_id ), false )
		);
	}

	public function test_restore_keeps_a_trashed_relation_target_the_row_still_links(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		[ $row_id, $relation_id, $target_collection_id ] = $this->create_relation_fixture();
		$target_id                                       = $this->create_row( $target_collection_id );
		update_post_meta( $row_id, Relations::meta_key( $relation_id ), (string) $target_id );
		$revision_id = $this->create_revision(
			$row_id,
			array( 'post_title' => 'Old title' )
		);
		$this->add_revision_meta( $revision_id, Relations::meta_key( $relation_id ), (string) $target_id );
		wp_trash_post( $target_id );

		$response = $this->restore_revision( $row_id, $revision_id );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'Old title', get_post( $row_id )->post_title );
		$this->assertSame(
			array( (string) $target_id ),
			get_post_meta( $row_id, Relations::meta_key( $relation_id ), false )
		);
	}

	public function test_restore_does_not_relink_a_trashed_relation_target(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		[ $row_id, $relation_id, $target_collection_id ] = $this->create_relation_fixture();
		$target_id                                       = $this->create_row( $target_collection_id );
		$revision_id                                     = $this->create_revision(
			$row_id,
			array( 'post_title' => 'Old title' )
		);
		$this->add_revision_meta( $revision_id, Relations::meta_key( $relation_id ), (string) $target_id );
		wp_trash_post( $target_id );

		$response = $this->restore_revision( $row_id, $revision_id );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'Old title', get_post( $row_id )->post_title );
		$this->assertSame(
			array(),
			get_post_meta( $row_id, Relations::meta_key( $relation_id ), false )
		);
	}

	public function test_restore_leaves_links_into_a_collection_the_user_cannot_read_alone(): void {
		$admin_id  = $this->create_user( 'administrator' );
		$author_id = $this->create_user( 'author' );
		wp_set_current_user( $author_id );

		[ $row_id, $relation_id, $target_collection_id ] = $this->create_relation_fixture();
		$older_id                                        = $this->create_row( $target_collection_id );
		$newer_id                                        = $this->create_row( $target_collection_id );
		$key = Relations::meta_key( $relation_id );
		// The old version linked one row; the row links another now.
		$old_version = $this->create_revision( $row_id, array( 'post_title' => 'Old title' ) );
		$this->add_revision_meta( $old_version, $key, (string) $older_id );
		update_post_meta( $row_id, $key, (string) $newer_id );
		// The collection on the other side now belongs to someone else, and
		// it's private.
		wp_update_post(
			array(
				'ID'          => $target_collection_id,
				'post_author' => $admin_id,
			)
		);

		$restored = $this->restore_revision( $row_id, $old_version );
		$this->assertSame( 200, $restored->get_status(), wp_json_encode( $restored->get_data() ) );
		$this->assertSame( 'Old title', get_post( $row_id )->post_title );
		$this->assertSame( array( (string) $newer_id ), get_post_meta( $row_id, $key, false ) );

		// Undo restores the version the restore saved first.
		$versions = wp_get_post_revisions(
			$row_id,
			array(
				'orderby' => 'ID',
				'order'   => 'DESC',
			)
		);
		$undo     = $this->restore_revision( $row_id, (int) array_values( array_filter( $versions, static fn( $version ) => 'Old title' !== $version->post_title ) )[0]->ID );
		$this->assertSame( 200, $undo->get_status(), wp_json_encode( $undo->get_data() ) );
		$this->assertSame( array( (string) $newer_id ), get_post_meta( $row_id, $key, false ) );
	}

	public function test_restore_leaves_properties_the_user_cannot_edit_alone(): void {
		$admin_id = $this->create_user( 'administrator' );
		wp_set_current_user( $admin_id );
		$collection_id = $this->create_collection();
		$field_id      = (int) get_post_meta( $collection_id, 'cortext_fields', true );

		// The Author's own row, in the admin's collection.
		wp_set_current_user( $this->create_user( 'author' ) );
		$row_id      = $this->create_row( $collection_id );
		$revision_id = $this->create_revision( $row_id, array( 'post_title' => 'Old title' ) );
		$this->add_revision_meta( $revision_id, "field-{$field_id}", 'Old value' );
		update_post_meta( $row_id, "field-{$field_id}", 'Set by the admin' );

		$response = $this->restore_revision( $row_id, $revision_id );

		$this->assertSame( 200, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$this->assertSame( 'Old title', get_post( $row_id )->post_title );
		$this->assertSame( 'Set by the admin', get_post_meta( $row_id, "field-{$field_id}", true ) );
	}

	public function test_restore_filters_deleted_fields_from_historical_collection_schema(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$collection_id = $this->create_collection();
		$existing_id   = (int) get_post_meta( $collection_id, 'cortext_fields', true );
		$deleted_id    = $this->create_field( 'Deleted field' );
		$revision_id   = $this->create_revision( $collection_id );
		$this->add_revision_meta( $revision_id, 'cortext_fields', (string) $existing_id );
		$this->add_revision_meta( $revision_id, 'cortext_fields', (string) $deleted_id );
		$this->add_revision_meta(
			$revision_id,
			'cortext_detail_layout',
			array(
				'fields' => array(
					array(
						'field'   => "field-{$existing_id}",
						'visible' => true,
					),
					array(
						'field'   => "field-{$deleted_id}",
						'visible' => true,
					),
				),
			)
		);
		wp_delete_post( $deleted_id, true );

		$response = $this->restore_revision( $collection_id, $revision_id );
		$layout   = get_post_meta( $collection_id, 'cortext_detail_layout', true );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame(
			array( (string) $existing_id ),
			get_post_meta( $collection_id, 'cortext_fields', false )
		);
		$this->assertSame( "field-{$existing_id}", $layout['fields'][0]['field'] );
		$this->assertCount( 1, $layout['fields'] );
	}

	public function test_restore_keeps_collection_schema_when_revision_carries_none(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$collection_id = $this->create_collection();
		$field_id      = (int) get_post_meta( $collection_id, 'cortext_fields', true );
		$revision_id   = $this->create_revision(
			$collection_id,
			array( 'post_title' => 'Old title' )
		);

		$response = $this->restore_revision( $collection_id, $revision_id );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'Old title', get_post( $collection_id )->post_title );
		// Revisions older than the revisioned-meta registration hold no schema.
		// Restoring one must not blank the collection's live field list.
		$this->assertSame(
			array( (string) $field_id ),
			get_post_meta( $collection_id, 'cortext_fields', false )
		);
		$this->assertSame( 0, $response->get_data()['metaRestored']['schema'] );
	}

	public function test_restore_validates_historical_layout_against_live_schema(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$collection_id = $this->create_collection();
		$existing_id   = (int) get_post_meta( $collection_id, 'cortext_fields', true );
		$foreign_id    = $this->create_field( 'Field from another collection' );
		$revision_id   = $this->create_revision( $collection_id );
		$this->add_revision_meta(
			$revision_id,
			'cortext_detail_layout',
			array(
				'fields' => array(
					array(
						'field'   => "field-{$existing_id}",
						'visible' => true,
					),
					array(
						'field'   => "field-{$foreign_id}",
						'visible' => true,
					),
				),
			)
		);

		$response = $this->restore_revision( $collection_id, $revision_id );
		$layout   = get_post_meta( $collection_id, 'cortext_detail_layout', true );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( "field-{$existing_id}", $layout['fields'][0]['field'] );
		$this->assertCount( 1, $layout['fields'] );
	}

	public function test_restore_recomputes_formula_instead_of_replaying_stored_output(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$collection_id = $this->create_collection();
		$number_id     = $this->create_field( 'Amount', 'number' );
		$formula_id    = $this->create_field(
			'Doubled',
			'formula',
			array( 'expression' => 'prop("Amount") * 2' )
		);
		add_post_meta( $collection_id, 'cortext_fields', (string) $number_id );
		add_post_meta( $collection_id, 'cortext_fields', (string) $formula_id );

		$row_id = $this->create_row( $collection_id );
		update_post_meta( $row_id, Relations::meta_key( $number_id ), '10' );
		update_post_meta( $row_id, Relations::meta_key( $formula_id ), '20' );

		$revision_id = $this->create_revision( $row_id );
		$this->add_revision_meta( $revision_id, Relations::meta_key( $number_id ), '4' );
		// Stale materialised output: it does not match the restored input.
		$this->add_revision_meta( $revision_id, Relations::meta_key( $formula_id ), '999' );

		$response = $this->restore_revision( $row_id, $revision_id );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( '4', get_post_meta( $row_id, Relations::meta_key( $number_id ), true ) );
		$this->assertNotSame(
			'999',
			get_post_meta( $row_id, Relations::meta_key( $formula_id ), true ),
			'A revision must never replay a formula value verbatim.'
		);
		// Name + Amount are authored; the formula is derived and excluded.
		$this->assertSame( 2, $response->get_data()['metaRestored']['fields'] );
	}

	public function test_restore_keeps_the_row_id_a_revision_predates(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$collection_id = $this->create_collection();
		$name_id       = $this->create_field( 'Name' );
		add_post_meta( $collection_id, 'cortext_fields', (string) $name_id );
		$row_id = $this->create_row( $collection_id );
		update_post_meta( $row_id, Relations::meta_key( $name_id ), 'Current' );

		$revision_id = $this->create_revision( $row_id );
		$this->add_revision_meta( $revision_id, Relations::meta_key( $name_id ), 'Old' );

		// The ID property arrives after the revision was taken.
		$id_field_id = $this->create_field( 'ID', 'unique_id' );
		add_post_meta( $collection_id, 'cortext_fields', (string) $id_field_id );
		update_post_meta( $row_id, Relations::meta_key( $id_field_id ), 7 );

		$response = $this->restore_revision( $row_id, $revision_id );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'Old', get_post_meta( $row_id, Relations::meta_key( $name_id ), true ) );
		$this->assertSame( '7', (string) get_post_meta( $row_id, Relations::meta_key( $id_field_id ), true ) );
	}

	/**
	 * A place keeps the coordinates found for its text.
	 *
	 * @dataProvider place_coords_provider
	 *
	 * @param string      $revision_text   Place text on the revision.
	 * @param string|null $revision_coords Coordinates on the revision, or null when it has none.
	 * @param string      $expected        Coordinates on the row after the restore.
	 */
	public function test_restore_keeps_place_coordinates_with_their_text( string $revision_text, ?string $revision_coords, string $expected ): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$collection_id = $this->create_collection();
		$place_id      = $this->create_field( 'Where', PlaceValue::TYPE );
		add_post_meta( $collection_id, 'cortext_fields', (string) $place_id );
		$row_id = $this->create_row( $collection_id );
		update_post_meta( $row_id, Relations::meta_key( $place_id ), 'Tokyo' );
		update_post_meta( $row_id, PlaceValue::coords_key( $place_id ), '35.68,139.69' );

		$revision_id = $this->create_revision( $row_id );
		$this->add_revision_meta( $revision_id, Relations::meta_key( $place_id ), $revision_text );
		if ( null !== $revision_coords ) {
			$this->add_revision_meta( $revision_id, PlaceValue::coords_key( $place_id ), $revision_coords );
		}

		$response = $this->restore_revision( $row_id, $revision_id );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( $revision_text, get_post_meta( $row_id, Relations::meta_key( $place_id ), true ) );
		$this->assertSame( $expected, get_post_meta( $row_id, PlaceValue::coords_key( $place_id ), true ) );
	}

	/**
	 * A property that stopped being a place keeps the details of a text that
	 * the restored version doesn't change.
	 *
	 * @testWith ["Tokyo", "35.68,139.69"]
	 *           ["Lisbon", ""]
	 *
	 * @param string $revision_text Text on the revision.
	 * @param string $expected      Coordinates on the row after the restore.
	 */
	public function test_restore_keeps_kept_place_details_while_the_text_is_the_same( string $revision_text, string $expected ): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		( new PlaceValue() )->register();

		$collection_id = $this->create_collection();
		$field_id      = $this->create_field( 'Where', 'text' );
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		$row_id = $this->create_row( $collection_id );
		update_post_meta( $row_id, Relations::meta_key( $field_id ), 'Tokyo' );
		update_post_meta( $row_id, PlaceValue::coords_key( $field_id ), '35.68,139.69' );
		update_post_meta( $field_id, PlaceValue::KEPT_META, '1' );
		$revision_id = $this->create_revision( $row_id );
		$this->add_revision_meta( $revision_id, Relations::meta_key( $field_id ), $revision_text );

		$this->assertSame( 200, $this->restore_revision( $row_id, $revision_id )->get_status() );

		$this->assertSame( $revision_text, get_post_meta( $row_id, Relations::meta_key( $field_id ), true ) );
		$this->assertSame( $expected, get_post_meta( $row_id, PlaceValue::coords_key( $field_id ), true ) );
	}

	public function test_revisions_store_place_coordinates(): void {
		$place_id = $this->create_field( 'Where', PlaceValue::TYPE );

		( new Document() )->register_field_meta();

		$keys = wp_post_revision_meta_keys( Document::POST_TYPE );
		$this->assertContains( Relations::meta_key( $place_id ), $keys );
		$this->assertContains( PlaceValue::coords_key( $place_id ), $keys );
	}

	public static function place_coords_provider(): array {
		return array(
			'revision carries coordinates'    => array( 'Lisbon', '38.72,-9.14', '38.72,-9.14' ),
			'older revision, different place' => array( 'Lisbon', null, '' ),
			'older revision, same place'      => array( 'Tokyo', null, '35.68,139.69' ),
		);
	}

	public function test_restore_uses_cached_meta_when_snapshot_prunes_selected_revision(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$page_id  = $this->create_page( array( 'post_title' => 'Current title' ) );
		$old_icon = '{"type":"wp","name":"home"}';
		update_post_meta( $page_id, DocumentIdentity::META_KEY, '{"type":"wp","name":"star"}' );
		$revision_id = $this->create_revision(
			$page_id,
			array( 'post_title' => 'Old title' )
		);
		$this->add_revision_meta( $revision_id, DocumentIdentity::META_KEY, $old_icon );

		$prune_selected = static function () use ( $revision_id ): void {
			if ( get_post( $revision_id ) instanceof \WP_Post ) {
				wp_delete_post_revision( $revision_id );
			}
		};
		add_action( '_wp_put_post_revision', $prune_selected );
		try {
			$response = $this->restore_revision( $page_id, $revision_id );
		} finally {
			remove_action( '_wp_put_post_revision', $prune_selected );
		}

		$this->assertSame( 200, $response->get_status() );
		$this->assertNull( get_post( $revision_id ) );
		$this->assertSame( 'Old title', get_post( $page_id )->post_title );
		$this->assertSame( $old_icon, get_post_meta( $page_id, DocumentIdentity::META_KEY, true ) );
	}

	public function test_restores_fields_from_every_trait_on_multi_trait_row(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$first_collection_id  = $this->create_collection();
		$second_collection_id = $this->create_collection();
		$first_field_id       = (int) get_post_meta( $first_collection_id, 'cortext_fields', true );
		$second_field_id      = (int) get_post_meta( $second_collection_id, 'cortext_fields', true );
		$row_id               = $this->create_row( $first_collection_id );
		$second_term_id       = TraitTaxonomy::term_id_for_trait( $second_collection_id );
		wp_set_object_terms( $row_id, array( $second_term_id ), TraitTaxonomy::TAXONOMY, true );

		update_post_meta( $row_id, Relations::meta_key( $first_field_id ), 'new first' );
		update_post_meta( $row_id, Relations::meta_key( $second_field_id ), 'new second' );
		$revision_id = $this->create_revision( $row_id );
		$this->add_revision_meta( $revision_id, Relations::meta_key( $first_field_id ), 'old first' );
		$this->add_revision_meta( $revision_id, Relations::meta_key( $second_field_id ), 'old second' );

		$response = $this->restore_revision( $row_id, $revision_id );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'old first', get_post_meta( $row_id, Relations::meta_key( $first_field_id ), true ) );
		$this->assertSame( 'old second', get_post_meta( $row_id, Relations::meta_key( $second_field_id ), true ) );
		$this->assertSame( 2, $response->get_data()['metaRestored']['fields'] );
	}

	/**
	 * Restore skips the core REST guard, so it checks read-only states itself.
	 *
	 * @dataProvider read_only_document_provider
	 *
	 * @param string $state Post status to set, or "frozen" to lock it.
	 * @param string $code  Expected error code.
	 */
	public function test_rejects_restore_for_read_only_document( string $state, string $code ): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$page_id     = $this->create_page();
		$revision_id = $this->create_revision(
			$page_id,
			array( 'post_title' => 'Old title' )
		);

		if ( 'frozen' === $state ) {
			DocumentFreeze::freeze( $page_id );
		} else {
			wp_update_post(
				array(
					'ID'          => $page_id,
					'post_status' => $state,
				)
			);
		}

		$response = $this->restore_revision( $page_id, $revision_id );

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( $code, $response->get_data()['code'] );
		$this->assertNotSame( 'Old title', get_post( $page_id )->post_title );
	}

	public static function read_only_document_provider(): array {
		return array(
			'trashed'  => array( Documents::STATUS_TRASH, 'cortext_document_in_trash' ),
			'archived' => array( Documents::STATUS_ARCHIVED, 'cortext_document_archived' ),
			'frozen'   => array( 'frozen', 'cortext_document_frozen' ),
		);
	}

	public function test_revision_responses_carry_the_relations_they_store(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		list( $row_id, $relation_id, $target_collection_id ) = $this->create_relation_fixture();
		$old_target = $this->create_row( $target_collection_id );
		wp_update_post(
			array(
				'ID'         => $old_target,
				'post_title' => 'Old target',
			)
		);
		update_post_meta( $row_id, Relations::meta_key( $relation_id ), $this->create_row( $target_collection_id ) );

		$revision_id = $this->create_revision( $row_id );
		$this->add_revision_meta( $revision_id, Relations::meta_key( $relation_id ), (string) $old_target );

		$request = new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/$row_id/revisions/$revision_id" );
		$request->set_param( 'context', 'edit' );
		// The editor asks for a few fields only, `parent` not among them.
		$request->set_param( '_fields', 'id,meta,cortext_hydrated_meta' );
		$response = rest_get_server()->dispatch( $request );

		$this->assertSame( 200, $response->get_status() );
		$relation = $response->get_data()['cortext_hydrated_meta'][ Relations::meta_key( $relation_id ) ];
		$this->assertSame( array( $old_target ), array_column( $relation, 'id' ) );
		$this->assertSame( 'Old target', $relation[0]['title']['raw'] );
	}

	public function test_people_and_guests_come_back_with_their_revision(): void {
		$admin = $this->create_user( 'administrator' );
		wp_set_current_user( $admin );
		$collection_id = $this->create_collection();
		$person_id     = $this->create_field( 'Owner', 'person' );
		add_post_meta( $collection_id, 'cortext_fields', (string) $person_id );
		$row_id = $this->create_row( $collection_id );
		$key    = Relations::meta_key( $person_id );
		$guests = PersonGuests::key( $person_id );
		update_post_meta( $row_id, $key, (string) $this->create_user( 'editor' ) );
		update_post_meta( $row_id, $guests, PersonGuests::normalize( array( array( 'name' => 'New guest' ) ) ) );

		$revision_id = $this->create_revision( $row_id );
		$this->add_revision_meta( $revision_id, $key, (string) $admin );
		$this->add_revision_meta( $revision_id, $guests, PersonGuests::normalize( array( array( 'name' => 'Old guest' ) ) ) );

		$request = new WP_REST_Request( 'GET', "/wp/v2/crtxt_documents/$row_id/revisions/$revision_id" );
		$request->set_param( 'context', 'edit' );
		$request->set_param( '_fields', 'id,meta,cortext_hydrated_meta' );
		$people = rest_get_server()->dispatch( $request )->get_data()['cortext_hydrated_meta'][ $key ];
		$this->assertSame( array( $admin, 0 ), array_column( $people, 'id' ) );
		$this->assertSame( 'Old guest', $people[1]['name'] );

		$response = $this->restore_revision( $row_id, $revision_id );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( (string) $admin, (string) get_post_meta( $row_id, $key, true ) );
		$this->assertSame( array( array( 'name' => 'Old guest' ) ), PersonGuests::read( $row_id, $person_id ) );
	}

	public function test_rejects_revision_from_another_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$first_id    = $this->create_page();
		$second_id   = $this->create_page();
		$revision_id = $this->create_revision( $second_id );

		$response = $this->restore_revision( $first_id, $revision_id );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_revision_not_for_document', $response->get_data()['code'] );
	}

	private function restore_revision( int $post_id, int $revision_id ) {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/documents/' . $post_id . '/restore-revision' );
		$request->set_param( 'revision_id', $revision_id );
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

	/**
	 * Creates a document test page.
	 *
	 * @param array<string,mixed> $args Post overrides.
	 */
	private function create_page( array $args = array() ): int {
		$id = (int) wp_insert_post(
			array_merge(
				array(
					'post_type'    => Document::POST_TYPE,
					'post_status'  => 'private',
					'post_title'   => 'Page',
					'post_content' => '<!-- wp:paragraph --><p>Current</p><!-- /wp:paragraph -->',
				),
				$args
			)
		);
		$this->assertGreaterThan( 0, $id );
		return $id;
	}

	private function create_collection(): int {
		$id = $this->create_page();

		$field_id = $this->create_field( 'Name' );
		add_post_meta( $id, 'cortext_fields', (string) $field_id );

		return $id;
	}

	/**
	 * Creates a field post.
	 *
	 * @param string               $title Field title.
	 * @param string               $type  Field type.
	 * @param array<string,string> $meta Extra field metadata.
	 */
	private function create_field( string $title, string $type = 'text', array $meta = array() ): int {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'meta_input'  => array_merge( array( 'type' => $type ), $meta ),
			)
		);
		$this->assertGreaterThan( 0, $field_id );
		return $field_id;
	}

	/**
	 * Creates a two-way relation between two collections and a row on the source side.
	 *
	 * @return array{0:int,1:int,2:int} Source row ID, relation field ID, target collection ID.
	 */
	private function create_relation_fixture(): array {
		$source_collection_id = $this->create_collection();
		$target_collection_id = $this->create_collection();
		$relation_id          = $this->create_field(
			'Relation',
			'relation',
			array( 'related_collection_id' => (string) $target_collection_id )
		);
		$reverse_id           = $this->create_field(
			'Reverse',
			'relation',
			array(
				'related_collection_id'     => (string) $source_collection_id,
				'relation_reverse_field_id' => (string) $relation_id,
			)
		);
		update_post_meta( $relation_id, 'relation_reverse_field_id', (string) $reverse_id );
		add_post_meta( $source_collection_id, 'cortext_fields', (string) $relation_id );
		add_post_meta( $target_collection_id, 'cortext_fields', (string) $reverse_id );

		return array( $this->create_row( $source_collection_id ), $relation_id, $target_collection_id );
	}

	private function create_row( int $collection_id ): int {
		$id = $this->create_page();

		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		$this->assertGreaterThan( 0, $term_id );
		wp_set_object_terms( $id, array( $term_id ), TraitTaxonomy::TAXONOMY, false );

		return $id;
	}

	/**
	 * Adds metadata to a revision post.
	 *
	 * @param int    $revision_id Revision ID.
	 * @param string $key         Meta key.
	 * @param mixed  $value       Meta value.
	 */
	private function add_revision_meta( int $revision_id, string $key, $value ): void {
		add_metadata( 'post', $revision_id, $key, $value );
	}

	/**
	 * Creates a revision post for a document, stamped as carrying metadata the
	 * way `wp_save_post_revision()` would.
	 *
	 * @param int                  $parent_id Document ID.
	 * @param array<string,string> $args Revision post overrides.
	 */
	private function create_revision( int $parent_id, array $args = array() ): int {
		$id = $this->create_legacy_revision( $parent_id, $args );
		update_metadata( 'post', $id, RevisionMetaFormat::META_KEY, RevisionMetaFormat::VERSION );
		return $id;
	}

	/**
	 * Creates a revision from before Cortext revisioned metadata: no marker, and
	 * therefore no knowledge of the icon, cover, schema or field values.
	 *
	 * @param int                  $parent_id Document ID.
	 * @param array<string,string> $args Revision post overrides.
	 */
	private function create_legacy_revision( int $parent_id, array $args = array() ): int {
		$id = (int) wp_insert_post(
			array_merge(
				array(
					'post_type'    => 'revision',
					'post_status'  => 'inherit',
					'post_parent'  => $parent_id,
					'post_title'   => 'Revision title',
					'post_content' => '<!-- wp:paragraph --><p>Revision</p><!-- /wp:paragraph -->',
				),
				$args
			)
		);
		$this->assertGreaterThan( 0, $id );
		return $id;
	}
}
