<?php
/**
 * Tests for Cortext\Frontend\PublicAuthor.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Frontend\PublicAuthor;
use Cortext\PostType\Document;
use WorDBless\BaseTestCase;
use WP_Query;
use WP_REST_Request;
use WP_User_Query;

final class Test_Frontend_Public_Author extends BaseTestCase {

	/**
	 * Globals the tests swap, to restore them afterwards.
	 *
	 * @var array<string,mixed>
	 */
	private array $previous_globals = array();

	public function set_up(): void {
		parent::set_up();
		foreach ( array( 'wp_query', 'post', 'authordata' ) as $name ) {
			$this->previous_globals[ $name ] = $GLOBALS[ $name ] ?? null;
		}
		( new Document() )->register_post_type();
		( new PublicAuthor() )->register();
		update_option( 'blogname', 'Studio notes' );
	}

	public function tear_down(): void {
		foreach ( array( 'the_author', 'get_the_author_user_url', 'request', 'rest_' . Document::POST_TYPE . '_query', 'rest_user_query', 'rest_request_before_callbacks', 'users_pre_query', 'get_usernumposts' ) as $hook ) {
			remove_all_filters( $hook );
		}
		foreach ( $this->previous_globals as $name => $value ) {
			$GLOBALS[ $name ] = $value;
		}
		$GLOBALS['wp_rest_server'] = null;
		wp_set_current_user( 0 );
		set_current_screen( 'front' );
		parent::tear_down();
	}

	public function test_feeds_name_the_site_as_the_author_of_a_document(): void {
		$this->start_feed_item( Document::POST_TYPE );

		$this->assertSame( 'Studio notes', get_the_author() );
		$this->assertSame( '', get_the_author_meta( 'url' ) );
	}

	public function test_feeds_keep_the_author_of_other_posts(): void {
		$this->start_feed_item( 'post' );

		$this->assertSame( 'Ada Writer', get_the_author() );
		$this->assertSame( 'https://ada.example', get_the_author_meta( 'url' ) );
	}

	public function test_public_queries_for_documents_ignore_the_author(): void {
		$author = array(
			'author'      => '1',
			'author_name' => 'ada',
		);

		foreach ( array( Document::POST_TYPE, array( 'post', Document::POST_TYPE ) ) as $post_type ) {
			$this->assertSame(
				array( 'post_type' => $post_type ),
				apply_filters( 'request', array( 'post_type' => $post_type ) + $author )
			);
		}
		$this->assertSame( $author, apply_filters( 'request', $author ) );

		$documents = array( 'post_type' => Document::POST_TYPE );
		foreach ( array( 'author', 'author date', '%61uthor', 'post_author', array( 'author' => 'ASC' ), array( '%61uthor' => 'ASC' ) ) as $orderby ) {
			$this->assertSame( $documents, apply_filters( 'request', $documents + array( 'orderby' => $orderby ) ) );
		}
		foreach ( array( 'title', array( 'title' => 'ASC' ) ) as $orderby ) {
			$by_title = $documents + array( 'orderby' => $orderby );
			$this->assertSame( $by_title, apply_filters( 'request', $by_title ) );
		}

		set_current_screen( 'edit-' . Document::POST_TYPE );
		$in_admin = array( 'post_type' => Document::POST_TYPE ) + $author;
		$this->assertSame( $in_admin, apply_filters( 'request', $in_admin ) );
	}

	public function test_the_documents_endpoint_sorts_by_author_only_for_people_who_can_edit(): void {
		$orderby = static fn( string $by ): string => apply_filters( 'rest_' . Document::POST_TYPE . '_query', array( 'orderby' => $by ) )['orderby'];

		$this->assertSame( 'date', $orderby( 'author' ) );
		$this->assertSame( 'title', $orderby( 'title' ) );

		wp_set_current_user( $this->create_user( 'editor' ) );
		$this->assertSame( 'author', $orderby( 'author' ) );
	}

	public function test_visitors_list_only_users_who_published_something_else(): void {
		$listed = null;
		add_filter(
			'users_pre_query',
			static function ( $users, WP_User_Query $query ) use ( &$listed ): array {
				$listed             = $query->get( 'has_published_posts' );
				$query->total_users = 0;
				return array();
			},
			10,
			2
		);
		$list = static function ( array $params = array() ) use ( &$listed ): ?array {
			$request = new WP_REST_Request( 'GET', '/wp/v2/users' );
			$request->set_query_params( $params );
			rest_do_request( $request );
			return $listed;
		};

		$this->assertContains( 'post', $list() );
		$this->assertNotContains( Document::POST_TYPE, $list() );
		// Asking for document authors finds nobody, instead of everybody.
		$this->assertSame( array( '' ), $list( array( 'has_published_posts' => array( Document::POST_TYPE ) ) ) );

		wp_set_current_user( $this->create_user( 'editor' ) );
		$this->assertContains( Document::POST_TYPE, $list() );
	}

	public function test_visitors_read_a_user_only_when_they_published_something_else(): void {
		$document_author = $this->create_user( 'author' );
		$blogger         = $this->create_user( 'author' );
		// WorDBless can't count posts. Both published a document, and one of them a post.
		add_filter(
			'get_usernumposts',
			static fn( $count, $user_id, $post_types ): int => (int) in_array( Document::POST_TYPE, $post_types, true )
				+ (int) ( (int) $user_id === $blogger && in_array( 'post', $post_types, true ) ),
			10,
			3
		);
		$status = static fn( int $user_id ): int => rest_do_request( new WP_REST_Request( 'GET', "/wp/v2/users/{$user_id}" ) )->get_status();

		$this->assertSame( 401, $status( $document_author ) );
		$this->assertSame( 200, $status( $blogger ) );
		$this->assertSame( 404, $status( 999999 ) );

		$subscriber = $this->create_user( 'subscriber' );
		wp_set_current_user( $subscriber );
		$this->assertSame( 403, $status( $document_author ) );
		$this->assertSame( 200, $status( $subscriber ) );

		// Someone who manages users reads them all, without editing posts.
		get_userdata( $subscriber )->add_cap( 'list_users' );
		wp_set_current_user( 0 );
		wp_set_current_user( $subscriber );
		$this->assertSame( 200, $status( $document_author ) );

		wp_set_current_user( $this->create_user( 'editor' ) );
		$this->assertSame( 200, $status( $document_author ) );
	}

	private function create_user( string $role ): int {
		$user_id = wp_insert_user(
			array(
				'user_login'   => 'ada-' . wp_generate_uuid4(),
				'user_pass'    => 'password',
				'display_name' => 'Ada Writer',
				'user_url'     => 'https://ada.example',
				'role'         => $role,
			)
		);
		$this->assertIsInt( $user_id );
		return $user_id;
	}

	private function start_feed_item( string $post_type ): void {
		$user_id = $this->create_user( 'author' );
		$post_id = wp_insert_post(
			array(
				'post_type'   => $post_type,
				'post_status' => 'publish',
				'post_title'  => 'Launch',
				'post_author' => $user_id,
			)
		);

		// phpcs:disable WordPress.WP.GlobalVariablesOverride.Prohibited -- The state a feed template reads inside its loop.
		$GLOBALS['wp_query']          = new WP_Query();
		$GLOBALS['wp_query']->is_feed = true;
		$GLOBALS['post']              = get_post( $post_id );
		$GLOBALS['authordata']        = get_userdata( $user_id );
		// phpcs:enable WordPress.WP.GlobalVariablesOverride.Prohibited
	}
}
