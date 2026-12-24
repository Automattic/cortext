<?php
/**
 * Tests for Cortext\Rest\PeopleController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\PostType\Document;
use Cortext\PostType\Template;
use Cortext\Rest\PeopleController;
use WorDBless\BaseTestCase;
use WorDBless\Users;
use WP_REST_Request;
use WP_REST_Server;
use WP_User;
use WP_User_Query;

final class Test_Rest_People_Controller extends BaseTestCase {

	/**
	 * Query vars of the last user query, to check what it searches.
	 *
	 * @var array<string,mixed>
	 */
	private array $last_query_vars = array();

	private int $user_queries = 0;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		add_filter( 'users_pre_query', array( $this, 'answer_user_query' ), 10, 2 );
		update_option( 'show_avatars', 1 );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new PeopleController() )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		remove_filter( 'users_pre_query', array( $this, 'answer_user_query' ), 10 );
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_search_matches_display_name_and_returns_only_public_fields(): void {
		$admin = $this->create_user( 'administrator', 'Admin' );
		$jane  = $this->create_user( 'editor', 'Jane Doe' );
		$this->create_user( 'editor', 'Bob Smith' );
		wp_set_current_user( $admin );
		$document = $this->create_document( $admin, 'private' );

		$response = $this->get_people(
			array(
				'search'   => 'jane',
				'document' => $document,
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$data = $response->get_data();
		$this->assertSame( array( $jane ), array_column( $data, 'id' ) );
		$this->assertSame( array( 'id', 'name', 'avatar' ), array_keys( $data[0] ) );
		$this->assertSame( 'Jane Doe', $data[0]['name'] );
		$this->assertNotSame( '', $data[0]['avatar'] );
		$this->assertSame( array( 'display_name' ), $this->last_query_vars['search_columns'] );
		$this->assertSame( Document::CAPABILITY, $this->last_query_vars['capability'] );
	}

	public function test_search_leaves_out_people_who_cannot_read_the_document(): void {
		$admin  = $this->create_user( 'administrator', 'Admin' );
		$editor = $this->create_user( 'editor', 'Editor Person' );
		$this->create_user( 'author', 'Author Person' );
		$this->create_user( 'subscriber', 'Subscriber Person' );
		wp_set_current_user( $admin );
		// Authors can't read other people's private posts.
		$document = $this->create_document( $admin, 'private' );

		$response = $this->get_people(
			array(
				'search'   => 'person',
				'document' => $document,
			)
		);

		$this->assertSame( array( $editor ), array_column( $response->get_data(), 'id' ) );
	}

	public function test_search_works_for_a_template(): void {
		$admin = $this->create_user( 'administrator', 'Admin' );
		$jane  = $this->create_user( 'editor', 'Jane Doe' );
		wp_set_current_user( $admin );
		( new Template() )->register_post_type();
		$template = (int) wp_insert_post(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Weekend',
				'post_author' => $admin,
			)
		);

		$response = $this->get_people(
			array(
				'search'   => 'jane',
				'document' => $template,
			)
		);

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( $jane ), array_column( $response->get_data(), 'id' ) );
	}

	public function test_empty_search_lists_members_including_yourself(): void {
		$admin  = $this->create_user( 'administrator', 'Admin' );
		$editor = $this->create_user( 'editor', 'Editor' );
		wp_set_current_user( $admin );
		$document = $this->create_document( $admin, 'private' );

		$response = $this->get_people( array( 'document' => $document ) );

		$this->assertEqualsCanonicalizing( array( $admin, $editor ), array_column( $response->get_data(), 'id' ) );
		$this->assertArrayNotHasKey( 'search_columns', $this->last_query_vars );
	}

	public function test_search_pages_past_members_who_cannot_read_the_document(): void {
		$admin = $this->create_user( 'administrator', 'Admin' );
		// Authors can't read the admin's private document. With per_page 1 a
		// page holds four candidates, so these fill the first two pages.
		for ( $i = 0; $i < 8; $i++ ) {
			$this->create_user( 'author', "Aaron {$i}" );
		}
		$editor = $this->create_user( 'editor', 'Abby Editor' );
		wp_set_current_user( $admin );
		$document = $this->create_document( $admin, 'private' );

		$response = $this->get_people(
			array(
				'search'   => 'a',
				'document' => $document,
				'per_page' => 1,
			)
		);

		$this->assertSame( array( $editor ), array_column( $response->get_data(), 'id' ) );
		// Members can share a name, so the ID keeps the pages in step.
		$this->assertSame(
			array(
				'display_name' => 'ASC',
				'ID'           => 'ASC',
			),
			$this->last_query_vars['orderby']
		);
	}

	public function test_search_stops_after_five_pages_of_unreadable_members(): void {
		$admin = $this->create_user( 'administrator', 'Admin' );
		// Four candidates per page at per_page 1: 24 Authors fill six pages.
		for ( $i = 0; $i < 24; $i++ ) {
			$this->create_user( 'author', "Aaron {$i}" );
		}
		$this->create_user( 'editor', 'Abby Editor' );
		wp_set_current_user( $admin );
		$document           = $this->create_document( $admin, 'private' );
		$this->user_queries = 0;

		$response = $this->get_people(
			array(
				'search'   => 'a',
				'document' => $document,
				'per_page' => 1,
			)
		);

		$this->assertSame( array(), $response->get_data() );
		$this->assertSame( 5, $this->user_queries );
	}

	public function test_search_caps_results_at_per_page(): void {
		$admin = $this->create_user( 'administrator', 'Admin' );
		for ( $i = 0; $i < 4; $i++ ) {
			$this->create_user( 'editor', "Member {$i}" );
		}
		wp_set_current_user( $admin );
		$document = $this->create_document( $admin, 'private' );

		$response = $this->get_people(
			array(
				'search'   => 'member',
				'document' => $document,
				'per_page' => 2,
			)
		);

		$this->assertCount( 2, $response->get_data() );
	}

	public function test_search_needs_edit_access_to_the_document(): void {
		$admin  = $this->create_user( 'administrator', 'Admin' );
		$author = $this->create_user( 'author', 'Author' );
		$document = $this->create_document( $admin, 'private' );
		wp_set_current_user( $author );

		$response = $this->get_people( array( 'document' => $document ) );

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_search_without_a_document_is_rejected(): void {
		wp_set_current_user( $this->create_user( 'administrator', 'Admin' ) );

		$response = $this->get_people( array( 'search' => 'jane' ) );

		$this->assertSame( 400, $response->get_status() );
	}

	public function test_search_on_a_non_document_is_not_found(): void {
		wp_set_current_user( $this->create_user( 'administrator', 'Admin' ) );
		$post = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'publish',
				'post_title'  => 'Blog post',
			)
		);

		$response = $this->get_people( array( 'document' => $post ) );

		$this->assertSame( 404, $response->get_status() );
	}

	public function test_include_returns_members_in_order_and_skips_non_members(): void {
		$admin      = $this->create_user( 'administrator', 'Admin' );
		$editor     = $this->create_user( 'editor', 'Editor' );
		$subscriber = $this->create_user( 'subscriber', 'Subscriber' );
		wp_set_current_user( $admin );

		$response = $this->get_people( array( 'include' => array( $editor, $subscriber, 987654, $admin ) ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( $editor, $admin ), array_column( $response->get_data(), 'id' ) );
	}

	public function test_include_needs_workspace_access(): void {
		$editor = $this->create_user( 'editor', 'Editor' );
		wp_set_current_user( $this->create_user( 'subscriber', 'Subscriber' ) );

		$response = $this->get_people( array( 'include' => array( $editor ) ) );

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_avatar_is_empty_when_the_site_hides_avatars(): void {
		update_option( 'show_avatars', 0 );
		$admin = $this->create_user( 'administrator', 'Admin' );
		wp_set_current_user( $admin );

		$response = $this->get_people( array( 'include' => array( $admin ) ) );

		$this->assertSame( '', $response->get_data()[0]['avatar'] );
	}

	/**
	 * WorDBless can't run user queries, so answer them from its in-memory
	 * users: same capability, same columns, same order.
	 *
	 * @param array|null    $results Results so far.
	 * @param WP_User_Query $query   The query.
	 * @return int[] User ids, the shape the query reads for `fields => all`.
	 */
	public function answer_user_query( $results, WP_User_Query $query ): array {
		++$this->user_queries;
		$vars                  = $query->query_vars;
		$this->last_query_vars = array_filter(
			array(
				'capability'     => $vars['capability'] ?? null,
				'search_columns' => $vars['search_columns'] ?? array(),
				'orderby'        => $vars['orderby'] ?? null,
			)
		);

		$needle  = strtolower( trim( (string) ( $vars['search'] ?? '' ), '*' ) );
		$columns = $vars['search_columns'] ?? array();
		$users   = array();
		foreach ( array_keys( Users::init()->users ) as $id ) {
			$user = get_userdata( (int) $id );
			if ( ! $user instanceof WP_User ) {
				continue;
			}
			if ( ! empty( $vars['capability'] ) && ! user_can( $user, $vars['capability'] ) ) {
				continue;
			}
			if ( '' !== $needle ) {
				$haystack = strtolower( implode( ' ', array_map( static fn( $column ) => (string) $user->$column, $columns ) ) );
				if ( ! str_contains( $haystack, $needle ) ) {
					continue;
				}
			}
			$users[] = $user;
		}

		usort( $users, static fn( WP_User $a, WP_User $b ) => strcmp( $a->display_name, $b->display_name ) );

		return array_map(
			static fn( WP_User $user ): int => (int) $user->ID,
			array_slice( $users, ( max( 1, (int) ( $vars['paged'] ?? 1 ) ) - 1 ) * (int) $vars['number'], (int) $vars['number'] )
		);
	}

	/**
	 * @param array<string,mixed> $params Query params.
	 */
	private function get_people( array $params ) {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/people' );
		$request->set_query_params( $params );
		return rest_get_server()->dispatch( $request );
	}

	private function create_document( int $author, string $status ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => 'Notes',
				'post_author' => $author,
			)
		);
	}

	private function create_user( string $role, string $display_name ): int {
		return (int) wp_insert_user(
			array(
				'user_login'   => uniqid( 'cortext_', false ),
				'user_pass'    => 'password',
				'role'         => $role,
				'display_name' => $display_name,
			)
		);
	}
}
