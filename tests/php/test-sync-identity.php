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

		$this->identity = new Identity();
		$this->identity->register();
		$this->identity->register_meta();
		$this->install_in_memory_posts_query();
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		remove_action( 'init', array( $this->identity, 'register_meta' ), 20 );
		remove_action( 'wp_insert_post', array( $this->identity, 'stamp_post_uuid' ), 10 );
		remove_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $this->identity, 'strip_uuid_from_rest_request' ), 10 );
		remove_filter( 'rest_pre_insert_' . Field::POST_TYPE, array( $this->identity, 'strip_uuid_from_rest_request' ), 10 );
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

	public function test_update_collapses_duplicate_uuid_meta(): void {
		$post_id = $this->create_post( Field::POST_TYPE, 'Field with duplicate identity' );
		$uuid    = (string) get_post_meta( $post_id, Identity::META_KEY, true );
		add_post_meta( $post_id, Identity::META_KEY, wp_generate_uuid4() );

		wp_update_post(
			array(
				'ID'         => $post_id,
				'post_title' => 'Field after update',
			)
		);

		$this->assertSame( $uuid, get_post_meta( $post_id, Identity::META_KEY, true ) );
		$this->assertCount( 1, get_post_meta( $post_id, Identity::META_KEY, false ) );
	}

	public function test_meta_is_registered_readonly_for_sync_post_types(): void {
		$document_meta = get_registered_meta_keys( 'post', Document::POST_TYPE );
		$field_meta    = get_registered_meta_keys( 'post', Field::POST_TYPE );

		$this->assertArrayHasKey( Identity::META_KEY, $document_meta );
		$this->assertArrayHasKey( Identity::META_KEY, $field_meta );
		$this->assertTrue( $document_meta[ Identity::META_KEY ]['show_in_rest']['schema']['readonly'] );
		$this->assertTrue( $field_meta[ Identity::META_KEY ]['show_in_rest']['schema']['readonly'] );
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
}
