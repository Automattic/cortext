<?php
/**
 * Trash, restore and delete of a collection that takes several requests.
 * Each request here moves as little as it can, as on a very slow server.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\Documents;
use Cortext\PostType\CascadeBatch;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\Taxonomy\TraitTaxonomy;
use PHPUnit\Framework\TestCase;

final class Test_Large_Trash extends TestCase {

	use DatabaseDocuments;

	private int $collection_id;

	/**
	 * Its documents, with a page inside the first one.
	 *
	 * @var array<string,int>
	 */
	private array $inside;

	/**
	 * How many documents other tests left in Trash.
	 *
	 * @var int
	 */
	private int $in_trash;

	protected function setUp(): void {
		wp_set_current_user( 1 );
		$this->in_trash      = ( new Documents() )->lifecycle_counts()['trash'];
		$this->collection_id = self::create_collection( 'Recipes' );
		$this->inside        = array(
			'soup'  => self::create_row( $this->collection_id, 'Soup' ),
			'salad' => self::create_row( $this->collection_id, 'Salad', array(), 'publish' ),
			'cake'  => self::create_row( $this->collection_id, 'Cake' ),
		);
		array_map( array( DocumentPlacement::class, 'place_outside_tree' ), $this->inside );

		$this->inside['steps'] = self::create_document( 'Steps' );
		wp_update_post(
			array(
				'ID'          => $this->inside['steps'],
				'post_parent' => $this->inside['soup'],
			)
		);
		add_filter( 'cortext_cascade_seconds', '__return_zero' );
	}

	protected function tearDown(): void {
		remove_filter( 'cortext_cascade_seconds', '__return_zero' );
		wp_set_current_user( 1 );
		foreach ( get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => array( 'any', 'trash', Documents::STATUS_ARCHIVED ),
				'numberposts' => -1,
			)
		) as $post ) {
			wp_delete_post( $post->ID, true );
		}
	}

	public function test_trash_and_restore_move_everything_in_several_requests(): void {
		$statuses = $this->statuses();

		$moved = $this->ask_until_done( 'DELETE', "/wp/v2/crtxt_documents/{$this->collection_id}", 'private' );
		$this->assertSame( array(), array_diff( $this->inside, $moved ) );
		$this->assertSame( array( 'trash' ), array_values( array_unique( $this->statuses() ) ) );
		$this->assertSame( $this->in_trash + 1, ( new Documents() )->lifecycle_counts()['trash'], 'Trash lists the collection, not what went with it.' );

		$moved = $this->ask_until_done( 'POST', "/cortext/v1/documents/{$this->collection_id}/restore", 'trash' );
		$this->assertSame( array(), array_diff( $this->inside, $moved ) );
		$this->assertSame( $statuses, $this->statuses() );
	}

	public function test_what_was_already_in_trash_stays_there(): void {
		wp_trash_post( $this->inside['cake'] );

		$this->ask_until_done( 'DELETE', "/wp/v2/crtxt_documents/{$this->collection_id}", 'private' );
		$this->ask_until_done( 'POST', "/cortext/v1/documents/{$this->collection_id}/restore", 'trash' );

		$this->assertSame( 'trash', get_post_status( $this->inside['cake'] ) );
		$this->assertSame( 'private', get_post_status( $this->inside['soup'] ) );
	}

	public function test_a_trash_left_halfway_can_be_finished_and_undone(): void {
		$statuses = $this->statuses();
		self::request( 'DELETE', "/wp/v2/crtxt_documents/{$this->collection_id}" );
		$left = $this->statuses();
		$this->assertSame( 'private', $left[ $this->collection_id ] );
		$this->assertContains( 'trash', $left );
		$this->assertContains( 'publish', $left );
		$this->assertSame( $this->in_trash + 1, ( new Documents() )->lifecycle_counts()['trash'], 'What moved can be found in Trash.' );

		$this->ask_until_done( 'DELETE', "/wp/v2/crtxt_documents/{$this->collection_id}", 'private' );
		// The restore, left halfway too, done at last.
		self::request( 'POST', "/cortext/v1/documents/{$this->collection_id}/restore" );
		$this->assertSame( 'trash', get_post_status( $this->collection_id ) );
		remove_filter( 'cortext_cascade_seconds', '__return_zero' );
		$this->assertSame( 200, self::request( 'POST', "/cortext/v1/documents/{$this->collection_id}/restore" )->get_status() );
		$this->assertSame( $statuses, $this->statuses() );
	}

	public function test_what_a_trash_left_halfway_moved_can_be_restored_on_its_own(): void {
		$statuses = $this->statuses();
		self::request( 'DELETE', "/wp/v2/crtxt_documents/{$this->collection_id}" );
		$moved = array_search( 'trash', $this->statuses(), true );

		$this->assertSame( 200, self::request( 'POST', "/cortext/v1/documents/{$moved}/restore" )->get_status() );
		$this->assertSame( $statuses, $this->statuses() );
	}

	public function test_permanent_delete_takes_several_requests(): void {
		wp_trash_post( $this->collection_id );

		$moved = $this->ask_until_done( 'POST', "/cortext/v1/documents/{$this->collection_id}/permanent-delete", 'trash' );
		$this->assertSame( array(), array_diff( $this->inside, $moved ) );
		$this->assertSame( array( false ), array_values( array_unique( $this->statuses() ) ) );
	}

	public function test_emptying_the_trash_takes_several_requests(): void {
		$alone = self::create_document( 'Alone' );
		wp_trash_post( $alone );
		wp_trash_post( $this->collection_id );

		$this->ask_until_done( 'POST', '/cortext/v1/documents/empty-trash' );
		$this->assertSame( array( false ), array_values( array_unique( $this->statuses() ) ) );
		$this->assertFalse( get_post_status( $alone ) );
	}

	public function test_deleting_a_collection_trashes_a_live_document_with_what_it_holds(): void {
		wp_trash_post( $this->collection_id );
		// As a restore left halfway leaves it.
		wp_update_post(
			array(
				'ID'          => $this->inside['steps'],
				'post_status' => 'private',
			)
		);
		wp_update_post(
			array(
				'ID'          => $this->inside['soup'],
				'post_status' => 'private',
			)
		);

		$this->ask_until_done( 'POST', "/cortext/v1/documents/{$this->collection_id}/permanent-delete", 'trash' );
		$this->assertFalse( get_post_status( $this->collection_id ) );
		$this->assertSame( 'trash', get_post_status( $this->inside['soup'] ) );
		$this->assertSame( 'trash', get_post_status( $this->inside['steps'] ) );
	}

	public function test_a_document_that_cannot_move_does_not_keep_the_rest_waiting(): void {
		$soup   = $this->inside['soup'];
		$refuse = static fn( $check, $post ) => $soup === $post->ID ? false : $check;
		add_filter( 'pre_trash_post', $refuse, 5, 2 );
		add_filter( 'pre_delete_post', $refuse, 5, 2 );
		try {
			$this->ask_until_done( 'DELETE', "/wp/v2/crtxt_documents/{$this->collection_id}", 'private' );
			$this->assertSame( 'private', get_post_status( $soup ) );
			$this->assertSame( 'trash', get_post_status( $this->inside['cake'] ) );

			remove_filter( 'pre_trash_post', $refuse, 5 );
			wp_trash_post( $soup );
			update_post_meta( $soup, '_cortext_trashed_by_collection', $this->collection_id );
			$this->ask_until_done( 'POST', "/cortext/v1/documents/{$this->collection_id}/permanent-delete" );
			$this->assertFalse( get_post_status( $this->inside['cake'] ) );
		} finally {
			remove_filter( 'pre_trash_post', $refuse, 5 );
			remove_filter( 'pre_delete_post', $refuse, 5 );
		}
	}

	public function test_a_document_in_another_live_collection_stays(): void {
		$other = self::create_collection( 'Favorites' );
		wp_set_object_terms( $this->inside['cake'], array( TraitTaxonomy::term_id_for_trait( $this->collection_id ), TraitTaxonomy::term_id_for_trait( $other ) ), TraitTaxonomy::TAXONOMY );

		$this->ask_until_done( 'DELETE', "/wp/v2/crtxt_documents/{$this->collection_id}", 'private' );
		$this->assertSame( 'private', get_post_status( $this->inside['cake'] ) );
		$this->ask_until_done( 'POST', "/cortext/v1/documents/{$this->collection_id}/permanent-delete", 'trash' );
		$this->assertSame( 'private', get_post_status( $this->inside['cake'] ) );
	}

	public function test_whoever_asks_after_someone_else_finished_hears_it_is_done(): void {
		wp_trash_post( $this->collection_id );
		$again = wp_get_ability( 'cortext/document-trash' )->execute( array( 'id' => $this->collection_id ) );
		$this->assertSame( 'rest_already_trashed', $again->get_error_code() );

		wp_untrash_post( $this->collection_id );
		$again = wp_get_ability( 'cortext/document-restore' )->execute( array( 'id' => $this->collection_id ) );
		$this->assertSame( 'cortext_document_not_trashed', $again->get_error_code() );

		$gone = self::request( 'POST', '/cortext/v1/documents/99999999/permanent-delete' );
		$this->assertSame( 'cortext_document_not_found', $gone->get_data()['code'] );
	}

	public function test_someone_who_cannot_delete_it_moves_nothing(): void {
		$statuses = $this->statuses();
		wp_set_current_user( 0 );

		$response = self::request( 'DELETE', "/wp/v2/crtxt_documents/{$this->collection_id}" );
		$this->assertSame( 401, $response->get_status() );
		$this->assertSame( $statuses, $this->statuses() );
		$this->assertFalse( CascadeBatch::is_running() );
	}

	public function test_code_outside_the_rest_api_still_moves_it_all_at_once(): void {
		wp_trash_post( $this->collection_id );
		$this->assertSame( array( 'trash' ), array_values( array_unique( $this->statuses() ) ) );
		wp_untrash_post( $this->collection_id );
		$this->assertNotContains( 'trash', $this->statuses() );
	}

	/**
	 * Sends the same request until it's done, as the app does.
	 *
	 * @param string      $method Method.
	 * @param string      $route  Route.
	 * @param string|null $before What the collection's status stays as until the end.
	 * @return int[] Documents that moved with the collection, as the answers list
	 *               them. The last one can repeat what moved before.
	 */
	private function ask_until_done( string $method, string $route, ?string $before = null ): array {
		$moved = array();
		for ( $requests = 1; $requests < 20; $requests++ ) {
			$response = self::request( $method, $route );
			if ( ! $response->is_error() ) {
				$this->assertGreaterThan( 1, $requests );
				$data = $response->get_data();
				return array_merge( $moved, $data['cascade_deleted'] ?? $data['restored'] ?? $data['deleted'] );
			}
			$data = $response->get_data();
			$this->assertSame( CascadeBatch::CODE, $data['code'], (string) wp_json_encode( $data ) );
			$this->assertSame( 503, $response->get_status() );
			$moved = array_merge( $moved, $data['data']['moved'] );
			if ( null !== $before ) {
				$this->assertSame( $before, get_post_status( $this->collection_id ) );
			}
		}
		$this->fail( 'It never ends.' );
	}

	/**
	 * Status of the collection and everything in it, by ID.
	 *
	 * @return array<int,string|false>
	 */
	private function statuses(): array {
		$statuses = array();
		foreach ( array( $this->collection_id, ...array_values( $this->inside ) ) as $id ) {
			$statuses[ $id ] = get_post_status( $id );
		}
		return $statuses;
	}
}
