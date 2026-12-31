<?php
/**
 * Tests for Cortext\Notifications\MentionNotifier.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Notifications\Notifications;
use Cortext\Notifications\MentionNotifier;
use Cortext\PostType\Document;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Notifications_Mention_Notifier extends BaseTestCase {

	use DatabaseSlashing;
	use InMemoryPostsQuery;

	private int $author;

	private int $jane;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		$this->install_in_memory_posts_query();
		$this->install_database_slashing();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new MentionNotifier() )->register();
		do_action( 'rest_api_init' );

		$this->author = $this->create_user( 'administrator', 'Author' );
		$this->jane   = $this->create_user( 'editor', 'Jane' );
		wp_set_current_user( $this->author );
	}

	public function tear_down(): void {
		remove_all_filters( 'rest_pre_insert_' . Document::POST_TYPE );
		remove_all_actions( 'rest_after_insert_' . Document::POST_TYPE );
		$this->uninstall_database_slashing();
		$this->uninstall_in_memory_posts_query();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_a_new_mention_notifies_the_person_mentioned(): void {
		$document = $this->create_document( 'Plan' );

		$this->save( $document, 'Ask ' . $this->mention( $this->jane ) );

		$notifications = $this->notifications_of( $this->jane );
		$this->assertCount( 1, $notifications );
		$this->assertSame( Notifications::TYPE_MENTION, $notifications[0]['type'] );
		$this->assertSame( $document, $notifications[0]['document_id'] );
		$this->assertSame( $this->author, $notifications[0]['actor_id'] );
		$this->assertFalse( $notifications[0]['read'] );
	}

	public function test_creating_a_document_with_a_mention_notifies(): void {
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_body_params(
			array(
				'title'   => 'Plan',
				'status'  => 'private',
				'content' => $this->mention( $this->jane ),
			)
		);
		$this->assertSame( 201, rest_get_server()->dispatch( $request )->get_status() );

		$this->assertCount( 1, $this->notifications_of( $this->jane ) );
	}

	public function test_saving_the_same_mention_again_does_not_notify_twice(): void {
		$document = $this->create_document( 'Plan' );
		$content  = 'Ask ' . $this->mention( $this->jane );

		$this->save( $document, $content );
		// Read, so the unread check can't be what stops the second one.
		wp_set_current_user( $this->jane );
		( new Notifications() )->mark_all_read();
		$this->assertTrue( $this->notifications_of( $this->jane )[0]['read'] );
		wp_set_current_user( $this->author );
		$this->save( $document, $content . ' today' );

		$this->assertCount( 1, $this->notifications_of( $this->jane ) );
	}

	public function test_mentioning_again_while_unread_does_not_notify_twice(): void {
		$document = $this->create_document( 'Plan' );

		$this->save( $document, $this->mention( $this->jane ) );
		$this->save( $document, 'Nobody' );
		$this->save( $document, $this->mention( $this->jane ) );

		$this->assertCount( 1, $this->notifications_of( $this->jane ) );
	}

	public function test_an_unread_mention_from_a_deleted_account_does_not_hold_back_a_new_one(): void {
		$document = $this->create_document( 'Plan' );
		( new Notifications() )->add( $this->jane, Notifications::TYPE_MENTION, $document, 999999 );

		$this->save( $document, $this->mention( $this->jane ) );

		$this->assertContains( $this->author, array_column( $this->notifications_of( $this->jane ), 'actor_id' ) );
	}

	public function test_mentioning_yourself_does_not_notify(): void {
		$document = $this->create_document( 'Plan' );

		$this->save( $document, $this->mention( $this->author ) );

		$this->assertSame( array(), $this->notifications_of( $this->author ) );
	}

	public function test_people_who_cannot_open_the_document_are_not_notified(): void {
		$subscriber = $this->create_user( 'subscriber', 'Sam' );
		$document   = $this->create_document( 'Plan' );

		$this->save( $document, $this->mention( $subscriber ) );

		$this->assertSame( array(), $this->notifications_of( $subscriber ) );
	}

	public function test_saving_outside_the_editor_does_not_notify(): void {
		$document = $this->create_document( 'Plan' );

		wp_update_post(
			array(
				'ID'           => $document,
				'post_content' => $this->mention( $this->jane ),
			)
		);

		$this->assertSame( array(), $this->notifications_of( $this->jane ) );
	}

	private function save( int $document, string $content ): void {
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $document );
		$request->set_body_params( array( 'content' => $content ) );
		$this->assertSame( 200, rest_get_server()->dispatch( $request )->get_status() );
	}

	/**
	 * @return array<int,array<string,mixed>>
	 */
	private function notifications_of( int $user_id ): array {
		return array_values( (array) get_user_meta( $user_id, Notifications::META_KEY, false ) );
	}

	private function mention( int $user_id ): string {
		return '<span class="cortext-person-mention" data-crtxt-user="' . $user_id . '">Someone</span>';
	}

	private function create_document( string $title ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => $title,
				'post_author' => $this->author,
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
