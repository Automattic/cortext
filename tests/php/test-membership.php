<?php
/**
 * Tests for Cortext\Membership and Cortext\Rest\MembersController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Membership;
use Cortext\PostType\Document;
use Cortext\Rest\MembersController;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;
use WP_User;

final class Test_Membership extends BaseTestCase {

	use UserQueryByCapability;

	public function set_up(): void {
		parent::set_up();
		MembersByRole::stop();

		( new Document() )->register_post_type();
		$this->install_user_query_by_capability();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new MembersController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		$this->uninstall_user_query_by_capability();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_administrators_are_members_without_being_added(): void {
		$this->assertTrue( user_can( $this->create_user( 'administrator' ), Membership::CAPABILITY ) );
	}

	public function test_people_who_can_publish_are_members_once_added(): void {
		$author_id = $this->create_user( 'author' );
		$this->assertFalse( user_can( $author_id, Membership::CAPABILITY ) );

		Membership::add( new WP_User( $author_id ) );
		$this->assertTrue( user_can( $author_id, Membership::CAPABILITY ) );

		Membership::remove( new WP_User( $author_id ) );
		$this->assertFalse( user_can( $author_id, Membership::CAPABILITY ) );
	}

	public function test_added_people_who_cant_publish_are_not_members(): void {
		$contributor_id = $this->create_user( 'contributor' );
		Membership::add( new WP_User( $contributor_id ) );

		$this->assertFalse( user_can( $contributor_id, Membership::CAPABILITY ) );
	}

	public function test_documents_need_membership_except_reading_published_ones(): void {
		$admin_id  = $this->create_user( 'administrator' );
		$editor_id = $this->create_user( 'editor' );
		$private   = $this->create_document( $admin_id, 'private' );
		$published = $this->create_document( $admin_id, 'publish' );

		$this->assertFalse( user_can( $editor_id, 'read_post', $private ) );
		$this->assertFalse( user_can( $editor_id, 'edit_post', $private ) );
		$this->assertFalse( user_can( $editor_id, 'edit_post', $published ) );
		$this->assertFalse( user_can( $editor_id, 'delete_post', $published ) );
		$this->assertTrue( user_can( $editor_id, 'read_post', $published ) );

		Membership::add( new WP_User( $editor_id ) );
		$this->assertTrue( user_can( $editor_id, 'read_post', $private ) );
		$this->assertTrue( user_can( $editor_id, 'edit_post', $private ) );
	}

	public function test_blog_posts_dont_need_membership(): void {
		$editor_id = $this->create_user( 'editor' );
		$post_id   = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'private',
				'post_title'  => 'Blog draft',
				'post_author' => $this->create_user( 'administrator' ),
			)
		);

		$this->assertTrue( user_can( $editor_id, 'edit_post', $post_id ) );
	}

	public function test_lists_members(): void {
		$admin_id  = $this->create_user( 'administrator', 'Ada' );
		$author_id = $this->create_user( 'author', 'Ann' );
		$this->create_user( 'editor', 'Eve' );
		Membership::add( new WP_User( $author_id ) );
		wp_set_current_user( $admin_id );

		$members = $this->request( 'GET', '/cortext/v1/members' )->get_data()['members'];

		$this->assertSame( array( $admin_id, $author_id ), array_column( $members, 'id' ) );
		$this->assertTrue( $members[0]['isAdmin'] );
		$this->assertTrue( $members[0]['isCurrentUser'] );
		$this->assertFalse( $members[1]['isAdmin'] );
		$this->assertSame( 'Author', $members[1]['role'] );
	}

	public function test_adds_and_removes_members(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$editor_id = $this->create_user( 'editor', 'Eve' );

		$added = $this->request( 'POST', '/cortext/v1/members', array( 'user_id' => $editor_id ) );
		$this->assertSame( 201, $added->get_status() );
		$this->assertSame( 'Eve', $added->get_data()['name'] );
		$this->assertTrue( user_can( $editor_id, Membership::CAPABILITY ) );

		$removed = $this->request( 'DELETE', "/cortext/v1/members/{$editor_id}" );
		$this->assertSame( 200, $removed->get_status() );
		$this->assertFalse( user_can( $editor_id, Membership::CAPABILITY ) );
	}

	public function test_only_people_who_can_publish_can_be_added(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$contributor_id = $this->create_user( 'contributor' );

		$response = $this->request( 'POST', '/cortext/v1/members', array( 'user_id' => $contributor_id ) );

		$this->assertSame( 'cortext_member_needs_role', $response->as_error()->get_error_code() );
		$this->assertFalse( Membership::was_added( new WP_User( $contributor_id ) ) );
	}

	public function test_administrators_cant_be_removed(): void {
		$admin_id = $this->create_user( 'administrator' );
		wp_set_current_user( $admin_id );

		$response = $this->request( 'DELETE', "/cortext/v1/members/{$admin_id}" );

		$this->assertSame( 'cortext_member_always', $response->as_error()->get_error_code() );
	}

	public function test_unknown_users_are_not_found(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$this->assertSame( 404, $this->request( 'POST', '/cortext/v1/members', array( 'user_id' => 999999 ) )->get_status() );
		$this->assertSame( 404, $this->request( 'DELETE', '/cortext/v1/members/999999' )->get_status() );
	}

	public function test_candidates_are_people_who_can_publish_and_arent_members(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$member_id = $this->create_user( 'author', 'Ann' );
		Membership::add( new WP_User( $member_id ) );
		$editor_id = $this->create_user( 'editor', 'Eve' );
		$this->create_user( 'contributor', 'Cam' );

		$candidates = $this->request( 'GET', '/cortext/v1/members/candidates' )->get_data()['users'];
		$this->assertSame( array( $editor_id ), array_column( $candidates, 'id' ) );

		$this->assertSame(
			array(),
			$this->request( 'GET', '/cortext/v1/members/candidates', array( 'search' => 'zed' ) )->get_data()['users']
		);
	}

	public function test_only_administrators_manage_members(): void {
		$editor_id = $this->create_user( 'editor' );
		Membership::add( new WP_User( $editor_id ) );
		wp_set_current_user( $editor_id );

		$this->assertSame( 403, $this->request( 'GET', '/cortext/v1/members' )->get_status() );
		$this->assertSame( 403, $this->request( 'POST', '/cortext/v1/members', array( 'user_id' => $editor_id ) )->get_status() );
		$this->assertSame( 403, $this->request( 'GET', '/cortext/v1/members/candidates' )->get_status() );
	}

	/**
	 * Dispatches a REST request.
	 *
	 * @param string               $method HTTP method.
	 * @param string               $route  Route.
	 * @param array<string, mixed> $params Parameters.
	 */
	private function request( string $method, string $route, array $params = array() ): WP_REST_Response {
		$request = new WP_REST_Request( $method, $route );
		if ( 'GET' === $method ) {
			$request->set_query_params( $params );
		} else {
			$request->set_body_params( $params );
		}
		return rest_get_server()->dispatch( $request );
	}

	private function create_document( int $author_id, string $status ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => 'Plans',
				'post_author' => $author_id,
			)
		);
	}

	private function create_user( string $role, string $name = '' ): int {
		$user_id             = (int) wp_insert_user(
			array(
				'user_login'   => uniqid( "cortext_{$role}_", false ),
				'user_pass'    => 'password',
				'role'         => $role,
				'display_name' => '' === $name ? $role : $name,
			)
		);
		$this->query_users[] = $user_id;
		return $user_id;
	}
}
