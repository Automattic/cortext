<?php
/**
 * Tests for synced collections: creating one, syncing it from a source, and
 * what stays read-only.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Collections\ViewConfig;
use Cortext\Documents;
use Cortext\Editor\BlockLossRevision;
use Cortext\Editor\RevisionMetaFormat;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentWriteGuard;
use Cortext\PostType\Field;
use Cortext\PostType\TrashCascade;
use Cortext\Rest\DocumentsController;
use Cortext\Rest\FieldsController;
use Cortext\Rest\RestoreRevisionController;
use Cortext\Rest\SourcesController;
use Cortext\Runtime\Experiments;
use Cortext\Sources\Sources;
use Cortext\Sync\RunLedger;
use Cortext\Sync\SyncRunner;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Error;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Synced_Collections extends BaseTestCase {

	use DatabaseSlashing;
	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private FakeSource $source;

	private int $admin_id;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->install_database_slashing();

		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );

		$archive_cascade = new ArchiveCascade();
		$archive_cascade->register_status();
		$archive_cascade->register_meta();
		$archive_cascade->register();
		( new TrashCascade() )->register();
		( new DocumentWriteGuard() )->register();
		add_post_type_support( Document::POST_TYPE, 'cortext-document' );
		add_filter( 'wp_insert_post_data', array( new DocumentIdentity(), 'prepend_header_blocks' ), 9, 2 );

		$this->source = new FakeSource();
		add_filter( 'cortext_sources', array( $this, 'register_fake_source' ) );
		( new Sources() )->register();
		update_option( Experiments::OPTION, array( Sources::EXPERIMENT => true ) );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new SourcesController() )->register();
		( new FieldsController() )->register();
		( new RestoreRevisionController() )->register();
		( new DocumentsController() )->register();
		do_action( 'rest_api_init' );

		$this->admin_id = $this->create_user( 'administrator' );
		wp_set_current_user( $this->admin_id );
	}

	public function tear_down(): void {
		remove_all_filters( 'cortext_sources' );
		remove_all_filters( 'cortext_experiments' );
		$this->uninstall_database_slashing();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	/**
	 * A collection made in Cortext.
	 *
	 * @param string $title Title.
	 */
	private function collection( string $title ): int {
		$documents = new Documents();
		$id        = (int) $documents->save(
			array(
				'title'  => $title,
				'status' => 'private',
			)
		);
		$documents->save(
			array(
				'id'     => $id,
				'fields' => array(),
			)
		);
		return $id;
	}

	public function register_fake_source( array $sources ): array {
		$sources['fake'] = $this->source;
		return $sources;
	}

	public function test_creating_a_synced_collection_remembers_its_source_and_creator(): void {
		$response = $this->create( array( 'name' => 'repo' ) );

		$this->assertSame( 201, $response->get_status() );
		$id = $response->get_data()['id'];
		$this->assertTrue( Document::is_collection( $id ) );
		$this->assertSame( 'Fake repo', get_post_field( 'post_title', $id ) );
		$synced = Sources::of( $id );
		$this->assertSame( 'fake', $synced['type'] );
		$this->assertSame( array( 'name' => 'repo' ), $synced['config'] );
		$this->assertSame( $this->admin_id, $synced['user_id'] );
		$this->assertSame( 'https://example.com/repo', $response->get_data()['source']['url'] );
	}

	public function test_the_source_checks_what_to_sync(): void {
		$response = $this->create( array() );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'fake_name', $response->get_data()['code'] );
	}

	public function test_nothing_works_while_the_experiment_is_off(): void {
		update_option( Experiments::OPTION, array( Sources::EXPERIMENT => false ) );

		$this->assertSame( 404, $this->create( array( 'name' => 'repo' ) )->get_status() );
	}

	public function test_a_sync_creates_the_properties_and_the_rows(): void {
		$this->source->add(
			'a',
			'First',
			array(
				'state'  => 'Open',
				'labels' => array( 'bug' ),
				'number' => 1,
			)
		);
		$this->source->add(
			'b',
			'Second',
			array(
				'state'  => 'Closed',
				'number' => 2,
			)
		);
		$this->source->add(
			'c',
			'Third',
			array(
				'state'  => 'Open',
				'labels' => array( 'bug', 'docs' ),
				'number' => 3,
			)
		);
		$id = $this->synced_collection();

		$done = $this->sync_until_done( $id );

		$this->assertSame( 3, $done['counts']['created'] );
		$this->assertNotSame( '', $done['synced_at'] );
		$fields = SyncRunner::source_fields( $id );
		$this->assertSame( array( 'state', 'labels', 'number' ), array_keys( $fields ) );
		$this->assertSame( array_column( $fields, 'id' ), Document::collection_field_ids( $id ) );

		$rows = $this->rows( $id );
		$this->assertSame( array( 'a', 'b', 'c' ), array_keys( $rows ) );
		$this->assertSame( 'Third', get_post_field( 'post_title', $rows['c'] ) );
		$this->assertSame( 'Open', get_post_meta( $rows['c'], 'field-' . $fields['state']['id'], true ) );
		$this->assertSame( array( 'bug', 'docs' ), get_post_meta( $rows['c'], 'field-' . $fields['labels']['id'], false ) );
		$this->assertSame( array( 'bug', 'docs' ), array_column( json_decode( get_post_meta( $fields['labels']['id'], 'options', true ), true ), 'value' ) );
		$this->assertTrue( Sources::is_synced_row( $rows['a'] ) );
	}

	public function test_a_later_sync_asks_for_what_changed_since_the_last_one(): void {
		$this->source->add( 'a', 'First' );
		$id    = $this->synced_collection();
		$first = $this->sync_until_done( $id );

		$this->sync_until_done( $id );
		$this->sync_until_done( $id, true );

		$this->assertSame(
			array(
				array(
					'since' => '',
					'full'  => true,
				),
				array(
					'since' => $first['synced_at'],
					'full'  => false,
				),
				array(
					'since' => '',
					'full'  => true,
				),
			),
			$this->source->starts
		);
	}

	public function test_a_sync_follows_the_source_and_keeps_properties_added_in_cortext(): void {
		$this->source->add( 'a', 'First', array( 'state' => 'Open' ) );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$row   = $this->rows( $id )['a'];
		$state = SyncRunner::source_fields( $id )['state']['id'];
		$mine  = $this->add_field( $id, 'Priority' );
		update_post_meta( $row, "field-{$mine}", 'High' );

		$this->source->add( 'a', 'First, renamed', array( 'state' => 'Closed' ) );
		$done = $this->sync_until_done( $id );

		$this->assertSame( 1, $done['counts']['updated'] );
		$this->assertSame( 'First, renamed', get_post_field( 'post_title', $row ) );
		$this->assertSame( 'Closed', get_post_meta( $row, "field-{$state}", true ) );
		$this->assertSame( 'High', get_post_meta( $row, "field-{$mine}", true ) );
	}

	public function test_an_unchanged_row_is_not_counted_as_updated(): void {
		$this->source->add(
			'a',
			'First',
			array(
				'state'  => 'Open',
				'labels' => array( 'bug' ),
				'number' => 4,
			)
		);
		$id = $this->synced_collection();
		$this->sync_until_done( $id );

		$done = $this->sync_until_done( $id );

		$this->assertSame( 0, $done['counts']['updated'] );
	}

	public function test_a_complete_listing_takes_out_the_rows_the_source_deleted(): void {
		$this->source->add( 'a', 'First' );
		$this->source->add( 'b', 'Second' );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$gone = $this->rows( $id )['b'];
		$own  = ( new Documents() )->save(
			array(
				'title'  => 'Added in Cortext',
				'status' => 'private',
				'trait'  => $id,
			)
		);

		unset( $this->source->rows['b'] );
		$done = $this->sync_until_done( $id );

		$this->assertSame( 1, $done['counts']['trashed'] );
		$this->assertSame( 'trash', get_post_status( $gone ) );
		$this->assertSame( 'private', get_post_status( $own ), 'Rows added in Cortext stay.' );
	}

	public function test_a_deleted_row_with_a_trait_of_its_own_stays_marked_until_the_source_has_it_again(): void {
		$this->source->add( 'a', 'First' );
		$this->source->add( 'b', 'Second' );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$row   = $this->rows( $id )['b'];
		$other = $this->collection( 'Reading list' );
		( new Documents() )->change_memberships( $row, array( $id, $other ) );

		$second = $this->source->rows['b'];
		unset( $this->source->rows['b'] );
		$done = $this->sync_until_done( $id );

		$this->assertSame( 0, $done['counts']['trashed'] + $done['counts']['left'] );
		$this->assertSame( 'private', get_post_status( $row ) );
		$this->assertEqualsCanonicalizing( array( $id, $other ), ( new Documents() )->membership_ids( $row ), 'It keeps the properties the source filled in.' );
		$this->assertTrue( Sources::origin( $row )['gone'] );

		$this->source->rows['b'] = $second;
		$this->sync_until_done( $id );
		$this->assertFalse( Sources::origin( $row )['gone'] );
	}

	public function test_the_sources_trait_cant_be_removed_by_hand(): void {
		$this->source->add( 'a', 'First' );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$row   = $this->rows( $id )['a'];
		$other = $this->collection( 'Reading list' );
		( new Documents() )->change_memberships( $row, array( $id, $other ) );

		$remove = function ( int $trait_id ) use ( $row ) {
			$request = new WP_REST_Request( 'PATCH', "/cortext/v1/documents/{$row}/traits" );
			$request->set_param( 'remove', array( $trait_id ) );
			return rest_do_request( $request );
		};

		$refused = $remove( $id );
		$this->assertSame( 409, $refused->get_status() );
		$this->assertSame( 'cortext_trait_synced', $refused->get_data()['code'] );
		$this->assertSame( 200, $remove( $other )->get_status(), 'Other traits come off.' );
		$this->assertSame( array( $id ), ( new Documents() )->membership_ids( $row ) );
	}

	public function test_a_body_from_the_source_is_written_after_the_header_and_replaced_when_it_changes(): void {
		$this->source->add( 'a', 'First', array(), "<!-- wp:paragraph -->\n<p>One</p>\n<!-- /wp:paragraph -->" );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$row = $this->rows( $id )['a'];
		$this->assertStringContainsString( '<p>One</p>', get_post_field( 'post_content', $row ) );
		$this->assertTrue( has_block( 'cortext/document-properties', get_post_field( 'post_content', $row ) ) );

		$this->source->add( 'a', 'First', array(), "<!-- wp:paragraph -->\n<p>Two</p>\n<!-- /wp:paragraph -->" );
		$this->sync_until_done( $id );

		$content = get_post_field( 'post_content', $row );
		$this->assertStringContainsString( '<p>Two</p>', $content );
		$this->assertStringNotContainsString( '<p>One</p>', $content );
		$this->assertSame( 1, substr_count( $content, 'wp:cortext/document-properties' ) );
	}

	public function test_a_sync_keeps_no_revisions_of_what_it_writes(): void {
		add_action( 'post_updated', 'wp_save_post_revision', 10, 1 );
		$block_loss = new BlockLossRevision();
		$block_loss->register();
		$paragraph = static fn( string $text ): string => "<!-- wp:paragraph -->\n<p>{$text}</p>\n<!-- /wp:paragraph -->";
		$this->source->add( 'a', 'First', array(), implode( '', array_map( $paragraph, range( 'a', 'h' ) ) ) );
		$id        = $this->synced_collection();
		$this->sync_until_done( $id );
		$row = $this->rows( $id )['a'];

		// Most of the blocks go, which would otherwise keep a copy of them.
		$this->source->add( 'a', 'First, again', array(), $paragraph( 'Four' ) );
		$this->sync_until_done( $id );
		$own = ( new Documents() )->save(
			array(
				'title'  => 'Mine',
				'status' => 'private',
			)
		);
		wp_update_post(
			array(
				'ID'           => $own,
				'post_content' => 'Changed',
			)
		);
		remove_action( 'post_updated', 'wp_save_post_revision', 10 );
		remove_action( 'pre_post_update', array( $block_loss, 'keep_content_before_block_loss' ), 10 );

		// Read them directly: `wp_get_post_revisions` hides them when revisions are off.
		$this->assertSame(
			array(),
			get_posts(
				array(
					'post_type'   => 'revision',
					'post_status' => 'inherit',
					'post_parent' => $row,
					'fields'      => 'ids',
				)
			)
		);
		$this->assertNotSame( array(), wp_get_post_revisions( $own ), 'Other documents keep theirs.' );
	}

	public function test_a_sync_without_the_creators_connection_fails_and_says_so(): void {
		$id                      = $this->synced_collection();
		$this->source->connected = false;

		$response = $this->sync( $id );

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( 'cortext_source_disconnected', $response->get_data()['code'] );
		$this->assertFalse( Sources::describe( $id )['can_sync'] );
	}

	public function test_a_failed_sync_is_recorded_on_the_collection(): void {
		$id                 = $this->synced_collection();
		$this->source->fail = new WP_Error( 'fake_down', 'The source is down.', array( 'status' => 502 ) );

		$this->assertSame( 502, $this->sync( $id )->get_status() );
		$this->assertSame( 'The source is down.', Sources::describe( $id )['error'] );
		$this->assertFalse( SyncRunner::is_running( $id ) );

		$this->source->fail = null;
		$this->sync_until_done( $id );
		$this->assertSame( '', Sources::describe( $id )['error'] );
	}

	public function test_a_rate_limited_sync_keeps_its_place(): void {
		$this->source->add( 'a', 'First' );
		$this->source->add( 'b', 'Second' );
		$this->source->add( 'c', 'Third' );
		$this->source->page_size = 1;
		$id                      = $this->synced_collection();
		add_filter( 'cortext_sync_tick_seconds', '__return_zero' );
		$this->sync( $id );
		$this->source->fail = new WP_Error(
			'fake_limited',
			'Slow down.',
			array(
				'status'      => 429,
				'retry_after' => 5,
			)
		);

		$response = $this->sync( $id );

		$this->assertSame( 429, $response->get_status() );
		$this->assertTrue( SyncRunner::is_running( $id ) );
		$this->assertSame( 'cortext_sync_waiting', $this->sync( $id )->get_data()['code'], 'A tick while the source asked to wait doesn\'t ask it again.' );
		$this->source->fail = null;
		$this->end_wait( $id );
		$done = $this->sync_until_done( $id );
		$this->assertSame( 3, $done['counts']['created'], 'The counts add up across ticks.' );
		$this->assertSame( array( 'a', 'b', 'c' ), array_keys( $this->rows( $id ) ) );
		remove_all_filters( 'cortext_sync_tick_seconds' );
	}

	/**
	 * Lets the time a source asked a sync to wait pass.
	 *
	 * @param int $id Collection document ID.
	 */
	private function end_wait( int $id ): void {
		$job               = get_option( 'cortext_sync_job_' . $id );
		$job['not_before'] = 0;
		update_option( 'cortext_sync_job_' . $id, $job, false );
	}

	public function test_source_properties_and_titles_are_read_only_but_own_properties_save(): void {
		$this->source->add( 'a', 'First', array( 'state' => 'Open' ) );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$row   = $this->rows( $id )['a'];
		$state = SyncRunner::source_fields( $id )['state']['id'];
		$mine  = $this->add_field( $id, 'Priority' );

		$title = new WP_REST_Request( 'POST', "/wp/v2/crtxt_documents/{$row}" );
		$title->set_param( 'id', $row );
		$title->set_param( 'title', 'Renamed' );
		$this->assertSame( 'cortext_document_synced', ( new DocumentWriteGuard() )->guard_rest_write( new \stdClass(), $title )->get_error_code() );

		$meta = new WP_REST_Request( 'POST', "/wp/v2/crtxt_documents/{$row}" );
		$meta->set_param( 'id', $row );
		$meta->set_param(
			'meta',
			array(
				"field-{$state}" => 'Closed',
				"field-{$mine}"  => 'High',
			)
		);
		$this->assertInstanceOf( \stdClass::class, ( new DocumentWriteGuard() )->guard_rest_write( new \stdClass(), $meta ) );
		( new Document() )->prepare_meta_updates( (object) array( 'ID' => $row ), $meta );
		$this->assertSame( array( "field-{$mine}" => 'High' ), $meta->get_param( 'meta' ), 'The source property is left out of the write.' );
	}

	public function test_syncing_everything_starts_over_a_sync_left_halfway(): void {
		$this->source->add( 'a', 'First' );
		$this->source->add( 'b', 'Second' );
		$this->source->add( 'c', 'Third' );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$gone = $this->rows( $id )['c'];
		unset( $this->source->rows['c'] );
		// A sync of what changed stops after one page, as when its tab
		// closes.
		$this->source->page_size = 1;
		add_filter( 'cortext_sync_tick_seconds', '__return_zero' );
		$this->sync( $id );

		$done = $this->sync_until_done( $id, true );
		remove_all_filters( 'cortext_sync_tick_seconds' );

		$this->assertSame( 1, $done['counts']['trashed'] );
		$this->assertSame( 'trash', get_post_status( $gone ) );
	}

	public function test_a_row_taken_off_the_collection_joins_back_on_the_next_sync(): void {
		$this->source->add( 'a', 'First' );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$row = $this->rows( $id )['a'];
		$this->assertIsArray( ( new Documents() )->change_memberships( $row, array( $this->collection( 'Reading list' ) ) ) );

		$done = $this->sync_until_done( $id );

		$this->assertSame( 1, $done['counts']['updated'] );
		$this->assertContains( $id, ( new Documents() )->membership_ids( $row ) );
	}

	public function test_a_source_property_cant_be_deleted(): void {
		$this->source->add( 'a', 'First', array( 'state' => 'Open' ) );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$state = SyncRunner::source_fields( $id )['state']['id'];

		$request = new WP_REST_Request( 'DELETE', "/wp/v2/crtxt_fields/{$state}" );
		$request->set_param( 'id', $state );
		$response = ( new FieldsController() )->guard_core_field_delete(
			null,
			$request,
			'/wp/v2/crtxt_fields/(?P<id>[\\d]+)',
			array(
				'callback' => array( new \WP_REST_Posts_Controller( Field::POST_TYPE ), 'delete_item' ),
			)
		);

		$this->assertSame( 'cortext_field_synced', $response->get_error_code() );
	}

	public function test_autosaves_of_a_synced_row_are_refused(): void {
		$this->source->add( 'a', 'First' );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$row = $this->rows( $id )['a'];

		$request = new WP_REST_Request( 'POST', "/wp/v2/crtxt_documents/{$row}/autosaves" );
		$request->set_param( 'id', $row );
		$result = ( new DocumentWriteGuard() )->guard_autosave(
			null,
			$request,
			'/wp/v2/crtxt_documents/(?P<id>[\\d]+)/autosaves',
			array( 'callback' => array( new \WP_REST_Autosaves_Controller( Document::POST_TYPE ), 'create_item' ) )
		);

		$this->assertSame( 'cortext_document_synced', $result->get_error_code() );
	}

	public function test_a_source_property_cant_change_type(): void {
		$this->source->add( 'a', 'First', array( 'state' => 'Open' ) );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$state = SyncRunner::source_fields( $id )['state']['id'];

		$request = new WP_REST_Request( 'POST', "/cortext/v1/fields/{$state}/convert" );
		$request->set_param( 'type', 'text' );
		$response = rest_do_request( $request );

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( 'cortext_field_synced', $response->get_data()['code'] );
	}

	public function test_restoring_a_revision_keeps_the_source_properties(): void {
		( new Document() )->register_collection_meta();
		( new RevisionMetaFormat() )->register();
		$this->source->add(
			'a',
			'First',
			array(
				'state'  => 'Open',
				'number' => 7,
			)
		);
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$fields = SyncRunner::source_fields( $id );
		$number = $fields['number']['id'];
		$row    = $this->rows( $id )['a'];
		wp_update_post(
			array(
				'ID'         => $number,
				'post_title' => 'Issue number',
			)
		);
		$views = ViewConfig::normalize(
			array(
				'view_list' => array(
					array(
						'slug'  => 'default',
						'title' => 'Sevens',
						'view'  => array(
							'filters' => array(
								array(
									'field'    => "field-{$number}",
									'operator' => 'is',
									'value'    => 7,
								),
							),
						),
					),
				),
			),
			true
		);
		ViewConfig::save( $id, $views );
		// A revision from before the source had Number.
		$revision = (int) wp_insert_post(
			array(
				'post_type'   => 'revision',
				'post_status' => 'inherit',
				'post_parent' => $id,
				'post_name'   => "{$id}-revision-v1",
			)
		);
		update_metadata( 'post', $revision, RevisionMetaFormat::META_KEY, RevisionMetaFormat::VERSION );
		foreach ( array( 'state', 'labels' ) as $key ) {
			add_metadata( 'post', $revision, 'cortext_fields', (string) $fields[ $key ]['id'] );
		}

		$request = new WP_REST_Request( 'POST', "/cortext/v1/documents/{$id}/restore-revision" );
		$request->set_param( 'revision_id', $revision );
		$this->assertSame( 200, rest_do_request( $request )->get_status() );
		$this->sync_until_done( $id );

		$this->assertContains( $number, Document::collection_field_ids( $id ) );
		$this->assertSame( $number, SyncRunner::source_fields( $id )['number']['id'] );
		$this->assertSame( 'Issue number', get_post_field( 'post_title', $number ) );
		$this->assertEquals( 7, get_post_meta( $row, "field-{$number}", true ) );
		$this->assertSame( "field-{$number}", ViewConfig::saved( $id )['view_list'][0]['view']['filters'][0]['field'] );
	}

	/**
	 * Creates a synced collection through REST.
	 *
	 * @param array $config Settings for the fake source.
	 */
	private function create( array $config ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/sources/collections' );
		$request->set_param( 'type', 'fake' );
		$request->set_param( 'config', $config );
		return rest_do_request( $request );
	}

	private function synced_collection(): int {
		return (int) $this->create( array( 'name' => 'repo' ) )->get_data()['id'];
	}

	private function sync( int $id, bool $full = false ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', "/cortext/v1/collections/{$id}/sync" );
		$request->set_param( 'full', $full );
		return rest_do_request( $request );
	}

	/**
	 * Syncs until the run is done, and returns the last answer.
	 *
	 * @param int  $id   Collection document ID.
	 * @param bool $full Whether to list everything.
	 */
	private function sync_until_done( int $id, bool $full = false ): array {
		for ( $i = 0; $i < 20; $i++ ) {
			$response = $this->sync( $id, $full );
			$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
			if ( $response->get_data()['done'] ) {
				return $response->get_data();
			}
		}
		$this->fail( 'The sync never finished.' );
	}

	/**
	 * The collection's rows from the source, by source id.
	 *
	 * @param int $id Collection document ID.
	 * @return array<string,int>
	 */
	private function rows( int $id ): array {
		$rows = array();
		$ids  = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => 'any',
				'tax_query'      => RunLedger::collection_tax_query( $id ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
				'fields'         => 'ids',
				'posts_per_page' => -1,
			)
		);
		foreach ( $ids as $row_id ) {
			$source_id = (string) get_post_meta( (int) $row_id, Sources::META_ROW_ID, true );
			if ( '' !== $source_id ) {
				$rows[ $source_id ] = (int) $row_id;
			}
		}
		ksort( $rows );
		return $rows;
	}

	private function add_field( int $collection_id, string $name ): int {
		$field_id = (int) Field::save(
			array(
				'title'  => $name,
				'status' => 'private',
				'type'   => 'text',
			)
		);
		( new Documents() )->save(
			array(
				'id'     => $collection_id,
				'fields' => array_merge( Document::collection_field_ids( $collection_id ), array( $field_id ) ),
			)
		);
		return $field_id;
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_synced_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
