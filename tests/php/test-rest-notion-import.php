<?php
/**
 * Tests for the Notion import tick loop.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Import\Report;
use Cortext\Import\ReportStore;
use Cortext\Media\CortextMedia;
use Cortext\Notion\Importer;
use Cortext\Notion\MediaLibrary;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Field;
use Cortext\PostType\TrashCascade;
use Cortext\Rest\NotionController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Notion_Import extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;
	use FakeNotionFiles;

	private const DATA_SOURCE_ID = 'ds-1';

	private ArchiveCascade $archive_cascade;

	private int $next_page = 0;

	/**
	 * Row pages the fake `/query` serves before reporting no more.
	 *
	 * @var int
	 */
	private int $query_pages = 2;

	/**
	 * When set, the next block children request answers 429.
	 *
	 * @var bool
	 */
	private bool $rate_limit_next_children = false;

	/**
	 * Page or block whose children Notion answers with a 404.
	 *
	 * @var string
	 */
	private string $not_found = '';

	/**
	 * Whether Notion serves the collection and its first row with icons,
	 * a cover and blocks that show files.
	 *
	 * @var bool
	 */
	private bool $with_media = false;

	/**
	 * Extra blocks for the first row when it comes with media.
	 *
	 * @var array[]
	 */
	private array $extra_media_blocks = array();

	/**
	 * Every Notion URL requested, in order.
	 *
	 * @var string[]
	 */
	private array $requests = array();

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );

		$this->archive_cascade = new ArchiveCascade();
		$this->archive_cascade->register_status();
		$this->archive_cascade->register_meta();
		$this->archive_cascade->register();
		( new TrashCascade() )->register();

		$this->next_page                = 0;
		$this->query_pages              = 2;
		$this->rate_limit_next_children = false;
		$this->not_found                = '';
		$this->with_media               = false;
		$this->extra_media_blocks       = array();
		$this->requests                 = array();
		delete_option( ReportStore::OPTION );
		add_filter( 'pre_http_request', array( $this, 'fake_notion' ), 10, 3 );
		$this->install_fake_notion_files();

		$media = new CortextMedia();
		$media->register_taxonomy();
		add_action( 'add_attachment', array( $media, 'tag_if_from_cortext' ) );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new NotionController() )->register();
		do_action( 'rest_api_init' );

		wp_set_current_user( $this->create_admin() );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'fake_notion' ), 10 );
		remove_all_filters( 'cortext_notion_content_tick_seconds' );
		remove_all_actions( 'add_attachment' );
		$this->uninstall_fake_notion_files();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_tick_imports_rows_into_an_active_collection(): void {
		$started = $this->start_import();

		$ticked = $this->tick( $started['job_id'] );

		$this->assertSame( 'running', $ticked['status'] );
		$this->assertTrue( $ticked['has_more'] );
		$this->assertSame( 2, $ticked['processed'] );
		$this->assertCount( 2, $this->imported_row_ids() );
	}

	/**
	 * @dataProvider hidden_statuses
	 *
	 * @param string $status          Hidden status applied to the collection.
	 * @param string $expected_message Message the job reports.
	 */
	public function test_tick_stops_when_the_collection_is_hidden( string $status, string $expected_message ): void {
		$started = $this->start_import();
		$this->tick( $started['job_id'] );
		$rows_before = $this->imported_row_ids();
		$this->assertCount( 2, $rows_before );

		$this->hide( $started['document_id'], $status );
		$stopped = $this->tick( $started['job_id'] );

		$this->assertSame( 'error', $stopped['status'] );
		$this->assertFalse( $stopped['has_more'] );
		$this->assertSame( 2, $stopped['processed'] );
		$this->assertSame( $expected_message, $stopped['message'] );
		$this->assertSame( $rows_before, $this->imported_row_ids() );

		$again = $this->tick( $started['job_id'] );
		$this->assertSame( 'error', $again['status'] );
		$this->assertFalse( $again['has_more'] );
		$this->assertSame( $rows_before, $this->imported_row_ids() );

		$reports = ReportStore::all();
		$this->assertCount( 1, $reports, 'A stopped import is reported once.' );
		$this->assertSame( 'error', $reports[0]['status'] );
		$this->assertSame( $expected_message, $reports[0]['message'] );
		$this->assertSame( 2, $reports[0]['processed'] );
	}

	public function test_a_finished_import_is_kept_in_recent_imports_without_finish(): void {
		$this->query_pages = 1;
		$started           = $this->start_import();
		$this->tick( $started['job_id'] );
		$this->assertSame( array(), ReportStore::all(), 'A running import isn\'t reported yet.' );

		$done = $this->tick( $started['job_id'] );
		$this->tick( $started['job_id'] );

		$reports = ReportStore::all();
		$this->assertCount( 1, $reports );
		$this->assertSame( $started['job_id'], $reports[0]['id'] );
		$this->assertSame( 'notion', $reports[0]['source'] );
		$this->assertSame( $started['document_id'], $reports[0]['document_id'] );
		$this->assertSame( 'done', $reports[0]['status'] );
		$this->assertSame( 2, $reports[0]['processed'] );
		$this->assertSame( $this->job_report( $started['job_id'] ), $reports[0]['skipped'] );

		$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$started['job_id']}/finish" );
		$request->set_header( 'X-Notion-Key', 'secret' );
		$request->set_param( 'job_id', $started['job_id'] );
		rest_do_request( $request );
		$this->assertCount( 1, ReportStore::all(), 'Finishing the job keeps its report.' );
	}

	public function test_a_row_that_fails_to_save_is_reported_on_the_collection(): void {
		$this->query_pages = 1;
		$started           = $this->start_import();
		$fail_row          = static fn( bool $empty, array $postarr ): bool => $empty || 'Row 1.2' === ( $postarr['post_title'] ?? '' );
		add_filter( 'wp_insert_post_empty_content', $fail_row, 10, 2 );

		$ticked = $this->tick( $started['job_id'] );
		remove_filter( 'wp_insert_post_empty_content', $fail_row, 10 );

		$this->assertSame( 1, $ticked['processed'] );
		$this->assertSame(
			array(
				'count'     => 1,
				'kinds'     => array( 'document' => 1 ),
				'documents' => array(
					$started['document_id'] => array(
						'kinds'  => array( 'document' => 1 ),
						'labels' => array( 'Row 1.2' ),
					),
				),
			),
			$this->job_report( $started['job_id'] )[ Report::SAVE_FAILED ]
		);
	}

	public function test_content_that_fails_to_save_is_reported_on_its_document(): void {
		$this->query_pages = 1;
		$started           = $this->start_import();
		$this->tick( $started['job_id'] );
		add_filter( 'wp_insert_post_empty_content', '__return_true' );

		$done = $this->tick( $started['job_id'] );
		remove_filter( 'wp_insert_post_empty_content', '__return_true' );

		$this->assertSame( 'done', $done['status'] );
		$this->assertSame(
			array( 'content' => 2 ),
			$this->job_report( $started['job_id'] )[ Report::SAVE_FAILED ]['kinds']
		);
		$this->assertSame(
			$this->imported_row_ids(),
			array_keys( $this->job_report( $started['job_id'] )[ Report::SAVE_FAILED ]['documents'] )
		);
		$this->assertArrayNotHasKey( Report::UNSUPPORTED_BLOCK, $this->job_report( $started['job_id'] ), 'Content that wasn\'t saved has nothing else to report.' );
	}

	public function test_content_phase_writes_each_rows_page_content(): void {
		$this->query_pages = 1;
		$started           = $this->start_import();

		$rows_done = $this->tick( $started['job_id'] );
		$this->assertSame( 'content', $rows_done['phase'] );
		$this->assertTrue( $rows_done['has_more'] );
		$this->assertSame( 0, $rows_done['content_done'] );

		$done = $this->tick( $started['job_id'] );

		$this->assertSame( 'done', $done['status'] );
		$this->assertFalse( $done['has_more'] );
		$this->assertSame( 2, $done['content_done'] );
		$row = $this->row_id( self::row_page_id( 1, 1 ) );
		$this->assertSame(
			array(
				Report::UNSUPPORTED_PROPERTY => array(
					'count'     => 1,
					'kinds'     => array( 'relation' => 1 ),
					'documents' => array(
						$started['document_id'] => array(
							'kinds'  => array( 'relation' => 1 ),
							'labels' => array( 'Projects' ),
						),
					),
				),
				Report::UNREADABLE           => array(
					'count'     => 1,
					'kinds'     => array( 'synced_block' => 1 ),
					'documents' => array( $row => array( 'kinds' => array( 'synced_block' => 1 ) ) ),
				),
				Report::UNSUPPORTED_BLOCK    => array(
					'count'     => 1,
					'kinds'     => array( 'child_page' => 1 ),
					'documents' => array( $row => array( 'kinds' => array( 'child_page' => 1 ) ) ),
				),
			),
			$this->job_report( $started['job_id'] )
		);
		$this->assertSame(
			array(
				'count' => 1,
				'kinds' => array( 'child_page' => 1 ),
			),
			( (array) $done['skipped'] )[ Report::UNSUPPORTED_BLOCK ],
			'Tick responses carry counts only; the documents are listed in the recent imports.'
		);
		$this->assertSame( $this->expected_content(), $this->row_content( self::row_page_id( 1, 1 ) ) );
		$shared_toggle = '<!-- wp:details --><details class="wp-block-details"><summary>Shared</summary><!-- wp:paragraph --><p>Deep</p><!-- /wp:paragraph --></details><!-- /wp:details -->';
		$this->assertSame(
			$shared_toggle . $shared_toggle,
			$this->row_content( self::row_page_id( 1, 2 ) ),
			'An original synced block and its copy each show the nested content once.'
		);
		$this->assertNotContains(
			'https://api.notion.com/v1/blocks/child-page/children?page_size=100',
			$this->requests,
			'Child pages are separate documents, not this page\'s content.'
		);
	}

	public function test_content_ticks_resume_a_page_after_the_budget_or_a_rate_limit(): void {
		// One request per tick, so a page spreads over several ticks.
		add_filter( 'cortext_notion_content_tick_seconds', '__return_zero' );
		$this->query_pages = 1;
		$started           = $this->start_import();
		$this->tick( $started['job_id'] );

		$first = $this->tick( $started['job_id'] );
		$this->assertSame( 'running', $first['status'] );
		$this->assertSame( 0, $first['content_done'] );

		$this->rate_limit_next_children = true;
		$request                        = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$started['job_id']}/tick" );
		$request->set_header( 'X-Notion-Key', 'secret' );
		$request->set_param( 'job_id', $started['job_id'] );
		$limited = rest_do_request( $request );
		$this->assertSame( 429, $limited->get_status() );
		$this->assertSame( 3, $limited->get_data()['data']['retry_after'] );

		$state = null;
		for ( $i = 0; $i < 10; $i++ ) {
			$state = $this->tick( $started['job_id'] );
			if ( 'done' === $state['status'] ) {
				break;
			}
		}

		$this->assertSame( 'done', $state['status'] );
		$this->assertSame( 2, $state['content_done'] );
		$this->assertSame( $this->expected_content(), $this->row_content( self::row_page_id( 1, 1 ) ) );
	}

	public function test_a_row_gone_from_notion_is_counted_and_the_rest_come_across(): void {
		$this->not_found   = self::row_page_id( 1, 1 );
		$this->query_pages = 1;
		$started           = $this->start_import();
		$this->tick( $started['job_id'] );

		$done = $this->tick( $started['job_id'] );

		$this->assertSame( 'done', $done['status'] );
		$this->assertSame( 2, $done['content_done'] );
		$this->assertSame(
			array( 'page' => 1 ),
			$this->job_report( $started['job_id'] )[ Report::UNREADABLE ]['kinds']
		);
		$this->assertSame(
			array( $this->row_id( self::row_page_id( 1, 1 ) ) ),
			array_keys( $this->job_report( $started['job_id'] )[ Report::UNREADABLE ]['documents'] )
		);
		$this->assertSame( '', $this->row_content( self::row_page_id( 1, 1 ) ) );
	}

	public function test_imported_content_is_kept_as_the_first_revision(): void {
		add_action( 'post_updated', 'wp_save_post_revision', 10, 1 );
		$this->query_pages = 1;
		$started           = $this->start_import();
		$this->tick( $started['job_id'] );
		$this->tick( $started['job_id'] );

		$revisions = wp_get_post_revisions( $this->row_id( self::row_page_id( 1, 1 ) ) );
		$this->assertCount( 1, $revisions );
		// WorDBless keeps revisions slashed, so check the text rather than
		// the exact markup.
		$this->assertStringContainsString( '<p>Inside</p>', reset( $revisions )->post_content );
		$this->assertStringContainsString( '<p>Bye</p>', reset( $revisions )->post_content );
	}

	public function test_a_tick_waits_while_another_tick_of_the_job_runs(): void {
		$this->query_pages = 1;
		$started           = $this->start_import();
		update_option( "cortext_notion_import_{$started['job_id']}_lock", (string) ( time() + 30 ), false );

		$busy = $this->tick_response( $started['job_id'] );

		$this->assertSame( 429, $busy->get_status() );
		$this->assertSame( 2, $busy->get_data()['data']['retry_after'] );
		$this->assertSame( array(), $this->imported_row_ids(), 'The waiting tick writes nothing.' );
	}

	public function test_a_lock_left_by_a_tick_that_died_is_taken_over(): void {
		$this->query_pages = 1;
		$started           = $this->start_import();
		update_option( "cortext_notion_import_{$started['job_id']}_lock", (string) ( time() - 1 ), false );

		$ticked = $this->tick( $started['job_id'] );

		$this->assertSame( 2, $ticked['processed'] );
		$this->assertFalse( get_option( "cortext_notion_import_{$started['job_id']}_lock" ), 'The lock is released after the tick.' );
	}

	public function test_finish_drops_the_content_state(): void {
		$this->query_pages = 1;
		$started           = $this->start_import();
		$this->tick( $started['job_id'] );
		$this->tick( $started['job_id'] );
		$this->assertNotFalse( get_option( "cortext_notion_import_{$started['job_id']}_content" ) );

		$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$started['job_id']}/finish" );
		$request->set_header( 'X-Notion-Key', 'secret' );
		$request->set_param( 'job_id', $started['job_id'] );
		$this->assertSame( 200, rest_do_request( $request )->get_status() );

		$this->assertFalse( get_option( "cortext_notion_import_{$started['job_id']}_content" ) );
	}

	public function test_finishing_an_import_the_client_gave_up_on_reports_it(): void {
		$this->query_pages = 1;
		$started           = $this->start_import();
		$this->tick( $started['job_id'] );

		$response = $this->finish( $started['job_id'], 'Notion said no.' );

		$this->assertSame( 200, $response->get_status() );
		$reports = ReportStore::all();
		$this->assertCount( 1, $reports );
		$this->assertSame( 'error', $reports[0]['status'] );
		$this->assertSame( 'Notion said no.', $reports[0]['message'] );
		$this->assertSame( 2, $reports[0]['processed'] );
		$this->assertArrayHasKey( Report::UNSUPPORTED_PROPERTY, $reports[0]['skipped'] );
		$this->assertFalse( get_option( "cortext_notion_import_{$started['job_id']}" ), 'The job is gone.' );
	}

	public function test_finishing_waits_while_a_tick_of_the_job_runs(): void {
		$started = $this->start_import();
		update_option( "cortext_notion_import_{$started['job_id']}_lock", (string) ( time() + 30 ), false );

		$response = $this->finish( $started['job_id'], 'Gave up.' );

		$this->assertSame( 429, $response->get_status() );
		$this->assertSame( array(), ReportStore::all() );
		$this->assertIsArray( get_option( "cortext_notion_import_{$started['job_id']}" ), 'The job is left for the running tick.' );
	}

	public function test_files_notion_hosts_are_copied_into_the_media_library(): void {
		$started = $this->import_with_media();

		$this->assertSame( array(), self::losses( $started ) );

		$row_id  = $this->row_id( self::row_page_id( 1, 1 ) );
		$content = $this->row_content( self::row_page_id( 1, 1 ) );
		$photo   = $this->attachment_named( 'photo' );
		$report  = $this->attachment_named( 'report' );

		$this->assertStringContainsString(
			'<!-- wp:image {"id":' . $photo . ',"sizeSlug":"full"} --><figure class="wp-block-image size-full"><img src="http://example.org/wp-content/uploads/photo.png" alt="" class="wp-image-' . $photo . '"/><figcaption class="wp-element-caption">A photo</figcaption></figure><!-- /wp:image -->',
			$content
		);
		$this->assertStringContainsString(
			'<!-- wp:file {"id":' . $report . ',"href":"http://example.org/wp-content/uploads/report.pdf","showDownloadButton":false} --><div class="wp-block-file"><a href="http://example.org/wp-content/uploads/report.pdf">Report</a></div><!-- /wp:file -->',
			$content
		);
		$this->assertStringContainsString(
			'<!-- wp:image --><figure class="wp-block-image"><img src="https://example.com/elsewhere.png" alt=""/></figure><!-- /wp:image -->',
			$content,
			'An image hosted elsewhere keeps its address.'
		);
		$this->assertStringNotContainsString( 'files.notion.test', $content );
		$this->assertSame( $row_id, (int) get_post_field( 'post_parent', $photo ) );

		$icon = $this->attachment_named( 'icon' );
		$this->assertSame(
			array(
				'type' => 'image',
				'id'   => $icon,
			),
			json_decode( (string) get_post_meta( $row_id, DocumentIdentity::META_KEY, true ), true )
		);
		$this->assertSame( $this->attachment_named( 'cover' ), (int) get_post_thumbnail_id( $row_id ) );
		$this->assertTrue( has_block( 'cortext/document-icon', $content ) );
		$this->assertTrue( has_block( 'cortext/document-cover', $content ) );
		$this->assertContains(
			self::notion_file_url( 'icon.png', 'fresh' ),
			$this->file_downloads,
			'The icon comes from the address Notion gave during the content phase, not the one that came with the row.'
		);

		$this->assertSame(
			array(
				'type'  => 'emoji',
				'value' => '📘',
			),
			json_decode( (string) get_post_meta( $this->row_id( self::row_page_id( 1, 2 ) ), DocumentIdentity::META_KEY, true ), true )
		);
		$this->assertTrue( has_block( 'cortext/document-icon', $this->row_content( self::row_page_id( 1, 2 ) ) ) );

		$this->assertSame(
			array(
				'type' => 'image',
				'id'   => $this->attachment_named( 'collection-icon' ),
			),
			json_decode( (string) get_post_meta( $started['document_id'], DocumentIdentity::META_KEY, true ), true )
		);
		$this->assertSame( $this->attachment_named( 'collection-cover' ), (int) get_post_thumbnail_id( $started['document_id'] ), 'The cover comes from the database that holds the data source.' );
		$this->assertTrue( has_block( 'cortext/document-cover', wp_unslash( (string) get_post_field( 'post_content', $started['document_id'] ) ) ) );
	}

	public function test_callout_icons_are_copied_into_the_media_library(): void {
		$this->extra_media_blocks = array(
			self::callout( 'hosted', self::hosted_file( 'callout-icon.png' ) ),
			self::callout(
				'custom',
				array(
					'type'         => 'custom_emoji',
					'custom_emoji' => array(
						'id'   => 'emoji-1',
						'name' => 'party',
						'url'  => 'https://images.test/party.png',
					),
				)
			),
			self::callout(
				'native',
				array(
					'type' => 'icon',
					'icon' => array(
						'name'  => 'pizza',
						'color' => 'blue',
					),
				)
			),
			self::callout( 'expired', self::hosted_file( 'gone.png' ) ),
		);
		$this->expired_files      = array( 'gone.png' );

		$done    = $this->import_with_media();
		$content = $this->row_content( self::row_page_id( 1, 1 ) );
		$blocks  = array_values(
			array_filter(
				parse_blocks( $content ),
				static fn( array $block ): bool => 'cortext/callout' === $block['blockName']
			)
		);

		$this->assertSame( array( Report::FILE_NOT_COPIED => array( 'icon' => 2 ) ), self::losses( $done ), 'The Notion icon and the expired one are counted as icons, not as files.' );
		$this->assertSame(
			array(
				array(
					'type' => 'image',
					'id'   => $this->attachment_named( 'callout-icon' ),
				),
				array(
					'type' => 'image',
					'id'   => $this->attachment_named( 'party' ),
				),
				null,
				null,
			),
			array_map( static fn( array $block ) => $block['attrs']['icon'], $blocks )
		);
		$this->assertSame( 'blue-tint', $blocks[0]['attrs']['backgroundColor'] );
	}

	public function test_the_collections_icon_and_cover_are_copied_on_the_first_tick(): void {
		$this->with_media = true;
		$started          = $this->start_import();

		$first = $this->tick( $started['job_id'] );

		$this->assertSame( 'rows', $first['phase'], 'The rows come next.' );
		$this->assertSame( 0, $first['processed'] );
		$this->assertSame(
			array(
				'type' => 'image',
				'id'   => $this->attachment_named( 'collection-icon' ),
			),
			json_decode( (string) get_post_meta( $started['document_id'], DocumentIdentity::META_KEY, true ), true )
		);
		$this->assertSame( $this->attachment_named( 'collection-cover' ), (int) get_post_thumbnail_id( $started['document_id'] ) );
	}

	public function test_files_are_not_copied_for_someone_who_cannot_upload_them(): void {
		wp_set_current_user( $this->create_user( 'contributor' ) );

		$done = $this->import_with_media();

		$this->assertSame(
			array(
				Report::FILE_NOT_COPIED => array(
					'icon'  => 2,
					'cover' => 2,
					'image' => 1,
					'file'  => 1,
				),
			),
			self::losses( $done )
		);
		$this->assertSame( array(), $this->attachment_ids() );
		$this->assertSame( array(), $this->file_downloads );
		$this->assertStringContainsString( 'files.notion.test/workspace/photo.png', $this->row_content( self::row_page_id( 1, 1 ) ) );
	}

	public function test_a_file_that_cannot_be_copied_keeps_its_notion_address_and_is_counted(): void {
		$this->expired_files = array( 'photo.png', 'cover.png' );

		$done = $this->import_with_media();

		$this->assertSame(
			array(
				Report::FILE_NOT_COPIED => array(
					'cover' => 1,
					'image' => 1,
				),
			),
			self::losses( $done )
		);
		$this->assertSame(
			array( $this->row_id( self::row_page_id( 1, 1 ) ) ),
			array_keys( ReportStore::all()[0]['skipped'][ Report::FILE_NOT_COPIED ]['documents'] ),
			'Both are on the first row.'
		);
		$content = $this->row_content( self::row_page_id( 1, 1 ) );
		$this->assertStringContainsString(
			'<!-- wp:image --><figure class="wp-block-image"><img src="' . esc_url( self::notion_file_url( 'photo.png' ) ) . '" alt=""/><figcaption class="wp-element-caption">A photo</figcaption></figure><!-- /wp:image -->',
			$content
		);
		$this->assertStringContainsString( 'uploads/report.pdf', $content, 'The files after the failed one still come across.' );
		$this->assertSame( 0, (int) get_post_thumbnail_id( $this->row_id( self::row_page_id( 1, 1 ) ) ) );
		$this->assertFalse( has_block( 'cortext/document-cover', $content ) );
	}

	public function test_file_copies_carry_on_where_the_last_tick_stopped(): void {
		// One request or download per tick.
		add_filter( 'cortext_notion_content_tick_seconds', '__return_zero' );

		$done = $this->import_with_media();

		$this->assertSame( array(), self::losses( $done ) );
		$names = array_map( static fn( string $url ): string => wp_basename( (string) strtok( $url, '?' ) ), $this->file_downloads );
		sort( $names );
		$this->assertSame(
			array( 'collection-cover.png', 'collection-icon.png', 'cover.png', 'icon.png', 'photo.png', 'report.pdf' ),
			$names,
			'Every file is downloaded once.'
		);
		$this->assertStringContainsString( 'uploads/photo.png', $this->row_content( self::row_page_id( 1, 1 ) ) );
		$this->assertStringContainsString( 'uploads/report.pdf', $this->row_content( self::row_page_id( 1, 1 ) ) );
	}

	public function test_a_download_that_took_its_tick_down_is_not_tried_again(): void {
		add_filter( 'cortext_notion_content_tick_seconds', '__return_zero' );
		$this->with_media  = true;
		$this->query_pages = 1;
		$started           = $this->start_import();
		$option            = "cortext_notion_import_{$started['job_id']}_content";

		// Tick until the first row's files are next, then leave the state
		// as a tick that died inside the first download would.
		for ( $i = 0; $i < 20; $i++ ) {
			$this->tick( $started['job_id'] );
			$state = json_decode( (string) get_option( $option ), true );
			if ( null !== $state['page'] && array() === $state['page']['pending'] && empty( $state['page']['refetch'] ) ) {
				break;
			}
		}
		$stuck                   = $state['page']['media'][0];
		$stuck_url               = $state['page']['blocks'][ $stuck ]['image']['file']['url'];
		$state['page']['trying'] = $stuck;
		update_option( $option, (string) wp_json_encode( $state ), false );
		$downloads_before = $this->file_downloads;

		$done = $this->run_to_the_end( $started['job_id'] );

		$this->assertSame( 'done', $done['status'] );
		$this->assertSame( array( Report::FILE_NOT_COPIED => array( 'image' => 1 ) ), self::losses( $done ) );
		$this->assertNotContains( $stuck_url, array_diff( $this->file_downloads, $downloads_before ) );
		$this->assertStringContainsString( 'uploads/report.pdf', $this->row_content( self::row_page_id( 1, 1 ) ) );
	}

	public function test_importing_again_reuses_the_files_already_copied(): void {
		$this->import_with_media();
		$attachments = $this->attachment_ids();
		$downloads   = count( $this->file_downloads );
		$this->assertCount( 6, $attachments );

		$this->next_page = 0;
		$this->import_with_media();

		$this->assertSame( $attachments, $this->attachment_ids() );
		$this->assertCount( $downloads, $this->file_downloads );
		$copies = array_values(
			array_filter(
				$this->imported_row_ids(),
				static fn( int $row_id ): bool => get_post_meta( $row_id, Importer::META_ROW_PAGE_ID, true ) === self::row_page_id( 1, 1 )
			)
		);
		$this->assertCount( 2, $copies );
		$this->assertStringContainsString( 'uploads/photo.png', wp_unslash( (string) get_post_field( 'post_content', $copies[1] ) ) );
	}

	public static function hidden_statuses(): array {
		return array(
			'archived' => array( 'crtxt_archived', 'The collection was archived, so the import stopped.' ),
			'trashed'  => array( 'trash', 'The collection was moved to Trash, so the import stopped.' ),
		);
	}

	/**
	 * Serves the Notion endpoints the import calls. Every `/query` page
	 * returns two rows and reports more pages.
	 *
	 * @param mixed  $preempt Earlier short-circuit value.
	 * @param array  $args    Request arguments.
	 * @param string $url     Request URL.
	 * @return mixed
	 */
	public function fake_notion( $preempt, $args, $url ) {
		unset( $args );
		if ( ! str_starts_with( (string) $url, 'https://api.notion.com/' ) ) {
			return $preempt;
		}
		$this->requests[] = (string) $url;

		if (
			str_contains( (string) $url, '/blocks/not-shared/' )
			|| ( '' !== $this->not_found && str_contains( (string) $url, "/blocks/{$this->not_found}/" ) )
		) {
			return array(
				'headers'  => array(),
				'body'     => (string) wp_json_encode(
					array(
						'code'    => 'object_not_found',
						'message' => 'Could not find block.',
					)
				),
				'response' => array(
					'code'    => 404,
					'message' => 'Not Found',
				),
				'cookies'  => array(),
			);
		}

		if ( str_ends_with( (string) $url, '/pages/' . self::row_page_id( 1, 1 ) ) ) {
			return $this->json_response(
				array(
					'id'    => self::row_page_id( 1, 1 ),
					'icon'  => self::hosted_file( 'icon.png', 'fresh' ),
					'cover' => self::hosted_file( 'cover.png', 'fresh' ),
				)
			);
		}

		if ( preg_match( '#/blocks/([^/]+)/children\?(.*)$#', (string) $url, $matches ) ) {
			if ( $this->rate_limit_next_children ) {
				$this->rate_limit_next_children = false;
				return array(
					'headers'  => array( 'retry-after' => '3' ),
					'body'     => (string) wp_json_encode(
						array(
							'code'    => 'rate_limited',
							'message' => 'Slow down.',
						)
					),
					'response' => array(
						'code'    => 429,
						'message' => 'Too Many Requests',
					),
					'cookies'  => array(),
				);
			}
			parse_str( $matches[2], $query );
			return $this->json_response( $this->children_page( $matches[1], $query['start_cursor'] ?? null ) );
		}

		if ( str_ends_with( (string) $url, '/databases/db-1' ) ) {
			return $this->json_response(
				array(
					'id'    => 'db-1',
					'icon'  => self::hosted_file( 'collection-icon.png' ),
					'cover' => self::hosted_file( 'collection-cover.png' ),
				)
			);
		}

		if ( str_ends_with( (string) $url, '/data_sources/' . self::DATA_SOURCE_ID ) ) {
			return $this->json_response(
				array(
					'id'         => self::DATA_SOURCE_ID,
					'icon'       => $this->with_media ? self::hosted_file( 'collection-icon.png' ) : null,
					'parent'     => $this->with_media
						? array(
							'type'        => 'database_id',
							'database_id' => 'db-1',
						)
						: array(),
					'title'      => array( array( 'plain_text' => 'Tasks' ) ),
					'properties' => array(
						'Name'     => array(
							'id'    => 'title',
							'type'  => 'title',
							'title' => array(),
						),
						'Projects' => array(
							'id'       => 'rel',
							'type'     => 'relation',
							'relation' => array(),
						),
					),
				)
			);
		}

		if ( str_ends_with( (string) $url, '/data_sources/' . self::DATA_SOURCE_ID . '/query' ) ) {
			++$this->next_page;
			$results = array();
			for ( $i = 1; $i <= 2; $i++ ) {
				$results[] = array(
					'id'         => self::row_page_id( $this->next_page, $i ),
					'icon'       => $this->row_icon( $i ),
					'cover'      => $this->with_media && 1 === $i ? self::hosted_file( 'cover.png', 'stale' ) : null,
					'properties' => array(
						'Name' => array(
							'id'    => 'title',
							'type'  => 'title',
							'title' => array( array( 'plain_text' => "Row {$this->next_page}.{$i}" ) ),
						),
					),
				);
			}
			$has_more = $this->next_page < $this->query_pages;
			return $this->json_response(
				array(
					'results'     => $results,
					'has_more'    => $has_more,
					'next_cursor' => $has_more ? 'cursor-' . $this->next_page : null,
				)
			);
		}

		return $preempt;
	}

	/**
	 * Children served for each block. The first row has content split
	 * over two pages, a toggle with its own children and a child page;
	 * every other block is empty.
	 *
	 * @param string      $block_id Block or page id.
	 * @param string|null $cursor   Requested cursor.
	 */
	private function children_page( string $block_id, ?string $cursor ): array {
		$paragraph = static fn( string $id, string $text ): array => array(
			'id'           => $id,
			'type'         => 'paragraph',
			'has_children' => false,
			'paragraph'    => array( 'rich_text' => array( array( 'plain_text' => $text ) ) ),
		);

		if ( $this->with_media ) {
			return array(
				'results'     => self::row_page_id( 1, 1 ) === $block_id ? $this->media_blocks() : array(),
				'has_more'    => false,
				'next_cursor' => null,
			);
		}

		if ( self::row_page_id( 1, 1 ) === $block_id && null === $cursor ) {
			return array(
				'results'     => array(
					$paragraph( 'p-hello', 'Hello' ),
					array(
						'id'           => 'toggle',
						'type'         => 'toggle',
						'has_children' => true,
						'toggle'       => array( 'rich_text' => array( array( 'plain_text' => 'More' ) ) ),
					),
				),
				'has_more'    => true,
				'next_cursor' => 'page-1-1-cursor',
			);
		}
		if ( self::row_page_id( 1, 1 ) === $block_id ) {
			return array(
				'results'     => array(
					array(
						'id'           => 'child-page',
						'type'         => 'child_page',
						'has_children' => true,
						'child_page'   => array( 'title' => 'Sub page' ),
					),
					$paragraph( 'p-bye', 'Bye' ),
					array(
						'id'           => 'synced-copy',
						'type'         => 'synced_block',
						'has_children' => false,
						'synced_block' => array( 'synced_from' => array( 'block_id' => 'synced-original' ) ),
					),
					array(
						'id'           => 'synced-hidden',
						'type'         => 'synced_block',
						'has_children' => false,
						'synced_block' => array( 'synced_from' => array( 'block_id' => 'not-shared' ) ),
					),
					array(
						'id'           => 'p-mention',
						'type'         => 'paragraph',
						'has_children' => false,
						'paragraph'    => array(
							'rich_text' => array(
								array(
									'type'       => 'mention',
									'plain_text' => 'Row 1.2',
									'mention'    => array(
										'type' => 'page',
										'page' => array( 'id' => self::row_page_id( 1, 2 ) ),
									),
								),
							),
						),
					),
				),
				'has_more'    => false,
				'next_cursor' => null,
			);
		}
		if ( self::row_page_id( 1, 2 ) === $block_id ) {
			// An original synced block and a copy of it on the same page.
			return array(
				'results'     => array(
					array(
						'id'           => 'shared',
						'type'         => 'synced_block',
						'has_children' => true,
						'synced_block' => array( 'synced_from' => null ),
					),
					array(
						'id'           => 'shared-copy',
						'type'         => 'synced_block',
						'has_children' => false,
						'synced_block' => array( 'synced_from' => array( 'block_id' => 'shared' ) ),
					),
				),
				'has_more'    => false,
				'next_cursor' => null,
			);
		}
		if ( 'shared' === $block_id ) {
			return array(
				'results'     => array(
					array(
						'id'           => 'shared-toggle',
						'type'         => 'toggle',
						'has_children' => true,
						'toggle'       => array( 'rich_text' => array( array( 'plain_text' => 'Shared' ) ) ),
					),
				),
				'has_more'    => false,
				'next_cursor' => null,
			);
		}
		if ( 'shared-toggle' === $block_id ) {
			return array(
				'results'     => array( $paragraph( 'p-deep', 'Deep' ) ),
				'has_more'    => false,
				'next_cursor' => null,
			);
		}
		if ( 'synced-original' === $block_id ) {
			return array(
				'results'     => array( $paragraph( 'p-synced', 'Synced' ) ),
				'has_more'    => false,
				'next_cursor' => null,
			);
		}
		if ( 'toggle' === $block_id ) {
			return array(
				'results'     => array( $paragraph( 'p-inside', 'Inside' ) ),
				'has_more'    => false,
				'next_cursor' => null,
			);
		}

		return array(
			'results'     => array(),
			'has_more'    => false,
			'next_cursor' => null,
		);
	}

	/**
	 * Blocks of the first row when it comes with media: an image and a
	 * file Notion hosts, and an image hosted elsewhere.
	 */
	private function media_blocks(): array {
		return array(
			array(
				'id'           => 'block-photo',
				'type'         => 'image',
				'has_children' => false,
				'image'        => self::hosted_file( 'photo.png' ) + array( 'caption' => array( array( 'plain_text' => 'A photo' ) ) ),
			),
			array(
				'id'           => 'block-external',
				'type'         => 'image',
				'has_children' => false,
				'image'        => array(
					'type'     => 'external',
					'external' => array( 'url' => 'https://example.com/elsewhere.png' ),
				),
			),
			array(
				'id'           => 'block-report',
				'type'         => 'file',
				'has_children' => false,
				'file'         => self::hosted_file( 'report.pdf' ) + array( 'name' => 'Report' ),
			),
			...$this->extra_media_blocks,
		);
	}

	/**
	 * A Notion callout block with one line of text.
	 *
	 * @param string $id   Block id.
	 * @param array  $icon Notion icon object.
	 */
	private static function callout( string $id, array $icon ): array {
		return array(
			'id'           => $id,
			'type'         => 'callout',
			'has_children' => false,
			'callout'      => array(
				'rich_text' => array( array( 'plain_text' => $id ) ),
				'icon'      => $icon,
				'color'     => 'blue_background',
			),
		);
	}

	/**
	 * A Notion file object for a file Notion hosts.
	 *
	 * @param string $name      File name.
	 * @param string $signature Signature of the address.
	 */
	private static function hosted_file( string $name, string $signature = 'first' ): array {
		return array(
			'type' => 'file',
			'file' => array(
				'url'         => self::notion_file_url( $name, $signature ),
				'expiry_time' => '2026-12-01T13:00:00.000Z',
			),
		);
	}

	/**
	 * Icon of the `$index`th row of a query page when rows come with
	 * media: an uploaded image on the first, an emoji on the second.
	 *
	 * @param int $index Row on the page, from 1.
	 */
	private function row_icon( int $index ): ?array {
		if ( ! $this->with_media ) {
			return null;
		}
		return 1 === $index
			? self::hosted_file( 'icon.png', 'stale' )
			: array(
				'type'  => 'emoji',
				'emoji' => '📘',
			);
	}

	/**
	 * Imports the data source with media from start to end.
	 *
	 * @return array The final job state.
	 */
	private function import_with_media(): array {
		$this->with_media  = true;
		$this->query_pages = 1;
		$started           = $this->start_import();

		return $this->run_to_the_end( $started['job_id'] );
	}

	private function run_to_the_end( string $job_id ): array {
		$state = array();
		for ( $i = 0; $i < 40; $i++ ) {
			$state = $this->tick( $job_id );
			if ( ! $state['has_more'] ) {
				break;
			}
		}
		$this->assertSame( 'done', $state['status'] );

		return $state;
	}

	/**
	 * Ids of every attachment in the media library.
	 *
	 * @return int[]
	 */
	private function attachment_ids(): array {
		$ids = array();
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			if ( 'attachment' === $post->post_type ) {
				$ids[] = (int) $post->ID;
			}
		}
		sort( $ids );

		return $ids;
	}

	private function attachment_named( string $title ): int {
		foreach ( $this->attachment_ids() as $attachment_id ) {
			if ( get_the_title( $attachment_id ) === $title ) {
				return $attachment_id;
			}
		}
		$this->fail( "No attachment called {$title}." );
	}

	private function expected_content(): string {
		$mentioned = $this->row_id( self::row_page_id( 1, 2 ) );

		return '<!-- wp:paragraph --><p>Hello</p><!-- /wp:paragraph -->'
			. '<!-- wp:details --><details class="wp-block-details"><summary>More</summary><!-- wp:paragraph --><p>Inside</p><!-- /wp:paragraph --></details><!-- /wp:details -->'
			. '<!-- wp:paragraph --><p>Sub page</p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p>Bye</p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p>Synced</p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p><a class="cortext-mention" data-crtxt-mention="' . $mentioned . '" href="' . esc_url( (string) get_permalink( $mentioned ) ) . '">Row 1.2</a></p><!-- /wp:paragraph -->';
	}

	/**
	 * A Notion-style page id for the `$index`th row of query page `$page`.
	 *
	 * @param int $page  Query page, from 1.
	 * @param int $index Row on that page, from 1.
	 */
	private static function row_page_id( int $page, int $index ): string {
		return sprintf( '00000000-0000-0000-%04d-%012d', $page, $index );
	}

	private function row_content( string $page_id ): string {
		// WorDBless stores post data still slashed; the database would
		// hold it unslashed.
		return wp_unslash( (string) get_post_field( 'post_content', $this->row_id( $page_id ) ) );
	}

	private function row_id( string $page_id ): int {
		foreach ( $this->imported_row_ids() as $row_id ) {
			if ( get_post_meta( $row_id, Importer::META_ROW_PAGE_ID, true ) === $page_id ) {
				return $row_id;
			}
		}
		$this->fail( "No row imported from {$page_id}." );
	}

	private function json_response( array $body ): array {
		return array(
			'headers'  => array(),
			'body'     => (string) wp_json_encode( $body ),
			'response' => array(
				'code'    => 200,
				'message' => 'OK',
			),
			'cookies'  => array(),
		);
	}

	private function start_import(): array {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/import/start' );
		$request->set_header( 'X-Notion-Key', 'secret' );
		$request->set_param( 'data_source_id', self::DATA_SOURCE_ID );

		$response = rest_do_request( $request );
		$this->assertSame( 200, $response->get_status() );
		$data = $response->get_data();
		$this->assertGreaterThan( 0, $data['document_id'] );

		return $data;
	}

	private function finish( string $job_id, string $message = '' ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$job_id}/finish" );
		$request->set_header( 'X-Notion-Key', 'secret' );
		$request->set_param( 'job_id', $job_id );
		if ( '' !== $message ) {
			$request->set_param( 'message', $message );
		}

		return rest_do_request( $request );
	}

	/**
	 * A tick response's counts by reason and kind, without the relation
	 * property every import of the fixture reports.
	 *
	 * @param array $job Tick response.
	 * @return array<string,array<string,int>>
	 */
	private static function losses( array $job ): array {
		$losses = array();
		foreach ( (array) $job['skipped'] as $reason => $entry ) {
			if ( Report::UNSUPPORTED_PROPERTY !== $reason ) {
				$losses[ $reason ] = $entry['kinds'];
			}
		}
		return $losses;
	}

	/**
	 * The whole report the job keeps, with its documents.
	 *
	 * @param string $job_id Job identifier.
	 */
	private function job_report( string $job_id ): array {
		return (array) ( get_option( "cortext_notion_import_{$job_id}" )['skipped'] ?? array() );
	}

	private function tick_response( string $job_id ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$job_id}/tick" );
		$request->set_header( 'X-Notion-Key', 'secret' );
		$request->set_param( 'job_id', $job_id );

		return rest_do_request( $request );
	}

	private function tick( string $job_id ): array {
		$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$job_id}/tick" );
		$request->set_header( 'X-Notion-Key', 'secret' );
		$request->set_param( 'job_id', $job_id );

		$response = rest_do_request( $request );
		$this->assertSame( 200, $response->get_status() );

		return $response->get_data();
	}

	/**
	 * Returns the ids of every document the importer created from a Notion page.
	 *
	 * @return int[]
	 */
	private function imported_row_ids(): array {
		$ids = array();
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			if (
				Document::POST_TYPE === $post->post_type
				&& '' !== (string) get_post_meta( (int) $post->ID, Importer::META_ROW_PAGE_ID, true )
			) {
				$ids[] = (int) $post->ID;
			}
		}
		sort( $ids );

		return $ids;
	}

	private function hide( int $collection_id, string $status ): void {
		if ( 'trash' === $status ) {
			$this->assertNotEmpty( wp_trash_post( $collection_id ) );
		} else {
			$this->assertIsArray( $this->archive_cascade->archive( $collection_id ) );
		}
		$this->assertSame( $status, get_post_status( $collection_id ) );
	}

	private function create_admin(): int {
		return $this->create_user( 'administrator' );
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_notion_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
