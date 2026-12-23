<?php
/**
 * Tests for Cortext\Rest\CommentsController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\Rest\CommentsController;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

final class Test_Rest_Comments_Controller extends BaseTestCase {

	private InMemoryCommentStore $store;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		$this->store = new InMemoryCommentStore();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new CommentsController( $this->store ) )->register();
		do_action( 'rest_api_init' );
	}

	public function tear_down(): void {
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_starts_a_thread_and_replies_to_it(): void {
		$alice = $this->create_user( 'editor', 'Alice' );
		$bob   = $this->create_user( 'editor', 'Bob' );
		$doc   = $this->create_document();

		wp_set_current_user( $alice );
		$created = $this->request( 'POST', "/documents/{$doc}/comments", array( 'content' => "Should we ship this?\nI think so." ) );
		$this->assertSame( 201, $created->get_status() );
		$thread_id = $created->get_data()['threads'][0]['id'];

		wp_set_current_user( $bob );
		$this->request(
			'POST',
			"/documents/{$doc}/comments",
			array(
				'content' => 'Yes',
				'parent'  => $thread_id,
			)
		);

		$data = $this->request( 'GET', "/documents/{$doc}/comments" )->get_data();
		$this->assertSame( 1, $data['open'] );
		$this->assertTrue( $data['can_comment'] );
		$this->assertCount( 1, $data['threads'] );

		$thread = $data['threads'][0];
		$this->assertSame( "Should we ship this?\nI think so.", $thread['content'] );
		$this->assertSame( 'Alice', $thread['author']['name'] );
		$this->assertFalse( $thread['can_edit'] );
		$this->assertNull( $thread['resolved'] );
		$this->assertSame( '2026-01-01T00:00:00Z', $thread['date'] );
		$this->assertCount( 1, $thread['replies'] );
		$this->assertSame( 'Bob', $thread['replies'][0]['author']['name'] );
		$this->assertTrue( $thread['replies'][0]['can_edit'] );
	}

	public function test_block_threads_keep_their_anchor(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$doc = $this->create_document();

		$created = $this->request(
			'POST',
			"/documents/{$doc}/comments",
			array(
				'content' => 'About this paragraph',
				'anchor'  => 'block',
			)
		)->get_data();
		$this->assertSame( 'block', $created['threads'][0]['anchor'] );
		$this->assertSame( $created['threads'][0]['id'], $created['created'] );

		// Replies don't carry an anchor of their own.
		$this->request(
			'POST',
			"/documents/{$doc}/comments",
			array(
				'content' => 'Agreed',
				'parent'  => $created['created'],
				'anchor'  => 'block',
			)
		);
		$this->assertSame( 'document', $this->store->comments[ $created['created'] + 1 ]['anchor'] );

		$page = $this->request( 'POST', "/documents/{$doc}/comments", array( 'content' => 'About the page' ) )->get_data();
		$this->assertSame( 'document', $page['threads'][1]['anchor'] );

		$bad = $this->request(
			'POST',
			"/documents/{$doc}/comments",
			array(
				'content' => 'Nope',
				'anchor'  => 'selection',
			)
		);
		$this->assertSame( 400, $bad->get_status() );
	}

	public function test_keeps_typed_text_and_rejects_empty_comments(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$doc  = $this->create_document();
		$text = "<b>x</b> < 5 & C:\\temp\r\nnext line";

		$response = $this->request( 'POST', "/documents/{$doc}/comments", array( 'content' => "  {$text}  " ) );
		$this->assertSame( "<b>x</b> < 5 & C:\\temp\nnext line", $response->get_data()['threads'][0]['content'] );

		$empty = $this->request( 'POST', "/documents/{$doc}/comments", array( 'content' => '   ' ) );
		$this->assertSame( 400, $empty->get_status() );
		$this->assertCount( 1, $this->store->comments );
	}

	public function test_replies_always_attach_to_the_first_comment(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$doc    = $this->create_document();
		$other  = $this->create_document();
		$thread = $this->store->create( $doc, 0, get_current_user_id(), 'Thread' );
		$reply  = $this->store->create( $doc, $thread, get_current_user_id(), 'Reply' );
		$away   = $this->store->create( $other, 0, get_current_user_id(), 'Elsewhere' );

		foreach ( array( $reply, $away, 99999 ) as $parent ) {
			$response = $this->request(
				'POST',
				"/documents/{$doc}/comments",
				array(
					'content' => 'Nope',
					'parent'  => $parent,
				)
			);
			$this->assertSame( 404, $response->get_status(), "Parent {$parent}" );
		}
	}

	public function test_only_the_author_edits_or_deletes(): void {
		$alice = $this->create_user( 'administrator' );
		$bob   = $this->create_user( 'administrator' );
		$doc   = $this->create_document();
		$id    = $this->store->create( $doc, 0, $alice, 'Original' );

		wp_set_current_user( $bob );
		$this->assertSame( 403, $this->request( 'PATCH', "/comments/{$id}", array( 'content' => 'Hijacked' ) )->get_status() );
		$this->assertSame( 403, $this->request( 'DELETE', "/comments/{$id}" )->get_status() );
		$this->assertSame( 'Original', $this->store->find( $id )['content'] );

		wp_set_current_user( $alice );
		$edited = $this->request( 'PATCH', "/comments/{$id}", array( 'content' => 'Edited' ) );
		$this->assertSame( 200, $edited->get_status() );
		$this->assertSame( 'Edited', $edited->get_data()['threads'][0]['content'] );
	}

	public function test_deleting_the_first_comment_deletes_the_thread(): void {
		$alice  = $this->create_user( 'editor' );
		$bob    = $this->create_user( 'editor' );
		$doc    = $this->create_document();
		$thread = $this->store->create( $doc, 0, $alice, 'Thread' );
		$this->store->create( $doc, $thread, $bob, 'Reply' );
		$keep = $this->store->create( $doc, 0, $bob, 'Another thread' );

		wp_set_current_user( $alice );
		$response = $this->request( 'DELETE', "/comments/{$thread}" );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( $keep ), array_keys( $this->store->comments ) );
	}

	public function test_deleting_a_reply_keeps_the_thread(): void {
		$alice  = $this->create_user( 'editor' );
		$doc    = $this->create_document();
		$thread = $this->store->create( $doc, 0, $alice, 'Thread' );
		$reply  = $this->store->create( $doc, $thread, $alice, 'Reply' );

		wp_set_current_user( $alice );
		$data = $this->request( 'DELETE', "/comments/{$reply}" )->get_data();

		$this->assertCount( 1, $data['threads'] );
		$this->assertSame( array(), $data['threads'][0]['replies'] );
	}

	public function test_anyone_with_access_resolves_and_reopens(): void {
		$alice  = $this->create_user( 'editor' );
		$bob    = $this->create_user( 'editor', 'Bob' );
		$doc    = $this->create_document();
		$thread = $this->store->create( $doc, 0, $alice, 'Thread' );

		wp_set_current_user( $bob );
		$resolved = $this->request( 'POST', "/comments/{$thread}/resolve" )->get_data();
		$this->assertSame( 0, $resolved['open'] );
		$this->assertSame( 'Bob', $resolved['threads'][0]['resolved']['by']['name'] );
		$this->assertSame( '2026-01-02T03:04:05Z', $resolved['threads'][0]['resolved']['at'] );

		$reopened = $this->request( 'DELETE', "/comments/{$thread}/resolve" )->get_data();
		$this->assertSame( 1, $reopened['open'] );
		$this->assertNull( $reopened['threads'][0]['resolved'] );
	}

	public function test_a_reply_cannot_be_resolved_on_its_own(): void {
		$alice  = $this->create_user( 'editor' );
		$doc    = $this->create_document();
		$thread = $this->store->create( $doc, 0, $alice, 'Thread' );
		$reply  = $this->store->create( $doc, $thread, $alice, 'Reply' );

		wp_set_current_user( $alice );
		$this->assertSame( 400, $this->request( 'POST', "/comments/{$reply}/resolve" )->get_status() );
	}

	public function test_visitors_cannot_read_comments_on_a_published_document(): void {
		$doc = $this->create_document();
		$this->store->create( $doc, 0, $this->create_user( 'editor' ), 'Internal' );

		wp_set_current_user( 0 );
		$this->assertSame( 401, $this->request( 'GET', "/documents/{$doc}/comments" )->get_status() );
		$this->assertSame( 401, $this->request( 'POST', "/documents/{$doc}/comments", array( 'content' => 'Hi' ) )->get_status() );
	}

	public function test_people_outside_the_workspace_get_nothing(): void {
		$doc = $this->create_document();
		$this->store->create( $doc, 0, $this->create_user( 'editor' ), 'Internal' );

		// A subscriber can read a published document, but can't open Cortext.
		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$this->assertSame( 403, $this->request( 'GET', "/documents/{$doc}/comments" )->get_status() );
	}

	/**
	 * Who gets into the comments of a document, by role and document.
	 *
	 * @dataProvider provide_roles
	 * @param string $role    Role of the person asking; empty for a visitor.
	 * @param bool   $own     Whether their own documents let them in.
	 * @param bool   $others  Whether everyone else's do.
	 */
	public function test_each_role_gets_into_the_comments_of_documents_it_can_open( string $role, bool $own, bool $others ): void {
		add_role(
			'copy_editor',
			'Copy editor',
			array_fill_keys( array( 'read', 'edit_posts', 'edit_others_posts', 'edit_published_posts', 'edit_private_posts', 'read_private_posts' ), true )
		);
		$admin = $this->create_user( 'administrator' );
		$user  = '' === $role ? 0 : $this->create_user( $role );
		$cases = array( 'publish', 'private', 'draft', 'password', Documents::STATUS_ARCHIVED, 'trash' );

		foreach ( $cases as $case ) {
			foreach ( array(
				'own'    => $user,
				'others' => $admin,
			) as $whose => $owner ) {
				if ( 0 === $owner ) {
					continue;
				}
				$doc = $this->create_document( 'password' === $case ? 'publish' : $case, $owner );
				if ( 'password' === $case ) {
					wp_update_post(
						array(
							'ID'            => $doc,
							'post_password' => 'secret',
						)
					);
				}
				$thread  = $this->store->create( $doc, 0, $admin, 'Internal' );
				$allowed = 'own' === $whose ? $own : $others;
				$refused = 0 === $user ? 401 : 403;
				$label   = "{$role} {$whose} {$case}";

				wp_set_current_user( $user );
				$list = $this->request( 'GET', "/documents/{$doc}/comments" );
				$this->assertSame( $allowed ? 200 : $refused, $list->get_status(), $label );
				if ( ! $allowed ) {
					// Neither the comments nor how many there are.
					$this->assertSame( array( 'code', 'message', 'data' ), array_keys( $list->get_data() ), $label );
				}

				if ( ! $allowed ) {
					$this->assertSame(
						$this->request( 'DELETE', '/comments/99999999' )->get_data(),
						$this->request( 'DELETE', "/comments/{$thread}" )->get_data(),
						$label
					);
				}

				$takes_comments = ! in_array( $case, array( Documents::STATUS_ARCHIVED, 'trash' ), true );
				$reply          = $this->request(
					'POST',
					"/documents/{$doc}/comments",
					array(
						'content' => 'Hi',
						'parent'  => $thread,
					)
				)->get_status();
				if ( ! $allowed ) {
					$this->assertSame( $refused, $reply, $label );
				} elseif ( $takes_comments ) {
					$this->assertSame( 201, $reply, $label );
				} else {
					$this->assertGreaterThanOrEqual( 400, $reply, $label );
				}
			}
		}
	}

	/**
	 * Role, then whether its own documents and everyone else's let it in.
	 *
	 * @return array<string,array{string,bool,bool}>
	 */
	public static function provide_roles(): array {
		return array(
			'administrator' => array( 'administrator', true, true ),
			'editor'        => array( 'editor', true, true ),
			'author'        => array( 'author', true, false ),
			'contributor'   => array( 'contributor', false, false ),
			'subscriber'    => array( 'subscriber', false, false ),
			'visitor'       => array( '', false, false ),
			// A site's own role: edits everyone's documents in WordPress, but
			// can't publish, so Cortext doesn't open for it.
			'copy editor'   => array( 'copy_editor', false, false ),
		);
	}

	public function test_authors_take_part_only_in_documents_they_can_edit(): void {
		$admin  = $this->create_user( 'administrator' );
		$author = $this->create_user( 'author' );
		$theirs = $this->create_document( 'publish', $admin );
		$own    = $this->create_document( 'publish', $author );
		$thread = $this->store->create( $theirs, 0, $admin, 'Internal' );
		$mine   = $this->store->create( $theirs, 0, $author, 'From when I could edit it' );

		wp_set_current_user( $author );
		// They can read the published document itself, like any visitor.
		$this->assertTrue( current_user_can( 'read_post', $theirs ) );

		$requests = array(
			array( 'GET', "/documents/{$theirs}/comments", array() ),
			array( 'POST', "/documents/{$theirs}/comments", array( 'content' => 'Hi' ) ),
			array(
				'POST',
				"/documents/{$theirs}/comments",
				array(
					'content' => 'Hi',
					'parent'  => $thread,
				),
			),
			array( 'POST', "/comments/{$thread}/resolve", array() ),
			array( 'DELETE', "/comments/{$thread}/resolve", array() ),
			array( 'PATCH', "/comments/{$mine}", array( 'content' => 'Hi' ) ),
			array( 'DELETE', "/comments/{$mine}", array() ),
		);
		foreach ( $requests as list( $method, $route, $params ) ) {
			// A comment's own address answers as if it didn't exist.
			$expected = str_starts_with( $route, '/comments/' ) ? 404 : 403;
			$this->assertSame( $expected, $this->request( $method, $route, $params )->get_status(), "{$method} {$route}" );
		}
		$this->assertCount( 2, $this->store->comments );
		$this->assertSame( 0, $this->store->comments[ $thread ]['resolved_by'] );

		$this->assertSame( 201, $this->request( 'POST', "/documents/{$own}/comments", array( 'content' => 'On my own' ) )->get_status() );
	}

	public function test_people_who_cannot_open_the_document_get_nothing(): void {
		$admin   = $this->create_user( 'administrator' );
		$private = $this->create_document( 'private', $admin );
		$thread  = $this->store->create( $private, 0, $admin, 'Secret' );

		wp_set_current_user( $this->create_user( 'contributor' ) );
		$this->assertSame( 403, $this->request( 'GET', "/documents/{$private}/comments" )->get_status() );
		$this->assertSame( 403, $this->request( 'POST', "/documents/{$private}/comments", array( 'content' => 'Hi' ) )->get_status() );
		$this->assertSame( 404, $this->request( 'POST', "/comments/{$thread}/resolve" )->get_status() );
	}

	public function test_archived_and_trashed_documents_take_no_new_comments(): void {
		$alice = $this->create_user( 'administrator' );
		wp_set_current_user( $alice );

		foreach ( array( Documents::STATUS_ARCHIVED, 'trash' ) as $status ) {
			$doc    = $this->create_document( $status, $alice );
			$thread = $this->store->create( $doc, 0, $alice, 'Before' );

			$list = $this->request( 'GET', "/documents/{$doc}/comments" );
			$this->assertSame( 200, $list->get_status(), $status );
			$this->assertFalse( $list->get_data()['can_comment'], $status );

			$this->assertGreaterThanOrEqual( 400, $this->request( 'POST', "/documents/{$doc}/comments", array( 'content' => 'After' ) )->get_status(), $status );
			$this->assertGreaterThanOrEqual( 400, $this->request( 'PATCH', "/comments/{$thread}", array( 'content' => 'Edited' ) )->get_status(), $status );
			$this->assertSame( 'Before', $this->store->find( $thread )['content'], $status );
		}
	}

	public function test_a_locked_document_still_takes_comments(): void {
		wp_set_current_user( $this->create_user( 'editor' ) );
		$doc = $this->create_document();
		DocumentFreeze::freeze( $doc );

		$response = $this->request( 'POST', "/documents/{$doc}/comments", array( 'content' => 'Still open for discussion' ) );

		$this->assertSame( 201, $response->get_status() );
		$this->assertTrue( $response->get_data()['can_comment'] );
	}

	public function test_unknown_document_or_comment_returns_404(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );

		$this->assertSame( 404, $this->request( 'GET', '/documents/99999/comments' )->get_status() );
		$this->assertSame( 404, $this->request( 'DELETE', '/comments/99999' )->get_status() );
	}

	public function test_deleted_author_shows_as_unknown(): void {
		$alice = $this->create_user( 'editor' );
		$doc   = $this->create_document();
		$this->store->create( $doc, 0, 424242, 'From a deleted account' );

		wp_set_current_user( $alice );
		$thread = $this->request( 'GET', "/documents/{$doc}/comments" )->get_data()['threads'][0];

		$this->assertNull( $thread['author'] );
		$this->assertFalse( $thread['can_edit'] );
	}

	/**
	 * Sends a request to a Cortext comments route.
	 *
	 * @param string              $method HTTP method.
	 * @param string              $route  Route after the namespace.
	 * @param array<string,mixed> $params Body params.
	 */
	private function request( string $method, string $route, array $params = array() ): WP_REST_Response {
		$request = new WP_REST_Request( $method, '/cortext/v1' . $route );
		foreach ( $params as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
	}

	private function create_document( string $status = 'publish', int $author = 0 ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => 'Doc',
				'post_author' => $author,
			)
		);
	}

	private function create_user( string $role, string $name = '' ): int {
		$login = uniqid( 'cortext_', false );
		return (int) wp_insert_user(
			array(
				'user_login'   => $login,
				'user_pass'    => 'password',
				'role'         => $role,
				'display_name' => '' !== $name ? $name : $login,
			)
		);
	}
}
