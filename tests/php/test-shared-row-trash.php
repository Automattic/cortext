<?php
/**
 * Tests for a row shared by a collection and another one that leaves with it,
 * because it sits inside one of its rows: Shared is in Tasks and in Notes, and
 * Notes is inside Holder, another row of Tasks.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\PostType\TrashCascade;
use Cortext\Rest\DocumentsController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

final class Test_Shared_Row_Trash extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	public function set_up(): void {
		parent::set_up();

		foreach ( array( 'wp_trash_post', 'untrashed_post', 'before_delete_post', 'transition_post_status', 'wp_untrash_post_status' ) as $hook ) {
			remove_all_filters( $hook );
		}

		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		$trait_taxonomy = new TraitTaxonomy();
		$trait_taxonomy->register_taxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'before_delete_post', array( $trait_taxonomy, 'sync_term_on_delete' ), 10, 2 );

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$archive_cascade = new ArchiveCascade();
		$archive_cascade->register_status();
		$archive_cascade->register_meta();
		$archive_cascade->register();
		$trash_cascade = new TrashCascade();
		$trash_cascade->register();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new DocumentPlacement() )->register();
		( new DocumentsController( null, $trash_cascade, $archive_cascade ) )->register();
		do_action( 'rest_api_init' );

		wp_set_current_user( $this->create_user( 'administrator' ) );
	}

	public function tear_down(): void {
		foreach ( array( 'wp_trash_post', 'untrashed_post', 'before_delete_post' ) as $hook ) {
			remove_all_actions( $hook );
		}
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	/**
	 * Cascades take a collection's rows in query order, so both orders count.
	 *
	 * @return array<string,array{0:bool}>
	 */
	public static function orders(): array {
		return array(
			'shared row before the holder' => array( true ),
			'shared row after the holder'  => array( false ),
		);
	}

	/**
	 * The shared row goes to Trash and comes back with both collections.
	 *
	 * @dataProvider orders
	 *
	 * @param bool $shared_first Whether Tasks takes Shared before Holder.
	 */
	public function test_shared_row_follows_its_collections_to_trash_and_back( bool $shared_first ): void {
		$tree                                  = $this->create_tree( $shared_first );
		[ $tasks_id, , $notes_id, $shared_id ] = $tree;

		$response = $this->trash( $tasks_id );

		$this->assertEqualsCanonicalizing( array_slice( $tree, 1 ), $response->get_data()['cascade_deleted'] );
		$this->assert_trashed( ...$tree );

		$response = $this->request_on( $tasks_id, 'restore' );

		$this->assertSame( 200, $response->get_status() );
		$this->assertEqualsCanonicalizing( $tree, $response->get_data()['restored'] );
		$this->assert_live( ...$tree );
		$this->assertEqualsCanonicalizing( array( $tasks_id, $notes_id ), ( new Documents() )->membership_ids( $shared_id ) );
	}

	/**
	 * Notes and Shared can't be restored while Tasks is in Trash.
	 *
	 * @dataProvider orders
	 *
	 * @param bool $shared_first Whether Tasks takes Shared before Holder.
	 */
	public function test_nested_documents_wait_for_the_collection_that_took_them( bool $shared_first ): void {
		$tree = $this->create_tree( $shared_first );
		$this->trash( $tree[0] );

		foreach ( array( $tree[2], $tree[3] ) as $nested_id ) {
			$response = $this->request_on( $nested_id, 'restore' );
			$this->assertSame( 409, $response->get_status() );
			$this->assertSame( 'cortext_document_trashed_container', $response->get_data()['code'] );
		}
		$this->assert_trashed( ...$tree );
	}

	/**
	 * Another live collection keeps the shared row live.
	 *
	 * @dataProvider orders
	 *
	 * @param bool $shared_first Whether Tasks takes Shared before Holder.
	 */
	public function test_shared_row_stays_live_with_a_collection_that_stays( bool $shared_first ): void {
		$tree     = $this->create_tree( $shared_first );
		$other_id = $this->create_collection();
		$this->join( $tree[3], $other_id );

		$this->trash( $tree[0] );
		$this->assert_trashed( $tree[0], $tree[1], $tree[2] );
		$this->assert_live( $tree[3], $other_id );

		$this->request_on( $tree[0], 'permanent-delete' );
		$this->assert_live( $tree[3], $other_id );
	}

	/**
	 * Every document deleted with Tasks was in Trash first.
	 *
	 * @dataProvider orders
	 *
	 * @param bool $shared_first Whether Tasks takes Shared before Holder.
	 */
	public function test_permanent_delete_only_removes_what_was_in_trash( bool $shared_first ): void {
		$tree = $this->create_tree( $shared_first );
		$this->trash( $tree[0] );
		$this->assert_trashed( ...$tree );

		$response = $this->request_on( $tree[0], 'permanent-delete' );

		$this->assertSame( 200, $response->get_status() );
		$this->assertEqualsCanonicalizing( $tree, $response->get_data()['deleted'] );
	}

	/**
	 * Every document Empty Trash deletes was in Trash first.
	 *
	 * @dataProvider orders
	 *
	 * @param bool $shared_first Whether Tasks takes Shared before Holder.
	 */
	public function test_empty_trash_only_removes_what_was_in_trash( bool $shared_first ): void {
		$tree = $this->create_tree( $shared_first );
		$this->trash( $tree[0] );
		$this->assert_trashed( ...$tree );

		$response = rest_do_request( new WP_REST_Request( 'POST', '/cortext/v1/documents/empty-trash' ) );

		$this->assertSame( 200, $response->get_status() );
		$this->assertEqualsCanonicalizing( $tree, $response->get_data()['deleted'] );
	}

	/**
	 * Unarchiving gives the shared row back its status, not a draft.
	 *
	 * @dataProvider orders
	 *
	 * @param bool $shared_first Whether Tasks takes Shared before Holder.
	 */
	public function test_shared_row_is_archived_and_unarchived_with_its_collections( bool $shared_first ): void {
		$tree = $this->create_tree( $shared_first );

		$response = $this->request_on( $tree[0], 'archive' );
		$this->assertEqualsCanonicalizing( $tree, $response->get_data()['archived'] );

		$this->assertSame( 200, $this->request_on( $tree[0], 'unarchive' )->get_status() );
		$this->assert_live( ...$tree );
	}

	/**
	 * Like Trash, archiving checks the collection itself. The shared row goes
	 * along with its collections even when someone else added it.
	 *
	 * @dataProvider orders
	 *
	 * @param bool $shared_first Whether Tasks takes Shared before Holder.
	 */
	public function test_archive_takes_a_shared_row_someone_else_added( bool $shared_first ): void {
		$tree      = $this->create_tree( $shared_first );
		$author_id = $this->create_user( 'contributor' );
		foreach ( $tree as $id ) {
			wp_update_post(
				array(
					'ID'          => $id,
					'post_status' => 'draft',
					'post_author' => $tree[3] === $id ? get_current_user_id() : $author_id,
				)
			);
		}
		wp_set_current_user( $author_id );

		$response = $this->request_on( $tree[0], 'archive' );
		$this->assertSame( 200, $response->get_status() );
		$this->assertEqualsCanonicalizing( $tree, $response->get_data()['archived'] );

		$this->assertSame( 200, $this->request_on( $tree[0], 'unarchive' )->get_status() );
		foreach ( $tree as $id ) {
			$this->assertSame( 'draft', get_post_status( $id ) );
		}
	}

	/**
	 * Ways to delete Tasks and the documents trashed with it for good.
	 *
	 * @return array<string,array{0:string}>
	 */
	public static function deletions(): array {
		return array(
			'permanent delete'        => array( 'permanent-delete' ),
			'empty trash'             => array( 'empty-trash' ),
			'one by one, Tasks first' => array( 'outer-first' ),
			'one by one, Tasks last'  => array( 'inner-first' ),
		);
	}

	/**
	 * A live row is moved to Trash as a page, not deleted with its collections.
	 *
	 * @dataProvider deletions
	 *
	 * @param string $deletion How the collections are deleted.
	 */
	public function test_stranded_row_goes_to_trash_and_comes_back_as_a_page( string $deletion ): void {
		$tree      = $this->create_stranded_tree();
		$shared_id = $tree[3];
		$started   = time();

		$this->delete_for_good( $tree, $deletion );

		foreach ( array( $tree[0], $tree[1], $tree[2] ) as $id ) {
			$this->assertNull( get_post( $id ) );
		}
		$this->assert_trashed( $shared_id );
		$this->assertGreaterThanOrEqual( $started, (int) get_post_meta( $shared_id, '_wp_trash_meta_time', true ) );
		$this->assertSame( '', (string) get_post_meta( $shared_id, TrashCascade::COLLECTION_MARKER_META, true ) );
		$this->assertSame( '', (string) get_post_meta( $shared_id, TrashCascade::OUTLIVES_COLLECTIONS_META, true ) );

		$this->assertSame( 200, $this->request_on( $shared_id, 'restore' )->get_status() );
		$this->assert_live( $shared_id );
		$this->assertTrue( DocumentPlacement::is_in_tree( $shared_id ) );
	}

	/** The row's values and the definition of its property are both kept. */
	public function test_stranded_row_keeps_its_property_values(): void {
		$tree     = $this->create_stranded_tree();
		$field_id = Document::collection_field_ids( $tree[0] )[0];
		update_post_meta( $tree[3], "field-{$field_id}", 'High' );

		$this->request_on( $tree[0], 'permanent-delete' );
		$this->request_on( $tree[3], 'restore' );

		$this->assert_live( $tree[3] );
		$this->assertSame( 'High', get_post_meta( $tree[3], "field-{$field_id}", true ) );
		$this->assertSame( Field::POST_TYPE, get_post_type( $field_id ) );
	}

	/** Restoring the collection that is left brings the row back into it. */
	public function test_stranded_row_returns_to_the_collection_that_is_left(): void {
		$tree = $this->create_stranded_tree();
		wp_delete_post( $tree[2] );
		$this->assert_trashed( $tree[3] );

		$this->assertSame( 200, $this->request_on( $tree[0], 'restore' )->get_status() );

		$this->assert_live( $tree[0], $tree[1], $tree[3] );
		$this->assertFalse( DocumentPlacement::is_in_tree( $tree[3] ) );
		$this->assertSame( array( $tree[0] ), ( new Documents() )->membership_ids( $tree[3] ) );

		// Thrown away with its collection later, it's deleted like any row.
		$this->trash( $tree[0] );
		$this->request_on( $tree[0], 'permanent-delete' );
		$this->assertNull( get_post( $tree[3] ) );
	}

	/** An archived row goes to Trash too, and comes back archived. */
	public function test_stranded_archived_row_comes_back_archived(): void {
		$tree = $this->create_stranded_tree();
		wp_update_post(
			array(
				'ID'          => $tree[3],
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);

		$this->request_on( $tree[0], 'permanent-delete' );
		$this->assert_trashed( $tree[3] );

		$this->assertSame( 200, $this->request_on( $tree[3], 'restore' )->get_status() );
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $tree[3] ) );
		$this->assertSame( 200, $this->request_on( $tree[3], 'unarchive' )->get_status() );
		$this->assert_live( $tree[3] );
	}

	/**
	 * Without permission to delete the row, it stays live, as a page.
	 *
	 * @dataProvider deletions
	 *
	 * @param string $deletion How the collections are deleted.
	 */
	public function test_stranded_row_of_someone_else_stays_live( string $deletion ): void {
		$tree      = $this->create_stranded_tree();
		$author_id = $this->create_user( 'author' );
		foreach ( array_slice( $tree, 0, 3 ) as $id ) {
			wp_update_post(
				array(
					'ID'          => $id,
					'post_author' => $author_id,
				)
			);
		}
		wp_set_current_user( $author_id );
		$this->assertFalse( current_user_can( 'delete_post', $tree[3] ) );

		$this->delete_for_good( $tree, $deletion );

		$this->assertNull( get_post( $tree[0] ) );
		$this->assert_live( $tree[3] );
		$this->assertTrue( DocumentPlacement::is_in_tree( $tree[3] ) );
	}

	/** The scheduled cleanup has no user, so it always uses Trash. */
	public function test_stranded_row_goes_to_trash_when_nobody_is_logged_in(): void {
		$tree = $this->create_stranded_tree();
		wp_set_current_user( 0 );

		$this->delete_for_good( $tree, 'outer-first' );

		$this->assert_trashed( $tree[3] );
	}

	/** Force-deleting a live collection still deletes the rows only in it. */
	public function test_force_deleting_a_live_collection_deletes_its_live_rows(): void {
		$collection_id = $this->create_collection();
		$row_id        = $this->create_row( $collection_id );

		wp_delete_post( $collection_id, true );

		$this->assertNull( get_post( $row_id ) );
	}

	/**
	 * Tasks, Holder and Notes in Trash with Shared still live.
	 *
	 * @return int[] Their ids, in that order.
	 */
	private function create_stranded_tree(): array {
		$tree = $this->create_tree( false );
		$this->trash( $tree[0] );
		wp_update_post(
			array(
				'ID'          => $tree[3],
				'post_status' => 'private',
			)
		);
		foreach ( array( TrashCascade::COLLECTION_MARKER_META, TrashCascade::TRASHED_BY_USER_META, '_wp_trash_meta_status', '_wp_trash_meta_time' ) as $key ) {
			delete_post_meta( $tree[3], $key );
		}
		$this->assert_live( $tree[3] );
		return $tree;
	}

	/**
	 * Deletes what is in Trash. The scheduled cleanup and WP-CLI delete one
	 * document at a time, in any order.
	 *
	 * @param int[]  $tree     Ids of Tasks, Holder, Notes and Shared.
	 * @param string $deletion One of the `deletions()` values.
	 */
	private function delete_for_good( array $tree, string $deletion ): void {
		if ( 'permanent-delete' === $deletion ) {
			$this->request_on( $tree[0], $deletion );
			return;
		}
		if ( 'empty-trash' === $deletion ) {
			rest_do_request( new WP_REST_Request( 'POST', '/cortext/v1/documents/empty-trash' ) );
			return;
		}
		$ids = array_slice( $tree, 0, 3 );
		foreach ( 'outer-first' === $deletion ? $ids : array_reverse( $ids ) as $id ) {
			wp_delete_post( $id );
		}
	}

	/**
	 * Creates Tasks, Holder, Notes and Shared.
	 *
	 * @param bool $shared_first Whether Tasks takes Shared before Holder.
	 * @return int[] Their ids, in that order.
	 */
	private function create_tree( bool $shared_first ): array {
		$tasks_id  = $this->create_collection();
		$first_id  = $this->create_row( $tasks_id );
		$second_id = $this->create_row( $tasks_id );
		$shared_id = $shared_first ? $first_id : $second_id;
		$holder_id = $shared_first ? $second_id : $first_id;
		$notes_id  = $this->create_collection( $holder_id );
		$this->join( $shared_id, $notes_id );
		return array( $tasks_id, $holder_id, $notes_id, $shared_id );
	}

	private function join( int $row_id, int $collection_id ): void {
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, true );
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}

	private function create_page( int $parent_id = 0 ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Document ' . wp_generate_uuid4(),
				'post_parent' => $parent_id,
			)
		);
	}

	private function create_collection( int $parent_id = 0 ): int {
		$id       = $this->create_page( $parent_id );
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Notes',
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		add_post_meta( $id, 'cortext_fields', (string) $field_id );
		return $id;
	}

	private function create_row( int $collection_id ): int {
		$id = $this->create_page();
		wp_set_object_terms( $id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );
		DocumentPlacement::place_outside_tree( $id );
		return $id;
	}

	private function trash( int $id ): WP_REST_Response {
		return rest_do_request( new WP_REST_Request( 'DELETE', "/wp/v2/crtxt_documents/{$id}" ) );
	}

	private function request_on( int $id, string $action ): WP_REST_Response {
		return rest_do_request( new WP_REST_Request( 'POST', "/cortext/v1/documents/{$id}/{$action}" ) );
	}

	private function assert_trashed( int ...$ids ): void {
		foreach ( $ids as $id ) {
			$this->assertSame( Documents::STATUS_TRASH, get_post_status( $id ) );
		}
	}

	private function assert_live( int ...$ids ): void {
		foreach ( $ids as $id ) {
			$this->assertSame( 'private', get_post_status( $id ) );
		}
	}
}
