<?php
/**
 * Tests for Cortext\Rest\NotificationsController.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\Notifications\Notifications;
use Cortext\PostType\Document;
use Cortext\Rest\NotificationsController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Notifications_Controller extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private int $author;

	private int $jane;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new NotificationsController() )->register();
		do_action( 'rest_api_init' );

		$this->author = $this->create_user( 'administrator', 'Author' );
		$this->jane   = $this->create_user( 'editor', 'Jane' );
	}

	public function tear_down(): void {
		remove_all_filters( 'heartbeat_received' );
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_requires_workspace_membership(): void {
		wp_set_current_user( $this->create_user( 'subscriber', 'Sam' ) );

		$this->assertSame( 403, $this->dispatch( 'GET', '/notifications' )->get_status() );
	}

	public function test_lists_notifications_newest_first_with_actor_and_document(): void {
		$older = $this->create_document( 'Older' );
		$newer = $this->create_document( 'Newer' );
		$this->notify( $this->jane, $older, 100 );
		$this->notify( $this->jane, $newer, 200 );
		wp_set_current_user( $this->jane );

		$data = $this->dispatch( 'GET', '/notifications' )->get_data();

		$this->assertSame( 2, $data['unread_count'] );
		$this->assertSame( array( 'Newer', 'Older' ), array_column( array_column( $data['notifications'], 'document' ), 'title' ) );
		$first = $data['notifications'][0];
		$this->assertSame( Notifications::TYPE_MENTION, $first['type'] );
		$this->assertFalse( $first['read'] );
		$this->assertSame( $this->author, $first['actor']['id'] );
		$this->assertSame( 'Author', $first['actor']['name'] );
		$this->assertSame( $newer, $first['document']['id'] );
		$this->assertArrayNotHasKey( 'user_login', $first['actor'] );
	}

	public function test_marks_one_read(): void {
		$this->notify( $this->jane, $this->create_document( 'Plan' ) );
		wp_set_current_user( $this->jane );
		$id = $this->dispatch( 'GET', '/notifications' )->get_data()['notifications'][0]['id'];

		$read = $this->dispatch( 'POST', '/notifications/' . $id . '/read' )->get_data();
		$this->assertTrue( $read['notifications'][0]['read'] );
		$this->assertSame( 0, $read['unread_count'] );
	}

	public function test_marks_all_read(): void {
		$this->notify( $this->jane, $this->create_document( 'One' ) );
		$this->notify( $this->jane, $this->create_document( 'Two' ) );
		wp_set_current_user( $this->jane );

		$data = $this->dispatch( 'POST', '/notifications/read-all' )->get_data();

		$this->assertSame( 0, $data['unread_count'] );
		$this->assertSame( array( true, true ), array_column( $data['notifications'], 'read' ) );
	}

	public function test_marking_all_read_leaves_hidden_ones_unread(): void {
		$archived = $this->create_document( 'Archived' );
		$this->notify( $this->jane, $archived );
		$this->notify( $this->jane, $this->create_document( 'Visible' ) );
		$this->set_status( $archived, Documents::STATUS_ARCHIVED );
		wp_set_current_user( $this->jane );

		$this->dispatch( 'POST', '/notifications/read-all' );
		$this->set_status( $archived, 'private' );
		$data = $this->dispatch( 'GET', '/notifications' )->get_data();

		$unread = array_filter( $data['notifications'], static fn( $item ) => ! $item['read'] );
		$this->assertCount( 2, $data['notifications'] );
		$this->assertSame( array( 'Archived' ), array_column( array_column( $unread, 'document' ), 'title' ) );
	}

	public function test_cannot_mark_someone_elses_notification(): void {
		$this->notify( $this->jane, $this->create_document( 'Plan' ) );
		wp_set_current_user( $this->jane );
		$id = $this->dispatch( 'GET', '/notifications' )->get_data()['notifications'][0]['id'];

		wp_set_current_user( $this->author );
		$this->assertSame( 404, $this->dispatch( 'POST', '/notifications/' . $id . '/read' )->get_status() );

		wp_set_current_user( $this->jane );
		$this->assertSame( 1, $this->dispatch( 'GET', '/notifications' )->get_data()['unread_count'] );
	}

	public function test_hides_documents_in_trash_archived_or_out_of_reach(): void {
		$visible  = $this->create_document( 'Visible' );
		$trashed  = $this->create_document( 'Trashed' );
		$archived = $this->create_document( 'Archived' );
		$hidden   = $this->create_document( 'Hidden' );
		foreach ( array( $visible, $trashed, $archived, $hidden ) as $document ) {
			$this->notify( $this->jane, $document );
		}
		$this->set_status( $trashed, Documents::STATUS_TRASH );
		$this->set_status( $archived, Documents::STATUS_ARCHIVED );
		add_filter(
			'map_meta_cap',
			static fn( $caps, $cap, $user_id, $args ) => 'read_post' === $cap && ( $args[0] ?? 0 ) === $hidden ? array( 'do_not_allow' ) : $caps,
			10,
			4
		);
		wp_set_current_user( $this->jane );

		$data = $this->dispatch( 'GET', '/notifications' )->get_data();

		$this->assertSame( array( 'Visible' ), array_column( array_column( $data['notifications'], 'document' ), 'title' ) );
		$this->assertSame( 1, $data['unread_count'] );
		$this->assertSame(
			array( 'cortext_notifications' => array( 'unread_count' => 1 ) ),
			apply_filters( 'heartbeat_received', array(), array( 'cortext_notifications' => true ), 'toplevel_page_cortext' )
		);
	}

	public function test_heartbeat_reports_the_unread_count_when_asked(): void {
		$this->notify( $this->jane, $this->create_document( 'Plan' ) );
		wp_set_current_user( $this->jane );

		$this->assertSame(
			array( 'cortext_notifications' => array( 'unread_count' => 1 ) ),
			apply_filters( 'heartbeat_received', array(), array( 'cortext_notifications' => true ), 'toplevel_page_cortext' )
		);
		$this->assertSame( array(), apply_filters( 'heartbeat_received', array(), array(), 'toplevel_page_cortext' ) );
	}

	public function test_keeps_the_newest_hundred(): void {
		$notifications = new Notifications();
		for ( $i = 1; $i <= 101; $i++ ) {
			$notifications->add( $this->jane, Notifications::TYPE_MENTION, $i, $this->author );
		}

		$documents = array_column( get_user_meta( $this->jane, Notifications::META_KEY, false ), 'document_id' );
		$this->assertCount( 100, $documents );
		$this->assertNotContains( 1, $documents );
		$this->assertContains( 101, $documents );
	}

	private function dispatch( string $method, string $route ) {
		return rest_get_server()->dispatch( new WP_REST_Request( $method, '/cortext/v1' . $route ) );
	}

	private function set_status( int $document, string $status ): void {
		wp_update_post(
			array(
				'ID'          => $document,
				'post_status' => $status,
			)
		);
	}

	private function notify( int $user_id, int $document, int $created = 0 ): void {
		$id = (string) wp_generate_uuid4();
		add_user_meta(
			$user_id,
			Notifications::META_KEY,
			array(
				'id'          => $id,
				'type'        => Notifications::TYPE_MENTION,
				'document_id' => $document,
				'actor_id'    => $this->author,
				'created'     => $created ? $created : time(),
				'read'        => false,
			)
		);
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
