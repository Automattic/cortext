<?php
/**
 * Tests for synced collections of this site's posts.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Rest\SourcesController;
use Cortext\Runtime\Experiments;
use Cortext\Sources\PostTypeSource;
use Cortext\Sources\PostTypeSync;
use Cortext\Sources\Sources;
use Cortext\Sync\SyncRunner;
use WorDBless\BaseTestCase;
use WP_REST_Server;

final class Test_Sources_Post_Types extends BaseTestCase {

	use SyncedCollectionsHarness;

	public function set_up(): void {
		parent::set_up();
		$this->set_up_synced_collections();

		add_filter( 'cortext_sources', array( PostTypeSource::class, 'register' ) );
		( new PostTypeSync() )->register();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new SourcesController() )->register();
		do_action( 'rest_api_init' );

		wp_set_current_user( $this->create_user( 'administrator' ) );
	}

	public function tear_down(): void {
		remove_all_actions( 'wp_after_insert_post' );
		remove_all_actions( 'set_object_terms' );
		remove_all_actions( 'trashed_post' );
		remove_all_actions( 'before_delete_post' );
		$this->tear_down_synced_collections();
		parent::tear_down();
	}

	public function test_only_people_who_edit_everyones_posts_can_create_one(): void {
		$this->assertSame( 'cortext_post_type_unknown', $this->create_synced( PostTypeSource::TYPE, array( 'post_type' => 'nope' ) )->get_data()['code'] );

		wp_set_current_user( $this->create_user( 'author' ) );
		$response = $this->create_synced( PostTypeSource::TYPE, array( 'post_type' => 'post' ) );

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_the_first_sync_brings_every_post_and_leaves_them_as_they_are(): void {
		$published = $this->post( 'Hello world', 'publish' );
		$draft     = $this->post( 'Half an idea', 'draft' );
		$this->post( 'Binned', 'trash' );
		$before = get_post( $published );
		$id     = $this->synced_collection();

		$this->sync_until_done( $id );

		$rows = $this->rows( $id );
		$this->assertSame( array( $published, $draft ), array_keys( $rows ) );
		$this->assertSame( 'Hello world', get_post_field( 'post_title', $rows[ $published ] ) );
		$fields = SyncRunner::source_fields( $id );
		$this->assertSame( 'publish', get_post_meta( $rows[ $published ], 'field-' . $fields['status']['id'], true ) );
		$this->assertSame( 'draft', get_post_meta( $rows[ $draft ], 'field-' . $fields['status']['id'], true ) );
		$options = json_decode( get_post_meta( $fields['status']['id'], 'options', true ), true );
		$this->assertSame( 'Published', $options[ array_search( 'publish', array_column( $options, 'value' ), true ) ]['label'], 'The status is stored as is and shows its name.' );
		$this->assertSame( $before->post_content, get_post_field( 'post_content', $published ), 'The post itself is left as it is.' );
		$this->assertStringContainsString( "post={$published}", Sources::row_url( $rows[ $published ] ), 'Opening the row opens the post.' );
		$this->assertSame( 0, Sources::describe( $id )['stale_after'], 'It never syncs on open.' );
	}

	public function test_saving_a_post_updates_its_row_right_away(): void {
		$id = $this->synced_collection();
		$this->sync_until_done( $id );

		$post = $this->post( 'Brand new', 'draft' );
		$row  = $this->rows( $id )[ $post ] ?? 0;
		$this->assertGreaterThan( 0, $row, 'A new post gets a row without a sync.' );

		wp_update_post(
			array(
				'ID'          => $post,
				'post_title'  => 'Brand new, edited',
				'post_status' => 'publish',
			)
		);
		$fields = SyncRunner::source_fields( $id );
		$this->assertSame( 'Brand new, edited', get_post_field( 'post_title', $row ) );
		$this->assertSame( 'publish', get_post_meta( $row, 'field-' . $fields['status']['id'], true ) );
	}

	public function test_a_trashed_post_leaves_and_comes_back_with_its_own_properties(): void {
		$post = $this->post( 'Keeper', 'publish' );
		$id   = $this->synced_collection();
		$this->sync_until_done( $id );
		$row  = $this->rows( $id )[ $post ];
		$mine = $this->add_field( $id, 'Notes' );
		update_post_meta( $row, "field-{$mine}", 'Reread before Friday' );

		wp_trash_post( $post );
		$this->assertSame( 'trash', get_post_status( $row ) );

		wp_untrash_post( $post );
		wp_publish_post( $post );
		$this->assertSame( 'private', get_post_status( $row ) );
		$this->assertSame( 'Reread before Friday', get_post_meta( $row, "field-{$mine}", true ) );
	}

	public function test_other_post_types_and_documents_dont_touch_the_collection(): void {
		$id = $this->synced_collection();
		$this->sync_until_done( $id );

		$this->post( 'A page', 'publish', 'page' );

		$this->assertSame( array(), $this->rows( $id ) );
	}

	public function test_saving_a_post_does_nothing_while_the_experiment_is_off(): void {
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		update_option( Experiments::OPTION, array( Sources::EXPERIMENT => false ) );

		$this->post( 'Written while it was off', 'publish' );

		$this->assertSame( array(), $this->rows( $id ) );
	}

	private function synced_collection(): int {
		return (int) $this->create_synced( PostTypeSource::TYPE, array( 'post_type' => 'post' ) )->get_data()['id'];
	}

	private function post( string $title, string $status, string $type = 'post' ): int {
		return (int) wp_insert_post(
			array(
				'post_type'    => $type,
				'post_title'   => $title,
				'post_status'  => $status,
				'post_content' => 'Words.',
			)
		);
	}
}
