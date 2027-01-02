<?php
/**
 * Tests for Cortext\Rest\DocumentVisibilityController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\PostType\Document;
use Cortext\Rest\DocumentVisibilityController;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Document_Visibility_Controller extends BaseTestCase {

	/**
	 * Users the next user query returns. WorDBless can't run WP_User_Query,
	 * so tests hand the list over through `users_pre_query`.
	 *
	 * @var int[]
	 */
	private array $site_users = array();

	/**
	 * What each user query asked for.
	 *
	 * @var array<int, array<string, mixed>>
	 */
	private array $queries = array();

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		// Hashing hundreds of passwords at full strength takes over a minute.
		add_filter( 'wp_hash_password_options', array( $this, 'hash_fast' ) );
		add_filter( 'users_pre_query', array( $this, 'answer_user_query' ), 10, 2 );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new DocumentVisibilityController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		remove_filter( 'wp_hash_password_options', array( $this, 'hash_fast' ) );
		remove_filter( 'users_pre_query', array( $this, 'answer_user_query' ), 10 );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	/**
	 * @param mixed          $result Short-circuit value.
	 * @param \WP_User_Query $query  User query.
	 * @return int[] User IDs, which is what core expects for `fields => all`.
	 */
	public function answer_user_query( $result, $query ) {
		unset( $result );
		$vars            = $query->query_vars;
		$this->queries[] = $vars;
		return array_slice( $this->site_users, (int) $vars['offset'], (int) $vars['number'] );
	}

	public function hash_fast(): array {
		return array( 'cost' => 4 );
	}

	public function test_lists_a_few_people_with_what_they_can_really_open(): void {
		$author_id = $this->create_user( 'author', 'Ann' );

		$this->site_users = array(
			$this->create_user( 'administrator', 'Ada' ),
			$this->create_user( 'editor', 'Eve' ),
			$author_id,
			$this->create_user( 'author', 'Otto' ),
			$this->create_user( 'subscriber', 'Sam' ),
		);
		wp_set_current_user( $author_id );

		$data = $this->visibility( $this->create_document( $author_id, 'publish' ) )->get_data();

		$this->assertSame( array( 'Ann', 'Ada', 'Eve' ), array_column( $data['people'], 'name' ) );
		// An author opens only their own documents, so Otto isn't there.
		$this->assertSame( array( false, true, true ), array_column( $data['people'], 'seesWorkspace' ) );
		$this->assertSame( array( true, false, false ), array_column( $data['people'], 'isCurrentUser' ) );
		$this->assertSame( array( 'id', 'name', 'isCurrentUser', 'seesWorkspace' ), array_keys( $data['people'][0] ) );
		$this->assertSame( 3, $data['total'] );
		$this->assertFalse( $data['hasMore'] );
		$this->assertFalse( $data['everyone'] );
		$this->assertSame( array(), $data['others'] );
		// Only people who can open Cortext are asked for, so a crowd of
		// Subscribers can't push Editors out.
		$this->assertSame( array( Document::CAPABILITY ), $this->queries[0]['capability'] );
	}

	public function test_counts_a_big_team_and_names_apart_who_cannot_open_every_document(): void {
		$editors          = $this->create_users( 'editor', 40 );
		$author_id        = $this->create_user( 'author', 'Ann' );
		$this->site_users = array( ...$editors, $author_id );
		wp_set_current_user( $editors[7] );

		$theirs = $this->visibility( $this->create_document( $author_id, 'private' ) )->get_data();
		$this->assertSame( 41, $theirs['total'] );
		$this->assertTrue( $theirs['everyone'] );
		$this->assertSame( array( 'Ann' ), array_column( $theirs['others'], 'name' ) );
		$this->assertCount( 3, $theirs['people'] );
		$this->assertSame( $editors[7], $theirs['people'][0]['id'] );

		$mine = $this->visibility( $this->create_document( $editors[7], 'private' ) )->get_data();
		$this->assertSame( 40, $mine['total'] );
		$this->assertFalse( $mine['everyone'] );
		$this->assertSame( array(), $mine['others'] );
	}

	public function test_says_there_are_more_than_it_checked(): void {
		$editors          = $this->create_users( 'editor', 305 );
		$author_id        = $this->create_user( 'author', 'Zoe' );
		$this->site_users = array( ...$editors, $author_id );
		wp_set_current_user( $editors[304] );

		$data = $this->visibility( $this->create_document( $author_id, 'private' ) )->get_data();

		$this->assertTrue( $data['hasMore'] );
		$this->assertFalse( $data['everyone'] );
		$this->assertSame( 300, $data['total'] );
		// Whoever asks and whoever created it are checked even at the end.
		$this->assertSame( $editors[304], $data['people'][0]['id'] );
		$this->assertSame( array( 'Zoe' ), array_column( $data['others'], 'name' ) );
	}

	public function test_lists_everybody_once_in_pages_with_you_first(): void {
		$editors          = $this->create_users( 'editor', 45 );
		$otto             = $this->create_user( 'author', 'Otto' );
		$this->site_users = array( $otto, ...$editors );
		wp_set_current_user( $editors[30] );
		$document_id = $this->create_document( $editors[0], 'private' );

		$ids  = array();
		$next = 0;
		do {
			$data = $this->people( $document_id, array( 'offset' => $next ) )->get_data();
			$ids  = array_merge( $ids, array_column( $data['people'], 'id' ) );
			$next = $data['next'];
		} while ( null !== $next );

		$this->assertSame( $editors[30], $ids[0] );
		$this->assertCount( 45, $ids );
		$this->assertSame( $editors, $this->sorted( $ids ) );
	}

	public function test_a_search_looks_for_names_and_does_not_add_you(): void {
		$me   = $this->create_user( 'editor', 'Eve' );
		$otto = $this->create_user( 'editor', 'Otto' );
		wp_set_current_user( $me );
		$this->site_users = array( $otto );

		$data = $this->people( $this->create_document( $me, 'private' ), array( 'search' => ' ot ' ) )->get_data();

		$this->assertSame( array( 'Otto' ), array_column( $data['people'], 'name' ) );
		$this->assertNull( $data['next'] );
		$this->assertSame( '*ot*', $this->queries[0]['search'] );
		$this->assertNotContains( 'user_email', (array) $this->queries[0]['search_columns'] );
	}

	public function test_only_people_who_can_edit_the_document_can_ask(): void {
		$author_id    = $this->create_user( 'author', 'Ann' );
		$other_author = $this->create_user( 'author', 'Otto' );

		wp_set_current_user( $author_id );
		$document_id = $this->create_document( $author_id, 'publish' );

		wp_set_current_user( $other_author );
		$this->assertSame( 403, $this->visibility( $document_id )->get_status() );
		$this->assertSame( 403, $this->people( $document_id )->get_status() );

		wp_set_current_user( $this->create_user( 'subscriber', 'Sam' ) );
		$this->assertSame( 403, $this->visibility( $document_id )->get_status() );
		$this->assertSame( 403, $this->people( $document_id )->get_status() );
	}

	public function test_missing_or_non_document_posts_are_not_found(): void {
		wp_set_current_user( $this->create_user( 'administrator', 'Ada' ) );
		$post_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Blog post',
			)
		);

		$this->assertSame( 404, $this->visibility( $post_id )->get_status() );
		$this->assertSame( 404, $this->visibility( $post_id + 1000 )->get_status() );
	}

	private function visibility( int $id ): \WP_REST_Response {
		$request = new WP_REST_Request( 'GET', "/cortext/v1/documents/{$id}/visibility" );
		$request->set_param( 'id', $id );
		return rest_do_request( $request );
	}

	private function people( int $id, array $params = array() ): \WP_REST_Response {
		$request = new WP_REST_Request( 'GET', "/cortext/v1/documents/{$id}/visibility/people" );
		$request->set_query_params( $params );
		return rest_do_request( $request );
	}

	/**
	 * @param int[] $values Values.
	 * @return int[]
	 */
	private function sorted( array $values ): array {
		sort( $values );
		return $values;
	}

	/**
	 * @param string $role  Role.
	 * @param int    $count How many.
	 * @return int[]
	 */
	private function create_users( string $role, int $count ): array {
		return array_map( fn( int $i ): int => $this->create_user( $role, "Person {$i}" ), range( 1, $count ) );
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

	private function create_user( string $role, string $name ): int {
		return (int) wp_insert_user(
			array(
				'user_login'   => uniqid( "cortext_{$role}_", false ),
				'user_pass'    => 'password',
				'role'         => $role,
				'display_name' => $name,
			)
		);
	}
}
