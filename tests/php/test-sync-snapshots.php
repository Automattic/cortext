<?php
/**
 * Tests for snapshot-backed Cortext sync.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

// phpcs:disable Generic.Files.OneObjectStructurePerFile.MultipleFound -- The storage spy belongs with the sync integration tests that use it.

use Cortext\Formula\Compiler as FormulaCompiler;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\Field;
use Cortext\Rest\SyncController;
use Cortext\Sync\ChangeMarker;
use Cortext\Sync\Codec;
use Cortext\Sync\Identity;
use Cortext\Sync\Instance;
use Cortext\Sync\Markup;
use Cortext\Sync\SnapshotStore;
use Cortext\Sync\Tombstones;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class SyncStorageSpy {

	/**
	 * Captured collaboration updates.
	 *
	 * @var array<int,array{room:string,update:array<string,mixed>}>
	 */
	public static array $updates = array();

	/**
	 * Whether storing an update should fail.
	 *
	 * @var bool
	 */
	public static bool $fail_updates = false;

	/**
	 * Callback invoked immediately before an update is stored.
	 *
	 * @var null|callable
	 */
	public static $before_update = null;

	/**
	 * Records a collaboration update.
	 *
	 * @param string              $room   Gutenberg sync room.
	 * @param array<string,mixed> $update Stored sync update.
	 */
	public function add_update( string $room, array $update ): bool {
		if ( is_callable( self::$before_update ) ) {
			( self::$before_update )();
		}
		self::$updates[] = array(
			'room'   => $room,
			'update' => $update,
		);
		return ! self::$fail_updates;
	}
}

if ( ! class_exists( '\\WP_Sync_Post_Meta_Storage' ) ) {
	class_alias( SyncStorageSpy::class, '\\WP_Sync_Post_Meta_Storage' );
}

final class Test_Sync_Snapshots extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private Identity $identity;

	public function set_up(): void {
		parent::set_up();
		SyncStorageSpy::$updates       = array();
		SyncStorageSpy::$fail_updates  = false;
		SyncStorageSpy::$before_update = null;

		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new SnapshotStore() )->register_post_type();

		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );

		// WorDBless stores the still-slashed post row that core unslashes just
		// before a real database write. Unslash it first so stored content
		// matches what a site would hold.
		add_filter(
			'wp_insert_post_data',
			static function ( array $data ): array {
				foreach ( array( 'post_content', 'post_title', 'post_excerpt' ) as $key ) {
					if ( isset( $data[ $key ] ) && is_string( $data[ $key ] ) ) {
						$data[ $key ] = wp_unslash( $data[ $key ] );
					}
				}
				return $data;
			},
			9
		);

		$this->identity = new Identity();
		$this->identity->register();
		$this->identity->register_meta();

		( new Tombstones() )->register();
		TraitTaxonomy::reset_wordbless_order();

		$this->install_in_memory_posts_query();
		$this->install_in_memory_term_store();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new SyncController() )->register_routes();
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_term_store();
		$this->uninstall_in_memory_posts_query();
		remove_all_actions( 'added_post_meta' );
		remove_all_actions( 'updated_post_meta' );
		remove_all_actions( 'deleted_post_meta' );
		remove_all_actions( 'before_delete_post' );
		remove_all_actions( 'wp_trash_post' );
		remove_all_actions( 'untrashed_post' );
		remove_all_actions( 'clean_post_cache' );
		remove_all_filters( 'cortext_sync_crdt_available' );
		delete_option( Tombstones::OPTION_KEY );
		TraitTaxonomy::reset_wordbless_order();
		remove_action( 'init', array( $this->identity, 'register_meta' ), 20 );
		remove_action( 'wp_insert_post', array( $this->identity, 'stamp_post_uuid' ), 10 );
		remove_action( 'add_attachment', array( $this->identity, 'stamp_new_post' ) );
		remove_action( 'edit_attachment', array( $this->identity, 'ensure_post_uuid' ) );
		remove_filter( 'add_post_metadata', array( $this->identity, 'refuse_second_uuid' ), 10 );
		remove_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $this->identity, 'strip_uuid_from_rest_request' ), 10 );
		remove_filter( 'rest_pre_insert_' . Field::POST_TYPE, array( $this->identity, 'strip_uuid_from_rest_request' ), 10 );
		wp_set_current_user( 0 );
		// The next test builds a server with every route again.
		$GLOBALS['wp_rest_server'] = null;

		parent::tear_down();
	}

	public function test_sync_routes_require_site_wide_capability(): void {
		$response = rest_get_server()->dispatch( new WP_REST_Request( 'GET', '/cortext/v1/sync/manifest' ) );
		$this->assertNotSame( 200, $response->get_status() );

		wp_set_current_user( $this->create_user( 'contributor' ) );
		$crdt_request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$crdt_request->set_body_params(
			array(
				'uuid'                  => wp_generate_uuid4(),
				'doc'                   => '{}',
				'content'               => '',
				'expected_doc_hash'     => str_repeat( '0', 64 ),
				'expected_content_hash' => str_repeat( '0', 64 ),
			)
		);
		$ack_request = new WP_REST_Request( 'POST', '/cortext/v1/sync/revisions/ack' );
		$ack_request->set_body_params(
			array(
				'revisions' => array(
					$this->revision_ack_entry(
						wp_generate_uuid4(),
						'document',
						str_repeat( '0', 64 ),
						str_repeat( '1', 64 )
					),
				),
			)
		);
		$status_request = new WP_REST_Request( 'POST', '/cortext/v1/sync/media/status' );
		$status_request->set_body_params( array( 'media' => array() ) );
		$seed_request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt/seed' );
		$seed_request->set_body_params(
			array(
				'uuid'                  => wp_generate_uuid4(),
				'doc'                   => '{"document":"AQ==","updateId":0}',
				'expected_doc_hash'     => str_repeat( '0', 64 ),
				'expected_content_hash' => str_repeat( '0', 64 ),
			)
		);
		$requests = array(
			new WP_REST_Request( 'GET', '/cortext/v1/sync/manifest' ),
			new WP_REST_Request( 'GET', '/cortext/v1/sync/changes' ),
			new WP_REST_Request( 'GET', '/cortext/v1/sync/documents/' . wp_generate_uuid4() ),
			$status_request,
			new WP_REST_Request( 'POST', '/cortext/v1/sync/snapshots' ),
			new WP_REST_Request( 'POST', '/cortext/v1/sync/snapshots/capture' ),
			new WP_REST_Request( 'GET', '/cortext/v1/sync/snapshots/' . wp_generate_uuid4() ),
			new WP_REST_Request( 'POST', '/cortext/v1/sync/snapshots/' . wp_generate_uuid4() . '/apply' ),
			$ack_request,
			$crdt_request,
			$seed_request,
		);
		foreach ( $requests as $request ) {
			$this->assertSame( 403, rest_get_server()->dispatch( $request )->get_status() );
		}

		wp_set_current_user( $this->create_user( 'administrator' ) );
		$response = rest_get_server()->dispatch( new WP_REST_Request( 'GET', '/cortext/v1/sync/manifest' ) );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( Codec::SCHEMA_VERSION, $data['protocol_version'] );
		$this->assertMatchesRegularExpression( $this->uuid_pattern(), $data['instance_uuid'] );
		$this->assertContains( 'snapshots', $data['capabilities'] );
		$this->assertContains( 'revision-ack', $data['capabilities'] );
		$this->assertNotContains( 'crdt', $data['capabilities'] );

		add_filter( 'cortext_sync_crdt_available', '__return_true' );
		$response = rest_get_server()->dispatch( new WP_REST_Request( 'GET', '/cortext/v1/sync/manifest' ) );
		$this->assertNotContains( 'crdt', $response->get_data()['capabilities'] );
		$this->assertContains( 'crdt-cas', $response->get_data()['capabilities'] );
	}

	public function test_save_crdt_requires_access_to_the_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$doc_id = $this->create_document( array( 'post_title' => 'Protected' ) );
		$uuid   = (string) get_post_meta( $doc_id, Identity::META_KEY, true );

		$user_id = $this->create_user( 'subscriber' );
		$user    = get_userdata( $user_id );
		$user->add_cap( 'manage_options' );
		wp_set_current_user( $user_id );

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$request->set_body_params(
			array(
				'uuid'                  => $uuid,
				'doc'                   => '{"document":"AQIDBA==","updateId":0}',
				'content'               => 'Merged',
				'expected_doc_hash'     => str_repeat( '0', 64 ),
				'expected_content_hash' => str_repeat( '0', 64 ),
			)
		);

		$this->assertSame( 403, rest_get_server()->dispatch( $request )->get_status() );
		$this->assertSame( '', get_post_meta( $doc_id, '_crdt_document', true ) );
	}

	public function test_revision_ack_is_atomic_per_entity_and_idempotent(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$doc_id   = $this->create_document(
			array(
				'post_title'   => 'Revision source',
				'post_content' => 'Captured edit',
			)
		);
		$uuid     = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$base     = str_repeat( 'a', 64 );
		$accepted = str_repeat( 'b', 64 );
		update_post_meta( $doc_id, Codec::REV_META_KEY, $base );

		// The peer accepted the captured edit, while this site moved on again.
		wp_update_post(
			array(
				'ID'           => $doc_id,
				'post_content' => 'Edited again during sync',
			)
		);
		$this->assertNotSame( $accepted, ( new Codec() )->revision_for_uuid( $uuid ) );

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/revisions/ack' );
		$request->set_body_params(
			array(
				'revisions' => array(
					$this->revision_ack_entry( $uuid, 'document', $base, $accepted ),
					$this->revision_ack_entry( wp_generate_uuid4(), 'field', $base, $accepted ),
				),
			)
		);
		$response = rest_get_server()->dispatch( $request );
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( $uuid, $data['acknowledged'][0]['uuid'] ?? '' );
		$this->assertSame( 'cortext_sync_entity_not_found', $data['errors'][0]['code'] ?? '' );
		$this->assertSame( $accepted, get_post_meta( $doc_id, Codec::REV_META_KEY, true ) );

		$request->set_body_params(
			array(
				'revisions' => array( $this->revision_ack_entry( $uuid, 'document', $base, $accepted ) ),
			)
		);
		$retry = rest_get_server()->dispatch( $request )->get_data();
		$this->assertSame( $uuid, $retry['acknowledged'][0]['uuid'] ?? '' );

		$request->set_body_params(
			array(
				'revisions' => array( $this->revision_ack_entry( $uuid, 'document', $base, str_repeat( 'c', 64 ) ) ),
			)
		);
		$stale = rest_get_server()->dispatch( $request )->get_data();
		$this->assertSame( $uuid, $stale['stale'][0]['uuid'] ?? '' );
		$this->assertSame( $accepted, get_post_meta( $doc_id, Codec::REV_META_KEY, true ) );

		$new_field_id = $this->create_field( 'text', 'Newly propagated field' );
		$new_uuid     = (string) get_post_meta( $new_field_id, Identity::META_KEY, true );
		$new_revision = str_repeat( '4', 64 );
		$this->assertSame( '', get_post_meta( $new_field_id, Codec::REV_META_KEY, true ) );
		$request->set_body_params(
			array(
				'revisions' => array( $this->revision_ack_entry( $new_uuid, 'field', '', $new_revision ) ),
			)
		);
		$new_ack = rest_get_server()->dispatch( $request )->get_data();
		$this->assertSame( $new_uuid, $new_ack['acknowledged'][0]['uuid'] ?? '' );
		$this->assertSame( $new_revision, get_post_meta( $new_field_id, Codec::REV_META_KEY, true ) );

		$new_retry = rest_get_server()->dispatch( $request )->get_data();
		$this->assertSame( $new_uuid, $new_retry['acknowledged'][0]['uuid'] ?? '' );
		$this->assertSame( array(), $new_retry['stale'] );
		$this->assertSame( array(), $new_retry['errors'] );
	}

	public function test_empty_revision_ack_rolls_back_if_an_insert_hook_adds_another_revision(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$field_id  = $this->create_field( 'text', 'Competing revision' );
		$uuid      = (string) get_post_meta( $field_id, Identity::META_KEY, true );
		$accepted  = str_repeat( '5', 64 );
		$competing = str_repeat( '6', 64 );

		$added_competing_revision = false;
		$add_competing_revision   = static function ( int $meta_id, int $post_id, string $meta_key ) use ( &$added_competing_revision, $field_id, $competing ): void {
			unset( $meta_id );
			if ( $added_competing_revision || $field_id !== $post_id || Codec::REV_META_KEY !== $meta_key ) {
				return;
			}
			$added_competing_revision = true;
			add_post_meta( $post_id, $meta_key, $competing );
		};
		add_action( 'added_post_meta', $add_competing_revision, 20, 3 );

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/revisions/ack' );
		$request->set_body_params(
			array(
				'revisions' => array( $this->revision_ack_entry( $uuid, 'field', '', $accepted ) ),
			)
		);
		$data = rest_get_server()->dispatch( $request )->get_data();
		remove_action( 'added_post_meta', $add_competing_revision, 20 );

		$this->assertTrue( $added_competing_revision );
		$this->assertSame( array(), $data['acknowledged'] );
		$this->assertSame( array(), $data['stale'] );
		$this->assertSame( 'cortext_sync_revision_ack_failed', $data['errors'][0]['code'] ?? '' );
		$this->assertSame( array(), get_post_meta( $field_id, Codec::REV_META_KEY, false ) );
	}

	public function test_revision_ack_checks_entry_shape_type_and_post_access(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$doc_id = $this->create_document( array( 'post_title' => 'Protected revision' ) );
		$uuid   = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$base   = str_repeat( 'd', 64 );
		update_post_meta( $doc_id, Codec::REV_META_KEY, $base );

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/revisions/ack' );
		$request->set_body_params(
			array(
				'revisions' => array(
					$this->revision_ack_entry( $uuid, 'media', $base, str_repeat( 'e', 64 ) ),
					array(
						'uuid'              => 'not-a-uuid',
						'type'              => 'document',
						'expected_base_rev' => 'bad',
						'accepted_rev'      => 'bad',
					),
				),
			)
		);
		$data = rest_get_server()->dispatch( $request )->get_data();
		$this->assertSame(
			array( 'cortext_sync_entity_not_found', 'cortext_sync_invalid_revision_ack' ),
			array_column( $data['errors'], 'code' )
		);
		$this->assertSame( $base, get_post_meta( $doc_id, Codec::REV_META_KEY, true ) );

		$user_id = $this->create_user( 'subscriber' );
		get_userdata( $user_id )->add_cap( 'manage_options' );
		wp_set_current_user( $user_id );
		$request->set_body_params(
			array(
				'revisions' => array( $this->revision_ack_entry( $uuid, 'document', $base, str_repeat( 'f', 64 ) ) ),
			)
		);
		$data = rest_get_server()->dispatch( $request )->get_data();
		$this->assertSame( 'cortext_sync_revision_ack_forbidden', $data['errors'][0]['code'] ?? '' );
		$this->assertSame( $base, get_post_meta( $doc_id, Codec::REV_META_KEY, true ) );
	}

	public function test_revision_ack_reloads_the_base_after_a_cas_race(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$doc_id   = $this->create_document( array( 'post_title' => 'Racing revision' ) );
		$uuid     = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$base     = str_repeat( '1', 64 );
		$accepted = str_repeat( '2', 64 );
		$newer    = str_repeat( '3', 64 );
		update_post_meta( $doc_id, Codec::REV_META_KEY, $base );

		$racing       = false;
		$win_the_race = static function ( int $meta_id, int $post_id, string $meta_key ) use ( &$racing, $base, $doc_id, $newer ): void {
			unset( $meta_id );
			if ( $racing || $doc_id !== $post_id || Codec::REV_META_KEY !== $meta_key ) {
				return;
			}
			$racing = true;
			update_post_meta( $post_id, $meta_key, $newer );
			wp_cache_set( $post_id, array( $meta_key => array( $base ) ), 'post_meta' );
			$racing = false;
		};
		add_action( 'updated_post_meta', $win_the_race, 20, 3 );

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/revisions/ack' );
		$request->set_body_params(
			array(
				'revisions' => array( $this->revision_ack_entry( $uuid, 'document', $base, $accepted ) ),
			)
		);
		$data = rest_get_server()->dispatch( $request )->get_data();
		remove_action( 'updated_post_meta', $win_the_race, 20 );

		$this->assertSame( $uuid, $data['stale'][0]['uuid'] ?? '' );
		$this->assertSame( array(), $data['acknowledged'] );
		$this->assertSame( array(), $data['errors'] );
		$this->assertSame( $newer, get_post_meta( $doc_id, Codec::REV_META_KEY, true ) );
	}

	public function test_capture_download_and_apply_snapshot_idempotently(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$fixture = $this->create_collection_fixture();

		$capture = rest_get_server()->dispatch( new WP_REST_Request( 'POST', '/cortext/v1/sync/snapshots/capture' ) );
		$this->assertSame( 201, $capture->get_status() );
		$metadata = $capture->get_data();
		$this->assertSame( 2, $metadata['counts']['documents'] );
		$this->assertSame( 1, $metadata['counts']['fields'] );

		$get = rest_get_server()->dispatch(
			new WP_REST_Request( 'GET', '/cortext/v1/sync/snapshots/' . $metadata['snapshot_id'] )
		);
		$this->assertSame( 200, $get->get_status() );
		$payload = $get->get_data()['payload'];
		$this->assertSame( Codec::SCHEMA_VERSION, $payload['schema_version'] );
		$this->assertSame( 'Build sync', $payload['entities']['documents'][1]['field_values'][ get_post_meta( $fixture['field_id'], Identity::META_KEY, true ) ][0] );

		$apply = rest_get_server()->dispatch(
			new WP_REST_Request( 'POST', '/cortext/v1/sync/snapshots/' . $metadata['snapshot_id'] . '/apply' )
		);
		$this->assertSame( 200, $apply->get_status() );
		$accepted_types = array_column( $apply->get_data()['result']['accepted'], 'type' );
		$this->assertContains( 'field', $accepted_types );
		$this->assertContains( 'document', $accepted_types );

		$before_counts = $this->content_counts();
		$again         = rest_get_server()->dispatch(
			new WP_REST_Request( 'POST', '/cortext/v1/sync/snapshots/' . $metadata['snapshot_id'] . '/apply' )
		);
		$this->assertSame( 200, $again->get_status() );
		$this->assertSame( $before_counts, $this->content_counts() );
		$this->assertSame( 'Build sync', get_post_meta( $fixture['row_id'], 'field-' . $fixture['field_id'], true ) );
	}

	public function test_unchanged_import_does_not_rewrite_posts_or_metadata(): void {
		$fixture       = $this->create_collection_fixture();
		$attachment_id = $this->create_image_attachment( 'Unchanged media' );
		set_post_thumbnail( $fixture['row_id'], $attachment_id );
		$codec   = new Codec();
		$payload = $codec->export();
		$codec->import( $payload );
		$payload = $codec->export();

		$post_updates = 0;
		$meta_changes = 0;
		add_action(
			'post_updated',
			static function () use ( &$post_updates ): void {
				++$post_updates;
			}
		);
		$record_meta_change = static function () use ( &$meta_changes ): void {
			++$meta_changes;
		};
		add_action( 'added_post_meta', $record_meta_change );
		add_action( 'updated_post_meta', $record_meta_change );
		add_action( 'deleted_post_meta', $record_meta_change );

		$result = $codec->import( $payload );

		$this->assertSame( 0, $result['applied'] );
		$this->assertSame( 3, $result['skipped'] );
		$this->assertSame( 0, $post_updates );
		$this->assertSame( 0, $meta_changes );
	}

	public function test_unchanged_document_ignores_incoming_crdt_without_counting_as_applied(): void {
		$doc_id = $this->create_document( array( 'post_title' => 'Shared' ) );
		$codec  = new Codec();
		$codec->import( $codec->export() );
		$local_crdt = (string) wp_json_encode(
			array(
				'document' => 'LOCAL',
				'updateId' => 1,
			)
		);
		update_post_meta( $doc_id, '_crdt_document', $local_crdt );

		$payload     = $codec->export();
		$uuid        = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$remote_crdt = (string) wp_json_encode(
			array(
				'document' => 'REMOTE',
				'updateId' => 2,
			)
		);
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] === $uuid ) {
				$document['crdt'] = $remote_crdt;
			}
		}
		unset( $document );

		$post_updates = 0;
		add_action(
			'post_updated',
			static function () use ( &$post_updates ): void {
				++$post_updates;
			}
		);
		$result = $codec->import( $payload );

		$this->assertSame( 0, $result['applied'] );
		$this->assertSame( 1, $result['skipped'] );
		$this->assertSame( 0, $post_updates );
		$this->assertSame( $local_crdt, get_post_meta( $doc_id, '_crdt_document', true ) );
	}

	public function test_upload_snapshot_stores_payload_without_applying(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$this->create_collection_fixture();
		$payload = ( new Codec() )->export();

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/snapshots' );
		$request->set_body_params( array( 'payload' => $payload ) );
		$response = rest_get_server()->dispatch( $request );

		$this->assertSame( 201, $response->get_status() );
		$this->assertSame( 2, $response->get_data()['counts']['documents'] );
		$this->assertSame( 1, $response->get_data()['counts']['fields'] );
	}

	public function test_upload_rejects_malformed_snapshot_shapes(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$valid = ( new Codec() )->export();
		$uuid  = wp_generate_uuid4();

		$cases                      = array();
		$case                       = $valid;
		$case['schema_version']     = 1;
		$cases['previous schema']   = $case;
		$case                       = $valid;
		$case['entities']['fields'] = 'not-a-list';
		$cases['field list']        = $case;

		$case                         = $valid;
		$case['entities']['fields'][] = array(
			'type' => array( 'field' ),
			'uuid' => $uuid,
		);
		$cases['entity type']         = $case;

		$case                            = $valid;
		$case['entities']['documents'][] = array(
			'type'         => 'document',
			'uuid'         => $uuid,
			'field_values' => 'not-a-map',
		);
		$cases['field values']           = $case;

		$case                            = $valid;
		$case['entities']['documents'][] = array(
			'type' => 'document',
			'uuid' => $uuid,
			'crdt' => '{"document":[],"updateId":0}',
		);
		$cases['crdt']                   = $case;

		$case                            = $valid;
		$case['entities']['documents'][] = array(
			'type'                 => 'document',
			'uuid'                 => $uuid,
			'crdt_merge_available' => 'true',
		);
		$cases['CRDT merge marker']      = $case;

		$case                        = $valid;
		$case['entities']['media'][] = array(
			'type'      => 'media',
			'uuid'      => $uuid,
			'oversized' => 'false',
		);
		$cases['media']              = $case;

		$case                       = $valid;
		$case['tombstones']         = array(
			array(
				'uuid'       => $uuid,
				'deleted_at' => '2026-01-01T00:00:00Z',
				'version'    => 0,
			),
		);
		$cases['tombstone version'] = $case;

		foreach ( $cases as $label => $payload ) {
			$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/snapshots' );
			$request->set_body_params( array( 'payload' => $payload ) );
			$response = rest_get_server()->dispatch( $request );

			$this->assertSame( 400, $response->get_status(), $label );
			$this->assertSame( 'cortext_sync_invalid_snapshot', $response->get_data()['code'], $label );
		}
	}

	public function test_upload_rejects_duplicate_entity_uuids_within_and_across_groups(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$valid = ( new Codec() )->export();
		$uuid  = wp_generate_uuid4();

		$field    = array(
			'type' => 'field',
			'uuid' => $uuid,
		);
		$document = array(
			'type' => 'document',
			'uuid' => $uuid,
		);
		$media    = array(
			'type' => 'media',
			'uuid' => strtoupper( $uuid ),
		);

		$duplicate_field                               = $valid;
		$duplicate_field['entities']['fields']         = array( $field, $field );
		$field_and_document                            = $valid;
		$field_and_document['entities']['fields']      = array( $field );
		$field_and_document['entities']['documents'][] = $document;
		$document_and_media                            = $valid;
		$document_and_media['entities']['documents'][] = $document;
		$document_and_media['entities']['media'][]     = $media;

		$cases = array(
			'one group'          => array( $duplicate_field, 'entities.fields.1.uuid' ),
			'field and document' => array( $field_and_document, 'entities.documents.0.uuid' ),
			'document and media' => array( $document_and_media, 'entities.media.0.uuid' ),
		);

		foreach ( $cases as $label => $case ) {
			list( $payload, $path ) = $case;
			$request                = new WP_REST_Request( 'POST', '/cortext/v1/sync/snapshots' );
			$request->set_body_params( array( 'payload' => $payload ) );
			$response = rest_get_server()->dispatch( $request );

			$this->assertSame( 400, $response->get_status(), $label );
			$this->assertSame( 'cortext_sync_invalid_snapshot', $response->get_data()['code'], $label );
			$this->assertSame( $path, $response->get_data()['data']['path'], $label );
		}
	}

	public function test_upload_accepts_known_extensions_and_unknown_keys(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$payload                            = ( new Codec() )->export();
		$document_uuid                      = wp_generate_uuid4();
		$collection_uuid                    = wp_generate_uuid4();
		$payload['entities']['documents'][] = array(
			'type'                 => 'document',
			'uuid'                 => $document_uuid,
			'collection_uuids'     => array( $collection_uuid ),
			'collection_orders'    => array( $collection_uuid => 3 ),
			'conflict_for_uuid'    => wp_generate_uuid4(),
			'conflict_source_rev'  => hash( 'sha256', 'source' ),
			'crdt_merge_available' => true,
			'future_entity_data'   => array( 'kept' => true ),
		);
		$payload['tombstones'][]            = array(
			'uuid'       => wp_generate_uuid4(),
			'deleted_at' => '2026-01-01T00:00:00Z',
		);
		$payload['resurrections']           = array(
			array(
				'uuid'        => wp_generate_uuid4(),
				'restored_at' => '2026-01-02T00:00:00Z',
				'version'     => 2,
			),
		);
		$payload['future_payload_data']     = array( 'kept' => true );

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/snapshots' );
		$request->set_body_params( array( 'payload' => $payload ) );

		$this->assertSame( 201, rest_get_server()->dispatch( $request )->get_status() );
	}

	public function test_apply_revalidates_stored_snapshot_payload(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$payload                          = ( new Codec() )->export();
		$payload['entities']['documents'] = 'not-a-list';
		$stored                           = ( new SnapshotStore() )->create( $payload );

		$request  = new WP_REST_Request(
			'POST',
			'/cortext/v1/sync/snapshots/' . $stored['snapshot_id'] . '/apply'
		);
		$response = rest_get_server()->dispatch( $request );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'entities.documents', $response->get_data()['data']['path'] );
	}

	public function test_snapshot_store_reports_a_payload_it_could_not_store(): void {
		$reject_payload = static function ( $check, int $object_id, string $meta_key ) {
			unset( $object_id );
			return 'cortext_snapshot_payload' === $meta_key ? false : $check;
		};
		add_filter( 'add_post_metadata', $reject_payload, 10, 3 );
		add_filter( 'update_post_metadata', $reject_payload, 10, 3 );
		$result = ( new SnapshotStore() )->create(
			array(
				'schema_version' => Codec::SCHEMA_VERSION,
				'entities'       => array(),
			)
		);
		remove_filter( 'add_post_metadata', $reject_payload, 10 );
		remove_filter( 'update_post_metadata', $reject_payload, 10 );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_sync_snapshot_not_stored', $result->get_error_code() );
		$this->assertSame(
			array(),
			get_posts(
				array(
					'post_type'   => SnapshotStore::POST_TYPE,
					'post_status' => 'any',
					'fields'      => 'ids',
				)
			)
		);
	}

	public function test_snapshot_store_preserves_opaque_nested_json(): void {
		$payload = array(
			'schema_version' => Codec::SCHEMA_VERSION,
			'entities'       => array(
				'documents' => array(
					array(
						'content' => '<!-- wp:paragraph {"metadata":{"name":"A \\"quoted\\" path C:\\\\tmp"}} --><p>Nested</p><!-- /wp:paragraph -->',
						'crdt'    => '{"document":"AQID\\/BA==","updateId":0}',
					),
				),
				'fields'    => array(),
			),
		);

		$store    = new SnapshotStore();
		$metadata = $store->create( $payload );
		$stored   = $store->get( $metadata['snapshot_id'] );

		$this->assertSame( $payload, $stored['payload'] );
	}

	public function test_codec_exports_uuid_references_and_round_trips_without_duplicates(): void {
		$fixture = $this->create_relation_fixture();
		$codec   = new Codec();
		$payload = $codec->export();

		$collection_uuid = (string) get_post_meta( $fixture['collection_id'], Identity::META_KEY, true );
		$field_uuid      = (string) get_post_meta( $fixture['relation_field_id'], Identity::META_KEY, true );
		$target_uuid     = (string) get_post_meta( $fixture['target_row_id'], Identity::META_KEY, true );
		$row_uuid        = (string) get_post_meta( $fixture['row_id'], Identity::META_KEY, true );

		$field_entity = $this->find_entity( $payload, 'fields', $field_uuid );
		$row_entity   = $this->find_entity( $payload, 'documents', $row_uuid );

		$this->assertSame( $collection_uuid, $field_entity['meta']['related_collection_id'] );
		$this->assertSame( array( $target_uuid ), $row_entity['field_values'][ $field_uuid ] );

		$result = $codec->import( $payload );
		$this->assertIsArray( $result );
		$this->assertSame(
			array(
				'documents' => 3,
				'fields'    => 1,
			),
			$this->content_counts()
		);

		$second = $codec->export();
		$this->assertSame(
			$this->normalize_payload_for_compare( $payload ),
			$this->normalize_payload_for_compare( $second )
		);
	}

	public function test_import_preserves_backslashes_in_metadata_and_field_values(): void {
		$collection_id = $this->create_document( array( 'post_title' => 'Paths' ) );
		$field_id      = $this->create_field( 'text', 'Path' );
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );

		$row_id = $this->create_document( array( 'post_title' => 'Windows path' ) );
		wp_set_object_terms(
			$row_id,
			array( TraitTaxonomy::term_id_for_trait( $collection_id ) ),
			TraitTaxonomy::TAXONOMY
		);

		$description = 'Files live in C:\\Projects\\Cortext';
		$field_value = 'C:\\Projects\\Cortext\\notes.txt';
		$icon        = (string) wp_json_encode(
			array(
				'type'  => 'emoji',
				'value' => '\\o/',
			)
		);
		$layout      = array(
			array(
				'field' => (string) $field_id,
				'label' => 'Stored at C:\\Projects\\Cortext',
			),
		);
		add_post_meta( $field_id, 'description', wp_slash( $description ) );
		add_post_meta( $row_id, 'field-' . $field_id, wp_slash( $field_value ) );
		add_post_meta( $row_id, 'cortext_document_icon', wp_slash( $icon ) );
		add_post_meta( $row_id, 'cortext_detail_layout', wp_slash( $layout ) );

		$codec      = new Codec();
		$payload    = $codec->export();
		$field_uuid = (string) get_post_meta( $field_id, Identity::META_KEY, true );
		$row_uuid   = (string) get_post_meta( $row_id, Identity::META_KEY, true );
		$group_uuid = (string) get_post_meta( $collection_id, Identity::META_KEY, true );

		$payload['entities']['fields']    = array( $this->find_entity( $payload, 'fields', $field_uuid ) );
		$payload['entities']['documents'] = array(
			$this->find_entity( $payload, 'documents', $group_uuid ),
			$this->find_entity( $payload, 'documents', $row_uuid ),
		);
		$payload['entities']['media']     = array();

		update_post_meta( $field_id, Identity::META_KEY, wp_generate_uuid4() );
		update_post_meta( $collection_id, Identity::META_KEY, wp_generate_uuid4() );
		update_post_meta( $row_id, Identity::META_KEY, wp_generate_uuid4() );

		$result                 = $codec->import( $payload );
		$restored_field_id      = $this->posts_with_uuid( $field_uuid )[0] ?? 0;
		$restored_collection_id = $this->posts_with_uuid( $group_uuid )[0] ?? 0;
		$restored_row_id        = $this->posts_with_uuid( $row_uuid )[0] ?? 0;

		$this->assertSame( array(), $result['errors'] );
		$this->assertGreaterThan( 0, $restored_field_id );
		$this->assertGreaterThan( 0, $restored_collection_id );
		$this->assertGreaterThan( 0, $restored_row_id );
		$this->assertSame( $description, get_post_meta( $restored_field_id, 'description', true ) );
		$this->assertSame( $field_value, get_post_meta( $restored_row_id, 'field-' . $restored_field_id, true ) );
		$this->assertSame( $icon, get_post_meta( $restored_row_id, 'cortext_document_icon', true ) );
		$this->assertSame(
			array(
				array(
					'field' => (string) $restored_field_id,
					'label' => 'Stored at C:\\Projects\\Cortext',
				),
			),
			get_post_meta( $restored_row_id, 'cortext_detail_layout', true )
		);
	}

	public function test_multi_trait_memberships_and_values_round_trip(): void {
		$first_collection  = $this->create_document( array( 'post_title' => 'Projects' ) );
		$second_collection = $this->create_document( array( 'post_title' => 'Priorities' ) );
		$first_field       = $this->create_field( 'text', 'Project name' );
		$second_field      = $this->create_field( 'text', 'Priority label' );
		add_post_meta( $first_collection, 'cortext_fields', (string) $first_field );
		add_post_meta( $second_collection, 'cortext_fields', (string) $second_field );
		( new TraitTaxonomy() )->ensure_mirror_term( $first_collection );
		( new TraitTaxonomy() )->ensure_mirror_term( $second_collection );

		$row_id = $this->create_document( array( 'post_title' => 'Shared row' ) );
		wp_set_object_terms(
			$row_id,
			array(
				TraitTaxonomy::term_id_for_trait( $first_collection ),
				TraitTaxonomy::term_id_for_trait( $second_collection ),
			),
			TraitTaxonomy::TAXONOMY
		);
		add_post_meta( $row_id, 'field-' . $first_field, 'Alpha' );
		add_post_meta( $row_id, 'field-' . $second_field, 'High' );

		$codec    = new Codec();
		$payload  = $codec->export();
		$row_uuid = (string) get_post_meta( $row_id, Identity::META_KEY, true );
		$entity   = $this->find_entity( $payload, 'documents', $row_uuid );
		$this->assertEqualsCanonicalizing(
			array(
				(string) get_post_meta( $first_collection, Identity::META_KEY, true ),
				(string) get_post_meta( $second_collection, Identity::META_KEY, true ),
			),
			$entity['collection_uuids']
		);
		$this->assertSame( array( 'Alpha' ), $entity['field_values'][ get_post_meta( $first_field, Identity::META_KEY, true ) ] );
		$this->assertSame( array( 'High' ), $entity['field_values'][ get_post_meta( $second_field, Identity::META_KEY, true ) ] );

		update_post_meta( $row_id, Identity::META_KEY, wp_generate_uuid4() );
		$codec->import( $payload );
		$restored_id = $this->posts_with_uuid( $row_uuid )[0] ?? 0;

		$this->assertGreaterThan( 0, $restored_id );
		$this->assertEqualsCanonicalizing(
			array(
				TraitTaxonomy::term_id_for_trait( $first_collection ),
				TraitTaxonomy::term_id_for_trait( $second_collection ),
			),
			wp_get_object_terms( $restored_id, TraitTaxonomy::TAXONOMY, array( 'fields' => 'ids' ) )
		);
		$this->assertSame( 'Alpha', get_post_meta( $restored_id, 'field-' . $first_field, true ) );
		$this->assertSame( 'High', get_post_meta( $restored_id, 'field-' . $second_field, true ) );
	}

	public function test_multi_trait_wire_shape_is_independent_of_local_creation_order(): void {
		$first_row  = $this->create_multi_trait_wire_fixture( array( 'alpha', 'beta' ) );
		$second_row = $this->create_multi_trait_wire_fixture( array( 'beta', 'alpha' ) );
		$codec      = new Codec();
		$payload    = $codec->export();
		$first      = $this->find_entity(
			$payload,
			'documents',
			(string) get_post_meta( $first_row, Identity::META_KEY, true )
		);
		$second     = $this->find_entity(
			$payload,
			'documents',
			(string) get_post_meta( $second_row, Identity::META_KEY, true )
		);
		$this->assertSame(
			$first['rev'],
			$codec->revision_for_uuid( (string) get_post_meta( $first_row, Identity::META_KEY, true ) )
		);

		unset( $first['base_rev'], $first['rev'], $second['base_rev'], $second['rev'] );
		$first['uuid']  = '55555555-5555-4555-8555-555555555555';
		$second['uuid'] = $first['uuid'];

		$this->assertSame( $first, $second );
		$this->assertSame(
			array(
				'11111111-1111-4111-8111-111111111111',
				'22222222-2222-4222-8222-222222222222',
			),
			$first['collection_uuids']
		);
		$this->assertSame(
			$this->entity_hash_for_test( $first ),
			$this->entity_hash_for_test( array_reverse( $second, true ) )
		);
	}

	public function test_collection_scoped_row_orders_round_trip(): void {
		$fixture           = $this->create_collection_fixture();
		$second_collection = $this->create_document( array( 'post_title' => 'Priorities' ) );
		( new TraitTaxonomy() )->ensure_mirror_term( $second_collection );
		$first_term_id  = TraitTaxonomy::term_id_for_trait( $fixture['collection_id'] );
		$second_term_id = TraitTaxonomy::term_id_for_trait( $second_collection );
		wp_set_object_terms( $fixture['row_id'], array( $first_term_id, $second_term_id ), TraitTaxonomy::TAXONOMY );

		$first_tt_id  = TraitTaxonomy::term_taxonomy_id_for_trait( $fixture['collection_id'] );
		$second_tt_id = TraitTaxonomy::term_taxonomy_id_for_trait( $second_collection );
		TraitTaxonomy::set_member_order( $fixture['row_id'], $first_tt_id, 250 );
		TraitTaxonomy::set_member_order( $fixture['row_id'], $second_tt_id, 875 );

		$codec       = new Codec();
		$payload     = $codec->export();
		$row_uuid    = (string) get_post_meta( $fixture['row_id'], Identity::META_KEY, true );
		$first_uuid  = (string) get_post_meta( $fixture['collection_id'], Identity::META_KEY, true );
		$second_uuid = (string) get_post_meta( $second_collection, Identity::META_KEY, true );
		$entity      = $this->find_entity( $payload, 'documents', $row_uuid );

		$this->assertSame( 250, $entity['collection_orders'][ $first_uuid ] );
		$this->assertSame( 875, $entity['collection_orders'][ $second_uuid ] );

		update_post_meta( $fixture['row_id'], Identity::META_KEY, wp_generate_uuid4() );
		$codec->import( $payload );
		$restored_id = $this->posts_with_uuid( $row_uuid )[0] ?? 0;

		$this->assertGreaterThan( 0, $restored_id );
		$this->assertSame( 250, TraitTaxonomy::member_order( $restored_id, $first_tt_id ) );
		$this->assertSame( 875, TraitTaxonomy::member_order( $restored_id, $second_tt_id ) );
	}

	public function test_document_conflict_creates_copy_instead_of_overwriting(): void {
		$page_id = $this->create_document(
			array(
				'post_title'   => 'Notes',
				'post_content' => 'Base',
			)
		);
		$codec   = new Codec();
		$payload = $codec->export();
		$codec->import( $payload );

		wp_update_post(
			array(
				'ID'           => $page_id,
				'post_content' => 'Local edit',
			)
		);

		$page_uuid = (string) get_post_meta( $page_id, Identity::META_KEY, true );
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] !== $page_uuid ) {
				continue;
			}
			$document['base_rev']     = (string) get_post_meta( $page_id, Codec::REV_META_KEY, true );
			$document['content']      = 'Remote edit';
			$document['modified_gmt'] = '2000-01-01 00:00:00';
			$document['rev']          = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		$result = $codec->import( $payload );
		$this->assertIsArray( $result );
		$this->assertCount( 1, $result['conflicts'] );
		$this->assertSame( 'local', $result['conflicts'][0]['winner'] );
		$this->assertSame( 'Local edit', get_post_field( 'post_content', $page_id ) );
		$this->assertNotContains( $page_uuid, array_column( $result['accepted'], 'uuid' ) );

		$conflict_id = (int) $result['conflicts'][0]['conflict_post_id'];
		$this->assertGreaterThan( 0, $conflict_id );
		$this->assertSame( 'Remote edit', get_post_field( 'post_content', $conflict_id ) );
		$this->assertSame( $page_uuid, get_post_meta( $conflict_id, 'cortext_sync_conflict_for', true ) );
	}

	public function test_repeated_document_conflict_reuses_the_existing_copy(): void {
		$page_id = $this->create_document(
			array(
				'post_title'   => 'Notes',
				'post_content' => 'Base',
			)
		);
		$codec   = new Codec();
		$payload = $codec->export();
		$codec->import( $payload );

		wp_update_post(
			array(
				'ID'           => $page_id,
				'post_content' => 'Local edit',
			)
		);
		$page_uuid = (string) get_post_meta( $page_id, Identity::META_KEY, true );
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] !== $page_uuid ) {
				continue;
			}
			$document['base_rev']     = (string) get_post_meta( $page_id, Codec::REV_META_KEY, true );
			$document['content']      = 'Remote edit';
			$document['modified_gmt'] = '2000-01-01 00:00:00';
			$document['rev']          = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		$first           = $codec->import( $payload );
		$first_copy_id   = (int) $first['conflicts'][0]['conflict_post_id'];
		$document_count  = $this->content_counts()['documents'];
		$second          = $codec->import( $payload );
		$second_conflict = $second['conflicts'][0];

		$this->assertSame( $first_copy_id, (int) $second_conflict['conflict_post_id'] );
		$this->assertTrue( $second_conflict['reused'] );
		$this->assertSame( $document_count, $this->content_counts()['documents'] );
		$this->assertSame( 0, $second['applied'] );
		$this->assertSame( 1, $second['skipped'] );

		$copy_uuid   = (string) get_post_meta( $first_copy_id, Identity::META_KEY, true );
		$copy_entity = $this->find_entity( $codec->export(), 'documents', $copy_uuid );
		$this->assertSame( $page_uuid, $copy_entity['conflict_for_uuid'] );
		$this->assertSame( get_post_meta( $first_copy_id, 'cortext_sync_conflict_rev', true ), $copy_entity['conflict_source_rev'] );
	}

	public function test_local_only_edit_is_kept_for_the_next_export(): void {
		$page_id = $this->create_document(
			array(
				'post_title'   => 'Notes',
				'post_content' => 'Base',
			)
		);
		$codec   = new Codec();
		$payload = $codec->export();
		$codec->import( $payload );
		$payload = $codec->export();

		wp_update_post(
			array(
				'ID'           => $page_id,
				'post_content' => 'Local only',
			)
		);
		$this->assertSame( 'Local only', get_post_field( 'post_content', $page_id ) );

		$result = $codec->import( $payload );

		$this->assertSame( 'Local only', get_post_field( 'post_content', $page_id ) );
		$this->assertSame( 0, $result['applied'] );
		$this->assertSame( 1, $result['skipped'] );
		$this->assertSame( array(), $result['conflicts'] );
		$uuid = (string) get_post_meta( $page_id, Identity::META_KEY, true );
		$this->assertContains( $uuid, array_column( $result['kept'], 'uuid' ) );
		$this->assertNotContains( $uuid, array_column( $result['accepted'], 'uuid' ) );
		$this->assertSame(
			'Local only',
			$this->find_entity( $codec->export(), 'documents', $uuid )['content']
		);
	}

	public function test_field_update_failure_is_reported_without_rewriting_metadata(): void {
		$field_id = $this->create_field( 'text', 'Local field' );
		update_post_meta( $field_id, 'description', 'Local description' );
		$codec = new Codec();
		$codec->import( $codec->export() );
		$payload = $codec->export();
		$uuid    = (string) get_post_meta( $field_id, Identity::META_KEY, true );
		foreach ( $payload['entities']['fields'] as &$field ) {
			if ( $field['uuid'] !== $uuid ) {
				continue;
			}
			$field['title']               = 'Remote field';
			$field['meta']['description'] = 'Remote description';
			$field['rev']                 = $this->entity_hash_for_test( $field );
		}
		unset( $field );

		add_filter( 'wp_insert_post_empty_content', '__return_true' );
		$result = $codec->import( $payload );
		remove_all_filters( 'wp_insert_post_empty_content' );

		$this->assertSame( 0, $result['applied'] );
		$this->assertSame( $uuid, $result['errors'][0]['uuid'] ?? '' );
		$this->assertSame( 'Local field', get_post_field( 'post_title', $field_id ) );
		$this->assertSame( 'Local description', get_post_meta( $field_id, 'description', true ) );
	}

	public function test_document_update_failure_is_reported_without_rewriting_metadata(): void {
		$document_id = $this->create_document( array( 'post_title' => 'Local document' ) );
		$layout      = array( array( 'field' => 'local-value' ) );
		update_post_meta( $document_id, 'cortext_detail_layout', $layout );
		$codec = new Codec();
		$codec->import( $codec->export() );
		$payload = $codec->export();
		$uuid    = (string) get_post_meta( $document_id, Identity::META_KEY, true );
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] !== $uuid ) {
				continue;
			}
			$document['title']                         = 'Remote document';
			$document['meta']['cortext_detail_layout'] = array();
			$document['rev']                           = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		add_filter( 'wp_insert_post_empty_content', '__return_true' );
		$result = $codec->import( $payload );
		remove_all_filters( 'wp_insert_post_empty_content' );

		$this->assertSame( 0, $result['applied'] );
		$this->assertSame( $uuid, $result['errors'][0]['uuid'] ?? '' );
		$this->assertSame( 'Local document', get_post_field( 'post_title', $document_id ) );
		$this->assertSame( $layout, get_post_meta( $document_id, 'cortext_detail_layout', true ) );
	}

	public function test_import_rejects_existing_uuids_owned_by_another_entity_type(): void {
		$document_id = $this->create_document( array( 'post_title' => 'Local document' ) );
		$field_id    = $this->create_field( 'text', 'Local field' );
		$codec       = new Codec();
		$payload     = $codec->export();

		$document_uuid = (string) get_post_meta( $document_id, Identity::META_KEY, true );
		$field_uuid    = (string) get_post_meta( $field_id, Identity::META_KEY, true );
		$field_entity  = $this->find_entity( $payload, 'fields', $field_uuid );
		$document      = $this->find_entity( $payload, 'documents', $document_uuid );

		$field_entity['uuid']  = $document_uuid;
		$field_entity['title'] = 'Wrong field update';
		$field_entity['rev']   = $this->entity_hash_for_test( $field_entity );
		$document['uuid']      = $field_uuid;
		$document['title']     = 'Wrong document update';
		$document['rev']       = $this->entity_hash_for_test( $document );

		$payload['entities']['fields']    = array( $field_entity );
		$payload['entities']['documents'] = array( $document );
		$payload['entities']['media']     = array();
		$result                           = $codec->import( $payload );

		$this->assertSame(
			array( 'cortext_sync_entity_type_mismatch', 'cortext_sync_entity_type_mismatch' ),
			array_column( $result['errors'], 'code' )
		);
		$this->assertSame( 'Local document', get_post_field( 'post_title', $document_id ) );
		$this->assertSame( 'Local field', get_post_field( 'post_title', $field_id ) );
		$this->assertSame( Document::POST_TYPE, get_post_type( $document_id ) );
		$this->assertSame( Field::POST_TYPE, get_post_type( $field_id ) );
	}

	public function test_failed_new_field_discards_its_dependent_collection_and_retries_cleanly(): void {
		$collection_id = $this->create_document( array( 'post_title' => 'Projects' ) );
		$field_id      = $this->create_field( 'text', 'Project name' );
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );

		$codec                            = new Codec();
		$payload                          = $codec->export();
		$field_uuid                       = (string) get_post_meta( $field_id, Identity::META_KEY, true );
		$collection_uuid                  = (string) get_post_meta( $collection_id, Identity::META_KEY, true );
		$payload['entities']['fields']    = array( $this->find_entity( $payload, 'fields', $field_uuid ) );
		$payload['entities']['documents'] = array(
			$this->find_entity( $payload, 'documents', $collection_uuid ),
		);
		$payload['entities']['media']     = array();

		update_post_meta( $field_id, Identity::META_KEY, wp_generate_uuid4() );
		update_post_meta( $collection_id, Identity::META_KEY, wp_generate_uuid4() );

		$failed_update = false;
		$fail_update   = static function ( $maybe_empty, array $postarr ) use ( &$failed_update ): bool {
			if ( ! $failed_update && ! empty( $postarr['ID'] ) && Field::POST_TYPE === get_post_type( (int) $postarr['ID'] ) ) {
				$failed_update = true;
				return true;
			}
			return (bool) $maybe_empty;
		};
		add_filter( 'wp_insert_post_empty_content', $fail_update, 10, 2 );
		$failed = $codec->import( $payload );
		remove_filter( 'wp_insert_post_empty_content', $fail_update, 10 );

		$this->assertTrue( $failed_update );
		$this->assertContains( $field_uuid, array_column( $failed['errors'], 'uuid' ) );
		$this->assertContains( $collection_uuid, array_column( $failed['errors'], 'uuid' ) );
		$this->assertSame( array(), $this->posts_with_uuid( $field_uuid ) );
		$this->assertSame( array(), $this->posts_with_uuid( $collection_uuid ) );
		$this->assertNotContains( $field_uuid, array_column( $codec->export()['tombstones'], 'uuid' ) );
		$this->assertNotContains( $collection_uuid, array_column( $codec->export()['tombstones'], 'uuid' ) );

		$retried                = $codec->import( $payload );
		$restored_field_id      = $this->posts_with_uuid( $field_uuid )[0] ?? 0;
		$restored_collection_id = $this->posts_with_uuid( $collection_uuid )[0] ?? 0;
		$this->assertSame( array(), $retried['errors'] );
		$this->assertGreaterThan( 0, $restored_field_id );
		$this->assertGreaterThan( 0, $restored_collection_id );
		$this->assertContains(
			(string) $restored_field_id,
			get_post_meta( $restored_collection_id, 'cortext_fields', false )
		);
	}

	public function test_failed_new_document_leaves_no_shell_and_retries_cleanly(): void {
		$document_id                      = $this->create_document( array( 'post_title' => 'Remote document' ) );
		$codec                            = new Codec();
		$payload                          = $codec->export();
		$uuid                             = (string) get_post_meta( $document_id, Identity::META_KEY, true );
		$payload['entities']['fields']    = array();
		$payload['entities']['documents'] = array( $this->find_entity( $payload, 'documents', $uuid ) );
		$payload['entities']['media']     = array();
		update_post_meta( $document_id, Identity::META_KEY, wp_generate_uuid4() );

		$failed_update = false;
		$fail_update   = static function ( $maybe_empty, array $postarr ) use ( &$failed_update ): bool {
			if ( ! $failed_update && ! empty( $postarr['ID'] ) && Document::POST_TYPE === get_post_type( (int) $postarr['ID'] ) ) {
				$failed_update = true;
				return true;
			}
			return (bool) $maybe_empty;
		};
		add_filter( 'wp_insert_post_empty_content', $fail_update, 10, 2 );
		$failed = $codec->import( $payload );
		remove_filter( 'wp_insert_post_empty_content', $fail_update, 10 );

		$this->assertTrue( $failed_update );
		$this->assertContains( $uuid, array_column( $failed['errors'], 'uuid' ) );
		$this->assertSame( array(), $this->posts_with_uuid( $uuid ) );
		$this->assertNotContains( $uuid, array_column( $codec->export()['tombstones'], 'uuid' ) );

		$retried     = $codec->import( $payload );
		$restored_id = $this->posts_with_uuid( $uuid )[0] ?? 0;
		$this->assertSame( array(), $retried['errors'] );
		$this->assertGreaterThan( 0, $restored_id );
		$this->assertSame( 'Remote document', get_post_field( 'post_title', $restored_id ) );
	}

	public function test_import_does_not_accept_a_revision_when_base_storage_does_not_stick(): void {
		$document_id = $this->create_document( array( 'post_title' => 'Local document' ) );
		$codec       = new Codec();
		$codec->import( $codec->export() );
		$payload = $codec->export();
		$uuid    = (string) get_post_meta( $document_id, Identity::META_KEY, true );
		$base    = (string) get_post_meta( $document_id, Codec::REV_META_KEY, true );
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] !== $uuid ) {
				continue;
			}
			$document['title'] = 'Remote document';
			$document['rev']   = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		$reverting       = false;
		$revert_revision = static function ( int $meta_id, int $post_id, string $meta_key ) use ( &$reverting, $base, $document_id ): void {
			unset( $meta_id );
			if ( $reverting || $document_id !== $post_id || Codec::REV_META_KEY !== $meta_key ) {
				return;
			}
			$reverting = true;
			update_post_meta( $post_id, $meta_key, $base );
			$reverting = false;
		};
		add_action( 'updated_post_meta', $revert_revision, 20, 3 );
		$result = $codec->import( $payload );
		remove_action( 'updated_post_meta', $revert_revision, 20 );

		$this->assertSame( 1, $result['applied'] );
		$this->assertNotContains( $uuid, array_column( $result['accepted'], 'uuid' ) );
		$this->assertContains( $uuid, array_column( $result['errors'], 'uuid' ) );
		$this->assertSame( 'cortext_sync_revision_not_recorded', $result['errors'][0]['code'] ?? '' );
	}

	public function test_first_sync_same_uuid_divergence_is_a_conflict(): void {
		$page_id = $this->create_document(
			array(
				'post_title'   => 'Notes',
				'post_content' => 'Remote version',
			)
		);
		$codec   = new Codec();
		$payload = $codec->export();
		foreach ( $payload['entities']['documents'] as &$document ) {
			$document['modified_gmt'] = '2000-01-01 00:00:00';
		}
		unset( $document );

		wp_update_post(
			array(
				'ID'           => $page_id,
				'post_content' => 'Local version',
			)
		);
		$this->assertSame( 'Local version', get_post_field( 'post_content', $page_id ) );

		$result = $codec->import( $payload );

		$this->assertSame( 'Local version', get_post_field( 'post_content', $page_id ) );
		$this->assertCount( 1, $result['conflicts'] );
		$this->assertSame( 'Remote version', get_post_field( 'post_content', (int) $result['conflicts'][0]['conflict_post_id'] ) );
	}

	public function test_identical_edits_on_both_sides_converge_without_conflict(): void {
		$page_id = $this->create_document(
			array(
				'post_title'   => 'Notes',
				'post_content' => 'Base',
			)
		);
		$codec   = new Codec();
		$payload = $codec->export();
		$codec->import( $payload );

		wp_update_post(
			array(
				'ID'           => $page_id,
				'post_content' => 'Same edit',
			)
		);
		$this->assertSame( 'Same edit', get_post_field( 'post_content', $page_id ) );

		$uuid = (string) get_post_meta( $page_id, Identity::META_KEY, true );
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] !== $uuid ) {
				continue;
			}
			$document['base_rev'] = (string) get_post_meta( $page_id, Codec::REV_META_KEY, true );
			$document['content']  = 'Same edit';
			$document['rev']      = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		$result = $codec->import( $payload );

		$this->assertSame( 'Same edit', get_post_field( 'post_content', $page_id ) );
		$this->assertSame( array(), $result['conflicts'] );
		$this->assertContains( $uuid, array_column( $result['accepted'], 'uuid' ) );
	}

	public function test_an_edit_whose_markup_this_site_rewrites_applies_and_settles(): void {
		[ $page_id, $uuid, $payload ] = $this->synced_page_with_incoming_content(
			'<!-- wp:paragraph --><p>New words</p><!-- /wp:paragraph --><!-- wp:image --><figure class="wp-block-image"><img src="https://example.org/a.png" alt="" class="wp-image-1"/></figure><!-- /wp:image -->'
		);
		$incoming = $this->find_entity( $payload, 'documents', $uuid );

		// Without `unfiltered_html`, kses rewrites the image tag on save.
		wp_set_current_user( $this->create_user( 'author' ) );
		$result = ( new Codec() )->import( $payload );

		$saved = (string) get_post_field( 'post_content', $page_id );
		$this->assertSame( array(), $result['errors'] );
		$this->assertContains( $uuid, array_column( $result['accepted'], 'uuid' ) );
		$this->assertStringContainsString( 'New words', $saved );
		$this->assertNotSame( $incoming['content'], $saved );
		$this->assertTrue( Markup::equivalent( $incoming['content'], $saved ) );

		// The rewritten markup goes back as this site's edit on the incoming
		// revision. The other site, acknowledged and unchanged since, keeps
		// sending that revision, which this site doesn't take as a conflict.
		$exported = $this->find_entity( ( new Codec() )->export(), 'documents', $uuid );
		$this->assertSame( $incoming['rev'], $exported['base_rev'] );
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] === $uuid ) {
				$document['base_rev'] = $incoming['rev'];
			}
		}
		unset( $document );
		$again = ( new Codec() )->import( $payload );
		$this->assertSame( array(), $again['errors'] );
		$this->assertSame( array(), $again['conflicts'] );
	}

	public function test_an_edit_this_site_would_strip_is_reported_and_not_written(): void {
		[ $page_id, $uuid, $payload ] = $this->synced_page_with_incoming_content(
			'<!-- wp:paragraph --><p>New words</p><!-- /wp:paragraph --><!-- wp:html --><iframe src="https://example.org/embed"></iframe><!-- /wp:html -->'
		);
		$base = (string) get_post_meta( $page_id, Codec::REV_META_KEY, true );

		wp_set_current_user( $this->create_user( 'author' ) );
		$result = ( new Codec() )->import( $payload );

		$this->assertSame( 'Base', get_post_field( 'post_content', $page_id ) );
		$this->assertSame( $base, get_post_meta( $page_id, Codec::REV_META_KEY, true ) );
		$this->assertNotContains( $uuid, array_column( $result['accepted'], 'uuid' ) );
		$this->assertContains( 'cortext_sync_content_filtered', array_column( $result['errors'], 'code' ) );
	}

	/**
	 * Syncs a page once, then returns a payload where the other site changed
	 * its content.
	 *
	 * @param string $content The other site's content.
	 * @return array{0:int,1:string,2:array<string,mixed>}
	 */
	private function synced_page_with_incoming_content( string $content ): array {
		$page_id = $this->create_document(
			array(
				'post_title'   => 'Notes',
				'post_content' => 'Base',
			)
		);
		$codec   = new Codec();
		$payload = $codec->export();
		$codec->import( $payload );

		$uuid = (string) get_post_meta( $page_id, Identity::META_KEY, true );
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] !== $uuid ) {
				continue;
			}
			$document['base_rev'] = (string) get_post_meta( $page_id, Codec::REV_META_KEY, true );
			$document['content']  = $content;
			$document['rev']      = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		return array( $page_id, $uuid, $payload );
	}

	public function test_data_view_block_ids_translate_through_wire(): void {
		$collection_id = $this->create_document( array( 'post_title' => 'Tasks' ) );
		$field_id      = $this->create_field( 'text', 'Name' );
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );

		$field_key = 'field-' . $field_id;
		$view      = array(
			'type'         => 'table',
			'fields'       => array( $field_key, 'title' ),
			'sort'         => array(
				'field'     => $field_key,
				'direction' => 'asc',
			),
			'filters'      => array(
				array(
					'field'    => $field_key,
					'operator' => 'is',
					'value'    => $field_key,
				),
			),
			'calculations' => array( $field_key => 'count' ),
			'groupByField' => $field_key,
			'layout'       => array(
				'styles'      => array( $field_key => array( 'width' => 240 ) ),
				'badgeFields' => array( $field_key ),
			),
			'fieldsByType' => array(
				'grid' => array( $field_key ),
				'list' => array(),
			),
			'settings'     => array( 'literal' => $field_key ),
		);
		$content   = serialize_blocks(
			array(
				array(
					'blockName'    => 'cortext/data-view',
					'attrs'        => array(
						'collectionId' => $collection_id,
						'view'         => $view,
					),
					'innerBlocks'  => array(),
					'innerHTML'    => '',
					'innerContent' => array(),
				),
			)
		);
		// Inject the content unslashed into the in-memory store and the object
		// cache so `get_post` returns it the way real WordPress would (WorDBless
		// otherwise stores it slashed through `wp_insert_post_data`).
		$post               = get_post( $collection_id );
		$post->post_content = $content;
		\WorDBless\Posts::init()->posts[ $collection_id ]->post_content = $content;
		wp_cache_set( $collection_id, $post, 'posts' );

		$collection_uuid = (string) get_post_meta( $collection_id, Identity::META_KEY, true );
		$field_uuid      = (string) get_post_meta( $field_id, Identity::META_KEY, true );

		$codec   = new Codec();
		$payload = $codec->export();
		$entity  = $this->find_entity( $payload, 'documents', $collection_uuid );

		$wire_attrs = $this->data_view_attrs( (string) $entity['content'] );
		$this->assertSame( $collection_uuid, $wire_attrs['collectionId'] );
		$this->assertContains( 'field-' . $field_uuid, $wire_attrs['view']['fields'] );
		$this->assertSame( 'field-' . $field_uuid, $wire_attrs['view']['sort']['field'] );
		$this->assertSame( 'field-' . $field_uuid, $wire_attrs['view']['filters'][0]['field'] );
		$this->assertSame( $field_key, $wire_attrs['view']['filters'][0]['value'] );
		$this->assertArrayHasKey( 'field-' . $field_uuid, $wire_attrs['view']['calculations'] );
		$this->assertSame( 'field-' . $field_uuid, $wire_attrs['view']['groupByField'] );
		$this->assertArrayHasKey( 'field-' . $field_uuid, $wire_attrs['view']['layout']['styles'] );
		$this->assertContains( 'field-' . $field_uuid, $wire_attrs['view']['layout']['badgeFields'] );
		$this->assertContains( 'field-' . $field_uuid, $wire_attrs['view']['fieldsByType']['grid'] );
		$this->assertContains( 'title', $wire_attrs['view']['fields'] );
		$this->assertSame( $field_key, $wire_attrs['view']['settings']['literal'] );

		update_post_meta( $collection_id, Identity::META_KEY, wp_generate_uuid4() );
		$codec->import( $payload );
		$restored_collection_id = $this->posts_with_uuid( $collection_uuid )[0] ?? 0;
		$this->assertGreaterThan( 0, $restored_collection_id );

		$restored_attrs = $this->data_view_attrs( (string) get_post_field( 'post_content', $restored_collection_id ) );
		$this->assertSame( $restored_collection_id, $restored_attrs['collectionId'] );
		$this->assertContains( 'field-' . $field_id, $restored_attrs['view']['fields'] );
		$this->assertSame( 'field-' . $field_id, $restored_attrs['view']['sort']['field'] );
		$this->assertSame( 'field-' . $field_id, $restored_attrs['view']['filters'][0]['field'] );
		$this->assertSame( $field_key, $restored_attrs['view']['filters'][0]['value'] );
		$this->assertArrayHasKey( 'field-' . $field_id, $restored_attrs['view']['calculations'] );
		$this->assertSame( 'field-' . $field_id, $restored_attrs['view']['groupByField'] );
		$this->assertArrayHasKey( 'field-' . $field_id, $restored_attrs['view']['layout']['styles'] );
		$this->assertContains( 'field-' . $field_id, $restored_attrs['view']['layout']['badgeFields'] );
		$this->assertContains( 'title', $restored_attrs['view']['fields'] );
		$this->assertSame( $field_key, $restored_attrs['view']['settings']['literal'] );
	}

	public function test_media_references_translate_and_sideload(): void {
		$attachment_id = $this->create_image_attachment( 'Pixel' );
		$document_id   = $this->create_document( array( 'post_title' => 'Has media' ) );

		update_post_meta(
			$document_id,
			'cortext_document_icon',
			(string) wp_json_encode(
				array(
					'type' => 'image',
					'id'   => $attachment_id,
				)
			)
		);
		set_post_thumbnail( $document_id, $attachment_id );

		$img                = '<figure class="wp-block-image size-full"><img src="http://source.test/pixel.png" alt="" class="wp-image-' . $attachment_id . '"/></figure>';
		$content            = serialize_blocks(
			array(
				array(
					'blockName'    => 'core/image',
					'attrs'        => array(
						'id'       => $attachment_id,
						'sizeSlug' => 'full',
					),
					'innerBlocks'  => array(),
					'innerHTML'    => $img,
					'innerContent' => array( $img ),
				),
			)
		);
		$post               = get_post( $document_id );
		$post->post_content = $content;
		\WorDBless\Posts::init()->posts[ $document_id ]->post_content = $content;
		wp_cache_set( $document_id, $post, 'posts' );

		$attachment_uuid = (string) get_post_meta( $attachment_id, Identity::META_KEY, true );

		$codec   = new Codec();
		$payload = $codec->export();

		// The snapshot describes the file by hash; the bytes travel separately.
		$media = $payload['entities']['media'];
		$this->assertCount( 1, $media );
		$this->assertSame( $attachment_uuid, $media[0]['uuid'] );
		$this->assertSame( hash_file( 'sha256', (string) get_attached_file( $attachment_id ) ), $media[0]['sha256'] );
		$this->assertArrayNotHasKey( 'data', $media[0] );
		$payload = $this->with_media_bytes( $payload );

		// Every reference is carried as the UUID on the wire.
		$document_uuid = (string) get_post_meta( $document_id, Identity::META_KEY, true );
		$entity        = $this->find_entity( $payload, 'documents', $document_uuid );
		$this->assertSame(
			array(
				'type' => 'image',
				'uuid' => $attachment_uuid,
			),
			json_decode( (string) $entity['meta']['cortext_document_icon'], true )
		);
		$this->assertSame( $attachment_uuid, $entity['cover_uuid'] );
		$image_attrs = $this->block_attrs( (string) $entity['content'], 'core/image' );
		$this->assertSame( $attachment_uuid, $image_attrs['id'] );
		$this->assertStringContainsString( 'src="cortext-media://' . $attachment_uuid . '"', (string) $entity['content'] );
		$this->assertStringNotContainsString( 'source.test', (string) $entity['content'] );

		// A different site URL produces the exact same wire revision.
		$alternate_content  = str_replace( 'source.test', 'destination.test', $content );
		$post               = get_post( $document_id );
		$post->post_content = $alternate_content;
		\WorDBless\Posts::init()->posts[ $document_id ]->post_content = $alternate_content;
		wp_cache_set( $document_id, $post, 'posts' );
		$alternate_entity = $this->find_entity( $codec->export(), 'documents', $document_uuid );
		$this->assertSame( $entity['rev'], $alternate_entity['rev'] );

		// Simulate the destination not having the media or document yet: orphan
		// their source UUIDs so import creates destination-local records.
		update_post_meta( $attachment_id, Identity::META_KEY, wp_generate_uuid4() );
		update_post_meta( $document_id, Identity::META_KEY, wp_generate_uuid4() );

		$codec->import( $payload );

		$restored_document_id = $this->posts_with_uuid( $document_uuid )[0] ?? 0;
		$restored_icon        = json_decode( (string) get_post_meta( $restored_document_id, 'cortext_document_icon', true ), true );
		$sideloaded_id        = (int) ( $restored_icon['id'] ?? 0 );
		$this->assertGreaterThan( 0, $restored_document_id );
		$this->assertGreaterThan( 0, $sideloaded_id );
		$this->assertNotSame( $attachment_id, $sideloaded_id );
		$this->assertSame( $attachment_uuid, get_post_meta( $sideloaded_id, Identity::META_KEY, true ) );
		$this->assertSame( 'attachment', get_post_type( $sideloaded_id ) );
		$this->assertSame( $sideloaded_id, (int) get_post_thumbnail_id( $restored_document_id ) );

		$restored_image = $this->block_attrs(
			(string) get_post_field( 'post_content', $restored_document_id ),
			'core/image'
		);
		$this->assertSame( $sideloaded_id, $restored_image['id'] );
		$this->assertStringContainsString(
			(string) wp_get_attachment_image_url( $sideloaded_id, 'full' ),
			(string) get_post_field( 'post_content', $restored_document_id )
		);
	}

	public function test_existing_media_metadata_and_bytes_are_updated(): void {
		$attachment_id = $this->create_image_attachment( 'Original title' );
		$document_id   = $this->create_document( array( 'post_title' => 'Media owner' ) );
		set_post_thumbnail( $document_id, $attachment_id );
		update_post_meta( $attachment_id, '_wp_attachment_image_alt', 'Old alt' );

		$codec = new Codec();
		$codec->import( $codec->export() );
		$payload = $codec->export();
		$uuid    = (string) get_post_meta( $attachment_id, Identity::META_KEY, true );
		$file    = (string) get_attached_file( $attachment_id );
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Reading a local attachment fixture.
		$bytes         = (string) file_get_contents( $file );
		$updated_bytes = $bytes . 'updated';
		foreach ( $payload['entities']['media'] as &$media ) {
			if ( $media['uuid'] !== $uuid ) {
				continue;
			}
			$media['title']       = 'Updated title';
			$media['alt']         = '';
			$media['caption']     = 'Updated caption';
			$media['description'] = 'Updated description';
			// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- Encoding deterministic replacement bytes for the snapshot fixture.
			$media['data']   = base64_encode( $updated_bytes );
			$media['sha256'] = hash( 'sha256', $updated_bytes );
			$media['rev']    = $this->entity_hash_for_test( $media );
		}
		unset( $media );

		$result = $codec->import( $payload );

		$this->assertSame( array(), $result['errors'] );
		$this->assertSame( 'Updated title', get_post_field( 'post_title', $attachment_id ) );
		$this->assertSame( 'Updated caption', get_post_field( 'post_excerpt', $attachment_id ) );
		$this->assertSame( 'Updated description', get_post_field( 'post_content', $attachment_id ) );
		$this->assertSame( '', get_post_meta( $attachment_id, '_wp_attachment_image_alt', true ) );
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Reading the updated local attachment fixture.
		$actual_bytes = file_get_contents( $file );
		$this->assertSame( $updated_bytes, $actual_bytes );
	}

	public function test_oversized_media_leaves_its_dependent_document_unchanged(): void {
		$attachment_id = $this->create_image_attachment( 'Existing cover' );
		$document_id   = $this->create_document( array( 'post_title' => 'Local document' ) );
		set_post_thumbnail( $document_id, $attachment_id );

		$codec = new Codec();
		$codec->import( $codec->export() );
		$payload       = $codec->export();
		$document_uuid = (string) get_post_meta( $document_id, Identity::META_KEY, true );
		$base          = (string) get_post_meta( $document_id, Codec::REV_META_KEY, true );
		$media_uuid    = wp_generate_uuid4();

		$media        = array(
			'type'        => 'media',
			'uuid'        => $media_uuid,
			'filename'    => 'large-video.mp4',
			'mime_type'   => 'video/mp4',
			'title'       => 'Large video',
			'alt'         => '',
			'caption'     => '',
			'description' => '',
			'data'        => '',
			'oversized'   => true,
			'base_rev'    => '',
		);
		$media['rev'] = $this->entity_hash_for_test( $media );

		$payload['entities']['media'][] = $media;
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document_uuid !== $document['uuid'] ) {
				continue;
			}
			$document['title']      = 'Incoming document';
			$document['cover_uuid'] = $media_uuid;
			$document['rev']        = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		$result = $codec->import( $payload );

		$this->assertSame( 'Local document', get_post_field( 'post_title', $document_id ) );
		$this->assertSame( $attachment_id, (int) get_post_thumbnail_id( $document_id ) );
		$this->assertSame( $base, get_post_meta( $document_id, Codec::REV_META_KEY, true ) );
		$this->assertSame( array(), $this->posts_with_uuid( $media_uuid ) );
		$this->assertContains( $media_uuid, array_column( $result['errors'], 'uuid' ) );
		$this->assertContains( $document_uuid, array_column( $result['errors'], 'uuid' ) );
		$document_error = array_values( array_filter( $result['errors'], static fn( array $error ): bool => $document_uuid === $error['uuid'] ) )[0] ?? array();
		$this->assertSame( 'cortext_sync_media_dependency_unavailable', $document_error['code'] ?? '' );
		$this->assertSame( $media_uuid, $document_error['related_uuid'] ?? '' );
	}

	public function test_missing_media_leaves_an_existing_document_unchanged(): void {
		$attachment_id = $this->create_image_attachment( 'Existing cover' );
		$document_id   = $this->create_document( array( 'post_title' => 'Local document' ) );
		set_post_thumbnail( $document_id, $attachment_id );

		$codec = new Codec();
		$codec->import( $codec->export() );
		$payload       = $codec->export();
		$document_uuid = (string) get_post_meta( $document_id, Identity::META_KEY, true );
		$base          = (string) get_post_meta( $document_id, Codec::REV_META_KEY, true );
		$missing_uuid  = wp_generate_uuid4();
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document_uuid !== $document['uuid'] ) {
				continue;
			}
			$document['title']      = 'Incoming document';
			$document['cover_uuid'] = $missing_uuid;
			$document['rev']        = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		$result = $codec->import( $payload );

		$this->assertSame( 'Local document', get_post_field( 'post_title', $document_id ) );
		$this->assertSame( $attachment_id, (int) get_post_thumbnail_id( $document_id ) );
		$this->assertSame( $base, get_post_meta( $document_id, Codec::REV_META_KEY, true ) );
		$error = array_values( array_filter( $result['errors'], static fn( array $entry ): bool => $document_uuid === $entry['uuid'] ) )[0] ?? array();
		$this->assertSame( 'cortext_sync_media_dependency_unavailable', $error['code'] ?? '' );
		$this->assertSame( $missing_uuid, $error['related_uuid'] ?? '' );
	}

	public function test_existing_media_update_rolls_back_details_and_bytes_after_a_post_failure(): void {
		$attachment_id = $this->create_image_attachment( 'Original title' );
		$document_id   = $this->create_document( array( 'post_title' => 'Media owner' ) );
		set_post_thumbnail( $document_id, $attachment_id );
		update_post_meta( $attachment_id, '_wp_attachment_image_alt', 'Original alt' );

		$codec = new Codec();
		$codec->import( $codec->export() );
		$payload = $codec->export();
		$uuid    = (string) get_post_meta( $attachment_id, Identity::META_KEY, true );
		$base    = (string) get_post_meta( $attachment_id, Codec::REV_META_KEY, true );
		$file    = (string) get_attached_file( $attachment_id );
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Reading the attachment before the rollback test.
		$original_bytes = (string) file_get_contents( $file );
		foreach ( $payload['entities']['media'] as &$media ) {
			if ( $media['uuid'] !== $uuid ) {
				continue;
			}
			$media['title'] = 'Incoming title';
			$media['alt']   = 'Incoming alt';
			// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- Encoding deterministic replacement bytes for the rollback fixture.
			$media['data']   = base64_encode( $original_bytes . 'replacement' );
			$media['sha256'] = hash( 'sha256', $original_bytes . 'replacement' );
			$media['rev']    = $this->entity_hash_for_test( $media );
		}
		unset( $media );

		$failed_once = false;
		$reject      = static function ( bool $is_empty, array $postarr ) use ( &$failed_once, $attachment_id ): bool {
			if ( false === $failed_once && (int) ( $postarr['ID'] ?? 0 ) === $attachment_id ) {
				$failed_once = true;
				return true;
			}
			return $is_empty;
		};
		add_filter( 'wp_insert_post_empty_content', $reject, 10, 2 );
		$result = $codec->import( $payload );
		remove_filter( 'wp_insert_post_empty_content', $reject, 10 );

		$this->assertTrue( $failed_once );
		$this->assertContains( $uuid, array_column( $result['errors'], 'uuid' ) );
		$this->assertSame( 'Original title', get_post_field( 'post_title', $attachment_id ) );
		$this->assertSame( 'Original alt', get_post_meta( $attachment_id, '_wp_attachment_image_alt', true ) );
		$this->assertSame( $base, get_post_meta( $attachment_id, Codec::REV_META_KEY, true ) );
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Verifying that rollback restored the attachment bytes.
		$this->assertSame( $original_bytes, file_get_contents( $file ) );
	}

	public function test_new_media_create_failures_are_scoped_and_leave_no_partial_records(): void {
		$attachment_id = $this->create_image_attachment( 'Incoming media' );
		$document_id   = $this->create_document( array( 'post_title' => 'Incoming document' ) );
		set_post_thumbnail( $document_id, $attachment_id );
		$payload       = $this->with_media_bytes( ( new Codec() )->export() );
		$media_uuid    = (string) get_post_meta( $attachment_id, Identity::META_KEY, true );
		$document_uuid = (string) get_post_meta( $document_id, Identity::META_KEY, true );
		update_post_meta( $attachment_id, Identity::META_KEY, wp_generate_uuid4() );
		update_post_meta( $document_id, Identity::META_KEY, wp_generate_uuid4() );

		$fail_upload   = static fn(): string => 'Upload storage is unavailable.';
		add_filter( 'wp_upload_bits', $fail_upload );
		$upload_result = ( new Codec() )->import( $payload );
		remove_filter( 'wp_upload_bits', $fail_upload );
		$media_error = array_values( array_filter( $upload_result['errors'], static fn( array $error ): bool => $media_uuid === $error['uuid'] ) )[0] ?? array();
		$this->assertSame( 'cortext_sync_media_upload_failed', $media_error['code'] ?? '' );
		$this->assertContains( $document_uuid, array_column( $upload_result['errors'], 'uuid' ) );
		$this->assertSame( array(), $this->posts_with_uuid( $media_uuid ) );
		$this->assertSame( array(), $this->posts_with_uuid( $document_uuid ) );

		$upload_path   = (string) wp_upload_dir()['path'];
		$files_before  = glob( trailingslashit( $upload_path ) . '*' );
		$reject        = static fn( bool $is_empty, array $postarr ): bool => 'attachment' === (string) ( $postarr['post_type'] ?? '' ) || $is_empty;
		add_filter( 'wp_insert_post_empty_content', $reject, 10, 2 );
		$insert_result = ( new Codec() )->import( $payload );
		remove_filter( 'wp_insert_post_empty_content', $reject, 10 );
		$media_error = array_values( array_filter( $insert_result['errors'], static fn( array $error ): bool => $media_uuid === $error['uuid'] ) )[0] ?? array();
		$this->assertSame( 'cortext_sync_media_insert_failed', $media_error['code'] ?? '' );
		$this->assertContains( $document_uuid, array_column( $insert_result['errors'], 'uuid' ) );
		$this->assertSame( array(), $this->posts_with_uuid( $media_uuid ) );
		$this->assertSame( array(), $this->posts_with_uuid( $document_uuid ) );
		$this->assertSame( $files_before, glob( trailingslashit( $upload_path ) . '*' ) );
	}

	public function test_media_filename_differences_do_not_create_a_persistent_delta(): void {
		$attachment_id = $this->create_image_attachment( 'Shared image' );
		$document_id   = $this->create_document( array( 'post_title' => 'Media owner' ) );
		set_post_thumbnail( $document_id, $attachment_id );

		$codec = new Codec();
		$codec->import( $codec->export() );
		$payload        = $codec->export();
		$uuid           = (string) get_post_meta( $attachment_id, Identity::META_KEY, true );
		$local_filename = wp_basename( (string) get_attached_file( $attachment_id ) );
		foreach ( $payload['entities']['media'] as &$media ) {
			if ( $media['uuid'] !== $uuid ) {
				continue;
			}
			$media['filename'] = 'renamed-on-peer.png';
			$media['rev']      = $this->entity_hash_for_test( $media );
		}
		unset( $media );

		$first  = $codec->import( $payload );
		$second = $codec->import( $payload );
		$media  = $this->find_entity( $codec->export(), 'media', $uuid );

		$this->assertSame( array(), $first['conflicts'] );
		$this->assertSame( array(), $second['conflicts'] );
		$this->assertSame( $local_filename, $media['filename'] );
		$this->assertSame( $media['rev'], $codec->revision_for_uuid( $uuid ) );
	}

	public function test_frozen_directional_media_snapshots_converge_after_a_one_sided_change(): void {
		$attachment_id = $this->create_image_attachment( 'Base title' );
		$document_id   = $this->create_document( array( 'post_title' => 'Media owner' ) );
		set_post_thumbnail( $document_id, $attachment_id );

		$codec = new Codec();
		$codec->import( $codec->export() );
		$base_snapshot = $codec->export();
		$base_rev      = (string) get_post_meta( $attachment_id, Codec::REV_META_KEY, true );
		$uuid          = (string) get_post_meta( $attachment_id, Identity::META_KEY, true );

		wp_update_post(
			array(
				'ID'         => $attachment_id,
				'post_title' => 'Changed on A',
			)
		);
		$changed_snapshot = $codec->export();

		$first_result = $codec->import( $base_snapshot );
		$this->assertSame( 'Changed on A', get_post_field( 'post_title', $attachment_id ) );
		$this->assertSame( $base_rev, get_post_meta( $attachment_id, Codec::REV_META_KEY, true ) );
		$this->assertContains( $uuid, array_column( $first_result['kept'], 'uuid' ) );

		wp_update_post(
			array(
				'ID'         => $attachment_id,
				'post_title' => 'Base title',
			)
		);
		update_post_meta( $attachment_id, Codec::REV_META_KEY, $base_rev );
		$second_result = $codec->import( $changed_snapshot );
		$changed_media = $this->find_entity( $changed_snapshot, 'media', $uuid );

		$this->assertSame( 'Changed on A', get_post_field( 'post_title', $attachment_id ) );
		$this->assertSame( $changed_media['rev'], get_post_meta( $attachment_id, Codec::REV_META_KEY, true ) );
		$this->assertSame( array(), $second_result['errors'] );
		$this->assertContains( $uuid, array_column( $second_result['accepted'], 'uuid' ) );
	}

	public function test_concurrent_media_changes_are_reported_without_overwriting_either_side(): void {
		$attachment_id = $this->create_image_attachment( 'Base title' );
		$document_id   = $this->create_document( array( 'post_title' => 'Media owner' ) );
		set_post_thumbnail( $document_id, $attachment_id );

		$codec = new Codec();
		$codec->import( $codec->export() );
		$base_rev = (string) get_post_meta( $attachment_id, Codec::REV_META_KEY, true );
		$uuid     = (string) get_post_meta( $attachment_id, Identity::META_KEY, true );

		wp_update_post(
			array(
				'ID'         => $attachment_id,
				'post_title' => 'Changed on A',
			)
		);
		$first_snapshot = $codec->export();
		wp_update_post(
			array(
				'ID'         => $attachment_id,
				'post_title' => 'Changed on B',
			)
		);
		update_post_meta( $attachment_id, Codec::REV_META_KEY, $base_rev );
		$second_snapshot = $codec->export();

		wp_update_post(
			array(
				'ID'         => $attachment_id,
				'post_title' => 'Changed on A',
			)
		);
		update_post_meta( $attachment_id, Codec::REV_META_KEY, $base_rev );
		$first_result = $codec->import( $second_snapshot );
		$this->assertSame( 'Changed on A', get_post_field( 'post_title', $attachment_id ) );
		$this->assertContains( $uuid, array_column( $first_result['conflicts'], 'uuid' ) );

		wp_update_post(
			array(
				'ID'         => $attachment_id,
				'post_title' => 'Changed on B',
			)
		);
		update_post_meta( $attachment_id, Codec::REV_META_KEY, $base_rev );
		$second_result = $codec->import( $first_snapshot );
		$this->assertSame( 'Changed on B', get_post_field( 'post_title', $attachment_id ) );
		$this->assertContains( $uuid, array_column( $second_result['conflicts'], 'uuid' ) );
	}

	public function test_snapshots_are_pruned_to_the_retention_limit(): void {
		add_filter( 'cortext_sync_snapshot_retention', static fn(): int => 3 );

		$store   = new SnapshotStore();
		$created = array();
		for ( $i = 0; $i < 5; $i++ ) {
			$metadata  = $store->create( array( 'schema_version' => Codec::SCHEMA_VERSION ) );
			$created[] = $metadata['snapshot_id'];
		}

		remove_all_filters( 'cortext_sync_snapshot_retention' );

		$surviving = array_values( array_filter( $created, static fn( string $id ): bool => null !== $store->get( $id ) ) );
		$this->assertSame( array_slice( $created, 2 ), $surviving );
		$this->assertNotContains( $created[0], $surviving );
	}

	public function test_document_state_resolves_a_uuid_to_this_site(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$doc_id = $this->create_document( array( 'post_title' => 'Live' ) );
		update_post_meta( $doc_id, '_crdt_document', '{"document":"AQ==","updateId":0}' );
		$uuid = (string) get_post_meta( $doc_id, Identity::META_KEY, true );

		$found = rest_get_server()->dispatch( new WP_REST_Request( 'GET', '/cortext/v1/sync/documents/' . $uuid ) );
		$this->assertSame( 200, $found->get_status() );
		$this->assertSame( $doc_id, $found->get_data()['post_id'] );
		$this->assertSame( '{"document":"AQ==","updateId":0}', $found->get_data()['crdt'] );

		$missing = rest_get_server()->dispatch( new WP_REST_Request( 'GET', '/cortext/v1/sync/documents/' . wp_generate_uuid4() ) );
		$this->assertSame( 404, $missing->get_status() );
	}

	public function test_change_marker_moves_only_for_synced_changes(): void {
		$marker = new ChangeMarker();
		$marker->register();
		$doc_id = $this->create_document( array( 'post_title' => 'Tracked' ) );
		$marker->flush();
		$after_create = ChangeMarker::current();
		$this->assertNotSame( '', $after_create );

		// Sync bookkeeping, collaboration state and edit locks don't count.
		update_option( ChangeMarker::OPTION_KEY, 'quiet', false );
		update_post_meta( $doc_id, Codec::REV_META_KEY, str_repeat( 'a', 64 ) );
		update_post_meta( $doc_id, '_crdt_document', '{"document":"AQ==","updateId":0}' );
		update_post_meta( $doc_id, '_edit_lock', '1:1' );
		$marker->flush();
		$this->assertSame( 'quiet', ChangeMarker::current() );

		// A property value does.
		update_post_meta( $doc_id, 'field-12', 'New value' );
		$marker->flush();
		$this->assertNotSame( 'quiet', ChangeMarker::current() );

		wp_set_current_user( $this->create_user( 'administrator' ) );
		$response = rest_get_server()->dispatch( new WP_REST_Request( 'GET', '/cortext/v1/sync/changes' ) );
		$this->assertSame( ChangeMarker::current(), $response->get_data()['changed_at'] );
	}

	public function test_seed_crdt_stores_the_state_without_touching_the_document(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$content = '<!-- wp:paragraph --><p>Shared</p><!-- /wp:paragraph -->';
		$doc_id  = $this->create_document(
			array(
				'post_title'   => 'Seeded',
				'post_content' => $content,
			)
		);
		$uuid    = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$blob    = (string) wp_json_encode(
			array(
				'document' => 'AQIDBA==',
				'updateId' => 0,
			)
		);
		$rev     = 'a' . str_repeat( '0', 63 );
		update_post_meta( $doc_id, Codec::REV_META_KEY, $rev );
		$seed = function ( string $expected_doc, string $expected_content ) use ( $uuid, $blob ): int {
			$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt/seed' );
			$request->set_body_params(
				array(
					'uuid'                  => $uuid,
					'doc'                   => $blob,
					'expected_doc_hash'     => hash( 'sha256', $expected_doc ),
					'expected_content_hash' => hash( 'sha256', $expected_content ),
				)
			);
			return rest_get_server()->dispatch( $request )->get_status();
		};

		// The content changed since the snapshot.
		$this->assertSame( 409, $seed( '', 'Old content' ) );
		$this->assertSame( '', get_post_meta( $doc_id, '_crdt_document', true ) );

		$this->assertSame( 200, $seed( '', $content ) );
		$this->assertSame( $blob, get_post_meta( $doc_id, '_crdt_document', true ) );
		$this->assertSame( $content, (string) get_post_field( 'post_content', $doc_id ) );
		$this->assertSame( $rev, get_post_meta( $doc_id, Codec::REV_META_KEY, true ) );

		// A state saved since the snapshot is never replaced.
		$this->assertSame( 409, $seed( '', $content ) );
	}

	public function test_seed_crdt_refuses_content_that_cannot_merge(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$content = '<!-- wp:html --><p>Raw</p><!-- /wp:html -->';
		$doc_id  = $this->create_document( array( 'post_content' => $content ) );
		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt/seed' );
		$request->set_body_params(
			array(
				'uuid'                  => (string) get_post_meta( $doc_id, Identity::META_KEY, true ),
				'doc'                   => (string) wp_json_encode(
					array(
						'document' => 'AQIDBA==',
						'updateId' => 0,
					)
				),
				'expected_doc_hash'     => hash( 'sha256', '' ),
				'expected_content_hash' => hash( 'sha256', $content ),
			)
		);

		$this->assertSame( 409, rest_get_server()->dispatch( $request )->get_status() );
		$this->assertSame( '', get_post_meta( $doc_id, '_crdt_document', true ) );
	}

	public function test_save_crdt_writes_merged_blob_by_uuid(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$doc_id           = $this->create_document( array( 'post_title' => 'Mergeable' ) );
		$uuid             = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$blob             = (string) wp_json_encode(
			array(
				'document' => 'AQIDBA==',
				'updateId' => 0,
			)
		);
		$content          = '<!-- wp:paragraph {"metadata":{"name":"C:\\\\tmp"}} --><p>Merged</p><!-- /wp:paragraph -->';
		$previous_blob    = (string) wp_json_encode(
			array(
				'document' => 'T0xE',
				'updateId' => 0,
			)
		);
		$previous_content = (string) get_post_field( 'post_content', $doc_id, 'raw' );
		update_post_meta( $doc_id, '_crdt_document', $previous_blob );
		\WorDBless\Posts::init()->posts[ $doc_id ]->post_modified = '2000-01-01 00:00:00';
		clean_post_cache( $doc_id );
		$updated_by_hook = false;
		$on_post_updated = static function ( int $post_id ) use ( &$updated_by_hook, $doc_id ): void {
			if ( $doc_id === $post_id ) {
				$updated_by_hook = true;
			}
		};
		add_action( 'post_updated', $on_post_updated, 10, 1 );

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$request->set_body_params(
			$this->crdt_request_body( $uuid, $blob, $content, $previous_blob, $previous_content )
		);
		$response = rest_get_server()->dispatch( $request );
		remove_action( 'post_updated', $on_post_updated, 10 );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( $doc_id, $response->get_data()['post_id'] );
		$this->assertTrue( $updated_by_hook );
		$this->assertNotSame( '2000-01-01 00:00:00', get_post( $doc_id )->post_modified );
		$this->assertSame( $blob, get_post_meta( $doc_id, '_crdt_document', true ) );
		$this->assertSame( $content, (string) get_post_field( 'post_content', $doc_id ) );
		$stored_entity = $this->find_entity( ( new Codec() )->export(), 'documents', $uuid );
		$this->assertSame( $stored_entity['rev'], get_post_meta( $doc_id, Codec::REV_META_KEY, true ) );
		$this->assertSame( $stored_entity['rev'], $stored_entity['base_rev'] );
		$this->assertSame(
			array(
				'room'   => 'postType/' . Document::POST_TYPE . ':' . $doc_id,
				'update' => array(
					'client_id' => SyncStorageSpy::$updates[0]['update']['client_id'],
					'data'      => 'AQIDBA==',
					'type'      => 'update',
				),
			),
			SyncStorageSpy::$updates[0]
		);

		$missing = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$missing->set_body_params(
			$this->crdt_request_body( wp_generate_uuid4(), $blob, $content, $blob, $content )
		);
		$this->assertSame( 404, rest_get_server()->dispatch( $missing )->get_status() );

		$invalid_content = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$invalid_content->set_body_params(
			array(
				'uuid'                  => $uuid,
				'doc'                   => $blob,
				'content'               => array( 'not', 'content' ),
				'expected_doc_hash'     => hash( 'sha256', $blob ),
				'expected_content_hash' => hash( 'sha256', $content ),
			)
		);
		$this->assertSame( 400, rest_get_server()->dispatch( $invalid_content )->get_status() );

		$invalid_doc = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$invalid_doc->set_body_params(
			array(
				'uuid'                  => $uuid,
				'doc'                   => '{"document":[],"updateId":0}',
				'content'               => 'Corrupt',
				'expected_doc_hash'     => hash( 'sha256', $blob ),
				'expected_content_hash' => hash( 'sha256', $content ),
			)
		);
		$this->assertSame( 400, rest_get_server()->dispatch( $invalid_doc )->get_status() );
		$this->assertSame( $content, (string) get_post_field( 'post_content', $doc_id ) );
	}

	public function test_save_crdt_does_not_export_or_repair_unrelated_entities(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$previous_content = '<!-- wp:paragraph --><p>Before</p><!-- /wp:paragraph -->';
		$merged_content   = '<!-- wp:paragraph --><p>After</p><!-- /wp:paragraph -->';
		$doc_id           = $this->create_document(
			array(
				'post_title'   => 'Focused revision',
				'post_content' => $previous_content,
			)
		);
		$unrelated_id     = $this->create_document( array( 'post_title' => 'Unrelated' ) );
		$uuid             = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$previous_blob    = (string) wp_json_encode( array( 'document' => 'QkVGT1JF' ) );
		$merged_blob      = (string) wp_json_encode( array( 'document' => 'QUZURVI=' ) );
		update_post_meta( $doc_id, '_crdt_document', $previous_blob );
		delete_post_meta( $unrelated_id, Identity::META_KEY );

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$request->set_body_params(
			$this->crdt_request_body( $uuid, $merged_blob, $merged_content, $previous_blob, $previous_content )
		);
		$response = rest_get_server()->dispatch( $request );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( '', get_post_meta( $unrelated_id, Identity::META_KEY, true ) );
	}

	public function test_save_crdt_rolls_back_content_rejected_by_wordpress(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$previous_content = '<!-- wp:paragraph --><p>Before</p><!-- /wp:paragraph -->';
		$doc_id           = $this->create_document(
			array(
				'post_title'   => 'Sanitized merge',
				'post_content' => $previous_content,
			)
		);
		$uuid             = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$previous_blob    = (string) wp_json_encode( array( 'document' => 'QkVGT1JF' ) );
		$merged_blob      = (string) wp_json_encode( array( 'document' => 'TUVSR0VE' ) );
		update_post_meta( $doc_id, '_crdt_document', $previous_blob );
		update_post_meta( $doc_id, Codec::REV_META_KEY, 'previous-revision' );

		$editor_id = $this->create_user( 'editor' );
		get_userdata( $editor_id )->add_cap( 'manage_options' );
		wp_set_current_user( $editor_id );
		$unsafe_content = '<!-- wp:paragraph --><p>Merged<script>alert(1)</script></p><!-- /wp:paragraph -->';
		$sanitize       = static fn( string $value ): string => wp_kses_post( $value );
		add_filter( 'content_save_pre', $sanitize, 20 );
		$request        = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$request->set_body_params(
			$this->crdt_request_body( $uuid, $merged_blob, $unsafe_content, $previous_blob, $previous_content )
		);
		$response = rest_get_server()->dispatch( $request );
		remove_filter( 'content_save_pre', $sanitize, 20 );

		$this->assertSame( 500, $response->get_status() );
		$this->assertSame( 'cortext_sync_crdt_store_failed', $response->get_data()['code'] );
		$this->assertSame( $previous_content, (string) get_post_field( 'post_content', $doc_id ) );
		$this->assertSame( $previous_blob, get_post_meta( $doc_id, '_crdt_document', true ) );
		$this->assertSame( 'previous-revision', get_post_meta( $doc_id, Codec::REV_META_KEY, true ) );
		$this->assertSame( array(), SyncStorageSpy::$updates );
	}

	public function test_save_crdt_rejects_non_portable_blocks_without_changes(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$previous_content = '<!-- wp:paragraph --><p>Before</p><!-- /wp:paragraph -->';
		$doc_id           = $this->create_document(
			array(
				'post_title'   => 'Protected merge',
				'post_content' => $previous_content,
			)
		);
		$uuid             = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$previous_blob    = (string) wp_json_encode(
			array(
				'document' => 'T0xE',
				'updateId' => 1,
			)
		);
		$new_blob         = (string) wp_json_encode(
			array(
				'document' => 'TkVX',
				'updateId' => 2,
			)
		);
		update_post_meta( $doc_id, '_crdt_document', $previous_blob );

		$cases = array(
			'data view'        => '<!-- wp:cortext/data-view {"collectionId":12} /-->',
			'media'            => '<!-- wp:image {"id":34} /-->',
			'pattern'          => '<!-- wp:pattern {"slug":"theme/example"} /-->',
			'reusable block'   => '<!-- wp:block {"ref":56} /-->',
			'unknown block'    => '<!-- wp:plugin/example /-->',
			'nested data view' => '<!-- wp:group --><div class="wp-block-group"><!-- wp:cortext/data-view {"collectionId":12} /--></div><!-- /wp:group -->',
			'group background' => '<!-- wp:group {"style":{"background":{"backgroundImage":{"url":"https://remote.example/image.jpg","id":78}}}} --><div class="wp-block-group"></div><!-- /wp:group -->',
			'block binding'    => '<!-- wp:paragraph {"metadata":{"bindings":{"content":{"source":"core/post-meta","args":{"key":"subtitle"}}}}} --><p>Bound</p><!-- /wp:paragraph -->',
		);

		foreach ( $cases as $label => $content ) {
			$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
			$request->set_body_params(
				$this->crdt_request_body( $uuid, $new_blob, $content, $previous_blob, $previous_content )
			);
			$response = rest_get_server()->dispatch( $request );

			$this->assertSame( 409, $response->get_status(), $label );
			$this->assertSame( 'cortext_sync_crdt_not_portable', $response->get_data()['code'], $label );
			$this->assertSame( $previous_content, (string) get_post_field( 'post_content', $doc_id ), $label );
			$this->assertSame( $previous_blob, get_post_meta( $doc_id, '_crdt_document', true ), $label );
		}
		$this->assertSame( array(), SyncStorageSpy::$updates );
	}

	public function test_save_crdt_rejects_changes_after_capture(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$captured_content   = '<!-- wp:paragraph --><p>Captured</p><!-- /wp:paragraph -->';
		$concurrent_content = '<!-- wp:paragraph --><p>Concurrent</p><!-- /wp:paragraph -->';
		$doc_id             = $this->create_document(
			array(
				'post_title'   => 'Optimistic merge',
				'post_content' => $captured_content,
			)
		);
		$uuid               = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$captured_blob      = (string) wp_json_encode( array( 'document' => 'Q0FQVFVS' ) );
		$concurrent_blob    = (string) wp_json_encode( array( 'document' => 'Q09OQ1VSUkVOVA==' ) );
		$merged_blob        = (string) wp_json_encode( array( 'document' => 'TUVSR0VE' ) );
		update_post_meta( $doc_id, '_crdt_document', $captured_blob );

		wp_update_post(
			array(
				'ID'           => $doc_id,
				'post_content' => wp_slash( $concurrent_content ),
			)
		);
		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$request->set_body_params(
			$this->crdt_request_body( $uuid, $merged_blob, $captured_content, $captured_blob, $captured_content )
		);
		$response = rest_get_server()->dispatch( $request );
		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( 'cortext_sync_crdt_changed', $response->get_data()['code'] );
		$this->assertSame( $concurrent_content, (string) get_post_field( 'post_content', $doc_id ) );
		$this->assertSame( $captured_blob, get_post_meta( $doc_id, '_crdt_document', true ) );

		wp_update_post(
			array(
				'ID'           => $doc_id,
				'post_content' => wp_slash( $captured_content ),
			)
		);
		update_post_meta( $doc_id, '_crdt_document', $concurrent_blob );
		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$request->set_body_params(
			$this->crdt_request_body( $uuid, $merged_blob, $captured_content, $captured_blob, $captured_content )
		);
		$response = rest_get_server()->dispatch( $request );
		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( 'cortext_sync_crdt_changed', $response->get_data()['code'] );
		$this->assertSame( $captured_content, (string) get_post_field( 'post_content', $doc_id ) );
		$this->assertSame( $concurrent_blob, get_post_meta( $doc_id, '_crdt_document', true ) );
		$this->assertSame( array(), SyncStorageSpy::$updates );
	}

	public function test_save_crdt_rolls_back_hook_changes_that_break_the_pair(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$previous_content   = '<!-- wp:paragraph --><p>Captured</p><!-- /wp:paragraph -->';
		$concurrent_content = '<!-- wp:paragraph --><p>captured</p><!-- /wp:paragraph -->';
		$doc_id             = $this->create_document(
			array(
				'post_title'   => 'Racing merge',
				'post_content' => $previous_content,
			)
		);
		$uuid               = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$previous_blob      = (string) wp_json_encode( array( 'document' => 'QkVGT1JF' ) );
		$merged_blob        = (string) wp_json_encode( array( 'document' => 'QUZURVI=' ) );
		update_post_meta( $doc_id, '_crdt_document', $previous_blob );

		$changed = false;
		add_action(
			'updated_post_meta',
			static function ( int $meta_id, int $object_id, string $meta_key ) use ( &$changed, $doc_id, $concurrent_content ): void {
				if ( $changed || $object_id !== $doc_id || '_crdt_document' !== $meta_key ) {
					return;
				}
				$changed = true;
				wp_update_post(
					array(
						'ID'           => $doc_id,
						'post_content' => wp_slash( $concurrent_content ),
					)
				);
			},
			20,
			3
		);

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$request->set_body_params(
			$this->crdt_request_body(
				$uuid,
				$merged_blob,
				'<!-- wp:paragraph --><p>Merged</p><!-- /wp:paragraph -->',
				$previous_blob,
				$previous_content
			)
		);
		$response = rest_get_server()->dispatch( $request );

		$this->assertTrue( $changed );
		$this->assertSame( 500, $response->get_status() );
		$this->assertSame( 'cortext_sync_crdt_store_failed', $response->get_data()['code'] );
		$this->assertSame( $previous_content, (string) get_post_field( 'post_content', $doc_id ) );
		$this->assertSame( $previous_blob, get_post_meta( $doc_id, '_crdt_document', true ) );
		$this->assertSame( array(), SyncStorageSpy::$updates );
	}

	public function test_save_crdt_verifies_the_content_and_meta_pair_before_publish(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$previous_content = '<!-- wp:paragraph --><p>Before</p><!-- /wp:paragraph -->';
		$merged_content   = '<!-- wp:paragraph --><p>Merged</p><!-- /wp:paragraph -->';
		$doc_id           = $this->create_document(
			array(
				'post_title'   => 'Pair check',
				'post_content' => $previous_content,
			)
		);
		$uuid             = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$previous_blob    = (string) wp_json_encode( array( 'document' => 'QkVGT1JF' ) );
		$merged_blob      = (string) wp_json_encode( array( 'document' => 'TUVSR0VE' ) );
		$concurrent_blob  = (string) wp_json_encode( array( 'document' => 'Q09OQ1VSUkVOVA==' ) );
		update_post_meta( $doc_id, '_crdt_document', $previous_blob );
		update_post_meta( $doc_id, Codec::REV_META_KEY, 'previous-revision' );

		$changed = false;
		add_action(
			'updated_post_meta',
			static function ( int $meta_id, int $object_id, string $meta_key ) use ( &$changed, $doc_id, $concurrent_blob ): void {
				if ( $changed || $object_id !== $doc_id || Codec::REV_META_KEY !== $meta_key ) {
					return;
				}
				$changed = true;
				update_post_meta( $doc_id, '_crdt_document', $concurrent_blob );
			},
			20,
			3
		);

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$request->set_body_params(
			$this->crdt_request_body( $uuid, $merged_blob, $merged_content, $previous_blob, $previous_content )
		);
		$response = rest_get_server()->dispatch( $request );

		$this->assertTrue( $changed );
		$this->assertSame( 500, $response->get_status() );
		$this->assertSame( 'cortext_sync_crdt_store_failed', $response->get_data()['code'] );
		$this->assertSame( $previous_content, (string) get_post_field( 'post_content', $doc_id ) );
		$this->assertSame( $previous_blob, get_post_meta( $doc_id, '_crdt_document', true ) );
		$this->assertSame( array(), SyncStorageSpy::$updates );
	}

	public function test_save_crdt_rolls_back_content_meta_and_revision_when_publish_fails(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$previous_content = '<!-- wp:paragraph --><p>Before</p><!-- /wp:paragraph -->';
		$doc_id           = $this->create_document(
			array(
				'post_title'   => 'Atomic merge',
				'post_content' => $previous_content,
			)
		);
		$uuid             = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$previous_blob    = (string) wp_json_encode(
			array(
				'document' => 'T0xE',
				'updateId' => 1,
			)
		);
		$new_blob         = (string) wp_json_encode(
			array(
				'document' => 'TkVX',
				'updateId' => 2,
			)
		);
		update_post_meta( $doc_id, '_crdt_document', $previous_blob );
		update_post_meta( $doc_id, Codec::REV_META_KEY, 'previous-revision' );
		SyncStorageSpy::$fail_updates = true;

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$request->set_body_params(
			$this->crdt_request_body(
				$uuid,
				$new_blob,
				'<!-- wp:paragraph --><p>After</p><!-- /wp:paragraph -->',
				$previous_blob,
				$previous_content
			)
		);
		$response = rest_get_server()->dispatch( $request );

		$this->assertSame( 500, $response->get_status() );
		$this->assertSame( 'cortext_sync_crdt_publish_failed', $response->get_data()['code'] );
		$this->assertSame( $previous_content, (string) get_post_field( 'post_content', $doc_id ) );
		$this->assertSame( $previous_blob, get_post_meta( $doc_id, '_crdt_document', true ) );
		$this->assertSame( 'previous-revision', get_post_meta( $doc_id, Codec::REV_META_KEY, true ) );
	}

	public function test_save_crdt_transaction_rolls_back_hook_writes_when_publish_fails(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$previous_content   = '<!-- wp:paragraph --><p>Before</p><!-- /wp:paragraph -->';
		$concurrent_content = '<!-- wp:paragraph --><p>Concurrent</p><!-- /wp:paragraph -->';
		$doc_id             = $this->create_document(
			array(
				'post_title'   => 'Rollback race',
				'post_content' => $previous_content,
			)
		);
		$uuid               = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$previous_blob      = (string) wp_json_encode( array( 'document' => 'QkVGT1JF' ) );
		$merged_blob        = (string) wp_json_encode( array( 'document' => 'TUVSR0VE' ) );
		$concurrent_blob    = (string) wp_json_encode( array( 'document' => 'Q09OQ1VSUkVOVA==' ) );
		update_post_meta( $doc_id, '_crdt_document', $previous_blob );
		SyncStorageSpy::$fail_updates  = true;
		SyncStorageSpy::$before_update = static function () use ( $doc_id, $concurrent_content, $concurrent_blob ): void {
			wp_update_post(
				array(
					'ID'           => $doc_id,
					'post_content' => wp_slash( $concurrent_content ),
				)
			);
			update_post_meta( $doc_id, '_crdt_document', $concurrent_blob );
		};

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/crdt' );
		$request->set_body_params(
			$this->crdt_request_body(
				$uuid,
				$merged_blob,
				'<!-- wp:paragraph --><p>Merged</p><!-- /wp:paragraph -->',
				$previous_blob,
				$previous_content
			)
		);
		$response = rest_get_server()->dispatch( $request );

		$this->assertSame( 500, $response->get_status() );
		$this->assertSame( 'cortext_sync_crdt_publish_failed', $response->get_data()['code'] );
		$this->assertSame( $previous_content, (string) get_post_field( 'post_content', $doc_id ) );
		$this->assertSame( $previous_blob, get_post_meta( $doc_id, '_crdt_document', true ) );
	}

	public function test_import_does_not_seed_crdt_blob_into_new_document(): void {
		$doc_id = $this->create_document( array( 'post_title' => 'Seedling' ) );
		$uuid   = (string) get_post_meta( $doc_id, Identity::META_KEY, true );

		$codec   = new Codec();
		$payload = $codec->export();

		$blob = (string) wp_json_encode(
			array(
				'document' => 'SEED',
				'updateId' => 0,
			)
		);
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] === $uuid ) {
				$document['crdt'] = $blob;
			}
		}
		unset( $document );

		update_post_meta( $doc_id, Identity::META_KEY, wp_generate_uuid4() );
		$codec->import( $payload );

		$imported_id = $this->posts_with_uuid( $uuid )[0] ?? 0;
		$this->assertGreaterThan( 0, $imported_id );
		$this->assertNotSame( $doc_id, $imported_id );
		$this->assertSame( '', get_post_meta( $imported_id, '_crdt_document', true ) );
	}

	public function test_marked_crdt_document_waits_for_the_atomic_crdt_save(): void {
		$doc_id = $this->create_document(
			array(
				'post_title'   => 'Shared',
				'post_content' => 'Base',
			)
		);
		$codec  = new Codec();
		$codec->import( $codec->export() );

		$local_crdt = (string) wp_json_encode(
			array(
				'document' => 'LOCAL',
				'updateId' => 1,
			)
		);
		update_post_meta( $doc_id, '_crdt_document', $local_crdt );

		$payload = $codec->export();
		$uuid    = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] !== $uuid ) {
				continue;
			}
			$document['content']              = 'Remote edit';
			$document['crdt']                 = (string) wp_json_encode(
				array(
					'document' => 'REMOTE',
					'updateId' => 2,
				)
			);
			$document['crdt_merge_available'] = true;
			$document['rev']                  = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		$result   = $codec->import( $payload );
		$conflict = array_values(
			array_filter(
				$result['conflicts'],
				static fn( array $entry ): bool => $entry['uuid'] === $uuid
			)
		)[0] ?? array();

		$this->assertSame( 0, $result['applied'] );
		$this->assertSame( 1, $result['skipped'] );
		$this->assertSame( 'merge_pending', $conflict['action'] ?? '' );
		$this->assertSame( 'Base', get_post_field( 'post_content', $doc_id ) );
		$this->assertSame( $local_crdt, get_post_meta( $doc_id, '_crdt_document', true ) );
	}

	public function test_unmarked_one_sided_crdt_content_change_applies_and_drops_stale_state(): void {
		$doc_id = $this->create_document(
			array(
				'post_title'   => 'Shared',
				'post_content' => 'Base',
			)
		);
		$codec  = new Codec();
		$codec->import( $codec->export() );

		$local_crdt = (string) wp_json_encode(
			array(
				'document' => 'LOCAL',
				'updateId' => 1,
			)
		);
		update_post_meta( $doc_id, '_crdt_document', $local_crdt );

		$payload = $codec->export();
		$uuid    = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] !== $uuid ) {
				continue;
			}
			$document['content']      = 'Remote edit';
			$document['modified_gmt'] = '2000-01-01 00:00:00';
			$document['crdt']         = (string) wp_json_encode(
				array(
					'document' => 'REMOTE',
					'updateId' => 2,
				)
			);
			$document['rev']          = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		// Only the remote changed, so its edit applies even when the local copy
		// was saved later. No conflict copy is made.
		$result = $codec->import( $payload );

		$this->assertSame( array(), $result['conflicts'] );
		$this->assertSame( 'Remote edit', get_post_field( 'post_content', $doc_id ) );
		$this->assertSame( '', get_post_meta( $doc_id, '_crdt_document', true ) );
		$this->assertContains( $uuid, array_column( $result['accepted'], 'uuid' ) );
	}

	public function test_crdt_content_conflict_defers_to_merge_without_copying(): void {
		$doc_id = $this->create_document(
			array(
				'post_title'   => 'Shared doc',
				'post_content' => 'Base',
			)
		);
		$blob   = (string) wp_json_encode(
			array(
				'document' => 'LOCAL',
				'updateId' => 0,
			)
		);
		update_post_meta( $doc_id, '_crdt_document', $blob );

		$codec   = new Codec();
		$payload = $codec->export();
		$uuid    = (string) get_post_meta( $doc_id, Identity::META_KEY, true );

		// The blob travels in the wire entity.
		$this->assertSame( $blob, $this->find_entity( $payload, 'documents', $uuid )['crdt'] );

		$codec->import( $payload );

		// Both sides edit the content since the shared base.
		wp_update_post(
			array(
				'ID'           => $doc_id,
				'post_content' => 'Local edit',
			)
		);
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] !== $uuid ) {
				continue;
			}
			$document['base_rev'] = (string) get_post_meta( $doc_id, Codec::REV_META_KEY, true );
			$document['content']  = 'Remote edit';
			unset( $document['crdt'] );
			$document['crdt_merge_available'] = true;
			$document['rev']                  = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		$result   = $codec->import( $payload );
		$conflict = null;
		foreach ( $result['conflicts'] as $entry ) {
			if ( $entry['uuid'] === $uuid ) {
				$conflict = $entry;
			}
		}

		$this->assertNotNull( $conflict );
		$this->assertSame( 'merge_pending', $conflict['action'] );
		$this->assertSame( $doc_id, $conflict['post_id'] );

		// Local content is left for the out-of-band merge; no conflict copy made.
		$this->assertSame( 'Local edit', get_post_field( 'post_content', $doc_id ) );
		$this->assertCount( 1, $this->posts_with_uuid( $uuid ) );
	}

	public function test_unmarked_crdt_conflict_creates_copy_without_importing_blob(): void {
		$doc_id     = $this->create_document(
			array(
				'post_title'   => 'Shared doc',
				'post_content' => 'Base',
			)
		);
		$local_crdt = (string) wp_json_encode(
			array(
				'document' => 'LOCAL',
				'updateId' => 0,
			)
		);
		update_post_meta( $doc_id, '_crdt_document', $local_crdt );

		$codec   = new Codec();
		$payload = $codec->export();
		$uuid    = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$codec->import( $payload );

		wp_update_post(
			array(
				'ID'           => $doc_id,
				'post_content' => 'Local edit',
			)
		);
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] !== $uuid ) {
				continue;
			}
			$document['base_rev']     = (string) get_post_meta( $doc_id, Codec::REV_META_KEY, true );
			$document['content']      = 'Remote edit';
			$document['modified_gmt'] = '2000-01-01 00:00:00';
			$document['crdt']         = (string) wp_json_encode(
				array(
					'document' => 'REMOTE',
					'updateId' => 0,
				)
			);
			$document['rev']          = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		$result      = $codec->import( $payload );
		$conflict    = array_values(
			array_filter(
				$result['conflicts'],
				static fn( array $entry ): bool => $entry['uuid'] === $uuid
			)
		)[0] ?? array();
		$conflict_id = (int) ( $conflict['conflict_post_id'] ?? 0 );

		$this->assertSame( 'copied', $conflict['action'] ?? '' );
		$this->assertGreaterThan( 0, $conflict_id );
		$this->assertSame( 'Remote edit', get_post_field( 'post_content', $conflict_id ) );
		$this->assertSame( '', get_post_meta( $conflict_id, '_crdt_document', true ) );
		$this->assertSame( $local_crdt, get_post_meta( $doc_id, '_crdt_document', true ) );
	}

	public function test_collection_conflict_is_reported_not_copied(): void {
		$fixture         = $this->create_collection_fixture();
		$collection_id   = $fixture['collection_id'];
		$collection_uuid = (string) get_post_meta( $collection_id, Identity::META_KEY, true );

		$codec   = new Codec();
		$payload = $codec->export();
		$codec->import( $payload );

		wp_update_post(
			array(
				'ID'         => $collection_id,
				'post_title' => 'Renamed locally',
			)
		);

		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] !== $collection_uuid ) {
				continue;
			}
			$document['base_rev'] = (string) get_post_meta( $collection_id, Codec::REV_META_KEY, true );
			$document['title']    = 'Renamed remotely';
			$document['rev']      = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		$result   = $codec->import( $payload );
		$conflict = null;
		foreach ( $result['conflicts'] as $entry ) {
			if ( $entry['uuid'] === $collection_uuid ) {
				$conflict = $entry;
			}
		}

		$this->assertNotNull( $conflict );
		$this->assertSame( 'collection', $conflict['type'] );
		$this->assertSame( 'skipped', $conflict['action'] );
		$this->assertSame( 'Renamed remotely', $conflict['title'] );
		$this->assertArrayNotHasKey( 'conflict_post_id', $conflict );

		// The local collection is kept untouched and no copy is created.
		$this->assertSame( 'Renamed locally', get_post_field( 'post_title', $collection_id ) );
		$this->assertCount( 1, $this->posts_with_uuid( $collection_uuid ) );
	}

	public function test_export_carries_tombstone_for_trashed_entity(): void {
		$doc_id = $this->create_document( array( 'post_title' => 'Doomed' ) );
		$uuid   = (string) get_post_meta( $doc_id, Identity::META_KEY, true );

		wp_trash_post( $doc_id );

		$payload = ( new Codec() )->export();

		$this->assertContains( $uuid, array_column( $payload['tombstones'], 'uuid' ) );
		$this->assertSame( 1, $payload['tombstones'][0]['version'] );
	}

	public function test_import_trashes_tombstoned_entity_and_skips_recreation(): void {
		$doc_id = $this->create_document( array( 'post_title' => 'Live here' ) );
		$uuid   = (string) get_post_meta( $doc_id, Identity::META_KEY, true );

		$codec   = new Codec();
		$payload = $codec->export();

		// The other instance deleted this document since the last sync.
		$payload['tombstones'][] = array(
			'uuid'       => $uuid,
			'deleted_at' => '2026-01-01T00:00:00Z',
		);

		$result = $codec->import( $payload );
		$this->assertSame( 1, $result['deleted'] );
		$this->assertSame( 'trash', get_post_status( $doc_id ) );
		$this->assertCount( 1, $this->posts_with_uuid( $uuid ) );

		// Re-importing the same snapshot is a no-op: still trashed, nothing
		// re-deleted, nothing recreated.
		$again = $codec->import( $payload );
		$this->assertSame( 0, $again['deleted'] );
		$this->assertSame( 'trash', get_post_status( $doc_id ) );
		$this->assertCount( 1, $this->posts_with_uuid( $uuid ) );
		$this->assertSame( 1, $codec->export()['tombstones'][0]['version'] );
	}

	public function test_restore_version_outranks_a_stale_peer_tombstone(): void {
		$doc_id = $this->create_document( array( 'post_title' => 'Restorable' ) );
		$uuid   = (string) get_post_meta( $doc_id, Identity::META_KEY, true );
		$codec  = new Codec();

		wp_trash_post( $doc_id );
		$deleted_payload = $codec->export();
		wp_untrash_post( $doc_id );
		$restored_payload = $codec->export();

		$this->assertNotContains( $uuid, array_column( $restored_payload['tombstones'], 'uuid' ) );
		$this->assertContains( $uuid, array_column( $restored_payload['resurrections'], 'uuid' ) );
		$this->assertSame( 2, $restored_payload['resurrections'][0]['version'] );

		// Simulate the peer still carrying the first deletion and a trashed post.
		wp_trash_post( $doc_id );
		update_option(
			Tombstones::OPTION_KEY,
			array(
				$uuid => array(
					'state'      => 'deleted',
					'version'    => 1,
					'changed_at' => '2026-01-01T00:00:00Z',
				),
			),
			false
		);

		$result = $codec->import( $restored_payload );
		$this->assertSame( 1, $result['restored'] );
		$this->assertNotSame( 'trash', get_post_status( $doc_id ) );
		$peer_payload = $codec->export();
		$this->assertContains( $uuid, array_column( $peer_payload['resurrections'], 'uuid' ) );
		$this->assertSame( 2, $peer_payload['resurrections'][0]['version'] );

		// The old deletion may arrive again later, but version 1 cannot beat the
		// retained resurrection at version 2.
		$codec->import( $deleted_payload );
		$this->assertNotSame( 'trash', get_post_status( $doc_id ) );
		$this->assertContains( $uuid, array_column( $codec->export()['resurrections'], 'uuid' ) );
	}

	public function test_remote_field_added_and_filled_applies_to_existing_row(): void {
		$fixture = $this->create_collection_fixture();
		$codec   = new Codec();
		$codec->import( $codec->export() );

		$owner_id = $this->create_field( 'text', 'Owner' );
		add_post_meta( $fixture['collection_id'], 'cortext_fields', (string) $owner_id );
		add_post_meta( $fixture['row_id'], 'field-' . $owner_id, 'Ada' );
		$payload    = $codec->export();
		$owner_uuid = (string) get_post_meta( $owner_id, Identity::META_KEY, true );

		delete_post_meta( $fixture['collection_id'], 'cortext_fields', (string) $owner_id );
		delete_post_meta( $fixture['row_id'], 'field-' . $owner_id );
		update_post_meta( $owner_id, Identity::META_KEY, wp_generate_uuid4() );

		$result = $codec->import( $payload );

		$this->assertSame( array(), $result['conflicts'] );
		$this->assertSame( array(), $result['errors'] );
		$synced_owner_id = $this->posts_with_uuid( $owner_uuid )[0] ?? 0;
		$this->assertGreaterThan( 0, $synced_owner_id );
		$this->assertSame( 'Ada', get_post_meta( $fixture['row_id'], 'field-' . $synced_owner_id, true ) );
	}

	public function test_remote_field_removal_and_row_rename_apply(): void {
		$fixture  = $this->create_collection_fixture();
		$owner_id = $this->create_field( 'text', 'Owner' );
		add_post_meta( $fixture['collection_id'], 'cortext_fields', (string) $owner_id );
		add_post_meta( $fixture['row_id'], 'field-' . $owner_id, 'Ada' );
		$codec = new Codec();
		$codec->import( $codec->export() );

		delete_post_meta( $fixture['collection_id'], 'cortext_fields', (string) $owner_id );
		wp_update_post(
			array(
				'ID'         => $fixture['row_id'],
				'post_title' => 'Renamed row',
			)
		);
		$payload = $codec->export();

		add_post_meta( $fixture['collection_id'], 'cortext_fields', (string) $owner_id );
		wp_update_post(
			array(
				'ID'         => $fixture['row_id'],
				'post_title' => 'Sync row',
			)
		);

		$result = $codec->import( $payload );

		$this->assertSame( array(), $result['conflicts'] );
		$this->assertSame( array(), $result['errors'] );
		$this->assertSame( 'Renamed row', get_post_field( 'post_title', $fixture['row_id'] ) );
		$this->assertNotContains( (string) $owner_id, get_post_meta( $fixture['collection_id'], 'cortext_fields', false ) );
	}

	public function test_new_row_in_collection_gaining_a_field_is_accepted_on_first_import(): void {
		$fixture = $this->create_collection_fixture();
		$codec   = new Codec();
		$codec->import( $codec->export() );

		$owner_id = $this->create_field( 'text', 'Owner' );
		add_post_meta( $fixture['collection_id'], 'cortext_fields', (string) $owner_id );
		$row_id = $this->create_document( array( 'post_title' => 'New row' ) );
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $fixture['collection_id'] ) ), TraitTaxonomy::TAXONOMY );
		add_post_meta( $row_id, 'field-' . $owner_id, 'Grace' );
		$payload    = $codec->export();
		$owner_uuid = (string) get_post_meta( $owner_id, Identity::META_KEY, true );
		$row_uuid   = (string) get_post_meta( $row_id, Identity::META_KEY, true );

		delete_post_meta( $fixture['collection_id'], 'cortext_fields', (string) $owner_id );
		update_post_meta( $owner_id, Identity::META_KEY, wp_generate_uuid4() );
		wp_set_object_terms( $row_id, array(), TraitTaxonomy::TAXONOMY );
		update_post_meta( $row_id, Identity::META_KEY, wp_generate_uuid4() );

		$result = $codec->import( $payload );

		$this->assertSame( array(), $result['errors'] );
		$this->assertContains( $row_uuid, array_column( $result['accepted'], 'uuid' ) );
		$synced_row_id   = $this->posts_with_uuid( $row_uuid )[0] ?? 0;
		$synced_owner_id = $this->posts_with_uuid( $owner_uuid )[0] ?? 0;
		$this->assertSame( 'Grace', get_post_meta( $synced_row_id, 'field-' . $synced_owner_id, true ) );
	}

	public function test_document_conflict_settles_with_one_shared_copy(): void {
		$page_id = $this->create_document(
			array(
				'post_title'   => 'Notes',
				'post_content' => 'Base',
			)
		);
		$codec   = new Codec();
		$payload = $codec->export();
		$codec->import( $payload );
		$uuid = (string) get_post_meta( $page_id, Identity::META_KEY, true );
		$base = (string) get_post_meta( $page_id, Codec::REV_META_KEY, true );

		wp_update_post(
			array(
				'ID'           => $page_id,
				'post_content' => 'Local edit',
			)
		);
		$local_rev = $this->find_entity( $codec->export(), 'documents', $uuid )['rev'];

		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] !== $uuid ) {
				continue;
			}
			$document['base_rev']     = $base;
			$document['content']      = 'Remote edit';
			$document['modified_gmt'] = '2999-01-01 00:00:00';
			$document['rev']          = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		$result = $codec->import( $payload );

		$this->assertCount( 1, $result['conflicts'] );
		$this->assertSame( 'incoming', $result['conflicts'][0]['winner'] );
		$this->assertContains( $uuid, array_column( $result['accepted'], 'uuid' ) );
		$this->assertSame( 'Remote edit', get_post_field( 'post_content', $page_id ) );
		$copy_id = (int) $result['conflicts'][0]['conflict_post_id'];
		$this->assertSame( 'Local edit', get_post_field( 'post_content', $copy_id ) );
		$this->assertSame( 'private', get_post_status( $copy_id ) );
		// The other site derives the copy UUID from the same losing revision.
		$this->assertSame( $this->conflict_copy_uuid( $uuid, $local_rev ), get_post_meta( $copy_id, Identity::META_KEY, true ) );

		// Once both originals hold the winner, the next exchange is quiet.
		$this->assertSame( array(), $codec->import( $codec->export() )['conflicts'] );

		// A deleted copy is not recreated when the same losing version shows up again.
		wp_trash_post( $copy_id );
		wp_update_post(
			array(
				'ID'           => $page_id,
				'post_content' => 'Local edit',
			)
		);
		$again = $codec->import( $payload );
		$this->assertTrue( $again['conflicts'][0]['reused'] );
		$this->assertSame( array( $copy_id ), $this->posts_with_uuid( $this->conflict_copy_uuid( $uuid, $local_rev ) ) );
	}

	public function test_media_endpoints_copy_one_file_and_check_its_hash(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$attachment_id = $this->create_image_attachment( 'Pixel' );
		$uuid          = (string) get_post_meta( $attachment_id, Identity::META_KEY, true );
		if ( '' === $uuid ) {
			$uuid = ( new Identity() )->ensure_post_uuid( $attachment_id ) ?? '';
		}

		$response = rest_get_server()->dispatch( new WP_REST_Request( 'GET', '/cortext/v1/sync/media/' . $uuid ) );
		$this->assertSame( 200, $response->get_status() );
		$media = $response->get_data()['media'];
		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- Checking the transferred bytes.
		$this->assertSame( $media['sha256'], hash( 'sha256', (string) base64_decode( $media['data'], true ) ) );

		// The other site doesn't have it yet.
		update_post_meta( $attachment_id, Identity::META_KEY, wp_generate_uuid4() );
		$tampered         = $media;
		$tampered['data'] = base64_encode( 'not the file' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- Fixture bytes.
		$request          = new WP_REST_Request( 'POST', '/cortext/v1/sync/media' );
		$request->set_body_params( array( 'media' => $tampered ) );
		$rejected = rest_get_server()->dispatch( $request )->get_data()['result'];
		$this->assertSame( 'cortext_sync_media_invalid_data', $rejected['errors'][0]['code'] ?? '' );
		$this->assertSame( array(), $this->posts_with_uuid( $uuid ) );

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/media' );
		$request->set_body_params( array( 'media' => $media ) );
		$applied = rest_get_server()->dispatch( $request )->get_data()['result'];
		$this->assertSame( array(), $applied['errors'] );
		$this->assertContains( $uuid, array_column( $applied['accepted'], 'uuid' ) );
		$copy_id = $this->posts_with_uuid( $uuid )[0] ?? 0;
		$this->assertSame( $media['sha256'], hash_file( 'sha256', (string) get_attached_file( $copy_id ) ) );
	}

	public function test_media_status_lists_only_files_this_site_needs(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$attachment_id = $this->create_image_attachment( 'Pixel' );
		$held          = ( new Identity() )->ensure_post_uuid( $attachment_id ) ?? '';
		$hash          = hash_file( 'sha256', (string) get_attached_file( $attachment_id ) );
		$missing       = wp_generate_uuid4();

		$request = new WP_REST_Request( 'POST', '/cortext/v1/sync/media/status' );
		$request->set_body_params(
			array(
				'media' => array(
					array(
						'uuid'   => $held,
						'sha256' => $hash,
					),
					array(
						'uuid'   => $missing,
						'sha256' => $hash,
					),
				),
			)
		);
		$this->assertSame( array( $missing ), rest_get_server()->dispatch( $request )->get_data()['needed'] );

		$request->set_body_params(
			array(
				'media' => array(
					array(
						'uuid'   => $held,
						'sha256' => str_repeat( '0', 64 ),
					),
				),
			)
		);
		$this->assertSame( array( $held ), rest_get_server()->dispatch( $request )->get_data()['needed'] );
	}

	public function test_media_details_update_without_bytes_when_the_file_matches(): void {
		$attachment_id = $this->create_image_attachment( 'Original title' );
		$document_id   = $this->create_document( array( 'post_title' => 'Has cover' ) );
		set_post_thumbnail( $document_id, $attachment_id );
		$codec = new Codec();
		$codec->import( $this->with_media_bytes( $codec->export() ) );

		$payload = $codec->export();
		$uuid    = (string) get_post_meta( $attachment_id, Identity::META_KEY, true );
		foreach ( $payload['entities']['media'] as &$media ) {
			$media['title'] = 'Renamed';
			$media['rev']   = $this->entity_hash_for_test( $media );
		}
		unset( $media );

		$result = $codec->import( $payload );

		$this->assertSame( array(), $result['errors'] );
		$this->assertContains( $uuid, array_column( $result['accepted'], 'uuid' ) );
		$this->assertSame( 'Renamed', get_post_field( 'post_title', $attachment_id ) );
	}

	public function test_formula_property_compiles_against_the_receiving_fields(): void {
		$collection_id = $this->create_document( array( 'post_title' => 'Scores' ) );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );
		$points_id = $this->create_field( 'number', 'Points' );
		add_post_meta( $collection_id, 'cortext_fields', (string) $points_id );
		$double_id = $this->create_field( 'formula', 'Double' );
		add_post_meta( $collection_id, 'cortext_fields', (string) $double_id );
		FormulaCompiler::persist( $double_id, 'field("Points") * 2', ( new FormulaCompiler() )->compile( 'field("Points") * 2', $collection_id, $double_id ) );
		$row_id = $this->create_document( array( 'post_title' => 'Ada' ) );
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );
		add_post_meta( $row_id, 'field-' . $points_id, '3' );
		add_post_meta( $row_id, 'field-' . $double_id, '6' );

		$codec       = new Codec();
		$payload     = $codec->export();
		$double_uuid = (string) get_post_meta( $double_id, Identity::META_KEY, true );
		$points_uuid = (string) get_post_meta( $points_id, Identity::META_KEY, true );
		$row_uuid    = (string) get_post_meta( $row_id, Identity::META_KEY, true );
		$this->assertArrayNotHasKey( $double_uuid, $this->find_entity( $payload, 'documents', $row_uuid )['field_values'] );
		$this->assertSame( $points_uuid, $this->find_entity( $payload, 'fields', $double_uuid )['meta']['formula_refs']['Points']['id'] ?? '' );
		foreach ( array( $collection_id, $points_id, $double_id, $row_id ) as $post_id ) {
			update_post_meta( $post_id, Identity::META_KEY, wp_generate_uuid4() );
		}

		$result = $codec->import( $payload );

		$this->assertSame( array(), $result['errors'] );
		$this->assertContains( $double_uuid, array_column( $result['accepted'], 'uuid' ) );
		$synced_double = $this->posts_with_uuid( $double_uuid )[0] ?? 0;
		$synced_points = $this->posts_with_uuid( $points_uuid )[0] ?? 0;
		$synced_row    = $this->posts_with_uuid( $row_uuid )[0] ?? 0;
		$this->assertSame( array( $synced_points ), json_decode( (string) get_post_meta( $synced_double, 'formula_dep_field_ids', true ), true ) );
		// Filters and sorts read the stored value, so it is there without a list read.
		$this->assertEquals( 6, get_post_meta( $synced_row, 'field-' . $synced_double, true ) );
	}

	public function test_formula_reading_a_newer_formula_compiles_on_arrival(): void {
		$collection_id = $this->create_document( array( 'post_title' => 'Scores' ) );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );
		$points_id    = $this->create_field( 'number', 'Points' );
		$quadruple_id = $this->create_field( 'formula', 'Quadruple' );
		$same_id      = $this->create_field( 'formula', 'Same' );
		$double_id    = $this->create_field( 'formula', 'Double' );
		foreach ( array( $points_id, $quadruple_id, $same_id, $double_id ) as $field_id ) {
			add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		}
		FormulaCompiler::persist( $double_id, 'field("Points") * 2', ( new FormulaCompiler() )->compile( 'field("Points") * 2', $collection_id, $double_id ) );
		FormulaCompiler::persist( $quadruple_id, 'field("Double") * 2', ( new FormulaCompiler() )->compile( 'field("Double") * 2', $collection_id, $quadruple_id ) );
		FormulaCompiler::persist( $same_id, 'field("Double")', ( new FormulaCompiler() )->compile( 'field("Double")', $collection_id, $same_id ) );

		$codec          = new Codec();
		$payload        = $codec->export();
		$quadruple_uuid = (string) get_post_meta( $quadruple_id, Identity::META_KEY, true );
		$double_uuid    = (string) get_post_meta( $double_id, Identity::META_KEY, true );
		$same_uuid      = (string) get_post_meta( $same_id, Identity::META_KEY, true );
		foreach ( array( $collection_id, $points_id, $quadruple_id, $same_id, $double_id ) as $post_id ) {
			update_post_meta( $post_id, Identity::META_KEY, wp_generate_uuid4() );
		}

		$result = $codec->import( $payload );

		$this->assertSame( array(), $result['errors'] );
		$this->assertContains( $quadruple_uuid, array_column( $result['accepted'], 'uuid' ) );
		$synced_quadruple = $this->posts_with_uuid( $quadruple_uuid )[0] ?? 0;
		$synced_double    = $this->posts_with_uuid( $double_uuid )[0] ?? 0;
		$this->assertSame( 'number', get_post_meta( $synced_quadruple, 'formula_result_type', true ) );
		// A formula that only reads Double doesn't fail when compiled first, so
		// order alone decides its type.
		$this->assertSame( 'number', get_post_meta( $this->posts_with_uuid( $same_uuid )[0] ?? 0, 'formula_result_type', true ) );
		$this->assertSame( array( $synced_double ), json_decode( (string) get_post_meta( $synced_quadruple, 'formula_dep_field_ids', true ), true ) );
	}

	public function test_formula_that_arrives_before_its_collection_compiles_on_the_next_sync(): void {
		$collection_id = $this->create_document( array( 'post_title' => 'Scores' ) );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );
		$points_id = $this->create_field( 'number', 'Points' );
		$double_id = $this->create_field( 'formula', 'Double' );
		add_post_meta( $collection_id, 'cortext_fields', (string) $points_id );
		add_post_meta( $collection_id, 'cortext_fields', (string) $double_id );
		FormulaCompiler::persist( $double_id, 'field("Points") * 2', ( new FormulaCompiler() )->compile( 'field("Points") * 2', $collection_id, $double_id ) );

		$codec           = new Codec();
		$payload         = $codec->export();
		$double_uuid     = (string) get_post_meta( $double_id, Identity::META_KEY, true );
		$collection_uuid = (string) get_post_meta( $collection_id, Identity::META_KEY, true );
		foreach ( array( $collection_id, $points_id, $double_id ) as $post_id ) {
			update_post_meta( $post_id, Identity::META_KEY, wp_generate_uuid4() );
		}
		$without_collection                          = $payload;
		$without_collection['entities']['documents'] = array();

		$first        = $codec->import( $without_collection );
		$synced       = $this->posts_with_uuid( $double_uuid )[0] ?? 0;
		$first_errors = array_column( $first['errors'], 'code', 'uuid' );
		$this->assertSame( 'cortext_sync_formula_not_compiled', $first_errors[ $double_uuid ] ?? '' );
		// The property itself landed, so both sites agree on it and it doesn't
		// turn into a conflict.
		$this->assertContains( $double_uuid, array_column( $first['accepted'], 'uuid' ) );

		$second = $codec->import( $payload );

		$this->assertSame( array(), $second['errors'] );
		$this->assertSame( 'number', get_post_meta( $synced, 'formula_result_type', true ) );
		$this->assertSame( '', get_post_meta( $synced, '_cortext_sync_formula_refs', true ) );
		$this->assertGreaterThan( 0, $this->posts_with_uuid( $collection_uuid )[0] ?? 0 );
	}

	public function test_pending_formula_references_give_way_to_a_local_edit(): void {
		$collection_id = $this->create_document( array( 'post_title' => 'Scores' ) );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );
		$points_id = $this->create_field( 'number', 'Points' );
		$double_id = $this->create_field( 'formula', 'Double' );
		add_post_meta( $collection_id, 'cortext_fields', (string) $points_id );
		add_post_meta( $collection_id, 'cortext_fields', (string) $double_id );
		update_post_meta( $double_id, 'expression', 'field("Gone") * 2' );
		update_post_meta(
			$double_id,
			'_cortext_sync_formula_refs',
			array(
				'expression' => 'field("Gone") * 2',
				'refs'       => array( 'Gone' => array( 'id' => wp_generate_uuid4() ) ),
			)
		);
		$this->assertArrayHasKey( 'formula_refs', $this->find_entity( ( new Codec() )->export(), 'fields', (string) get_post_meta( $double_id, Identity::META_KEY, true ) )['meta'] );

		// Someone fixes the formula on this site.
		FormulaCompiler::persist( $double_id, 'field("Points") * 2', ( new FormulaCompiler() )->compile( 'field("Points") * 2', $collection_id, $double_id ) );
		$entity = $this->find_entity( ( new Codec() )->export(), 'fields', (string) get_post_meta( $double_id, Identity::META_KEY, true ) );

		$this->assertSame( array( 'Points' ), array_keys( $entity['meta']['formula_refs'] ) );
		$this->assertSame( '', get_post_meta( $double_id, '_cortext_sync_formula_refs', true ) );
	}

	public function test_files_property_values_travel_as_media(): void {
		$fixture       = $this->create_collection_fixture();
		$attachment_id = $this->create_image_attachment( 'Contract' );
		$files_id      = $this->create_field( 'files', 'Attachments' );
		add_post_meta( $fixture['collection_id'], 'cortext_fields', (string) $files_id );
		add_post_meta( $fixture['row_id'], 'field-' . $files_id, $attachment_id );

		$codec           = new Codec();
		$payload         = $codec->export();
		$attachment_uuid = (string) get_post_meta( $attachment_id, Identity::META_KEY, true );
		$files_uuid      = (string) get_post_meta( $files_id, Identity::META_KEY, true );
		$row_uuid        = (string) get_post_meta( $fixture['row_id'], Identity::META_KEY, true );
		$this->assertSame( array( 'cortext-media://' . $attachment_uuid ), $this->find_entity( $payload, 'documents', $row_uuid )['field_values'][ $files_uuid ] );
		$this->assertContains( $attachment_uuid, array_column( $payload['entities']['media'], 'uuid' ) );

		update_post_meta( $fixture['row_id'], Identity::META_KEY, wp_generate_uuid4() );
		$result = $codec->import( $payload );

		$this->assertSame( array(), $result['errors'] );
		$synced_row = $this->posts_with_uuid( $row_uuid )[0] ?? 0;
		$this->assertSame( array( (string) $attachment_id ), get_post_meta( $synced_row, 'field-' . $files_id, false ) );
	}

	public function test_synced_id_numbers_move_the_local_counter_past_them(): void {
		$fixture = $this->create_collection_fixture();
		$id_prop = $this->create_field( 'unique_id', 'ID' );
		update_post_meta( $id_prop, 'id_prefix', 'TASK' );
		add_post_meta( $fixture['collection_id'], 'cortext_fields', (string) $id_prop );
		update_post_meta( $id_prop, 'id_last', '2' );

		$codec    = new Codec();
		$payload  = $codec->export();
		$row_uuid = (string) get_post_meta( $fixture['row_id'], Identity::META_KEY, true );
		$id_uuid  = (string) get_post_meta( $id_prop, Identity::META_KEY, true );
		$this->assertSame( 'TASK', $this->find_entity( $payload, 'fields', $id_uuid )['meta']['id_prefix'] ?? '' );
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] === $row_uuid ) {
				$document['field_values'][ $id_uuid ] = array( '7' );
				$document['rev']                      = $this->entity_hash_for_test( $document );
			}
		}
		unset( $document );
		update_post_meta( $fixture['row_id'], Identity::META_KEY, wp_generate_uuid4() );

		$codec->import( $payload );

		$this->assertSame( '7', get_post_meta( $id_prop, 'id_last', true ) );
	}

	public function test_collection_settings_sync(): void {
		$parent_id     = $this->create_document( array( 'post_title' => 'Tasks' ) );
		$collection_id = $this->create_document( array( 'post_title' => 'Bugs' ) );
		( new TraitTaxonomy() )->ensure_mirror_term( $parent_id );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );
		update_post_meta( $collection_id, Document::SINGULAR_NAME_META, 'Bug' );
		TraitHierarchy::set_parents( $collection_id, array( $parent_id ) );
		DocumentFreeze::freeze( $collection_id );

		$codec           = new Codec();
		$payload         = $codec->export();
		$collection_uuid = (string) get_post_meta( $collection_id, Identity::META_KEY, true );
		update_post_meta( $collection_id, Identity::META_KEY, wp_generate_uuid4() );

		$result = $codec->import( $payload );

		$this->assertSame( array(), $result['errors'] );
		$synced = $this->posts_with_uuid( $collection_uuid )[0] ?? 0;
		$this->assertSame( 'Bug', get_post_meta( $synced, Document::SINGULAR_NAME_META, true ) );
		$this->assertSame( array( $parent_id ), TraitHierarchy::parents( $synced ) );
		$this->assertTrue( DocumentFreeze::is_frozen( $synced ) );
		$this->assertContains( $collection_uuid, array_column( $result['accepted'], 'uuid' ) );
	}

	public function test_cover_block_media_travels_by_uuid(): void {
		$attachment_id      = $this->create_image_attachment( 'Backdrop' );
		$url                = (string) wp_get_attachment_url( $attachment_id );
		$document_id        = $this->create_document( array( 'post_title' => 'Has cover block' ) );
		$inner              = '<div class="wp-block-cover"><img class="wp-block-cover__image-background wp-image-' . $attachment_id . '" alt="" src="' . $url . '" data-object-fit="cover"/><div class="wp-block-cover__inner-container"></div></div>';
		$content            = serialize_blocks(
			array(
				array(
					'blockName'    => 'core/cover',
					'attrs'        => array(
						'url' => $url,
						'id'  => $attachment_id,
					),
					'innerBlocks'  => array(),
					'innerHTML'    => $inner,
					'innerContent' => array( $inner ),
				),
			)
		);
		$post               = get_post( $document_id );
		$post->post_content = $content;
		\WorDBless\Posts::init()->posts[ $document_id ]->post_content = $content;
		wp_cache_set( $document_id, $post, 'posts' );

		$codec           = new Codec();
		$payload         = $codec->export();
		$uuid            = (string) get_post_meta( $document_id, Identity::META_KEY, true );
		$attachment_uuid = (string) get_post_meta( $attachment_id, Identity::META_KEY, true );
		$wire            = $this->find_entity( $payload, 'documents', $uuid )['content'];
		$this->assertStringNotContainsString( $url, $wire );
		$this->assertStringContainsString( 'cortext-media://' . $attachment_uuid, $wire );
		$this->assertSame( $attachment_uuid, $this->block_attrs( $wire, 'core/cover' )['id'] ?? '' );

		update_post_meta( $document_id, Identity::META_KEY, wp_generate_uuid4() );
		$result = $codec->import( $payload );

		$this->assertSame( array(), $result['errors'] );
		$synced  = $this->posts_with_uuid( $uuid )[0] ?? 0;
		$content = (string) get_post_field( 'post_content', $synced );
		$this->assertSame( $attachment_id, $this->block_attrs( $content, 'core/cover' )['id'] ?? 0 );
		$this->assertStringContainsString( 'src="' . $url . '"', $content );
		$this->assertStringContainsString( 'wp-image-' . $attachment_id, $content );
	}

	public function test_resized_media_text_image_travels_by_size(): void {
		$attachment_id     = $this->create_image_attachment( 'Portrait' );
		$metadata          = wp_get_attachment_metadata( $attachment_id );
		$metadata          = is_array( $metadata ) ? $metadata : array();
		$file              = (string) get_attached_file( $attachment_id );
		$metadata['file']  = $metadata['file'] ?? _wp_relative_upload_path( $file );
		$metadata['sizes'] = array(
			'medium' => array(
				'file'      => 'pixel-300x300.png',
				'width'     => 300,
				'height'    => 300,
				'mime-type' => 'image/png',
			),
		);
		wp_update_attachment_metadata( $attachment_id, $metadata );
		$medium_url = (string) wp_get_attachment_image_url( $attachment_id, 'medium' );
		$this->assertStringContainsString( '300x300', $medium_url );

		$document_id        = $this->create_document( array( 'post_title' => 'Has media and text' ) );
		$inner              = '<div class="wp-block-media-text"><figure class="wp-block-media-text__media"><img src="' . $medium_url . '" alt="" class="wp-image-' . $attachment_id . ' size-medium" /></figure><div class="wp-block-media-text__content"></div></div>';
		$content            = serialize_blocks(
			array(
				array(
					'blockName'    => 'core/media-text',
					'attrs'        => array(
						'mediaId'       => $attachment_id,
						'mediaType'     => 'image',
						'mediaSizeSlug' => 'medium',
					),
					'innerBlocks'  => array(),
					'innerHTML'    => $inner,
					'innerContent' => array( $inner ),
				),
			)
		);
		$post               = get_post( $document_id );
		$post->post_content = $content;
		\WorDBless\Posts::init()->posts[ $document_id ]->post_content = $content;
		wp_cache_set( $document_id, $post, 'posts' );

		$codec           = new Codec();
		$payload         = $codec->export();
		$uuid            = (string) get_post_meta( $document_id, Identity::META_KEY, true );
		$attachment_uuid = (string) get_post_meta( $attachment_id, Identity::META_KEY, true );
		$wire            = $this->find_entity( $payload, 'documents', $uuid )['content'];
		$this->assertStringNotContainsString( $medium_url, $wire );
		$this->assertStringContainsString( 'src="cortext-media://' . $attachment_uuid . '?size=medium"', $wire );

		update_post_meta( $document_id, Identity::META_KEY, wp_generate_uuid4() );
		$result = $codec->import( $payload );

		$this->assertSame( array(), $result['errors'] );
		$synced = $this->posts_with_uuid( $uuid )[0] ?? 0;
		$this->assertStringContainsString( 'src="' . $medium_url . '"', (string) get_post_field( 'post_content', $synced ) );

		// A size this site never generated loads the full file and exports
		// the same reference, so it never looks edited here.
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] === $uuid ) {
				$document['content'] = str_replace( '?size=medium', '?size=medium_large', $document['content'] );
				$document['rev']     = $this->entity_hash_for_test( $document );
				$poster_entity       = $document;
			}
		}
		unset( $document );
		update_post_meta( $synced, Identity::META_KEY, wp_generate_uuid4() );
		$codec->import( $payload );
		$poster_id = $this->posts_with_uuid( $uuid )[0] ?? 0;
		// `medium` exists here and is a prefix of `medium_large`, which doesn't.
		$this->assertStringContainsString( 'src="' . wp_get_attachment_url( $attachment_id ) . '?size=medium_large"', (string) get_post_field( 'post_content', $poster_id ) );
		$this->assertTrue( Markup::equivalent( $poster_entity['content'], $this->find_entity( $codec->export(), 'documents', $uuid )['content'] ) );
	}

	public function test_conflict_copy_titled_in_another_language_settles_without_a_second_copy(): void {
		$page_id = $this->create_document(
			array(
				'post_title'   => 'Notes',
				'post_content' => 'Base',
			)
		);
		$codec   = new Codec();
		$payload = $codec->export();
		$codec->import( $payload );
		$uuid = (string) get_post_meta( $page_id, Identity::META_KEY, true );
		$base = (string) get_post_meta( $page_id, Codec::REV_META_KEY, true );

		wp_update_post(
			array(
				'ID'           => $page_id,
				'post_content' => 'Local edit',
			)
		);
		foreach ( $payload['entities']['documents'] as &$document ) {
			$document['base_rev']     = $base;
			$document['content']      = 'Remote edit';
			$document['modified_gmt'] = '2999-01-01 00:00:00';
			$document['rev']          = $this->entity_hash_for_test( $document );
		}
		unset( $document );
		$copy_id   = (int) $codec->import( $payload )['conflicts'][0]['conflict_post_id'];
		$copy_uuid = (string) get_post_meta( $copy_id, Identity::META_KEY, true );

		// The peer made the same copy under its own language.
		$peer_copy                     = $this->find_entity( $codec->export(), 'documents', $copy_uuid );
		$peer_copy['title']            = 'Copia en conflicto de Notes';
		$peer_copy['base_rev']         = '';
		$peer_copy['modified_gmt']     = '2999-01-01 00:00:00';
		$peer_copy['rev']              = $this->entity_hash_for_test( $peer_copy );
		$peer                          = $codec->export();
		$peer['entities']['documents'] = array( $peer_copy );
		delete_post_meta( $copy_id, Codec::REV_META_KEY );
		$documents_before = $this->content_counts()['documents'];

		$result = $codec->import( $peer );

		$this->assertSame( array(), $result['conflicts'] );
		$this->assertSame( $documents_before, $this->content_counts()['documents'] );
		$this->assertSame( 'Copia en conflicto de Notes', get_post_field( 'post_title', $copy_id ) );
		$this->assertContains( $copy_uuid, array_column( $result['accepted'], 'uuid' ) );
	}

	public function test_conflict_copy_edited_on_both_sites_keeps_both_versions(): void {
		$page_id = $this->create_document(
			array(
				'post_title'   => 'Notes',
				'post_content' => 'Base',
			)
		);
		$codec   = new Codec();
		$payload = $codec->export();
		$codec->import( $payload );
		$base = (string) get_post_meta( $page_id, Codec::REV_META_KEY, true );

		wp_update_post(
			array(
				'ID'           => $page_id,
				'post_content' => 'Local edit',
			)
		);
		foreach ( $payload['entities']['documents'] as &$document ) {
			$document['base_rev']     = $base;
			$document['content']      = 'Remote edit';
			$document['modified_gmt'] = '2999-01-01 00:00:00';
			$document['rev']          = $this->entity_hash_for_test( $document );
		}
		unset( $document );
		$copy_id   = (int) $codec->import( $payload )['conflicts'][0]['conflict_post_id'];
		$copy_uuid = (string) get_post_meta( $copy_id, Identity::META_KEY, true );

		// Both sites edited the copy after it settled.
		$peer_copy                     = $this->find_entity( $codec->export(), 'documents', $copy_uuid );
		$peer_copy['content']          = 'Copy edited on the peer';
		$peer_copy['modified_gmt']     = '2999-01-01 00:00:00';
		$peer_copy['rev']              = $this->entity_hash_for_test( $peer_copy );
		$peer                          = $codec->export();
		$peer['entities']['documents'] = array( $peer_copy );
		wp_update_post(
			array(
				'ID'           => $copy_id,
				'post_content' => 'Copy edited here',
			)
		);

		$result = $codec->import( $peer );

		$this->assertCount( 1, $result['conflicts'] );
		$this->assertSame( 'Copy edited on the peer', get_post_field( 'post_content', $copy_id ) );
		$this->assertSame( 'Copy edited here', get_post_field( 'post_content', (int) $result['conflicts'][0]['conflict_post_id'] ) );
	}

	public function test_title_change_on_crdt_document_with_image_applies(): void {
		$attachment_id      = $this->create_image_attachment( 'Pixel' );
		$document_id        = $this->create_document( array( 'post_title' => 'Has image' ) );
		$img                = '<figure class="wp-block-image size-full"><img src="http://source.test/pixel.png" alt="" class="wp-image-' . $attachment_id . '"/></figure>';
		$content            = serialize_blocks(
			array(
				array(
					'blockName'    => 'core/image',
					'attrs'        => array(
						'id'       => $attachment_id,
						'sizeSlug' => 'full',
					),
					'innerBlocks'  => array(),
					'innerHTML'    => $img,
					'innerContent' => array( $img ),
				),
			)
		);
		$post               = get_post( $document_id );
		$post->post_content = $content;
		\WorDBless\Posts::init()->posts[ $document_id ]->post_content = $content;
		wp_cache_set( $document_id, $post, 'posts' );

		$codec = new Codec();
		$codec->import( $codec->export() );
		update_post_meta(
			$document_id,
			'_crdt_document',
			(string) wp_json_encode(
				array(
					'document' => 'LOCAL',
					'updateId' => 1,
				)
			)
		);

		$payload = $codec->export();
		$uuid    = (string) get_post_meta( $document_id, Identity::META_KEY, true );
		foreach ( $payload['entities']['documents'] as &$document ) {
			if ( $document['uuid'] !== $uuid ) {
				continue;
			}
			$document['title'] = 'Renamed';
			$document['rev']   = $this->entity_hash_for_test( $document );
		}
		unset( $document );

		$result = $codec->import( $payload );

		$this->assertSame( array(), $result['conflicts'] );
		$this->assertSame( 'Renamed', get_post_field( 'post_title', $document_id ) );
	}

	/**
	 * Attaches file bytes to every media entity, as the desktop runner does
	 * before a site imports media it lacks.
	 *
	 * @param array<string,mixed> $payload Exported snapshot.
	 * @return array<string,mixed>
	 */
	private function with_media_bytes( array $payload ): array {
		$codec = new Codec();
		foreach ( $payload['entities']['media'] as &$media ) {
			$with_bytes = $codec->media_with_bytes( (string) $media['uuid'] );
			$this->assertIsArray( $with_bytes );
			$media['data'] = $with_bytes['data'];
		}
		unset( $media );
		return $payload;
	}

	private function conflict_copy_uuid( string $source_uuid, string $loser_rev ): string {
		$method = new \ReflectionMethod( Codec::class, 'conflict_copy_uuid' );
		return (string) $method->invoke( new Codec(), $source_uuid, $loser_rev );
	}

	/**
	 * Returns IDs of every post carrying a given sync UUID.
	 *
	 * @param string $uuid Sync UUID.
	 * @return int[]
	 */
	private function posts_with_uuid( string $uuid ): array {
		return array_map(
			'intval',
			get_posts(
				array(
					'post_type'        => array( Document::POST_TYPE, Field::POST_TYPE, 'attachment' ),
					'post_status'      => array( 'private', 'publish', 'draft', 'trash', 'inherit' ),
					'fields'           => 'ids',
					'posts_per_page'   => -1,
					'no_found_rows'    => true,
					'meta_key'         => Identity::META_KEY, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
					'meta_value'       => $uuid, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
					'suppress_filters' => false,
				)
			)
		);
	}

	/**
	 * Returns the attributes of the first data-view block in some content.
	 *
	 * @param string $content Post content.
	 * @return array<string,mixed>
	 */
	private function data_view_attrs( string $content ): array {
		return $this->block_attrs( $content, 'cortext/data-view' );
	}

	/**
	 * Returns the attributes of the first block of a given name in content.
	 *
	 * @param string $content    Post content.
	 * @param string $block_name Block name to find.
	 * @return array<string,mixed>
	 */
	private function block_attrs( string $content, string $block_name ): array {
		foreach ( parse_blocks( $content ) as $block ) {
			if ( ( $block['blockName'] ?? '' ) === $block_name ) {
				return is_array( $block['attrs'] ?? null ) ? $block['attrs'] : array();
			}
		}
		$this->fail( "No {$block_name} block found in content." );
	}

	/**
	 * Creates an image attachment backed by a real one-pixel PNG on disk.
	 *
	 * @param string $title Attachment title.
	 */
	private function create_image_attachment( string $title ): int {
		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- Decoding a fixed one-pixel PNG fixture.
		$png    = (string) base64_decode( 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', true );
		$upload = wp_upload_bits( 'pixel.png', null, $png );
		$this->assertEmpty( $upload['error'] ?? '' );

		$attachment_id = wp_insert_attachment(
			array(
				'post_mime_type' => 'image/png',
				'post_title'     => $title,
				'post_status'    => 'inherit',
			),
			$upload['file'],
			0,
			true
		);
		$this->assertIsInt( $attachment_id );
		$this->assertGreaterThan( 0, $attachment_id );

		return (int) $attachment_id;
	}

	/**
	 * Creates the same two-trait row in a chosen local creation order.
	 *
	 * @param string[] $order Semantic collection names in creation order.
	 */
	private function create_multi_trait_wire_fixture( array $order ): int {
		$collection_uuids = array(
			'alpha' => '11111111-1111-4111-8111-111111111111',
			'beta'  => '22222222-2222-4222-8222-222222222222',
		);
		$field_uuids      = array(
			'alpha' => '33333333-3333-4333-8333-333333333333',
			'beta'  => '44444444-4444-4444-8444-444444444444',
		);
		$collections      = array();
		$fields           = array();

		foreach ( $order as $name ) {
			$collection_id = $this->create_document( array( 'post_title' => ucfirst( $name ) ) );
			$field_id      = $this->create_field( 'text', ucfirst( $name ) . ' value' );
			update_post_meta( $collection_id, Identity::META_KEY, $collection_uuids[ $name ] );
			update_post_meta( $field_id, Identity::META_KEY, $field_uuids[ $name ] );
			add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
			( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );
			$collections[ $name ] = $collection_id;
			$fields[ $name ]      = $field_id;
		}

		$row_id = $this->create_document( array( 'post_title' => 'Shared row' ) );
		wp_set_object_terms(
			$row_id,
			array_map(
				static fn( string $name ): int => TraitTaxonomy::term_id_for_trait( $collections[ $name ] ),
				$order
			),
			TraitTaxonomy::TAXONOMY
		);
		foreach ( array( 'alpha', 'beta' ) as $name ) {
			add_post_meta( $row_id, 'cortext_fields', (string) $fields[ $name ] );
		}
		foreach ( $order as $name ) {
			add_post_meta( $row_id, 'field-' . $fields[ $name ], ucfirst( $name ) );
			TraitTaxonomy::set_member_order(
				$row_id,
				TraitTaxonomy::term_taxonomy_id_for_trait( $collections[ $name ] ),
				'alpha' === $name ? 10 : 20
			);
		}
		wp_update_post(
			array(
				'ID'           => $row_id,
				'post_content' => '',
			)
		);

		return $row_id;
	}

	/**
	 * Creates a small collection with one text row.
	 *
	 * @return array{collection_id:int,field_id:int,row_id:int}
	 */
	private function create_collection_fixture(): array {
		$collection_id = $this->create_document( array( 'post_title' => 'Projects' ) );
		$field_id      = $this->create_field( 'text', 'Name' );
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );

		$row_id  = $this->create_document( array( 'post_title' => 'Sync row' ) );
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		wp_set_object_terms( $row_id, array( $term_id ), TraitTaxonomy::TAXONOMY );
		add_post_meta( $row_id, 'field-' . $field_id, 'Build sync' );

		return array(
			'collection_id' => $collection_id,
			'field_id'      => $field_id,
			'row_id'        => $row_id,
		);
	}

	/**
	 * Creates one collection with a relation field and two rows.
	 *
	 * @return array{collection_id:int,relation_field_id:int,row_id:int,target_row_id:int}
	 */
	private function create_relation_fixture(): array {
		$collection_id = $this->create_document( array( 'post_title' => 'People' ) );
		$field_id      = $this->create_field( 'relation', 'Friend' );
		update_post_meta( $field_id, 'related_collection_id', (string) $collection_id );
		update_post_meta( $field_id, 'relation_multiple', true );
		add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );

		$row_id        = $this->create_document( array( 'post_title' => 'Ada' ) );
		$target_row_id = $this->create_document( array( 'post_title' => 'Grace' ) );
		$term_id       = TraitTaxonomy::term_id_for_trait( $collection_id );
		wp_set_object_terms( $row_id, array( $term_id ), TraitTaxonomy::TAXONOMY );
		wp_set_object_terms( $target_row_id, array( $term_id ), TraitTaxonomy::TAXONOMY );
		add_post_meta( $row_id, 'field-' . $field_id, (string) $target_row_id );

		return array(
			'collection_id'     => $collection_id,
			'relation_field_id' => $field_id,
			'row_id'            => $row_id,
			'target_row_id'     => $target_row_id,
		);
	}

	private function create_document( array $args = array() ): int {
		$post_id = wp_insert_post(
			array_merge(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => 'private',
					'post_title'  => 'Document ' . wp_generate_uuid4(),
				),
				$args
			)
		);
		$this->assertIsInt( $post_id );
		$this->assertGreaterThan( 0, $post_id );
		return (int) $post_id;
	}

	private function create_field( string $type, string $title ): int {
		$field_id = wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'meta_input'  => array( 'type' => $type ),
			)
		);
		$this->assertIsInt( $field_id );
		$this->assertGreaterThan( 0, $field_id );
		return (int) $field_id;
	}

	private function create_user( string $role ): int {
		$user_id = wp_insert_user(
			array(
				'user_login' => 'sync_snapshot_' . wp_generate_uuid4(),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
		$this->assertIsInt( $user_id );
		return (int) $user_id;
	}

	/**
	 * Counts active test content posts.
	 *
	 * @return array{documents:int,fields:int}
	 */
	private function content_counts(): array {
		return array(
			'documents' => count(
				get_posts(
					array(
						'post_type'        => Document::POST_TYPE,
						'post_status'      => array( 'private' ),
						'fields'           => 'ids',
						'posts_per_page'   => -1,
						'suppress_filters' => false,
					)
				)
			),
			'fields'    => count(
				get_posts(
					array(
						'post_type'        => Field::POST_TYPE,
						'post_status'      => array( 'private' ),
						'fields'           => 'ids',
						'posts_per_page'   => -1,
						'suppress_filters' => false,
					)
				)
			),
		);
	}

	/**
	 * Finds a UUID-keyed entity in a payload group.
	 *
	 * @param array<string,mixed> $payload Snapshot payload.
	 * @param string              $group Entity group.
	 * @param string              $uuid Entity UUID.
	 * @return array<string,mixed>
	 */
	private function find_entity( array $payload, string $group, string $uuid ): array {
		foreach ( $payload['entities'][ $group ] as $entity ) {
			if ( $entity['uuid'] === $uuid ) {
				return $entity;
			}
		}
		$this->fail( "Missing {$group} entity {$uuid}." );
	}

	/**
	 * Normalizes volatile fields before comparing snapshots.
	 *
	 * @param array<string,mixed> $payload Snapshot payload.
	 * @return array<string,mixed>
	 */
	private function normalize_payload_for_compare( array $payload ): array {
		unset( $payload['exported_at'] );
		foreach ( array( 'fields', 'documents', 'media' ) as $group ) {
			foreach ( $payload['entities'][ $group ] as &$entity ) {
				unset( $entity['base_rev'] );
			}
			unset( $entity );
		}
		return $payload;
	}

	/**
	 * Builds one revision acknowledgement fixture.
	 *
	 * @param string $uuid Sync entity UUID.
	 * @param string $type Wire entity type.
	 * @param string $base Expected current merge base.
	 * @param string $rev  Revision accepted by the peer.
	 * @return array<string,string>
	 */
	private function revision_ack_entry( string $uuid, string $type, string $base, string $rev ): array {
		return array(
			'uuid'              => $uuid,
			'type'              => $type,
			'expected_base_rev' => $base,
			'accepted_rev'      => $rev,
		);
	}

	/**
	 * Builds a CRDT save request with optimistic-lock preconditions.
	 *
	 * @param string $uuid             Document UUID.
	 * @param string $doc              New CRDT blob.
	 * @param string $content          New materialized content.
	 * @param string $expected_doc     Captured site-local CRDT blob.
	 * @param string $expected_content Captured post content.
	 * @return array<string,mixed>
	 */
	private function crdt_request_body( string $uuid, string $doc, string $content, string $expected_doc, string $expected_content ): array {
		return array(
			'uuid'                  => $uuid,
			'doc'                   => $doc,
			'content'               => $content,
			'expected_doc_hash'     => hash( 'sha256', $expected_doc ),
			'expected_content_hash' => hash( 'sha256', $expected_content ),
		);
	}

	/**
	 * Hashes an entity like the production codec.
	 *
	 * @param array<string,mixed> $entity Entity payload.
	 */
	private function entity_hash_for_test( array $entity ): string {
		unset( $entity['base_rev'], $entity['rev'], $entity['crdt'], $entity['crdt_merge_available'], $entity['modified_gmt'] );
		if ( 'media' === (string) ( $entity['type'] ?? '' ) ) {
			unset( $entity['filename'], $entity['data'] );
		}
		return hash( 'sha256', (string) wp_json_encode( $this->canonicalize_for_hash( $entity ) ) );
	}

	private function canonicalize_for_hash( mixed $value ): mixed {
		if ( ! is_array( $value ) ) {
			return $value;
		}
		foreach ( $value as $key => $entry ) {
			$value[ $key ] = $this->canonicalize_for_hash( $entry );
		}
		if ( ! array_is_list( $value ) ) {
			ksort( $value, SORT_STRING );
		}
		return $value;
	}

	private function uuid_pattern(): string {
		return '/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/';
	}
}
