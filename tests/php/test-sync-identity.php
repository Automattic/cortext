<?php
/**
 * Tests for Cortext\Sync\Identity.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
use Cortext\Sync\Identity;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Sync_Identity extends BaseTestCase {

	use InMemoryPostsQuery;

	private Identity $identity;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		( new Template() )->register_post_type();

		$this->identity = new Identity();
		$this->identity->register();
		$this->identity->register_meta();
		$this->install_in_memory_posts_query();
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		remove_action( 'init', array( $this->identity, 'register_meta' ), 20 );
		remove_action( 'wp_insert_post', array( $this->identity, 'stamp_post_uuid' ), 10 );
		remove_action( 'add_attachment', array( $this->identity, 'stamp_new_post' ) );
		remove_action( 'edit_attachment', array( $this->identity, 'ensure_post_uuid' ) );
		remove_filter( 'add_post_metadata', array( $this->identity, 'refuse_second_uuid' ), 10 );
		remove_filter( 'update_post_metadata', array( $this->identity, 'refuse_second_uuid' ), 10 );
		remove_filter( 'delete_post_metadata', array( $this->identity, 'refuse_deletion' ), 10 );
		remove_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $this->identity, 'strip_uuid_from_rest_request' ), 10 );
		remove_filter( 'rest_pre_insert_' . Field::POST_TYPE, array( $this->identity, 'strip_uuid_from_rest_request' ), 10 );
		remove_filter( 'rest_pre_insert_' . Template::POST_TYPE, array( $this->identity, 'strip_uuid_from_rest_request' ), 10 );
		remove_filter( 'rest_pre_insert_attachment', array( $this->identity, 'strip_uuid_from_rest_request' ), 10 );
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_stamps_uuid_on_document_creation(): void {
		$post_id = $this->create_post( Document::POST_TYPE, 'Syncable page' );

		$this->assertMatchesRegularExpression(
			$this->uuid_pattern(),
			(string) get_post_meta( $post_id, Identity::META_KEY, true )
		);
	}

	public function test_stamps_uuid_on_field_creation(): void {
		$post_id = $this->create_post( Field::POST_TYPE, 'Syncable field' );

		$this->assertMatchesRegularExpression(
			$this->uuid_pattern(),
			(string) get_post_meta( $post_id, Identity::META_KEY, true )
		);
	}

	public function test_stamps_uuid_on_attachment_creation(): void {
		$post_id = $this->create_post( 'attachment', 'Synced image' );

		$this->assertMatchesRegularExpression(
			$this->uuid_pattern(),
			(string) get_post_meta( $post_id, Identity::META_KEY, true )
		);
	}

	public function test_does_not_stamp_other_post_types(): void {
		$post_id = $this->create_post( 'post', 'Regular post' );

		$this->assertSame( '', get_post_meta( $post_id, Identity::META_KEY, true ) );
	}

	public function test_update_preserves_single_existing_uuid(): void {
		$post_id = $this->create_post( Document::POST_TYPE, 'Original title' );
		$uuid    = (string) get_post_meta( $post_id, Identity::META_KEY, true );

		wp_update_post(
			array(
				'ID'         => $post_id,
				'post_title' => 'Updated title',
			)
		);

		$this->assertSame( $uuid, get_post_meta( $post_id, Identity::META_KEY, true ) );
		$this->assertCount( 1, get_post_meta( $post_id, Identity::META_KEY, false ) );
	}

	public function test_an_older_post_gets_a_uuid_when_saved(): void {
		foreach ( array( Document::POST_TYPE, Field::POST_TYPE, Template::POST_TYPE, 'attachment' ) as $post_type ) {
			$post_id = $this->create_post( $post_type, 'Made before sync' );
			delete_post_meta( $post_id, Identity::META_KEY );

			wp_update_post(
				array(
					'ID'         => $post_id,
					'post_title' => 'Saved again',
				)
			);

			$this->assertMatchesRegularExpression(
				$this->uuid_pattern(),
				(string) get_post_meta( $post_id, Identity::META_KEY, true ),
				$post_type
			);
		}
	}

	public function test_a_post_inserted_with_another_posts_uuid_gets_its_own(): void {
		foreach ( array( Document::POST_TYPE, Template::POST_TYPE, 'attachment' ) as $post_type ) {
			$source_id = $this->create_post( $post_type, 'Source' );
			$source    = (string) get_post_meta( $source_id, Identity::META_KEY, true );

			// What a duplicator that passes the source's meta along does.
			$copy_id = wp_insert_post(
				array(
					'post_type'   => $post_type,
					'post_status' => 'private',
					'post_title'  => 'Copy',
					'meta_input'  => array( Identity::META_KEY => $source ),
				)
			);
			$copy    = get_post_meta( (int) $copy_id, Identity::META_KEY, false );

			$this->assertCount( 1, $copy, $post_type );
			$this->assertMatchesRegularExpression( $this->uuid_pattern(), $copy[0], $post_type );
			$this->assertNotSame( $source, $copy[0], $post_type );
		}
	}

	public function test_update_collapses_duplicate_uuid_meta(): void {
		$post_id = $this->create_post( Field::POST_TYPE, 'Field with duplicate identity' );
		$uuid    = (string) get_post_meta( $post_id, Identity::META_KEY, true );
		// A second value written before posts refused one.
		remove_filter( 'add_post_metadata', array( $this->identity, 'refuse_second_uuid' ), 10 );
		add_post_meta( $post_id, Identity::META_KEY, wp_generate_uuid4() );
		add_filter( 'add_post_metadata', array( $this->identity, 'refuse_second_uuid' ), 10, 3 );

		wp_update_post(
			array(
				'ID'         => $post_id,
				'post_title' => 'Field after update',
			)
		);

		$this->assertSame( $uuid, get_post_meta( $post_id, Identity::META_KEY, true ) );
		$this->assertCount( 1, get_post_meta( $post_id, Identity::META_KEY, false ) );
	}

	public function test_a_post_with_a_uuid_refuses_a_second_one(): void {
		$copy_id  = $this->create_post( Document::POST_TYPE, 'Copy of source page' );
		$older_id = $this->create_post( Document::POST_TYPE, 'Made before sync' );
		$other_id = wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'private',
				'post_title'  => 'Not synced',
			)
		);

		// A duplicator plugin or an importer adds each of the source's meta
		// values to the copy it inserted. WorDBless stores meta on the same
		// filter and ignores a refusal, so this asks the filter directly.
		$this->assertFalse( $this->identity->refuse_second_uuid( null, $copy_id, Identity::META_KEY ) );
		$this->assertNull( $this->identity->refuse_second_uuid( null, $copy_id, 'cortext_document_icon' ) );
		$this->assertNull( $this->identity->refuse_second_uuid( null, (int) $other_id, Identity::META_KEY ) );

		// A post without one still takes its first.
		delete_post_meta( $older_id, Identity::META_KEY );
		$this->assertNull( $this->identity->refuse_second_uuid( null, $older_id, Identity::META_KEY ) );
	}

	public function test_nobody_can_edit_the_uuid_as_a_custom_field(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		foreach ( array( Document::POST_TYPE, Field::POST_TYPE, Template::POST_TYPE, 'attachment' ) as $post_type ) {
			$post_id = $this->create_post( $post_type, 'Synced' );

			$this->assertFalse( current_user_can( 'edit_post_meta', $post_id, Identity::META_KEY ), $post_type );
			$this->assertFalse( current_user_can( 'add_post_meta', $post_id, Identity::META_KEY ), $post_type );
			$this->assertFalse( current_user_can( 'delete_post_meta', $post_id, Identity::META_KEY ), $post_type );
		}
	}

	public function test_rest_update_cannot_overwrite_uuid_meta(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$post_id = $this->create_post( Document::POST_TYPE, 'REST protected page' );
		$uuid    = (string) get_post_meta( $post_id, Identity::META_KEY, true );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		do_action( 'rest_api_init' );

		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $post_id );
		$request->set_body_params(
			array(
				'meta' => array(
					Identity::META_KEY => wp_generate_uuid4(),
				),
			)
		);
		$response = rest_get_server()->dispatch( $request );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( $uuid, get_post_meta( $post_id, Identity::META_KEY, true ) );
	}

	public function test_rest_shows_uuid_only_when_editing(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$post_id = $this->create_post( Document::POST_TYPE, 'Public page' );
		$uuid    = (string) get_post_meta( $post_id, Identity::META_KEY, true );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		do_action( 'rest_api_init' );

		$meta = static function ( string $context ) use ( $post_id ): array {
			$request = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents/' . $post_id );
			$request->set_param( 'context', $context );
			return (array) ( rest_get_server()->dispatch( $request )->get_data()['meta'] ?? array() );
		};

		$this->assertArrayNotHasKey( Identity::META_KEY, $meta( 'view' ) );
		$this->assertSame( $uuid, $meta( 'edit' )[ Identity::META_KEY ] );
	}

	public function test_sanitize_uuid_requires_v4_uuid(): void {
		$uuid = wp_generate_uuid4();

		$this->assertSame( $uuid, Identity::sanitize_uuid( strtoupper( $uuid ) ) );
		$this->assertSame( '', Identity::sanitize_uuid( 'not-a-uuid' ) );
		$this->assertSame( '', Identity::sanitize_uuid( '00000000-0000-1000-8000-000000000000' ) );
	}

	private function create_post( string $post_type, string $title ): int {
		$post_id = wp_insert_post(
			array(
				'post_type'   => $post_type,
				'post_status' => 'private',
				'post_title'  => $title,
			)
		);

		$this->assertIsInt( $post_id );
		$this->assertGreaterThan( 0, $post_id );

		return (int) $post_id;
	}

	private function create_user( string $role ): int {
		$user_id = wp_insert_user(
			array(
				'user_login' => 'sync_identity_' . wp_generate_uuid4(),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);

		$this->assertIsInt( $user_id );
		return (int) $user_id;
	}

	private function uuid_pattern(): string {
		return '/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/';
	}

	public function test_a_save_another_filter_refused_stays_refused(): void {
		$refused = new \WP_Error( 'refused', 'No.' );
		$request = new \WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'meta', array( Identity::META_KEY => 'x' ) );

		$this->assertSame( $refused, ( new Identity() )->strip_uuid_from_rest_request( $refused, $request ) );
	}
}
