<?php
/**
 * Tests for Cortext\Editor\RevisionThrottle.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Editor\RevisionThrottle;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentLastEditor;
use WorDBless\BaseTestCase;
use WP_Post;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Revision_Throttle extends BaseTestCase {

	private const PAGE_POST_TYPE = 'crtxt_document';
	private const ROW_POST_TYPE  = 'crtxt_widgets';

	use InMemoryPostsQuery;

	protected function setUp(): void {
		parent::setUp();
		( new Document() )->register_post_type();
		// The throttle gates on post_type_supports('cortext-document'), so the
		// fixture post types need the trait wired up before each case.
		add_post_type_support( self::PAGE_POST_TYPE, 'cortext-document' );
		add_post_type_support( self::ROW_POST_TYPE, 'cortext-document' );
		$this->install_in_memory_posts_query();
		$this->throttle = new RevisionThrottle();
		$this->throttle->register();
		$this->last_editor = new DocumentLastEditor();
		$this->last_editor->register();
		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		do_action( 'rest_api_init' );
	}

	protected function tearDown(): void {
		remove_filter( 'wp_save_post_revision_post_has_changed', array( $this->throttle, 'throttle_revision' ), 10 );
		remove_filter( 'wp_save_post_revision_post_has_changed', array( $this->throttle, 'meta_changed' ), 10 );
		add_filter( 'wp_save_post_revision_post_has_changed', 'wp_check_revisioned_meta_fields_have_changed', 10, 3 );
		remove_filter( 'wp_revisions_to_keep', array( $this->throttle, 'cap_revisions' ), 10 );
		remove_filter( 'wp_insert_post_data', array( $this->throttle, 'keep_revision_start' ), 10 );
		remove_action( '_wp_put_post_revision', array( $this->throttle, 'settle_revision' ), 20 );
		remove_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $this->throttle, 'before_editor_save' ), 100 );
		remove_action( 'rest_after_insert_' . Document::POST_TYPE, array( $this->throttle, 'keep_new_document' ), 100 );
		remove_action( 'save_post_' . Document::POST_TYPE, array( $this->last_editor, 'record' ) );
		remove_action( 'rest_api_init', array( $this->last_editor, 'register_rest_field' ) );
		$this->uninstall_in_memory_posts_query();
		wp_set_current_user( 0 );
		parent::tearDown();
	}

	private RevisionThrottle $throttle;

	private DocumentLastEditor $last_editor;

	private function make_post( string $post_type ): WP_Post {
		return new WP_Post(
			(object) array(
				'ID'        => 1,
				'post_type' => $post_type,
			)
		);
	}

	private function make_revision( int $seconds_ago ): WP_Post {
		return new WP_Post(
			(object) array(
				'ID'            => 2,
				'post_type'     => 'revision',
				'post_date_gmt' => gmdate( 'Y-m-d H:i:s', time() - $seconds_ago ),
			)
		);
	}

	public function test_register_hooks_both_filters(): void {
		remove_all_filters( 'wp_save_post_revision_post_has_changed' );
		remove_all_filters( 'wp_revisions_to_keep' );

		( new RevisionThrottle() )->register();

		$this->assertNotFalse(
			has_filter( 'wp_save_post_revision_post_has_changed' ),
			'throttle_revision filter should be registered.'
		);
		$this->assertNotFalse(
			has_filter( 'wp_revisions_to_keep' ),
			'cap_revisions filter should be registered.'
		);
	}

	public function test_throttle_passes_through_for_non_document_post_types(): void {
		$throttle = new RevisionThrottle();
		$post     = $this->make_post( 'page' );
		$revision = $this->make_revision( 1 );

		$this->assertTrue( $throttle->throttle_revision( true, $revision, $post ) );
		$this->assertFalse( $throttle->throttle_revision( false, $revision, $post ) );
	}

	public function test_scoped_suppression_blocks_revision_outside_interval_window(): void {
		$throttle = new RevisionThrottle();
		$post     = $this->make_post( self::PAGE_POST_TYPE );
		$revision = $this->make_revision( 601 );

		$result = RevisionThrottle::with_suppression(
			static fn() => $throttle->throttle_revision( true, $revision, $post )
		);

		$this->assertFalse( $result );
		$this->assertTrue(
			$throttle->throttle_revision( true, $revision, $post ),
			'The suppression must not leak beyond the scoped callback.'
		);
	}

	public function test_suppression_wins_over_an_active_bypass(): void {
		$throttle = new RevisionThrottle();
		$post     = $this->make_post( self::PAGE_POST_TYPE );
		$revision = $this->make_revision( 60 );

		$result = RevisionThrottle::with_bypass(
			static fn() => RevisionThrottle::with_suppression(
				static fn() => $throttle->throttle_revision( true, $revision, $post )
			)
		);

		$this->assertFalse( $result );
	}

	public function test_cap_revisions_passes_through_for_non_document_post_types(): void {
		$throttle = new RevisionThrottle();
		$post     = $this->make_post( 'page' );

		$this->assertSame( 25, $throttle->cap_revisions( 25, $post ) );
		$this->assertSame( -1, $throttle->cap_revisions( -1, $post ) );
	}

	public function test_cap_revisions_caps_page_document_regardless_of_incoming_value(): void {
		$throttle = new RevisionThrottle();
		$post     = $this->make_post( self::PAGE_POST_TYPE );

		$this->assertSame( 50, $throttle->cap_revisions( 5, $post ) );
		$this->assertSame( 50, $throttle->cap_revisions( -1, $post ) );
		$this->assertSame( 50, $throttle->cap_revisions( 999, $post ) );
	}

	public function test_cap_revisions_caps_row_document_regardless_of_incoming_value(): void {
		$throttle = new RevisionThrottle();
		$post     = $this->make_post( self::ROW_POST_TYPE );

		$this->assertSame( 50, $throttle->cap_revisions( 5, $post ) );
		$this->assertSame( 50, $throttle->cap_revisions( -1, $post ) );
		$this->assertSame( 50, $throttle->cap_revisions( 999, $post ) );
	}

	public function test_a_save_with_no_changes_saves_no_revision(): void {
		$throttle = new RevisionThrottle();
		$post     = $this->make_post( self::PAGE_POST_TYPE );

		$this->assertFalse( $throttle->throttle_revision( false, $this->make_revision( 60 ), $post ) );
		$this->assertFalse( $throttle->throttle_revision( false, $this->make_revision( 601 ), $post ) );
	}

	public function test_a_save_within_ten_minutes_adds_no_revision(): void {
		$document = $this->create_document();
		$first    = $this->save_revision( $document, 'Second draft' );

		$this->assertSame( $first, $this->save_revision( $document, 'Third draft' ) );
		$this->assertCount( 1, wp_get_post_revisions( $document ) );
		$this->assertSame( 'Second draft', get_post( $first )->post_content );
	}

	public function test_settling_replaces_the_latest_revision_with_the_document_and_keeps_its_start(): void {
		$document = $this->create_document();
		$first    = $this->save_revision( $document, 'Second draft' );
		$start    = get_post( $first )->post_date_gmt;
		$this->save_revision( $document, 'Third draft' );

		$this->assertTrue( RevisionThrottle::settle( $document ) );

		$revisions = array_values( wp_get_post_revisions( $document ) );
		$this->assertCount( 1, $revisions );
		$this->assertNull( get_post( $first ) );
		$this->assertSame( 'Third draft', $revisions[0]->post_content );
		$this->assertSame( $start, $revisions[0]->post_date_gmt );
	}

	public function test_settling_credits_the_revision_to_who_last_edited(): void {
		$document = $this->create_document();
		$editor   = get_current_user_id();
		$this->save_revision( $document, 'Second draft' );
		update_post_meta( $document, DocumentLastEditor::META_KEY, $editor );
		$this->save_revision( $document, 'Third draft' );
		wp_set_current_user( $this->create_editor() );

		RevisionThrottle::settle( $document );

		$revisions = array_values( wp_get_post_revisions( $document ) );
		$this->assertCount( 1, $revisions );
		$this->assertSame( $editor, (int) $revisions[0]->post_author );
	}

	public function test_a_save_after_ten_minutes_adds_a_revision(): void {
		$document = $this->create_document();
		$first    = $this->save_revision( $document, 'Second draft' );
		$this->start_revision_ago( $first, 601 );

		$second = $this->save_revision( $document, 'Third draft' );

		$this->assertSame( array( $second, $first ), array_keys( wp_get_post_revisions( $document ) ) );
	}

	public function test_another_persons_save_adds_a_revision(): void {
		$document = $this->create_document();
		$first    = $this->save_revision( $document, 'Second draft' );
		wp_set_current_user( $this->create_editor() );

		$second = $this->save_revision( $document, 'Third draft' );

		$this->assertSame( array( $second, $first ), array_keys( wp_get_post_revisions( $document ) ) );
	}

	public function test_a_revision_saved_under_bypass_is_kept_from_later_saves(): void {
		$document = $this->create_document();
		$kept     = (int) RevisionThrottle::with_bypass(
			fn() => $this->save_revision( $document, 'Restored draft' )
		);
		$this->assertSame( '1', (string) get_post_meta( $kept, RevisionThrottle::KEPT_META, true ) );

		$next = $this->save_revision( $document, 'Edited after the restore' );
		$this->save_revision( $document, 'Edited again' );
		RevisionThrottle::settle( $document );

		// The kept one stays; the save after it starts a revision that
		// settling replaces.
		$revisions = wp_get_post_revisions( $document );
		$later     = (int) array_key_first( $revisions );
		$this->assertSame( array( $later, $kept ), array_keys( $revisions ) );
		$this->assertNotSame( $next, $later );
		$this->assertSame( 'Edited again', $revisions[ $later ]->post_content );
		$this->assertSame( '', get_post_meta( $later, RevisionThrottle::KEPT_META, true ) );
	}

	public function test_the_first_editor_save_keeps_the_state_the_document_was_created_with(): void {
		$document = $this->create_document();

		$this->save_in_editor( $document, 'Second draft' );

		$revisions = array_values( wp_get_post_revisions( $document ) );
		$this->assertCount( 2, $revisions );
		$this->assertSame( 'Second draft', $revisions[0]->post_content );
		$this->assertSame( 'First draft', $revisions[1]->post_content );
		$this->assertSame( '1', (string) get_post_meta( $revisions[1]->ID, RevisionThrottle::KEPT_META, true ) );

		// Later saves go into the latest version and leave that one be.
		$this->save_in_editor( $document, 'Third draft' );
		RevisionThrottle::settle( $document );

		$revisions = array_values( wp_get_post_revisions( $document ) );
		$this->assertCount( 2, $revisions );
		$this->assertSame( 'Third draft', $revisions[0]->post_content );
		$this->assertSame( 'First draft', $revisions[1]->post_content );
	}

	public function test_a_document_made_in_the_app_is_its_first_version_and_takes_in_edits_right_after(): void {
		wp_set_current_user( $this->create_editor() );
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'title', 'Notes' );
		$request->set_param( 'content', 'First draft' );
		$request->set_param( 'status', 'private' );
		$response = rest_get_server()->dispatch( $request );
		$this->assertSame( 201, $response->get_status(), wp_json_encode( $response->get_data() ) );
		$document = (int) $response->get_data()['id'];

		$revisions = array_values( wp_get_post_revisions( $document ) );
		$this->assertCount( 1, $revisions );
		$this->assertSame( 'First draft', $revisions[0]->post_content );

		// Editing it right away goes into that version rather than a new one.
		$this->save_in_editor( $document, 'Second draft' );
		$this->assertCount( 1, wp_get_post_revisions( $document ) );
		RevisionThrottle::settle( $document );

		$revisions = array_values( wp_get_post_revisions( $document ) );
		$this->assertCount( 1, $revisions );
		$this->assertSame( 'Second draft', $revisions[0]->post_content );
	}

	public function test_a_document_made_in_the_app_keeps_values_written_after_it_was_inserted(): void {
		// Relations, files and people are written on `rest_after_insert_*`,
		// after the document exists.
		register_post_meta(
			Document::POST_TYPE,
			'cortext_late_value',
			array(
				'single'            => true,
				'type'              => 'string',
				'revisions_enabled' => true,
			)
		);
		$write = static fn( WP_Post $post ) => update_post_meta( $post->ID, 'cortext_late_value', 'Written late' );
		add_action( 'rest_after_insert_' . Document::POST_TYPE, $write, 20 );
		wp_set_current_user( $this->create_editor() );
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'title', 'Notes' );
		$request->set_param( 'status', 'private' );
		$document = (int) rest_get_server()->dispatch( $request )->get_data()['id'];
		remove_action( 'rest_after_insert_' . Document::POST_TYPE, $write, 20 );
		unregister_post_meta( Document::POST_TYPE, 'cortext_late_value' );

		$revisions = array_values( wp_get_post_revisions( $document ) );
		$this->assertCount( 1, $revisions );
		$this->assertSame( 'Written late', get_metadata( 'post', $revisions[0]->ID, 'cortext_late_value', true ) );
	}

	public function test_settling_for_someone_without_unfiltered_html_keeps_the_documents_content(): void {
		$admin  = (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => 'administrator',
			)
		);
		$author = (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => 'author',
			)
		);
		wp_set_current_user( $admin );
		// No quotes: the test database keeps a revision's content slashed.
		$content  = '<iframe>Embed</iframe>';
		$document = (int) wp_insert_post(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_status'  => 'private',
				'post_title'   => 'Embed',
				'post_content' => $content,
			)
		);
		update_post_meta( $document, DocumentLastEditor::META_KEY, $author );

		RevisionThrottle::settle( $document );

		$revisions = array_values( wp_get_post_revisions( $document ) );
		$this->assertSame( $content, $revisions[0]->post_content );
		$this->assertSame( $author, (int) $revisions[0]->post_author );
		// The admin's own filters are as they were.
		$this->assertSame( $admin, get_current_user_id() );
		$this->assertFalse( has_filter( 'content_save_pre', 'wp_filter_post_kses' ) );
	}

	public function test_a_document_without_an_icon_reads_as_unchanged_since_its_latest_revision(): void {
		$document = $this->create_document();
		$first    = $this->save_revision( $document, 'Second draft' );
		$this->start_revision_ago( $first, 601 );

		// The icon is registered with a default, which core's check would
		// read for the document and not for the revision.
		$this->assertFalse( RevisionThrottle::settle( $document ) );
		$this->assertCount( 1, wp_get_post_revisions( $document ) );
	}

	public function test_saves_outside_the_editor_keep_no_created_state(): void {
		$document = $this->create_document();

		$this->save_revision( $document, 'Second draft' );

		$this->assertCount( 1, wp_get_post_revisions( $document ) );
	}

	public function test_settling_after_ten_minutes_adds_a_revision(): void {
		$document = $this->create_document();
		$first    = $this->save_revision( $document, 'Second draft' );
		$this->start_revision_ago( $first, 601 );
		// A save the window would have skipped, had it still been open.
		$this->throttle_off( fn() => $this->save_revision( $document, 'Third draft' ) );

		$this->assertTrue( RevisionThrottle::settle( $document ) );

		$revisions = array_values( wp_get_post_revisions( $document ) );
		$this->assertCount( 2, $revisions );
		$this->assertSame( 'Third draft', $revisions[0]->post_content );
		$this->assertSame( $first, $revisions[1]->ID );
	}

	public function test_settling_a_document_with_no_revision_keeps_its_original_state(): void {
		$document = $this->create_document();

		RevisionThrottle::settle( $document );
		$this->save_in_editor( $document, 'Second draft' );
		RevisionThrottle::settle( $document );

		$revisions = array_values( wp_get_post_revisions( $document ) );
		$this->assertCount( 2, $revisions );
		$this->assertSame( 'Second draft', $revisions[0]->post_content );
		$this->assertSame( 'First draft', $revisions[1]->post_content );
		$this->assertSame( '1', (string) get_post_meta( $revisions[1]->ID, RevisionThrottle::KEPT_META, true ) );
	}

	public function test_someone_elses_save_settles_the_edits_no_version_holds_yet_under_their_name(): void {
		$document = $this->create_document();
		$author   = get_current_user_id();
		$this->save_in_editor( $document, 'Second draft' );
		$this->save_in_editor( $document, 'Third draft' );

		wp_set_current_user( $this->create_editor() );
		$this->save_in_editor( $document, 'Fourth draft' );

		$revisions = array_values( wp_get_post_revisions( $document ) );
		$this->assertSame( 'Fourth draft', $revisions[0]->post_content );
		$this->assertSame( get_current_user_id(), (int) $revisions[0]->post_author );
		$this->assertSame( 'Third draft', $revisions[1]->post_content );
		$this->assertSame( $author, (int) $revisions[1]->post_author );
	}

	/**
	 * Runs a save with the throttle's decision forced to "skip", as inside the
	 * 10 minutes, whatever the latest revision's age.
	 *
	 * @param callable $save The save.
	 */
	private function throttle_off( callable $save ): void {
		$skip = static fn() => false;
		add_filter( 'wp_save_post_revision_post_has_changed', $skip, PHP_INT_MAX );
		try {
			$save();
		} finally {
			remove_filter( 'wp_save_post_revision_post_has_changed', $skip, PHP_INT_MAX );
		}
	}

	private function save_in_editor( int $document, string $content ): void {
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $document );
		$request->set_param( 'content', $content );
		$response = rest_get_server()->dispatch( $request );
		$this->assertSame( 200, $response->get_status(), wp_json_encode( $response->get_data() ) );
	}

	private function create_document(): int {
		wp_set_current_user( $this->create_editor() );
		$id = (int) wp_insert_post(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_status'  => 'private',
				'post_title'   => 'Notes',
				'post_content' => 'First draft',
			)
		);
		$this->assertGreaterThan( 0, $id );
		return $id;
	}

	private function create_editor(): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => 'editor',
			)
		);
	}

	/**
	 * Saves new content, and with it a revision.
	 *
	 * @param int    $document Document ID.
	 * @param string $content  New content.
	 * @return int The latest revision's ID.
	 */
	private function save_revision( int $document, string $content ): int {
		// Updating the document saves its revision.
		wp_update_post(
			array(
				'ID'           => $document,
				'post_content' => $content,
			)
		);
		return (int) array_key_first( wp_get_post_revisions( $document ) );
	}

	private function start_revision_ago( int $revision, int $seconds ): void {
		$date = gmdate( 'Y-m-d H:i:s', time() - $seconds );
		wp_update_post(
			array(
				'ID'            => $revision,
				'post_date'     => get_date_from_gmt( $date ),
				'post_date_gmt' => $date,
			)
		);
		clean_post_cache( $revision );
	}
}
