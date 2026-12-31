<?php
/**
 * Tests for the Notion import tick loop.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Block\DataView;
use Cortext\Collections\ViewConfig;
use Cortext\Documents;
use Cortext\Editor\RevisionThrottle;
use Cortext\Formula\Materializer as FormulaMaterializer;
use Cortext\Fields\UniqueIdField;
use Cortext\FieldValues\PersonGuests;
use Cortext\FieldValues\PlaceValue;
use Cortext\Import\Report;
use Cortext\Import\ReportStore;
use Cortext\Media\CortextMedia;
use Cortext\Notion\Connection;
use Cortext\Notion\Importer;
use Cortext\Notion\MediaLibrary;
use Cortext\PostType\ArchiveCascade;
use Cortext\Fields\FieldDefaults;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
use Cortext\PostType\TrashCascade;
use Cortext\Relations;
use Cortext\Rest\FieldsController;
use Cortext\Rest\NotionController;
use Cortext\Rest\RowsController;
use Cortext\Runtime\UsageStats;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use Cortext\Templates;
use WorDBless\BaseTestCase;
use WorDBless\Users;
use WP_REST_Request;
use WP_REST_Server;
use WP_User;
use WP_User_Query;

final class Test_Rest_Notion_Import extends BaseTestCase {

	use DatabaseSlashing;
	use InMemoryPostsQuery;
	use InMemoryTermStore;
	use FakeNotionFiles;

	private const DATA_SOURCE_ID = 'ds-1';

	/**
	 * A second data source with a single row, for imports that pick
	 * several at once.
	 */
	private const PROJECTS_SOURCE_ID = 'ds-2';

	/**
	 * A data source Notion doesn't know.
	 */
	private const MISSING_SOURCE_ID = 'ds-missing';

	/**
	 * A page inside a row.
	 */
	private const CHILD_PAGE_ID = '00000000-0000-0000-9999-000000000001';

	/**
	 * Prefix of data sources with no rows; any id with it works.
	 */
	private const EMPTY_SOURCE_PREFIX = 'ds-empty-';

	private ArchiveCascade $archive_cascade;

	private int $next_page = 0;

	/**
	 * Row pages the fake `/query` serves before reporting no more.
	 *
	 * @var int
	 */
	private int $query_pages = 2;

	/**
	 * Whether Notion says it has more rows than it gives.
	 *
	 * @var bool
	 */
	private bool $rows_cut_short = false;

	/**
	 * When set, the next block children request answers 429.
	 *
	 * @var bool
	 */
	private bool $rate_limit_next_children = false;

	/**
	 * When set, the next request for a row's page answers 429.
	 *
	 * @var bool
	 */
	private bool $rate_limit_next_page = false;

	/**
	 * Page or block whose children Notion answers with a 404.
	 *
	 * @var string
	 */
	private string $not_found = '';

	/**
	 * Page or block Notion doesn't let the integration read, with a 403.
	 *
	 * @var string
	 */
	private string $forbidden = '';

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
	 * When set, Tasks has formulas, people, a status and an ID.
	 *
	 * @var bool
	 */
	private bool $with_formulas = false;

	/**
	 * When set, on top of the relations, Projects has formulas that read the
	 * Tasks it links to.
	 *
	 * @var bool
	 */
	private bool $with_relation_formulas = false;

	/**
	 * When set, Tasks and Projects link to each other and Projects to
	 * itself.
	 *
	 * @var bool
	 */
	private bool $with_relations = false;

	/**
	 * Block the Projects database sits in, if any. Only `column-1` can be
	 * read, and it sits on `page-1`.
	 *
	 * @var string
	 */
	private string $projects_block = '';

	/**
	 * Every Notion URL requested, in order.
	 *
	 * @var string[]
	 */
	private array $requests = array();

	/**
	 * Properties the data source has besides its title, by name.
	 *
	 * @var array<string,array>
	 */
	private array $schema = array();

	/**
	 * Property values per row page id, by property name.
	 *
	 * @var array<string,array<string,array>>
	 */
	private array $values = array();

	/**
	 * Property values Notion answers for a row page fetched on its own,
	 * by page id, then property name. A page without them answers with the
	 * ones that come with the query.
	 *
	 * @var array<string,array<string,array>>
	 */
	private array $page_values = array();

	/**
	 * Row titles per page id, when they differ from "Row {page}.{index}".
	 *
	 * @var array<string,string>
	 */
	private array $titles = array();

	/**
	 * Rows `/query` leaves out, as if deleted in Notion.
	 *
	 * @var string[]
	 */
	private array $deleted = array();

	/**
	 * `last_edited_time` per row page id.
	 *
	 * @var array<string,string>
	 */
	private array $edited = array();

	/**
	 * `created_time` per row page id.
	 *
	 * @var array<string,string>
	 */
	private array $created = array();

	/**
	 * Emoji icon every row has, when set.
	 *
	 * @var string|null
	 */
	private ?string $emoji = null;

	/**
	 * One of Notion's own icons every row has, when set.
	 *
	 * @var array|null
	 */
	private ?array $native_icon = null;

	/**
	 * Emails Notion shares when asked for a user, by user id.
	 *
	 * @var array<string,string>
	 */
	private array $notion_users = array();

	/**
	 * Children served for a page instead of the default ones.
	 *
	 * @var array<string,array[]>
	 */
	private array $bodies = array();

	/**
	 * Templates of the Tasks database, as Notion pages by id, in Notion's
	 * order. The first one is the default.
	 *
	 * @var array<string,array>
	 */
	private array $templates = array();

	/**
	 * Views of the Tasks database, in Notion's order. With any, Tasks
	 * belongs to a database.
	 *
	 * @var array[]
	 */
	private array $views = array();

	/**
	 * Status the next request for the list of views answers with, when
	 * not 200.
	 *
	 * @var int
	 */
	private int $views_status = 200;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		// Kept slashed, a collection's data view block isn't found, so each
		// property added would add the block again and double the content.
		$this->install_final_post_storage();
		// WorDBless can't update an option holding text other than ASCII,
		// and the report keeps why each formula came in as values, which
		// quotes the names it couldn't find.
		add_filter(
			'gettext_cortext',
			fn( string $text ): string => $this->with_formulas || $this->with_relation_formulas ? strtr(
				$text,
				array(
					'“' => '"',
					'”' => '"',
					'’' => "'",
				)
			) : $text
		);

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
		$this->rows_cut_short           = false;
		$this->rate_limit_next_children = false;
		$this->rate_limit_next_page     = false;
		$this->not_found                = '';
		$this->forbidden                = '';
		$this->with_media               = false;
		$this->extra_media_blocks       = array();
		$this->with_relations           = false;
		$this->with_formulas            = false;
		$this->with_relation_formulas   = false;
		$this->requests                 = array();
		delete_option( ReportStore::OPTION );
		$this->schema      = array();
		$this->values      = array();
		$this->page_values = array();
		$this->titles      = array();
		$this->deleted     = array();
		$this->edited      = array();
		$this->created     = array();
		$this->bodies      = array();
		$this->emoji       = null;
		$this->native_icon = null;
		$this->views       = array();
		$this->templates   = array();
		( new Template() )->register_post_type();

		$this->views_status = 200;
		add_filter( 'pre_http_request', array( $this, 'fake_notion' ), 10, 3 );
		$this->install_fake_notion_files();

		$media = new CortextMedia();
		$media->register_taxonomy();
		add_action( 'add_attachment', array( $media, 'tag_if_from_cortext' ) );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new NotionController() )->register();
		( new FieldsController() )->register();
		do_action( 'rest_api_init' );

		$admin_id = $this->create_admin();
		( new Connection( $admin_id ) )->save( 'secret', 'Workspace' );
		wp_set_current_user( $admin_id );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'fake_notion' ), 10 );
		remove_filter( 'users_pre_query', array( $this, 'answer_user_search' ), 10 );
		remove_all_filters( 'cortext_notion_content_tick_seconds' );
		remove_all_filters( 'gettext_cortext' );
		$this->uninstall_database_slashing();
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
		$this->assertSame( 3, $ticked['processed'] );
		$this->assertCount( 2, $this->imported_row_ids() );
	}

	public function test_another_user_cannot_tick_or_finish_a_job(): void {
		$started = $this->start_import();

		wp_set_current_user( $this->create_admin() );
		foreach ( array( 'tick', 'finish' ) as $step ) {
			$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$started['job_id']}/{$step}" );
			$request->set_header( 'X-Notion-Key', 'secret' );
			$request->set_param( 'job_id', $started['job_id'] );
			$this->assertSame( 404, rest_do_request( $request )->get_status(), $step );
		}
		$this->assertCount( 0, $this->imported_row_ids() );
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
		$this->assertSame( 3, $stopped['processed'] );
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
		$this->assertSame( 3, $reports[0]['processed'] );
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
		$this->assertSame( 3, $reports[0]['processed'] );
		$this->assertSame( $this->job_report( $started['job_id'] ), $reports[0]['skipped'] );

		$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$started['job_id']}/finish" );
		$request->set_param( 'job_id', $started['job_id'] );
		rest_do_request( $request );
		$this->assertCount( 1, ReportStore::all(), 'Finishing the job keeps its report.' );
	}

	public function test_a_finished_import_is_counted_once_when_sharing_is_on(): void {
		( new UsageStats() )->set_enabled( true );
		$pixels  = array();
		$capture = static function ( $pre, $args, $url ) use ( &$pixels ) {
			if ( str_starts_with( (string) $url, 'https://pixel.wp.com/' ) ) {
				$pixels[] = $url;
				return array(
					'headers'  => array(),
					'body'     => '',
					'response' => array(
						'code'    => 200,
						'message' => 'OK',
					),
				);
			}
			return $pre;
		};
		add_filter( 'pre_http_request', $capture, 5, 3 );

		$this->query_pages = 1;
		$started           = $this->start_import();
		$this->tick( $started['job_id'] );
		$this->tick( $started['job_id'] );
		$this->tick( $started['job_id'] );

		remove_filter( 'pre_http_request', $capture, 5 );
		delete_option( UsageStats::SHARING_OPTION );
		$this->assertSame(
			array( 'https://pixel.wp.com/g.gif?v=wpcom-no-pv&x_cortext-import=notion-done' ),
			$pixels
		);
	}

	public function test_a_row_that_fails_to_save_is_reported_on_the_collection(): void {
		$this->query_pages = 1;
		$started           = $this->start_import();
		$fail_row          = static fn( bool $empty, array $postarr ): bool => $empty || 'Row 1.2' === ( $postarr['post_title'] ?? '' );
		add_filter( 'wp_insert_post_empty_content', $fail_row, 10, 2 );

		$ticked = $this->tick( $started['job_id'] );
		remove_filter( 'wp_insert_post_empty_content', $fail_row, 10 );

		$this->assertSame( 2, $ticked['processed'] );
		$this->assertSame(
			array(
				'count'     => 1,
				'kinds'     => array( 'document' => 1 ),
				'documents' => array(
					$started['document_id'] => array(
						'kinds'  => array( 'document' => 1 ),
						'labels' => array( 'Row 1.2' ),
						'causes' => array(
							array(
								'cause'  => Report::CAUSE_SAVE_ERROR,
								'label'  => 'Row 1.2',
								'detail' => 'Content, title, and excerpt are empty.',
							),
						),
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
					'kinds'     => array( 'verification' => 1 ),
					'documents' => array(
						$started['document_id'] => array(
							'kinds'  => array( 'verification' => 1 ),
							'labels' => array( 'Signed off' ),
						),
					),
				),
				Report::UNREADABLE           => array(
					'count'     => 1,
					'kinds'     => array( 'synced_block' => 1 ),
					'documents' => array(
						$row => array(
							'kinds'  => array( 'synced_block' => 1 ),
							'causes' => array( array( 'cause' => Report::CAUSE_NOT_SHARED ) ),
						),
					),
				),
				Report::UNSUPPORTED_BLOCK    => array(
					'count'     => 1,
					'kinds'     => array( 'unsupported' => 1 ),
					'documents' => array( $row => array( 'kinds' => array( 'unsupported' => 1 ) ) ),
				),
			),
			$this->job_report( $started['job_id'] )
		);
		$this->assertSame(
			array(
				'count' => 1,
				'kinds' => array( 'unsupported' => 1 ),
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

	/**
	 * A row Notion doesn't answer for is counted with why, and the rest
	 * come across.
	 *
	 * @dataProvider unreadable_rows
	 *
	 * @param string $knob  How Notion turns the row down.
	 * @param string $cause What the report says about it.
	 */
	public function test_a_row_gone_from_notion_is_counted_and_the_rest_come_across( string $knob, string $cause ): void {
		$this->{$knob}     = self::row_page_id( 1, 1 );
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
		$this->assertSame(
			array( array( 'cause' => $cause ) ),
			$this->job_report( $started['job_id'] )[ Report::UNREADABLE ]['documents'][ $this->row_id( self::row_page_id( 1, 1 ) ) ]['causes']
		);
		$this->assertSame( '', $this->row_content( self::row_page_id( 1, 1 ) ) );
	}

	public static function unreadable_rows(): array {
		return array(
			'not shared or deleted' => array( 'not_found', Report::CAUSE_NOT_SHARED ),
			'not allowed'           => array( 'forbidden', Report::CAUSE_NO_ACCESS ),
		);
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

	public function test_revisions_made_while_importing_are_dated_now(): void {
		$this->install_final_post_storage();
		$throttle = new RevisionThrottle();
		$throttle->register();
		add_action( 'post_updated', 'wp_save_post_revision', 10, 1 );
		$this->import_with_media();
		remove_action( 'post_updated', 'wp_save_post_revision', 10 );
		remove_filter( 'wp_save_post_revision_post_has_changed', array( $throttle, 'throttle_revision' ), 10 );
		remove_filter( 'wp_revisions_to_keep', array( $throttle, 'cap_revisions' ), 10 );

		// The icon and then the body change the row in one import.
		$revisions = wp_get_post_revisions( $this->row_id( self::row_page_id( 1, 1 ) ) );
		$this->assertCount( 1, $revisions, 'Saves close together make one revision.' );
		$this->assertGreaterThan( time() - MINUTE_IN_SECONDS, strtotime( reset( $revisions )->post_modified_gmt . ' UTC' ) );
	}

	public function test_the_body_a_later_import_replaces_keeps_its_date_in_the_revision(): void {
		$this->install_final_post_storage();
		add_action( 'post_updated', 'wp_save_post_revision', 10, 1 );
		$this->query_pages = 1;
		$this->import_all();
		$page   = self::row_page_id( 1, 2 );
		$row_id = $this->row_id( $page );
		$before = wp_list_pluck( wp_get_post_revisions( $row_id ), 'ID' );

		$this->edited[ $page ] = '2026-12-02T12:00:00.000Z';
		$this->bodies[ $page ] = array(
			array(
				'id'           => 'p-new',
				'type'         => 'paragraph',
				'has_children' => false,
				'paragraph'    => array( 'rich_text' => array( array( 'plain_text' => 'New in Notion' ) ) ),
			),
		);
		$this->import_all();
		remove_action( 'post_updated', 'wp_save_post_revision', 10 );

		// Dated when that body was written, so the throttle doesn't take the
		// new body's revision for one made a moment ago.
		$kept = array_filter(
			wp_get_post_revisions( $row_id ),
			static fn( \WP_Post $revision ): bool => ! in_array( $revision->ID, $before, true ) && ! str_contains( $revision->post_content, 'New in Notion' )
		);
		$this->assertCount( 1, $kept );
		$this->assertSame( '2026-12-01 10:00:00', reset( $kept )->post_modified_gmt );
	}

	/**
	 * A document imported before captions and merged cells were kept gets
	 * them, unless someone changed it in Cortext.
	 *
	 * @dataProvider blocks_that_lost_something
	 *
	 * @param array  $block   Notion block.
	 * @param string $earlier Markup it had then.
	 * @param string $now     Markup it has now.
	 */
	public function test_what_an_earlier_import_lost_does_not_replace_changes_made_in_cortext( array $block, string $earlier, string $now ): void {
		$mine = $earlier . '<!-- wp:paragraph --><p>Mine</p><!-- /wp:paragraph -->';

		$this->assertStringEndsWith( $now, $this->body_after_importing_again( $block, $earlier, $earlier ) );
		$this->assertStringEndsWith( $mine, $this->body_after_importing_again( $block, $earlier, $mine ) );
	}

	public function blocks_that_lost_something(): array {
		$cell  = static fn( string $text ): array => array( array( 'plain_text' => $text ) );
		$code  = '<!-- wp:code --><pre class="wp-block-code"><code>ls</code></pre><!-- /wp:code -->';
		$table = static fn( string $row ): string => '<!-- wp:table --><figure class="wp-block-table"><table class="has-fixed-layout"><tbody><tr>' . $row . '</tr></tbody></table></figure><!-- /wp:table -->';
		return array(
			'a code caption' => array(
				array(
					'type' => 'code',
					'code' => array(
						'rich_text' => $cell( 'ls' ),
						'caption'   => $cell( 'Lists files' ),
					),
				),
				$code,
				$code . '<!-- wp:paragraph --><p>Lists files</p><!-- /wp:paragraph -->',
			),
			'merged cells'   => array(
				array(
					'type'         => 'table',
					'has_children' => true,
					'table'        => array(
						'merged_cells' => array(
							array(
								'row_index'    => 0,
								'column_index' => 0,
								'row_span'     => 1,
								'column_span'  => 2,
							),
						),
					),
				),
				$table( '<td>A</td><td></td>' ),
				$table( '<td colspan="2">A</td>' ),
			),
		);
	}

	/**
	 * Imports a row's body as an earlier version of Cortext saved it, then
	 * again with nothing new in it.
	 *
	 * @param array  $block   Notion block.
	 * @param string $earlier Markup it had then.
	 * @param string $content Body the document has now.
	 * @return string Body after importing again.
	 */
	private function body_after_importing_again( array $block, string $earlier, string $content ): string {
		$this->install_final_post_storage();
		$this->query_pages     = 1;
		$page                  = self::row_page_id( 1, 1 );
		$this->bodies[ $page ] = array(
			$block + array(
				'id'           => 'b1',
				'has_children' => false,
			),
		);
		$this->bodies['b1']    = array(
			array(
				'id'           => 'r1',
				'type'         => 'table_row',
				'has_children' => false,
				'table_row'    => array( 'cells' => array( array( array( 'plain_text' => 'A' ) ), array() ) ),
			),
		);
		$this->import_all();
		$row_id = $this->row_id( $page );
		$header = (string) preg_replace( '#<!-- wp:(code|table) .*#s', '', get_post_field( 'post_content', $row_id ) );
		wp_update_post(
			wp_slash(
				array(
					'ID'           => $row_id,
					'post_content' => $header . $content,
				)
			)
		);
		update_post_meta( $row_id, Importer::META_ROW_CONTENT_HASH, md5( $earlier ) );

		// Only a property changed in Notion.
		$this->edited[ $page ] = '2026-12-02T12:00:00.000Z';
		$this->import_all();
		unset( $this->edited[ $page ] );
		return (string) get_post_field( 'post_content', $row_id );
	}

	public function test_bookmark_cards_do_not_replace_what_changed_in_cortext(): void {
		$block   = array(
			'type'     => 'bookmark',
			'bookmark' => array(
				'url'     => 'https://example.com',
				'caption' => array( array( 'plain_text' => 'Example' ) ),
			),
		);
		$earlier = '<!-- wp:paragraph --><p><a href="https://example.com">Example</a></p><!-- /wp:paragraph -->';
		$mine    = $earlier . '<!-- wp:paragraph --><p>Mine</p><!-- /wp:paragraph -->';

		$this->assertStringEndsWith( $mine, $this->bookmark_body_after_importing_again( $block, $earlier, $mine ) );
	}

	/**
	 * Imports a row's body as an earlier version of Cortext saved it, then
	 * again with nothing new in it.
	 *
	 * @param array  $block   Notion block.
	 * @param string $earlier Markup it had then.
	 * @param string $content Body the document has now.
	 * @return string Body after importing again.
	 */
	private function bookmark_body_after_importing_again( array $block, string $earlier, string $content ): string {
		$this->install_final_post_storage();
		$this->query_pages     = 1;
		$page                  = self::row_page_id( 1, 1 );
		$this->bodies[ $page ] = array(
			$block + array(
				'id'           => 'b1',
				'has_children' => false,
			),
		);
		$this->import_all();
		$row_id = $this->row_id( $page );
		$header = str_replace( '<!-- wp:cortext/bookmark {"url":"https://example.com"} /--><!-- wp:paragraph --><p>Example</p><!-- /wp:paragraph -->', '', get_post_field( 'post_content', $row_id ) );
		wp_update_post(
			wp_slash(
				array(
					'ID'           => $row_id,
					'post_content' => $header . $content,
				)
			)
		);
		update_post_meta( $row_id, Importer::META_ROW_CONTENT_HASH, md5( $earlier ) );

		// Only a property changed in Notion.
		$this->edited[ $page ] = '2026-12-02T12:00:00.000Z';
		$this->import_all();
		return (string) get_post_field( 'post_content', $row_id );
	}

	public function test_a_page_inside_a_row_comes_in_under_it(): void {
		$this->query_pages = 1;
		$this->bodies      = array(
			self::row_page_id( 1, 1 ) => array(
				array(
					'id'           => self::CHILD_PAGE_ID,
					'type'         => 'child_page',
					'has_children' => true,
					'child_page'   => array( 'title' => 'Sub page' ),
				),
			),
			self::CHILD_PAGE_ID       => array(
				array(
					'id'           => 'p-inside',
					'type'         => 'paragraph',
					'has_children' => false,
					'paragraph'    => array( 'rich_text' => array( array( 'plain_text' => 'Inside' ) ) ),
				),
			),
		);

		$done = $this->import_all();

		$row  = $this->row_id( self::row_page_id( 1, 1 ) );
		$page = ( new Importer() )->find_page( self::CHILD_PAGE_ID );
		$this->assertSame( $row, (int) get_post_field( 'post_parent', $page ) );
		$this->assertStringContainsString( '<p>Inside</p>', wp_unslash( (string) get_post_field( 'post_content', $page ) ) );
		$this->assertStringContainsString( 'data-crtxt-mention="' . $page . '"', $this->row_content( self::row_page_id( 1, 1 ) ) );
		$this->assertArrayNotHasKey( Report::UNSUPPORTED_BLOCK, (array) $done['skipped'] );
	}

	public function test_a_row_without_a_notion_creation_time_is_created_now(): void {
		$this->install_final_post_storage();
		$this->query_pages                          = 1;
		$this->created[ self::row_page_id( 1, 1 ) ] = '';
		$this->import_all();

		$this->assertGreaterThan( time() - MINUTE_IN_SECONDS, strtotime( get_post_field( 'post_date_gmt', $this->row_id( self::row_page_id( 1, 1 ) ) ) . ' UTC' ) );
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

		$this->assertSame( 3, $ticked['processed'] );
		$this->assertFalse( get_option( "cortext_notion_import_{$started['job_id']}_lock" ), 'The lock is released after the tick.' );
	}

	public function test_finish_drops_the_content_state(): void {
		$this->query_pages = 1;
		$started           = $this->start_import();
		$this->tick( $started['job_id'] );
		$this->tick( $started['job_id'] );
		$this->assertNotFalse( get_option( "cortext_notion_import_{$started['job_id']}_content" ) );

		$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$started['job_id']}/finish" );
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
		$this->assertSame( 3, $reports[0]['processed'] );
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
			self::callout( 'native', self::native_icon( 'pizza' ) ),
			self::callout( 'same native in gray', self::native_icon( 'pizza', 'gray' ) ),
			self::callout( 'same native in light gray', self::native_icon( 'pizza', 'lightgray' ) ),
			self::callout( 'same native in a color Cortext lacks', self::native_icon( 'pizza', 'teal' ) ),
			self::callout( 'missing native', self::native_icon( 'nope' ) ),
			self::callout( 'expired', self::hosted_file( 'gone.png' ) ),
		);
		$this->expired_files      = array( 'gone.png' );
		$this->missing_icons      = array( 'nope_gray' );

		$done    = $this->import_with_media();
		$content = $this->row_content( self::row_page_id( 1, 1 ) );
		$blocks  = array_values(
			array_filter(
				parse_blocks( $content ),
				static fn( array $block ): bool => 'cortext/callout' === $block['blockName']
			)
		);

		$this->assertSame( array( Report::FILE_NOT_COPIED => array( 'icon' => 2 ) ), self::losses( $done ), 'The Notion icon that failed and the expired one are counted as icons, not as files.' );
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
				self::stored_native_icon( 'blue' ),
				self::stored_native_icon( null ),
				self::stored_native_icon( 'gray' ),
				self::stored_native_icon( null ),
				null,
				null,
			),
			array_map( static fn( array $block ) => $block['attrs']['icon'], $blocks )
		);
		$this->assertSame(
			array( 'https://www.notion.so/icons/pizza_gray.svg', 'https://www.notion.so/icons/nope_gray.svg' ),
			$this->icon_downloads,
			'Each Notion icon is downloaded once, whatever its color. Notion\'s gray is the text color, so it\'s stored without one, its light gray is the palette\'s gray, and a color Cortext lacks leaves the text color.'
		);
		$this->assertSame( 'blue-tint', $blocks[0]['attrs']['backgroundColor'] );
	}

	public function test_notion_icons_on_rows_come_across_as_their_drawing(): void {
		$this->native_icon = self::native_icon( 'pizza', 'red' );
		$this->query_pages = 1;

		$done = $this->import_all();

		$this->assertArrayNotHasKey( Report::FILE_NOT_COPIED, self::losses( $done ) );
		foreach ( array( self::row_page_id( 1, 1 ), self::row_page_id( 1, 2 ) ) as $page ) {
			$this->assertSame(
				self::stored_native_icon( 'red' ),
				json_decode( (string) get_post_meta( $this->row_id( $page ), DocumentIdentity::META_KEY, true ), true )
			);
			$this->assertTrue( has_block( 'cortext/document-icon', $this->row_content( $page ) ) );
		}
		$this->assertSame( array( 'https://www.notion.so/icons/pizza_gray.svg' ), $this->icon_downloads, 'Rows sharing an icon download it once.' );

		// Not edited in Notion since: a new icon there doesn't come across.
		$this->native_icon = self::native_icon( 'rocket', 'red' );
		$this->import_all();
		$this->assertSame( array( 'https://www.notion.so/icons/pizza_gray.svg' ), $this->icon_downloads );

		// Edited since: it does.
		$this->edited[ self::row_page_id( 1, 1 ) ] = '2026-12-01T11:00:00.000Z';
		$this->import_all();
		$this->assertSame( array( 'https://www.notion.so/icons/pizza_gray.svg', 'https://www.notion.so/icons/rocket_gray.svg' ), $this->icon_downloads );
	}

	public function test_a_notion_icon_that_wont_download_is_counted(): void {
		$this->native_icon   = self::native_icon( 'pizza', 'red' );
		$this->missing_icons = array( 'pizza_gray' );
		$this->query_pages   = 1;

		$done = $this->import_all();

		$this->assertSame( array( 'icon' => 2 ), self::losses( $done )[ Report::FILE_NOT_COPIED ] );
		$row_id = $this->row_id( self::row_page_id( 1, 1 ) );
		$this->assertFalse( metadata_exists( 'post', $row_id, DocumentIdentity::META_KEY ) );
		$this->assertFalse( has_block( 'cortext/document-icon', $this->row_content( self::row_page_id( 1, 1 ) ) ) );
	}

	public function test_the_collections_icon_and_cover_are_copied_on_the_first_tick(): void {
		$this->with_media = true;
		$started          = $this->start_import();

		$first = $this->tick( $started['job_id'] );

		$this->assertSame( 'views', $first['phase'], 'The database\'s views come next.' );
		$this->assertSame( 1, $first['processed'], 'The collection counts from the start.' );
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
		// Someone who can use Cortext but can't upload files.
		$user_id = $this->create_user( 'author' );
		add_filter(
			'user_has_cap',
			static function ( array $allcaps ): array {
				unset( $allcaps['upload_files'] );
				return $allcaps;
			}
		);
		( new Connection( $user_id ) )->save( 'secret', 'Workspace' );
		wp_set_current_user( $user_id );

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

		// Edited in Notion, so its content, icon and cover come in again.
		$this->edited[ self::row_page_id( 1, 1 ) ] = '2026-12-01T11:00:00.000Z';
		$this->next_page                           = 0;
		$this->import_with_media();

		$this->assertSame( $attachments, $this->attachment_ids() );
		$this->assertCount( $downloads, $this->file_downloads );
		$copies = array_values(
			array_filter(
				$this->imported_row_ids(),
				static fn( int $row_id ): bool => get_post_meta( $row_id, Importer::META_ROW_PAGE_ID, true ) === self::row_page_id( 1, 1 )
			)
		);
		$this->assertCount( 1, $copies, 'The row is updated, not copied.' );
		$this->assertStringContainsString( 'uploads/photo.png', $this->row_content( self::row_page_id( 1, 1 ) ) );
	}

	public function test_a_files_property_brings_its_files_into_the_media_library(): void {
		$this->with_files( self::row_page_id( 1, 1 ), array( self::hosted_file( 'contract.pdf' ), self::external_file( 'https://images.test/diagram.png' ) ) );

		$done = $this->import_files();

		$this->assertSame( array(), self::files_not_copied( $done ) );
		$this->assertSame( array( 'Signed off' ), $this->job_report( $done['job_id'] )[ Report::UNSUPPORTED_PROPERTY ]['documents'][ $done['collections'][0]['document_id'] ]['labels'], 'Only the property Cortext has no match for is left out.' );
		$row = $this->row_id( self::row_page_id( 1, 1 ) );
		$this->assertSame( 'files', get_post_meta( $this->files_field( $done ), 'type', true ) );
		$this->assertSame(
			array( $this->attachment_named( 'contract' ), $this->attachment_named( 'diagram' ) ),
			$this->stored_files( $done, $row ),
			'Both files are in the property, in Notion\'s order.'
		);
		$this->assertSame( $row, (int) get_post_field( 'post_parent', $this->attachment_named( 'contract' ) ) );
		$this->assertContains( self::notion_file_url( 'contract.pdf', 'fresh' ), $this->file_downloads, 'The file comes from the address Notion gives in the content phase.' );
		$this->assertNotContains( self::notion_file_url( 'contract.pdf' ), $this->file_downloads );
		$this->assertSame( array(), $this->stored_files( $done, $this->row_id( self::row_page_id( 1, 2 ) ) ) );
	}

	public function test_a_file_another_host_turns_down_isnt_taken_for_an_expired_link(): void {
		$this->expired_files = array( 'diagram.png' );
		$this->with_files( self::row_page_id( 1, 1 ), array( self::external_file( 'https://images.test/diagram.png' ) ) );

		$done = $this->import_files();

		$this->assertSame(
			array(
				array(
					'cause'  => Report::CAUSE_FILE_FAILED,
					'label'  => 'Files',
					'detail' => 'The file could not be downloaded.',
				),
			),
			$this->job_report( $done['job_id'] )[ Report::FILE_NOT_COPIED ]['documents'][ $this->row_id( self::row_page_id( 1, 1 ) ) ]['causes'],
			'Importing again wouldn\'t give it a fresh link.'
		);
	}

	public function test_a_file_larger_than_the_site_accepts_says_the_limit(): void {
		$this->with_files( self::row_page_id( 1, 1 ), array( self::hosted_file( 'contract.pdf' ) ) );
		$limit = static fn(): int => 16;
		add_filter( 'upload_size_limit', $limit );

		$done = $this->import_files();
		remove_filter( 'upload_size_limit', $limit );

		$this->assertSame(
			array(
				array(
					'cause'  => Report::CAUSE_FILE_TOO_LARGE,
					'label'  => 'Files',
					'detail' => size_format( 16 ),
				),
			),
			$this->job_report( $done['job_id'] )[ Report::FILE_NOT_COPIED ]['documents'][ $this->row_id( self::row_page_id( 1, 1 ) ) ]['causes']
		);
	}

	public function test_a_file_of_a_files_property_that_cannot_be_copied_is_counted_with_the_property(): void {
		$this->expired_files = array( 'contract.pdf' );
		$this->with_files( self::row_page_id( 1, 1 ), array( self::hosted_file( 'contract.pdf' ), self::external_file( 'https://images.test/diagram.png' ) ) );

		$done = $this->import_files();

		$row = $this->row_id( self::row_page_id( 1, 1 ) );
		$this->assertSame( array( 'files' => 1 ), self::files_not_copied( $done ) );
		$this->assertSame(
			array(
				'kinds'  => array( 'files' => 1 ),
				'labels' => array( 'Files' ),
				'causes' => array(
					array(
						'cause' => Report::CAUSE_FILE_EXPIRED,
						'label' => 'Files',
					),
				),
			),
			$this->job_report( $done['job_id'] )[ Report::FILE_NOT_COPIED ]['documents'][ $row ],
			'Notion\'s link to the file ran out.'
		);
		$this->assertSame(
			array( 'files' => 1 ),
			( (array) $done['collections'][0]['skipped'] )[ Report::FILE_NOT_COPIED ]['kinds'],
			'It counts for the collection too.'
		);
		$this->assertSame( array( $this->attachment_named( 'diagram' ) ), $this->stored_files( $done, $row ), 'The file that did copy is kept.' );
	}

	public function test_files_are_not_copied_into_a_files_property_for_someone_who_cannot_upload_them(): void {
		// Someone who can use Cortext but can't upload files.
		$user_id = $this->create_user( 'author' );
		add_filter(
			'user_has_cap',
			static function ( array $allcaps ): array {
				unset( $allcaps['upload_files'] );
				return $allcaps;
			}
		);
		( new Connection( $user_id ) )->save( 'secret', 'Workspace' );
		wp_set_current_user( $user_id );
		$this->with_files( self::row_page_id( 1, 1 ), array( self::hosted_file( 'contract.pdf' ), self::external_file( 'https://images.test/diagram.png' ) ) );

		$done = $this->import_files();

		$this->assertSame( array( 'files' => 2 ), self::files_not_copied( $done ) );
		$this->assertSame(
			array( 'Files' ),
			$this->job_report( $done['job_id'] )[ Report::FILE_NOT_COPIED ]['documents'][ $this->row_id( self::row_page_id( 1, 1 ) ) ]['labels'],
			'The property is named once.'
		);
		$this->assertSame( array(), $this->attachment_ids() );
		$this->assertSame( array(), $this->file_downloads );
	}

	public function test_a_rows_files_properties_come_from_one_request_for_its_page(): void {
		$page_id = self::row_page_id( 1, 1 );
		$this->with_files( $page_id, array( self::hosted_file( 'contract.pdf' ) ) );
		$this->with_files( $page_id, array( self::hosted_file( 'sketch.png' ) ), 'Drafts', 'dr' );

		$done = $this->import_files();

		$row = $this->row_id( $page_id );
		$this->assertSame( array( $this->attachment_named( 'contract' ) ), $this->stored_files( $done, $row ) );
		$this->assertSame(
			array( $this->attachment_named( 'sketch' ) ),
			array_map( 'intval', get_post_meta( $row, 'field-' . $this->field_named( $done['collections'][0]['document_id'], 'Drafts' ), false ) )
		);
		$this->assertCount( 1, preg_grep( '#/pages/' . preg_quote( $page_id, '#' ) . '$#', $this->requests ) );
	}

	public function test_a_row_whose_page_notion_no_longer_answers_for_keeps_its_files(): void {
		$page_id = self::row_page_id( 1, 1 );
		$this->with_files( $page_id, array( self::hosted_file( 'contract.pdf' ) ) );
		$first     = $this->import_files();
		$stored    = $this->stored_files( $first, $this->row_id( $page_id ) );
		$downloads = $this->file_downloads;

		$this->with_files( $page_id, array( self::hosted_file( 'contract.pdf', 'second' ), self::hosted_file( 'sketch.png', 'second' ) ) );
		$this->not_found = $page_id;
		$again           = $this->import_files();

		$this->assertSame( $stored, $this->stored_files( $again, $this->row_id( $page_id ) ) );
		$this->assertSame( $downloads, $this->file_downloads );
		$this->assertSame( array(), self::files_not_copied( $again ) );
	}

	public function test_files_property_copies_pick_up_after_notion_asks_to_slow_down(): void {
		$this->with_files( self::row_page_id( 1, 1 ), array( self::hosted_file( 'contract.pdf' ), self::external_file( 'https://images.test/diagram.png' ) ) );
		$this->query_pages = 1;
		$started           = $this->start_import();
		$this->assertSame( 'content', $this->tick( $started['job_id'] )['phase'] );

		$this->rate_limit_next_page = true;
		$request                    = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$started['job_id']}/tick" );
		$request->set_param( 'job_id', $started['job_id'] );
		$this->assertSame( 429, rest_do_request( $request )->get_status() );
		$this->assertSame( array(), $this->file_downloads );

		$done = $this->run_to_the_end( $started['job_id'] ) + array( 'job_id' => $started['job_id'] );

		$this->assertCount( 2, $this->file_downloads, 'Every file is downloaded once.' );
		$this->assertSame(
			array( $this->attachment_named( 'contract' ), $this->attachment_named( 'diagram' ) ),
			$this->stored_files( $done, $this->row_id( self::row_page_id( 1, 1 ) ) )
		);
	}

	public function test_importing_a_files_property_again_reuses_the_copies(): void {
		$page_id = self::row_page_id( 1, 1 );
		$this->with_files( $page_id, array( self::hosted_file( 'contract.pdf' ), self::external_file( 'https://images.test/diagram.png' ) ) );
		$first       = $this->import_files();
		$attachments = $this->attachment_ids();
		$downloads   = $this->file_downloads;

		// Notion signs its files anew on every request.
		$this->with_files( $page_id, array( self::hosted_file( 'contract.pdf', 'second' ), self::external_file( 'https://images.test/diagram.png' ) ) );
		$this->edited[ $page_id ] = '2026-12-01T11:00:00.000Z';
		$this->requests           = array();
		$again                    = $this->import_files();

		$this->assertSame( $attachments, $this->attachment_ids() );
		$this->assertSame( $downloads, $this->file_downloads );
		$this->assertSame( $this->stored_files( $first, $this->row_id( $page_id ) ), $this->stored_files( $again, $this->row_id( $page_id ) ) );
		$this->assertSame( 0, $again['updated'] );
	}

	public function test_a_files_property_follows_notion_when_imported_again(): void {
		$page_id = self::row_page_id( 1, 1 );
		$this->with_files( $page_id, array( self::hosted_file( 'contract.pdf' ), self::external_file( 'https://images.test/diagram.png' ) ) );
		$this->import_files();
		$contract  = $this->attachment_named( 'contract' );
		$downloads = count( $this->file_downloads );

		// Notion doesn't report the row as edited, so its body stays as it
		// is.
		$this->with_files( $page_id, array( self::hosted_file( 'sketch.png', 'second' ), self::hosted_file( 'contract.pdf', 'second' ) ) );
		$this->requests = array();
		$added          = $this->import_files();

		$this->assertSame( array( $this->attachment_named( 'sketch' ), $contract ), $this->stored_files( $added, $this->row_id( $page_id ) ) );
		$this->assertSame( array( self::notion_file_url( 'sketch.png', 'fresh' ) ), array_slice( $this->file_downloads, $downloads ), 'Only the new file is downloaded.' );
		$this->assertSame( 1, $added['updated'] );
		$this->assertSame( array(), preg_grep( '#/blocks/' . preg_quote( $page_id, '#' ) . '/children#', $this->requests ), 'The body isn\'t imported again.' );

		$this->with_files( $page_id, array() );
		$this->requests = array();
		$emptied        = $this->import_files();

		$this->assertSame( array(), $this->stored_files( $emptied, $this->row_id( $page_id ) ) );
		$this->assertSame( 1, $emptied['updated'] );
		$this->assertSame( array(), preg_grep( '#/pages/#', $this->requests ), 'Nothing has to be copied.' );
	}

	public function test_files_property_copies_carry_on_where_the_last_tick_stopped(): void {
		// One request or download per tick.
		add_filter( 'cortext_notion_content_tick_seconds', '__return_zero' );
		$this->with_files( self::row_page_id( 1, 1 ), array( self::hosted_file( 'contract.pdf' ), self::external_file( 'https://images.test/diagram.png' ) ) );

		$done = $this->import_files();

		$this->assertSame( array(), self::files_not_copied( $done ) );
		$this->assertCount( 2, $this->file_downloads, 'Every file is downloaded once.' );
		$this->assertSame(
			array( $this->attachment_named( 'contract' ), $this->attachment_named( 'diagram' ) ),
			$this->stored_files( $done, $this->row_id( self::row_page_id( 1, 1 ) ) )
		);
	}

	public function test_a_files_property_download_that_took_its_tick_down_is_not_tried_again(): void {
		add_filter( 'cortext_notion_content_tick_seconds', '__return_zero' );
		$this->with_files( self::row_page_id( 1, 1 ), array( self::hosted_file( 'contract.pdf' ), self::external_file( 'https://images.test/diagram.png' ) ) );
		$this->query_pages = 1;
		$started           = $this->start_import();
		$option            = "cortext_notion_import_{$started['job_id']}_content";

		// Tick until the row's files are known, then leave the state as a
		// tick that died inside the first download would.
		for ( $i = 0; $i < 20; $i++ ) {
			$this->tick( $started['job_id'] );
			$state = json_decode( (string) get_option( $option ), true );
			if ( null !== ( $state['files'][0]['files'] ?? null ) ) {
				break;
			}
		}
		$state['files'][0]['trying'] = true;
		update_option( $option, (string) wp_json_encode( $state ), false );

		$done = $this->run_to_the_end( $started['job_id'] );

		$this->assertSame( array( 'files' => 1 ), self::files_not_copied( $done ) );
		$this->assertSame( array( 'https://images.test/diagram.png' ), $this->file_downloads );
		$this->assertSame( array( $this->attachment_named( 'diagram' ) ), $this->stored_files( $done, $this->row_id( self::row_page_id( 1, 1 ) ) ) );
	}

	public function test_importing_again_updates_the_collection_instead_of_copying_it(): void {
		$first = $this->import_all();
		$this->assertFalse( $first['updating'] );
		$this->assertSame( 5, $first['created'], 'The collection and its four rows.' );

		$this->titles[ self::row_page_id( 2, 1 ) ] = 'Renamed in Notion';
		$second                                    = $this->import_all();

		$this->assertTrue( $second['updating'] );
		$this->assertSame( $first['document_id'], $second['document_id'] );
		$this->assertSame( 5, $second['processed'] );
		$this->assertSame( 0, $second['created'] );
		$this->assertSame( 1, $second['updated'] );
		$this->assertSame( 0, $second['trashed'] );
		$this->assertCount( 4, $this->imported_row_ids() );
		$this->assertSame( 'Renamed in Notion', get_post_field( 'post_title', $this->row_id( self::row_page_id( 2, 1 ) ) ) );
		$recent = ReportStore::all()[0];
		$this->assertTrue( $recent['updating'], 'Recent imports tells an update from a first import.' );
		$this->assertSame( array( 0, 1, 0 ), array( $recent['created'], $recent['updated'], $recent['trashed'] ) );
		$this->assertCount(
			1,
			get_posts(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => 'any',
					'meta_key'    => Importer::META_COLLECTION_DS_ID, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
					'meta_value'  => self::DATA_SOURCE_ID, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
					'fields'      => 'ids',
				)
			),
			'One collection per data source.'
		);
	}

	public function test_importing_again_puts_new_status_options_in_their_group(): void {
		$this->query_pages = 1;
		$status            = array(
			'options' => array(
				array(
					'id'    => 'o-new',
					'name'  => 'Not started',
					'color' => 'default',
				),
				array(
					'id'    => 'o-done',
					'name'  => 'Done',
					'color' => 'green',
				),
			),
			'groups'  => array(
				array(
					'id'         => 'g-todo',
					'name'       => 'To-do',
					'option_ids' => array( 'o-new' ),
				),
				array(
					'id'         => 'g-doing',
					'name'       => 'In progress',
					'option_ids' => array(),
				),
				array(
					'id'         => 'g-done',
					'name'       => 'Complete',
					'option_ids' => array( 'o-done' ),
				),
			),
		);
		$this->schema      = array(
			'Phase' => array(
				'id'     => 'phs',
				'type'   => 'status',
				'status' => $status,
			),
		);
		$first             = $this->import_all();
		$phase             = $this->field_for( $first['document_id'], 'phs' );

		$status['options'][]                 = array(
			'id'    => 'o-cancelled',
			'name'  => 'Cancelled',
			'color' => 'red',
		);
		$status['groups'][2]['option_ids'][] = 'o-cancelled';
		$this->schema['Phase']['status']     = $status;
		$this->import_all();

		$options = json_decode( (string) get_post_meta( $phase, 'options', true ), true );
		$this->assertSame(
			array(
				'Not started' => 'todo',
				'Done'        => 'done',
				'Cancelled'   => 'done',
			),
			array_column( $options, 'group', 'value' )
		);
		$this->assertSame( array( 'Not started', 'Done', 'Cancelled' ), array_column( $options, 'value' ) );
	}

	public function test_notion_people_come_in_as_members_by_email_and_as_guests_otherwise(): void {
		$ana               = $this->create_member( 'ana@example.org' );
		$this->query_pages = 1;
		$this->schema      = array(
			'Team' => array(
				'id'     => 'tm',
				'type'   => 'people',
				'people' => array(),
			),
		);
		$row               = self::row_page_id( 1, 1 );
		$this->values      = array(
			$row => array(
				'Team' => array(
					'id'     => 'tm',
					'type'   => 'people',
					'people' => array(
						self::notion_person( 'u-ana', 'Ana in Notion', 'ana@example.org' ),
						self::notion_person( 'u-rosa', 'Rosa Ortega', 'rosa@example.org' ),
						array(
							'object' => 'user',
							'id'     => 'u-bot',
							'type'   => 'bot',
							'name'   => 'Helper',
							'bot'    => array(),
						),
						array(
							'object' => 'group',
							'id'     => 'g-design',
							'name'   => 'Design',
						),
					),
				),
			),
		);

		$first  = $this->import_all();
		$field  = $this->field_for( $first['document_id'], 'tm' );
		$row_id = $this->row_id( $row );

		$this->assertSame( 'person', get_post_meta( $field, 'type', true ) );
		$this->assertSame( array( $ana ), array_map( 'intval', get_post_meta( $row_id, "field-{$field}", false ) ) );
		$this->assertSame(
			array(
				array(
					'name'  => 'Rosa Ortega',
					'email' => 'rosa@example.org',
				),
				array( 'name' => 'Helper' ),
				array( 'name' => 'Design' ),
			),
			PersonGuests::read( $row_id, $field )
		);
		$this->assertNotContains( 'people_by_name', array_column( (array) $first['notes'], 'reason' ), 'Everyone came with an email.' );

		// Rosa gets an account, so importing again makes her that member.
		$rosa = $this->create_member( 'rosa@example.org' );
		$this->import_all();

		$this->assertSame( array( $ana, $rosa ), array_map( 'intval', get_post_meta( $row_id, "field-{$field}", false ) ) );
		$this->assertSame( array( 'Helper', 'Design' ), array_column( PersonGuests::read( $row_id, $field ), 'name' ) );
	}

	public function test_user_mentions_become_person_mentions_once_notion_shares_the_email(): void {
		$ana                = $this->create_member( 'ana@example.org' );
		$this->notion_users = array( 'u-ana' => 'ana@example.org' );
		$this->query_pages  = 1;
		$row                = self::row_page_id( 1, 1 );
		$mention            = static fn( string $id, string $text ): array => array(
			'type'       => 'mention',
			'plain_text' => $text,
			'mention'    => array(
				'type' => 'user',
				'user' => array(
					'object' => 'user',
					'id'     => $id,
				),
			),
		);

		$this->bodies[ $row ] = array(
			array(
				'id'           => 'p-mentions',
				'type'         => 'paragraph',
				'has_children' => false,
				'paragraph'    => array(
					'rich_text' => array(
						$mention( 'u-ana', '@Ana' ),
						array( 'plain_text' => ', ' ),
						$mention( 'u-ana', '@Ana' ),
						array( 'plain_text' => ' and ' ),
						$mention( 'u-gone', '@Gone' ),
						array( 'plain_text' => ', ' ),
						$mention( 'u-gone', '@Gone' ),
					),
				),
			),
		);

		$this->import_all();

		$content = wp_unslash( (string) get_post_field( 'post_content', $this->row_id( $row ) ) );
		$span    = '<span class="cortext-person-mention" data-crtxt-user="' . $ana . '">';
		$this->assertSame( 2, substr_count( $content, $span ) );
		$this->assertStringContainsString( ' and @Gone, @Gone', $content, 'Someone Notion shares no email for stays as text.' );
		$this->assertCount( 1, preg_grep( '#/v1/users/u-ana$#', $this->requests ), 'Notion is asked once per person.' );
		$this->assertCount( 1, preg_grep( '#/v1/users/u-gone$#', $this->requests ), 'Someone Notion doesn\'t have is asked for once too.' );
	}

	public function test_notion_people_without_emails_come_in_by_name_and_a_note_says_so_once(): void {
		$this->create_member( 'ana@example.org' );
		// Two pages, so the rows phase runs twice and both runs see it.
		$this->query_pages = 2;
		$this->schema      = array(
			'Team' => array(
				'id'     => 'tm',
				'type'   => 'people',
				'people' => array(),
			),
		);
		foreach ( array( self::row_page_id( 1, 1 ), self::row_page_id( 2, 1 ) ) as $row ) {
			$this->values[ $row ] = array(
				'Team' => array(
					'id'     => 'tm',
					'type'   => 'people',
					'people' => array( self::notion_person( 'u-ana', 'Ana', '' ) ),
				),
			);
		}

		$started = $this->start_import();
		$this->tick_until_done( $started['job_id'] );
		$field  = $this->field_for( $started['document_id'], 'tm' );
		$row_id = $this->row_id( self::row_page_id( 1, 1 ) );

		$this->assertSame( array(), get_post_meta( $row_id, "field-{$field}", false ) );
		$this->assertSame( array( array( 'name' => 'Ana' ) ), PersonGuests::read( $row_id, $field ) );
		$notes = (array) ( get_option( "cortext_notion_import_{$started['job_id']}" )['notes'] ?? array() );
		$this->assertSame( array( 'people_by_name' ), array_values( array_filter( array_column( $notes, 'reason' ), static fn( string $reason ): bool => 'people_by_name' === $reason ) ), 'Two pages without emails, one note.' );
		$this->assertArrayNotHasKey( 'people_by_name', $this->job_report( $started['job_id'] ), 'Nothing was left out, so the report stays clean.' );
	}

	public function test_people_without_emails_match_the_one_member_with_that_name(): void {
		add_filter( 'users_pre_query', array( $this, 'answer_user_search' ), 10, 2 );
		$ana = $this->create_member( 'ana@example.org', 'Ana Lima' );
		// Two members share this name, so it can't tell them apart.
		$this->create_member( 'sam1@example.org', 'Sam Reyes' );
		$this->create_member( 'sam2@example.org', 'Sam Reyes' );
		$this->query_pages = 1;
		$this->schema      = array(
			'Team' => array(
				'id'     => 'tm',
				'type'   => 'people',
				'people' => array(),
			),
		);
		$row               = self::row_page_id( 1, 1 );
		$this->values      = array(
			$row => array(
				'Team' => array(
					'id'     => 'tm',
					'type'   => 'people',
					'people' => array(
						self::notion_person( 'u-ana', 'ana lima', '' ),
						self::notion_person( 'u-sam', 'Sam Reyes', '' ),
						self::notion_person( 'u-rosa', 'Rosa Ortega', '' ),
					),
				),
			),
		);

		$first  = $this->import_all();
		$field  = $this->field_for( $first['document_id'], 'tm' );
		$row_id = $this->row_id( $row );

		$this->assertSame( array( $ana ), array_map( 'intval', get_post_meta( $row_id, "field-{$field}", false ) ) );
		$this->assertSame( array( 'Sam Reyes', 'Rosa Ortega' ), array_column( PersonGuests::read( $row_id, $field ), 'name' ) );
	}

	public function test_a_guest_typed_in_keeps_their_name_even_when_a_member_has_it(): void {
		add_filter( 'users_pre_query', array( $this, 'answer_user_search' ), 10, 2 );
		$this->create_member( 'ana@example.org', 'Ana Lima' );

		$matched = PersonGuests::match_users( array( array( 'name' => 'Ana Lima' ) ), 0 );

		$this->assertSame( array(), $matched['users'] );
		$this->assertSame( array( array( 'name' => 'Ana Lima' ) ), $matched['guests'] );
	}

	public function test_created_and_edited_by_come_in_as_single_person_properties(): void {
		$ana               = $this->create_member( 'ana@example.org' );
		$this->query_pages = 1;
		$this->schema      = array(
			'Author' => array(
				'id'         => 'cb',
				'type'       => 'created_by',
				'created_by' => array(),
			),
			'Editor' => array(
				'id'             => 'eb',
				'type'           => 'last_edited_by',
				'last_edited_by' => array(),
			),
		);
		$row               = self::row_page_id( 1, 1 );
		$this->values      = array(
			$row => array(
				'Author' => array(
					'id'         => 'cb',
					'type'       => 'created_by',
					'created_by' => self::notion_person( 'u-ana', 'Ana', 'ana@example.org' ),
				),
				'Editor' => array(
					'id'             => 'eb',
					'type'           => 'last_edited_by',
					'last_edited_by' => self::notion_person( 'u-rosa', 'Rosa Ortega', 'rosa@example.org' ),
				),
			),
		);

		$first  = $this->import_all();
		$author = $this->field_for( $first['document_id'], 'cb' );
		$editor = $this->field_for( $first['document_id'], 'eb' );
		$row_id = $this->row_id( $row );

		foreach ( array( $author, $editor ) as $field ) {
			$this->assertSame( 'person', get_post_meta( $field, 'type', true ) );
			$this->assertTrue( Field::person_is_single( $field ) );
		}
		$this->assertSame( array( $ana ), array_map( 'intval', get_post_meta( $row_id, "field-{$author}", false ) ) );
		$this->assertSame(
			array(
				array(
					'name'  => 'Rosa Ortega',
					'email' => 'rosa@example.org',
				),
			),
			PersonGuests::read( $row_id, $editor )
		);
	}

	public function test_a_user_mention_with_only_a_name_matches_the_member_with_it(): void {
		add_filter( 'users_pre_query', array( $this, 'answer_user_search' ), 10, 2 );
		$ana                  = $this->create_member( 'ana@example.org', 'Ana Lima' );
		$this->query_pages    = 1;
		$row                  = self::row_page_id( 1, 1 );
		$this->bodies[ $row ] = array(
			array(
				'id'           => 'p-mention',
				'type'         => 'paragraph',
				'has_children' => false,
				'paragraph'    => array(
					'rich_text' => array(
						array(
							'type'       => 'mention',
							'plain_text' => '@Ana Lima',
							'mention'    => array(
								'type' => 'user',
								'user' => array(
									'object' => 'user',
									'name'   => 'Ana Lima',
								),
							),
						),
					),
				),
			),
		);

		$this->import_all();

		$content = wp_unslash( (string) get_post_field( 'post_content', $this->row_id( $row ) ) );
		$this->assertStringContainsString( '<span class="cortext-person-mention" data-crtxt-user="' . $ana . '">Ana Lima</span>', $content );
	}

	public function test_notion_users_it_cannot_share_leave_a_note(): void {
		$this->query_pages = 1;
		$this->schema      = array(
			'Team' => array(
				'id'     => 'tm',
				'type'   => 'people',
				'people' => array(),
			),
		);
		$row               = self::row_page_id( 1, 1 );
		$this->values      = array(
			$row => array(
				'Team' => array(
					'id'     => 'tm',
					'type'   => 'people',
					'people' => array(
						array(
							'object' => 'user',
							'id'     => 'u-hidden',
						),
					),
				),
			),
		);

		$started = $this->start_import();
		$this->tick_until_done( $started['job_id'] );
		$field = $this->field_for( $started['document_id'], 'tm' );
		$notes = (array) ( get_option( "cortext_notion_import_{$started['job_id']}" )['notes'] ?? array() );

		$this->assertSame( array(), PersonGuests::read( $this->row_id( $row ), $field ), 'Nobody to show without a name.' );
		$this->assertContains( 'people_by_name', array_column( $notes, 'reason' ) );
	}

	public function test_a_people_property_imported_before_as_text_stays_text(): void {
		$this->query_pages = 1;
		$this->schema      = array(
			'Team' => array(
				'id'     => 'tm',
				'type'   => 'people',
				'people' => array(),
			),
		);
		$row               = self::row_page_id( 1, 1 );
		$this->values      = array(
			$row => array(
				'Team' => array(
					'id'     => 'tm',
					'type'   => 'people',
					'people' => array(
						self::notion_person( 'u-ada', 'Ada', '' ),
						self::notion_person( 'u-grace', 'Grace', '' ),
					),
				),
			),
		);

		$first = $this->import_all();
		$field = $this->field_for( $first['document_id'], 'tm' );
		// What an import before Person properties existed left behind.
		update_post_meta( $field, 'type', 'text' );
		delete_post_meta( $this->row_id( $row ), PersonGuests::key( $field ) );

		$this->import_all();

		$this->assertSame( 'text', get_post_meta( $field, 'type', true ) );
		$this->assertSame( 'Ada, Grace', get_post_meta( $this->row_id( $row ), "field-{$field}", true ) );
	}

	public function test_notion_values_follow_notion_and_what_cortext_added_stays(): void {
		$this->query_pages = 1;
		$this->schema      = array(
			'Points' => array(
				'id'     => 'pts',
				'type'   => 'number',
				'number' => array( 'format' => 'number' ),
			),
			'Stage'  => array(
				'id'     => 'stg',
				'type'   => 'select',
				'select' => array(
					'options' => array(
						array(
							'id'    => 'o-todo',
							'name'  => 'Todo',
							'color' => 'gray',
						),
						array(
							'id'    => 'o-doing',
							'name'  => 'Doing',
							'color' => 'yellow',
						),
					),
				),
			),
		);
		$row               = self::row_page_id( 1, 1 );
		$this->values      = array(
			$row => array(
				'Points' => array(
					'id'     => 'pts',
					'type'   => 'number',
					'number' => 3,
				),
				'Stage'  => array(
					'id'     => 'stg',
					'type'   => 'select',
					'select' => array( 'name' => 'Todo' ),
				),
			),
		);
		$first             = $this->import_all();
		$collection_id     = $first['document_id'];
		$points            = $this->field_for( $collection_id, 'pts' );
		$stage             = $this->field_for( $collection_id, 'stg' );
		$this->assertSame( '3', (string) get_post_meta( $this->row_id( $row ), "field-{$points}", true ) );

		// Added in Cortext: a property with a value, an option and a row.
		$mine = (int) Field::save(
			array(
				'title' => 'Mine',
				'type'  => 'text',
			)
		);
		( new \Cortext\Documents() )->save(
			array(
				'id'     => $collection_id,
				'fields' => array_merge( Document::collection_field_ids( $collection_id ), array( $mine ) ),
			)
		);
		update_post_meta( $this->row_id( $row ), "field-{$mine}", 'kept' );
		$options   = json_decode( (string) get_post_meta( $stage, 'options', true ), true );
		$options[] = array(
			'value' => 'Mine',
			'label' => 'Mine',
			'color' => 'blue',
		);
		Field::save(
			array(
				'id'      => $stage,
				'options' => $options,
			)
		);
		$own_row = (int) ( new \Cortext\Documents() )->save(
			array(
				'title'  => 'Written in Cortext',
				'status' => 'private',
				'trait'  => $collection_id,
			)
		);

		// Changed in Notion: a value emptied, options renamed, recolored
		// and added, and a new property. The renamed option comes in as a new
		// one, since rows store the option's text.
		$this->schema['Stage']['select']['options'] = array(
			array(
				'id'    => 'o-todo',
				'name'  => 'To do',
				'color' => 'red',
			),
			array(
				'id'    => 'o-doing',
				'name'  => 'Doing',
				'color' => 'orange',
			),
			array(
				'id'    => 'o-done',
				'name'  => 'Done',
				'color' => 'green',
			),
		);
		$this->schema['Owner']                      = array(
			'id'        => 'own',
			'type'      => 'rich_text',
			'rich_text' => array(),
		);
		$this->values[ $row ]['Points']['number']   = null;
		$this->values[ $row ]['Stage']['select']    = array( 'name' => 'To do' );
		$this->values[ $row ]['Owner']              = array(
			'id'        => 'own',
			'type'      => 'rich_text',
			'rich_text' => array( array( 'plain_text' => 'Ana' ) ),
		);
		$second                                     = $this->import_all();

		$this->assertSame( $collection_id, $second['document_id'] );
		$row_id = $this->row_id( $row );
		$this->assertFalse( metadata_exists( 'post', $row_id, "field-{$points}" ), 'A value emptied in Notion is cleared.' );
		$this->assertSame( 'To do', get_post_meta( $row_id, "field-{$stage}", true ) );
		$owner = $this->field_for( $collection_id, 'own' );
		$this->assertSame( 'Ana', get_post_meta( $row_id, "field-{$owner}", true ) );
		$this->assertSame( 'kept', get_post_meta( $row_id, "field-{$mine}", true ) );
		$this->assertSame( array( $points, $stage, $mine, $owner ), Document::collection_field_ids( $collection_id ), 'New properties come after the ones the collection has.' );
		$this->assertSame(
			array(
				array( 'Todo', 'gray' ),
				array( 'Doing', 'orange' ),
				array( 'Mine', 'blue' ),
				array( 'To do', 'red' ),
				array( 'Done', 'green' ),
			),
			array_map(
				static fn( array $option ): array => array( $option['label'], $option['color'] ),
				json_decode( (string) get_post_meta( $stage, 'options', true ), true )
			)
		);
		$this->assertSame( 'private', get_post_status( $own_row ) );
	}

	public function test_rows_deleted_in_notion_go_to_trash_and_rows_trashed_in_cortext_stay_there(): void {
		$this->install_final_post_storage();
		$this->import_all();
		$trashed_here = $this->row_id( self::row_page_id( 1, 1 ) );
		wp_trash_post( $trashed_here );

		$this->deleted                             = array( self::row_page_id( 2, 2 ) );
		$this->titles[ self::row_page_id( 1, 1 ) ] = 'Renamed in Notion';
		$second                                    = $this->import_all();

		$this->assertSame( 1, $second['trashed'] );
		$this->assertSame( 0, $second['created'] );
		$this->assertSame( 'trash', get_post_status( $this->row_id( self::row_page_id( 2, 2 ) ) ) );
		$this->assertNotSame( '2026-12-01 10:00:00', get_post_field( 'post_modified_gmt', $this->row_id( self::row_page_id( 2, 2 ) ) ), 'It goes to the top of Trash.' );
		$this->assertSame( 'trash', get_post_status( $trashed_here ) );
		$this->assertSame( 'Row 1.1', get_post_field( 'post_title', $trashed_here ) );
		$this->assertCount( 4, $this->imported_row_ids() );
	}

	public function test_a_run_that_did_not_see_every_row_trashes_none(): void {
		$first         = $this->import_all();
		$this->deleted = array( self::row_page_id( 1, 2 ) );

		// Stops after the first page of rows.
		$this->next_page = 0;
		$started         = $this->start_import();
		$this->tick( $started['job_id'] );

		// Reaches Notion's query limit.
		$this->next_page = 0;
		$started         = $this->start_import();
		$job             = get_option( "cortext_notion_import_{$started['job_id']}" );
		$job['queried']  = 9999;
		update_option( "cortext_notion_import_{$started['job_id']}", $job, false );
		$done = $this->tick_until_done( $started['job_id'] );

		$this->assertSame( 0, $done['trashed'] );
		$this->assertSame( $first['document_id'], $done['document_id'] );
		$this->assertSame( 'private', get_post_status( $this->row_id( self::row_page_id( 1, 2 ) ) ) );
	}

	public function test_a_body_is_replaced_only_when_it_changed_in_notion(): void {
		add_action( 'post_updated', 'wp_save_post_revision', 10, 1 );
		$this->query_pages = 1;
		$this->import_all();
		$page   = self::row_page_id( 1, 2 );
		$row_id = $this->row_id( $page );
		$mine   = $this->row_content( $page ) . '<!-- wp:paragraph --><p>Mine</p><!-- /wp:paragraph -->';
		wp_update_post(
			array(
				'ID'           => $row_id,
				'post_content' => wp_slash( $mine ),
			)
		);

		// Not edited in Notion: its content isn't even fetched.
		$this->requests = array();
		$this->import_all();
		$this->assertNotContains( "https://api.notion.com/v1/blocks/{$page}/children?page_size=100", $this->requests );
		$this->assertSame( $mine, $this->row_content( $page ) );

		// Edited in Notion, same body: the Cortext edit stays.
		$this->edited[ $page ] = '2026-12-01T11:00:00.000Z';
		$this->requests        = array();
		$this->import_all();
		$this->assertContains( "https://api.notion.com/v1/blocks/{$page}/children?page_size=100", $this->requests );
		$this->assertSame( $mine, $this->row_content( $page ) );

		// New body in Notion: Notion wins, and the Cortext edit is a revision.
		$this->edited[ $page ] = '2026-12-01T12:00:00.000Z';
		$this->bodies[ $page ] = array(
			array(
				'id'           => 'p-new',
				'type'         => 'paragraph',
				'has_children' => false,
				'paragraph'    => array( 'rich_text' => array( array( 'plain_text' => 'New in Notion' ) ) ),
			),
		);
		$this->import_all();
		$this->assertSame( '<!-- wp:paragraph --><p>New in Notion</p><!-- /wp:paragraph -->', $this->row_content( $page ) );
		$this->assertTrue(
			(bool) array_filter(
				wp_get_post_revisions( $row_id ),
				static fn( \WP_Post $revision ): bool => str_contains( $revision->post_content, '<p>Mine</p>' )
			)
		);
	}

	public function test_a_row_notion_cannot_reach_keeps_its_body(): void {
		$this->query_pages = 1;
		$this->import_all();
		$page = self::row_page_id( 1, 1 );
		$body = $this->row_content( $page );

		$this->edited[ $page ] = '2026-12-01T11:00:00.000Z';
		$this->not_found       = $page;
		$this->import_all();

		$this->assertSame( $body, $this->row_content( $page ) );
	}

	public function test_an_archived_collection_has_to_be_unarchived_to_import_again(): void {
		$first = $this->import_all();
		$this->hide( $first['document_id'], 'crtxt_archived' );

		$response = $this->start_response( array( self::DATA_SOURCE_ID ) );

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( '“Tasks” was imported before and is archived. Unarchive it to import it again.', $response->get_data()['message'] );
	}

	public function test_a_collection_in_trash_is_imported_anew(): void {
		$first = $this->import_all();
		$this->hide( $first['document_id'], 'trash' );

		$second = $this->import_all();

		$this->assertFalse( $second['updating'] );
		$this->assertNotSame( $first['document_id'], $second['document_id'] );
		$this->assertSame( 5, $second['created'], 'The collection and its four rows.' );
	}

	public function test_an_unchanged_row_is_not_counted_as_updated_when_saving_cleans_its_text(): void {
		$this->query_pages = 1;
		$this->schema      = array(
			'Notes' => array(
				'id'        => 'nts',
				'type'      => 'rich_text',
				'rich_text' => array(),
			),
		);
		$page              = self::row_page_id( 1, 1 );
		$this->titles      = array( $page => 'Row 1.1 ' );
		$this->values      = array(
			$page => array(
				'Notes' => array(
					'id'        => 'nts',
					'type'      => 'rich_text',
					'rich_text' => array( array( 'plain_text' => "Two\nlines " ) ),
				),
			),
		);

		// Rows come in on requests after the one that created the fields,
		// so the field values are registered by then.
		$this->next_page = 0;
		$started         = $this->start_import();
		( new Document() )->register_field_meta();
		$this->tick_until_done( $started['job_id'] );
		$notes = $this->field_for( $started['document_id'], 'nts' );
		$this->assertSame( 'Two lines', get_post_meta( $this->row_id( $page ), "field-{$notes}", true ) );

		$again = $this->import_all();

		$this->assertSame( 0, $again['updated'] );
	}

	public function test_meeting_notes_fetch_their_sections(): void {
		$this->query_pages = 1;
		$page              = self::row_page_id( 1, 1 );
		$paragraph         = static fn( string $id, string $text ): array => array(
			'id'           => $id,
			'type'         => 'paragraph',
			'has_children' => false,
			'paragraph'    => array( 'rich_text' => array( array( 'plain_text' => $text ) ) ),
		);
		$this->bodies      = array(
			$page           => array(
				array(
					'id'            => 'meeting',
					'type'          => 'meeting_notes',
					'has_children'  => true,
					'meeting_notes' => array(
						'title'    => array( array( 'plain_text' => 'Sync' ) ),
						'children' => array(
							'summary_block_id'    => 'summary-block',
							'notes_block_id'      => 'notes-block',
							'transcript_block_id' => 'hidden-block',
						),
					),
				),
			),
			'summary-block' => array( $paragraph( 'p-summary', 'Done' ) ),
			'notes-block'   => array( $paragraph( 'p-notes', 'Next' ) ),
		);
		$this->not_found   = 'hidden-block';

		$started = $this->start_import();
		$this->tick_until_done( $started['job_id'] );

		$this->assertSame(
			'<!-- wp:heading --><h2 class="wp-block-heading">Sync</h2><!-- /wp:heading -->'
			. '<!-- wp:details --><details class="wp-block-details"><summary>Summary</summary><!-- wp:paragraph --><p>Done</p><!-- /wp:paragraph --></details><!-- /wp:details -->'
			. '<!-- wp:details --><details class="wp-block-details"><summary>Notes</summary><!-- wp:paragraph --><p>Next</p><!-- /wp:paragraph --></details><!-- /wp:details -->',
			$this->row_content( $page )
		);
		$this->assertNotContains(
			'https://api.notion.com/v1/blocks/meeting/children?page_size=100',
			$this->requests,
			'The sections are fetched by their own ids.'
		);
		$this->assertSame(
			array( 'meeting_notes' => 1 ),
			$this->job_report( $started['job_id'] )[ Report::UNREADABLE ]['kinds']
		);
	}

	public function test_values_follow_a_type_changed_in_cortext(): void {
		$this->query_pages = 1;
		$this->schema      = array(
			'Stage' => array(
				'id'     => 'stg',
				'type'   => 'select',
				'select' => array( 'options' => array( array( 'name' => 'Todo' ) ) ),
			),
			'Tags'  => array(
				'id'           => 'tgs',
				'type'         => 'multi_select',
				'multi_select' => array( 'options' => array( array( 'name' => 'a' ), array( 'name' => 'b' ) ) ),
			),
		);
		$page              = self::row_page_id( 1, 1 );
		$this->values      = array(
			$page => array(
				'Stage' => array(
					'id'     => 'stg',
					'type'   => 'select',
					'select' => array( 'name' => 'Todo' ),
				),
				'Tags'  => array(
					'id'           => 'tgs',
					'type'         => 'multi_select',
					'multi_select' => array( array( 'name' => 'a' ), array( 'name' => 'b' ) ),
				),
			),
		);
		$first             = $this->import_all();
		$stage             = $this->field_for( $first['document_id'], 'stg' );
		$tags              = $this->field_for( $first['document_id'], 'tgs' );
		update_post_meta( $stage, 'type', 'multiselect' );
		update_post_meta( $tags, 'type', 'select' );

		$this->import_all();

		$row_id = $this->row_id( $page );
		$this->assertSame( array( 'Todo' ), get_post_meta( $row_id, "field-{$stage}", false ) );
		$this->assertSame( 'a', get_post_meta( $row_id, "field-{$tags}", true ) );
	}

	public function test_archived_rows_are_left_as_they_are(): void {
		$this->import_all();
		$row_id = $this->row_id( self::row_page_id( 1, 1 ) );
		$this->assertIsArray( $this->archive_cascade->archive( $row_id ) );

		$this->titles[ self::row_page_id( 1, 1 ) ] = 'Renamed in Notion';
		$again                                     = $this->import_all();

		$this->assertSame( 0, $again['updated'] );
		$this->assertSame( 'Row 1.1', get_post_field( 'post_title', $row_id ) );
		$this->assertSame( 'crtxt_archived', get_post_status( $row_id ) );
	}

	public function test_a_collection_someone_cant_open_isnt_listed_as_imported(): void {
		$this->import_all();
		$author_id = $this->create_user( 'author' );
		( new Connection( $author_id ) )->save( 'secret', 'Workspace' );
		wp_set_current_user( $author_id );

		$collections = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/notion/collections' ) )->get_data()['collections'];

		$this->assertArrayNotHasKey( 'document_id', $collections[0] );
	}

	public function test_importing_again_needs_rights_to_edit_the_collection(): void {
		$this->import_all();
		$author_id = $this->create_user( 'author' );
		( new Connection( $author_id ) )->save( 'secret', 'Workspace' );
		wp_set_current_user( $author_id );

		$response = $this->start_response( array( self::DATA_SOURCE_ID ) );

		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'cortext_notion_import_forbidden', $response->get_data()['code'] );
	}

	public function test_an_import_overtaken_by_a_newer_one_stops(): void {
		$this->import_all();
		$this->deleted = array( self::row_page_id( 2, 2 ) );

		$older = $this->start_import();
		$newer = $this->start_import();

		$stopped = $this->tick( $older['job_id'] );
		$this->assertSame( 'error', $stopped['status'] );
		$this->assertSame( 'A newer import of Tasks started, so this one stopped.', $stopped['message'] );
		$this->assertSame( 1, $stopped['processed'], 'It stamps no rows after the newer run started, so only the collection counts.' );

		$this->next_page = 0;
		$newer_done      = $this->tick_until_done( $newer['job_id'] );
		$this->assertSame( 1, $newer_done['trashed'] );
		$this->assertSame( 'private', get_post_status( $this->row_id( self::row_page_id( 1, 1 ) ) ) );
	}

	public function test_backslashes_come_across_and_do_not_count_as_changes(): void {
		$this->query_pages = 1;
		$this->schema      = array(
			'Path' => array(
				'id'        => 'pth',
				'type'      => 'rich_text',
				'rich_text' => array(),
			),
		);
		$page              = self::row_page_id( 1, 1 );
		$value             = static fn( string $text ): array => array(
			'Path' => array(
				'id'        => 'pth',
				'type'      => 'rich_text',
				'rich_text' => array( array( 'plain_text' => $text ) ),
			),
		);
		$this->values      = array( $page => $value( 'C:/temp' ) );
		$first             = $this->import_all();
		$path              = $this->field_for( $first['document_id'], 'pth' );

		// Only updates: WorDBless unslashes new posts' meta and titles one
		// time too many, which WordPress doesn't.
		$this->values[ $page ] = $value( 'C:\\temp' );
		$changed               = $this->import_all();
		$again                 = $this->import_all();

		$this->assertSame( 1, $changed['updated'] );
		$this->assertSame( 'C:\\temp', get_post_meta( $this->row_id( $page ), "field-{$path}", true ) );
		$this->assertSame( 0, $again['updated'] );
	}

	public function test_an_emoji_icon_changed_in_notion_comes_across(): void {
		$this->query_pages = 1;
		$this->import_all();
		$page   = self::row_page_id( 1, 1 );
		$row_id = $this->row_id( $page );

		// A new icon edits the page in Notion.
		$edit = function ( string $time ): void {
			$this->edited[ self::row_page_id( 1, 1 ) ] = $time;
			$this->edited[ self::row_page_id( 1, 2 ) ] = $time;
		};

		$this->emoji = '🚀';
		$edit( '2026-12-01T11:00:00.000Z' );
		$added       = $this->import_all();
		$this->emoji = '📘';
		$edit( '2026-12-01T12:00:00.000Z' );
		$changed = $this->import_all();
		$again   = $this->import_all();

		$this->assertSame( 2, $added['updated'] );
		$this->assertSame( 2, $changed['updated'] );
		$this->assertSame( 0, $again['updated'] );
		$this->assertSame(
			array(
				'type'  => 'emoji',
				'value' => '📘',
			),
			json_decode( (string) get_post_meta( $row_id, DocumentIdentity::META_KEY, true ), true )
		);
		$this->assertTrue( has_block( 'cortext/document-icon', $this->row_content( $page ) ) );
	}

	public function test_an_icon_or_cover_removed_in_notion_goes_away(): void {
		$this->import_with_media();
		$with_image = $this->row_id( self::row_page_id( 1, 1 ) );
		$with_emoji = $this->row_id( self::row_page_id( 1, 2 ) );
		$this->assertGreaterThan( 0, (int) get_post_thumbnail_id( $with_image ) );

		// Not edited in Notion since: nothing to follow.
		$this->with_media = false;
		$untouched        = $this->import_all();
		$this->assertSame( 0, $untouched['updated'] );
		$this->assertTrue( metadata_exists( 'post', $with_emoji, DocumentIdentity::META_KEY ) );

		$this->edited[ self::row_page_id( 1, 1 ) ] = '2026-12-01T11:00:00.000Z';
		$this->edited[ self::row_page_id( 1, 2 ) ] = '2026-12-01T11:00:00.000Z';
		$removed                                   = $this->import_all();

		$this->assertSame( 2, $removed['updated'] );
		foreach ( array( $with_image, $with_emoji ) as $row_id ) {
			$this->assertFalse( metadata_exists( 'post', $row_id, DocumentIdentity::META_KEY ) );
			$this->assertFalse( has_block( 'cortext/document-icon', wp_unslash( (string) get_post_field( 'post_content', $row_id ) ) ) );
		}
		$this->assertSame( 0, (int) get_post_thumbnail_id( $with_image ) );
		$this->assertFalse( has_block( 'cortext/document-cover', wp_unslash( (string) get_post_field( 'post_content', $with_image ) ) ) );
	}

	public function test_a_row_whose_only_change_is_its_icon_is_last_edited_when_notion_says(): void {
		$this->install_final_post_storage();
		$this->query_pages = 1;
		$this->emoji       = '🚀';
		$this->import_all();
		$page = self::row_page_id( 1, 1 );

		$this->emoji           = null;
		$this->edited[ $page ] = '2026-12-01T11:00:00.000Z';
		$this->import_all();

		$row_id = $this->row_id( $page );
		$this->assertFalse( metadata_exists( 'post', $row_id, DocumentIdentity::META_KEY ) );
		$this->assertSame( '2026-12-01 11:00:00', get_post_field( 'post_modified_gmt', $row_id ) );
	}

	public function test_rows_keep_when_and_by_whom_they_were_created_and_edited_in_notion(): void {
		$this->install_database_slashing();
		update_option( 'timezone_string', 'Europe/Madrid' );
		$row          = self::row_page_id( 1, 1 );
		$person       = static fn( string $id, string $type, string $name ): array => array(
			'id'   => $id,
			'type' => $type,
			$type  => array(
				'object' => 'user',
				'id'     => 'user-' . $name,
				'name'   => $name,
			),
		);
		$this->schema = array(
			'Created'    => array(
				'id'           => 'ct',
				'type'         => 'created_time',
				'created_time' => array(),
			),
			'Notes'      => array(
				'id'        => 'nt',
				'type'      => 'rich_text',
				'rich_text' => array(),
			),
			'Edited'     => array(
				'id'               => 'et',
				'type'             => 'last_edited_time',
				'last_edited_time' => array(),
			),
			// Notion's own name, which a built-in has too.
			'Created by' => array(
				'id'         => 'cb',
				'type'       => 'created_by',
				'created_by' => array(),
			),
			'Editor'     => array(
				'id'             => 'eb',
				'type'           => 'last_edited_by',
				'last_edited_by' => array(),
			),
		);
		$this->values[ $row ] = array(
			'Created by' => $person( 'cb', 'created_by', 'Ana' ),
			'Editor'     => $person( 'eb', 'last_edited_by', 'Luis' ),
		);
		// A view nobody configured, which shows every property.
		$this->views = array(
			array(
				'id'             => 'v-all',
				'name'           => 'All',
				'type'           => 'table',
				'data_source_id' => self::DATA_SOURCE_ID,
			),
		);

		$job = $this->import_all();

		$collection_id = (int) $job['document_id'];
		$row_id        = $this->row_id( $row );
		$this->assertSame( '2026-11-01 08:15:00', get_post_field( 'post_date_gmt', $row_id ) );
		$this->assertSame( '2026-11-01 09:15:00', get_post_field( 'post_date', $row_id ), 'Shown on the site\'s clock.' );
		$this->assertSame( '2026-12-01 10:00:00', get_post_field( 'post_modified_gmt', $row_id ) );
		$this->assertSame( '2026-12-01 11:00:00', get_post_field( 'post_modified', $row_id ) );

		$notes  = $this->field_for( $collection_id, 'nt' );
		$author = $this->field_for( $collection_id, 'cb' );
		$editor = $this->field_for( $collection_id, 'eb' );
		$this->assertSame( array( $notes, $author, $editor ), Document::collection_field_ids( $collection_id ), 'Created and Last edited make no property.' );
		$this->assertSame( array( array( 'name' => 'Ana' ) ), PersonGuests::read( $row_id, $author ), 'Nobody here has that name, so a guest.' );
		$this->assertSame( 'Created by (Notion)', get_post_field( 'post_title', $author ), 'A name a built-in has gets a suffix.' );
		$this->assertSame( 'Editor', get_post_field( 'post_title', $editor ) );
		$this->assertSame( array( array( 'name' => 'Luis' ) ), PersonGuests::read( $row_id, $editor ) );
		$this->assertArrayNotHasKey( 'created_time', $this->job_report( $job['job_id'] )[ Report::UNSUPPORTED_PROPERTY ]['kinds'] ?? array() );
		$this->assertArrayNotHasKey( 'last_edited_time', $this->job_report( $job['job_id'] )[ Report::UNSUPPORTED_PROPERTY ]['kinds'] ?? array() );

		$this->assertSame(
			array( 'title', 'created_at', "field-{$notes}", 'modified_at', "field-{$author}", "field-{$editor}" ),
			$this->view( $collection_id )['fields'],
			'Created and Last edited show where Notion had them.'
		);

		// Editing it in Cortext afterwards makes it last edited now.
		wp_update_post(
			array(
				'ID'         => $row_id,
				'post_title' => 'Edited here',
			)
		);
		$this->assertNotSame( '2026-12-01 10:00:00', get_post_field( 'post_modified_gmt', $row_id ) );
	}

	public function test_importing_again_keeps_the_creation_date_and_follows_the_edit_time(): void {
		$this->install_database_slashing();
		$row = self::row_page_id( 1, 1 );
		$this->import_all();
		$row_id = $this->row_id( $row );

		$this->created[ $row ] = '2026-11-20T00:00:00.000Z';
		$this->edited[ $row ]  = '2026-12-02T12:00:00.000Z';
		$this->titles[ $row ]  = 'Renamed in Notion';
		$this->import_all();

		$this->assertSame( 'Renamed in Notion', get_post_field( 'post_title', $row_id ) );
		$this->assertSame( '2026-11-01 08:15:00', get_post_field( 'post_date_gmt', $row_id ) );
		$this->assertSame( '2026-12-02 12:00:00', get_post_field( 'post_modified_gmt', $row_id ) );
		$this->assertSame( '2026-12-01 10:00:00', get_post_field( 'post_modified_gmt', $this->row_id( self::row_page_id( 1, 2 ) ) ), 'A row that did not change keeps its time.' );
	}

	public function test_a_formula_named_like_a_built_in_gets_a_suffix(): void {
		$this->install_database_slashing();
		$this->with_formulas = true;
		$this->schema        = array( 'Created' => self::formula_property( 'cr', 'prop("Hours") * 3' ) );
		$job                 = $this->import_all();

		$this->assertSame( 'Created (Notion)', get_post_field( 'post_title', $this->field_for( (int) $job['document_id'], 'cr' ) ) );
	}

	public function test_a_property_id_with_a_backslash_keeps_it(): void {
		$this->install_database_slashing();
		$this->with_formulas = true;
		$this->schema        = array( 'Triple' => self::formula_property( 'a%5Cb', 'prop("Hours") * 3' ) );
		$job                 = $this->import_all();
		$collection_id       = (int) $job['document_id'];
		$fields              = Document::collection_field_ids( $collection_id );

		$this->assertSame( 'Triple', get_post_field( 'post_title', $this->field_for( $collection_id, 'a\\b' ) ), 'Notion ids can hold a backslash.' );

		$this->import_all();
		$this->assertSame( $fields, Document::collection_field_ids( $collection_id ), 'Importing again finds the property by its id.' );
	}

	public function test_a_notion_view_shows_created_where_it_lists_it_and_sorts_by_it(): void {
		$this->install_database_slashing();
		$this->with_formulas = true;
		$this->views         = array(
			array(
				'id'             => 'v-main',
				'name'           => 'Main',
				'type'           => 'table',
				'data_source_id' => self::DATA_SOURCE_ID,
				'sorts'          => array(
					array(
						'timestamp' => 'created_time',
						'direction' => 'descending',
					),
				),
				'configuration'  => array(
					'type'       => 'table',
					'properties' => array(
						array( 'property_id' => 'title' ),
						array( 'property_id' => 'md' ),
						array( 'property_id' => 'hr' ),
					),
				),
			),
		);
		$job                 = $this->import_all();

		$collection_id = (int) $job['document_id'];
		$view          = $this->view( $collection_id );
		$this->assertSame( array( 'title', 'created_at', 'field-' . $this->field_for( $collection_id, 'hr' ) ), $view['fields'], 'Made, a Created time, shows as Created.' );
		$this->assertSame(
			array(
				'field'     => 'created_at',
				'direction' => 'desc',
			),
			$view['sort']
		);
	}

	public function test_date_values_keep_their_end(): void {
		$method = new \ReflectionMethod( Importer::class, 'cell_value' );
		$method->setAccessible( true );
		$importer = ( new \ReflectionClass( Importer::class ) )->newInstanceWithoutConstructor();
		$date     = static fn( ?string $start, ?string $end ): array => array(
			'type' => 'date',
			'date' => array(
				'start'     => $start,
				'end'       => $end,
				'time_zone' => null,
			),
		);

		$this->assertSame( '2026-03-01/2026-06-30', $method->invoke( $importer, $date( '2026-03-01', '2026-06-30' ), 'date' ) );
		$this->assertSame( '2026-03-01', $method->invoke( $importer, $date( '2026-03-01', null ), 'date' ) );
		$this->assertNull( $method->invoke( $importer, $date( null, null ), 'date' ) );
	}

	public function test_a_date_property_with_a_time_in_any_row_is_a_date_and_time(): void {
		$this->install_final_post_storage();
		update_option( 'timezone_string', 'America/New_York' );
		$this->schema = array(
			'When' => self::date_property( 'wh' ),
			'Day'  => self::date_property( 'dy' ),
		);
		$this->values = array(
			self::row_page_id( 1, 1 ) => array(
				'When' => self::date_value( 'wh', '2026-03-02' ),
				'Day'  => self::date_value( 'dy', '2026-03-02' ),
			),
			// In the second batch, after the first one was saved as days.
			self::row_page_id( 2, 1 ) => array(
				'When' => self::date_value( 'wh', '2026-03-02T14:30:00.000-05:00', '2026-03-02T16:00:00.000-05:00' ),
				'Day'  => self::date_value( 'dy', '2026-03-03' ),
			),
		);

		$job  = $this->import_all();
		$when = $this->field_for( (int) $job['document_id'], 'wh' );
		$day  = $this->field_for( (int) $job['document_id'], 'dy' );

		$this->assertSame( 'datetime', get_post_meta( $when, 'type', true ) );
		$this->assertSame( '2026-03-02T19:30:00+00:00/2026-03-02T21:00:00+00:00', get_post_meta( $this->row_id( self::row_page_id( 2, 1 ) ), "field-{$when}", true ) );
		$this->assertSame( '2026-03-02T05:00:00+00:00', get_post_meta( $this->row_id( self::row_page_id( 1, 1 ) ), "field-{$when}", true ), 'A day without a time starts at midnight on the site.' );
		$this->assertSame( 'date', get_post_meta( $day, 'type', true ) );
		$this->assertSame( '2026-03-03', get_post_meta( $this->row_id( self::row_page_id( 2, 1 ) ), "field-{$day}", true ) );
	}

	public function test_importing_again_gives_dates_the_times_they_lost(): void {
		$this->install_final_post_storage();
		$this->query_pages = 1;
		$row               = self::row_page_id( 1, 1 );
		$this->schema      = array( 'When' => self::date_property( 'wh' ) );
		$this->values      = array( $row => array( 'When' => self::date_value( 'wh', '2026-03-02' ) ) );
		$job               = $this->import_all();
		$when              = $this->field_for( (int) $job['document_id'], 'wh' );
		// As at the start of a request, with the property still a date.
		( new Document() )->register_field_meta();

		$this->values[ $row ]['When'] = self::date_value( 'wh', '2026-03-02T14:30:00.000Z' );
		$this->import_all();
		$this->assertSame( 'datetime', get_post_meta( $when, 'type', true ) );
		$this->assertSame( '2026-03-02T14:30:00+00:00', get_post_meta( $this->row_id( $row ), "field-{$when}", true ) );

		// Made a plain date again in Cortext: it stays one.
		update_post_meta( $when, 'type', 'date' );
		unregister_post_meta( Document::POST_TYPE, "field-{$when}" );
		Document::register_meta_of_field( $when );
		$this->import_all();
		$this->assertSame( 'date', get_post_meta( $when, 'type', true ) );
		$this->assertSame( '2026-03-02', get_post_meta( $this->row_id( $row ), "field-{$when}", true ) );
	}

	public function test_a_date_that_gets_a_time_keeps_its_default_and_its_revisions(): void {
		$this->install_final_post_storage();
		$this->query_pages = 1;
		$row               = self::row_page_id( 1, 1 );
		$this->schema      = array( 'When' => self::date_property( 'wh' ) );
		$this->values      = array( $row => array( 'When' => self::date_value( 'wh', '2026-03-02' ) ) );
		$job               = $this->import_all();
		$when              = $this->field_for( (int) $job['document_id'], 'wh' );
		( new Document() )->register_field_meta();
		// Someone gave it a default in Cortext.
		update_post_meta( $when, FieldDefaults::META_KEY, '{"mode":"value","value":"2026-05-01"}' );

		$this->values[ $row ]['When'] = self::date_value( 'wh', '2026-03-02T14:30:00.000Z' );
		$this->import_all();

		$this->assertSame(
			array(
				'mode'  => 'value',
				'value' => '2026-05-01T00:00:00+00:00',
			),
			FieldDefaults::normalize_for_field( $when )
		);
		$this->assertContains( "field-{$when}", wp_post_revision_meta_keys( Document::POST_TYPE ), 'Restoring a revision without the value would delete it.' );
	}

	public function test_a_date_change_cut_short_is_finished_by_the_next_import(): void {
		$this->install_final_post_storage();
		$this->query_pages = 1;
		$row               = self::row_page_id( 1, 1 );
		$other             = self::row_page_id( 1, 2 );
		$this->schema      = array( 'When' => self::date_property( 'wh' ) );
		$this->values      = array(
			$row   => array( 'When' => self::date_value( 'wh', '2026-03-02' ) ),
			$other => array( 'When' => self::date_value( 'wh', '2026-03-03' ) ),
		);
		$job               = $this->import_all();
		$when              = $this->field_for( (int) $job['document_id'], 'wh' );
		// The import leaves a document in Trash alone, so only the change
		// of type writes its value.
		wp_trash_post( $this->row_id( $other ) );

		$this->values[ $row ]['When'] = self::date_value( 'wh', '2026-03-02T14:30:00.000Z' );
		$stop                         = static function ( $check, $id, $key ) use ( $when ) {
			if ( "field-{$when}" === $key ) {
				throw new \RuntimeException( 'Out of time' );
			}
			return $check;
		};
		add_filter( 'update_post_metadata', $stop, 10, 3 );
		try {
			$this->import_all();
			$this->fail( 'The import should have been cut short.' );
		} catch ( \RuntimeException $e ) {
			$this->assertSame( 'Out of time', $e->getMessage() );
		}
		remove_filter( 'update_post_metadata', $stop, 10 );

		$this->import_all();

		$this->assertSame( 'datetime', get_post_meta( $when, 'type', true ) );
		$this->assertSame( '2026-03-03T00:00:00+00:00', get_post_meta( $this->row_id( $other ), "field-{$when}", true ) );
	}

	public function test_a_time_with_a_time_zone_is_read_in_that_zone(): void {
		$this->install_final_post_storage();
		$this->query_pages = 1;
		$row               = self::row_page_id( 1, 1 );
		$this->schema      = array( 'When' => self::date_property( 'wh' ) );
		$this->values      = array( $row => array( 'When' => self::date_value( 'wh', '2026-03-02T14:30:00.000', '2026-03-02T15:00:00.000' ) ) );

		$this->values[ $row ]['When']['date']['time_zone'] = 'America/New_York';

		$when = $this->field_for( (int) $this->import_all()['document_id'], 'wh' );

		$this->assertSame( '2026-03-02T19:30:00+00:00/2026-03-02T20:00:00+00:00', get_post_meta( $this->row_id( $row ), "field-{$when}", true ) );
	}

	private static function date_property( string $id ): array {
		return array(
			'id'   => $id,
			'type' => 'date',
			'date' => array(),
		);
	}

	private static function date_value( string $id, string $start, ?string $end = null ): array {
		return array(
			'id'   => $id,
			'type' => 'date',
			'date' => array(
				'start'     => $start,
				'end'       => $end,
				'time_zone' => null,
			),
		);
	}

	public function test_database_templates_are_imported_as_templates_of_the_collection(): void {
		$this->install_final_post_storage();
		$this->query_pages = 1;
		$this->schema      = array(
			'Points' => array(
				'id'     => 'pt',
				'type'   => 'number',
				'number' => array( 'format' => 'number' ),
			),
			'Stage'  => array(
				'id'     => 'sg',
				'type'   => 'select',
				'select' => array( 'options' => array( array( 'name' => 'Todo' ) ) ),
			),
		);
		$this->templates   = array(
			'template-1' => self::template_page(
				'template-1',
				'Weekly meeting',
				array(
					'Points' => array(
						'id'     => 'pt',
						'type'   => 'number',
						'number' => null,
					),
					'Stage'  => array(
						'id'     => 'sg',
						'type'   => 'select',
						'select' => array( 'name' => 'Todo' ),
					),
				)
			),
			'template-2' => array( 'cover' => self::hosted_file( 'cover.png', 'stale' ) ) + self::template_page( 'template-2', 'Bug' ),
		);
		$this->bodies      = array(
			'template-1' => array( self::paragraph_block( 'b1', 'Agenda' ) ),
			'template-2' => array(
				array(
					'id'           => 'inside',
					'type'         => 'child_page',
					'has_children' => false,
					'child_page'   => array( 'title' => 'Inside' ),
				),
			),
		);

		$job           = $this->import_all();
		$collection_id = (int) $job['document_id'];
		$templates     = self::templates_of( $collection_id );

		$this->assertSame( array( 'Bug', 'Weekly meeting' ), array_keys( $templates ), 'The last one first: the New menu lists the newest on top, so it follows Notion.' );
		$this->assertStringContainsString( 'Agenda', $templates['Weekly meeting']['content'] );
		$this->assertSame( array( 'field-' . $this->field_for( $collection_id, 'sg' ) => 'Todo' ), $templates['Weekly meeting']['field_values'] );
		$this->assertTrue( $templates['Weekly meeting']['is_default'] );
		$this->assertFalse( $templates['Bug']['is_default'] );
		$this->assertSame(
			array(
				'child_page' => 1,
				'cover'      => 1,
			),
			ReportStore::all()[0]['skipped'][ Report::UNSUPPORTED_BLOCK ]['documents'][ $collection_id ]['kinds']
		);
	}

	public function test_importing_again_updates_the_templates_notion_edited(): void {
		$this->install_final_post_storage();
		$this->query_pages = 1;
		$this->templates   = array(
			'template-1' => self::template_page( 'template-1', 'Meeting' ),
			'template-2' => self::template_page( 'template-2', 'Bug' ),
			'template-3' => self::template_page( 'template-3', 'Idea' ),
		);
		$this->bodies      = array( 'template-1' => array( self::paragraph_block( 'b1', 'Agenda' ) ) );
		$job               = $this->import_all();
		$collection_id     = (int) $job['document_id'];
		$first             = self::templates_of( $collection_id );

		// Changed in Cortext: one renamed, one deleted.
		( new Templates() )->update( $first['Bug']['id'], array( 'title' => 'My bug' ) );
		wp_delete_post( $first['Idea']['id'], true );
		// Changed in Notion.
		$this->templates['template-1']                     = self::template_page( 'template-1', 'Weekly meeting' );
		$this->templates['template-1']['last_edited_time'] = '2026-12-02T10:00:00.000Z';
		$this->templates['template-3']['last_edited_time'] = '2026-12-02T10:00:00.000Z';
		$this->bodies['template-1']                        = array( self::paragraph_block( 'b1', 'Notes' ) );
		$this->import_all();
		$second = self::templates_of( $collection_id );

		$this->assertSame( array( 'My bug', 'Weekly meeting' ), array_keys( $second ) );
		$this->assertSame( $first['Meeting']['id'], $second['Weekly meeting']['id'] );
		$this->assertStringContainsString( 'Notes', $second['Weekly meeting']['content'] );
	}

	public function test_the_default_template_picked_in_cortext_stays(): void {
		$this->install_final_post_storage();
		$this->query_pages = 1;
		$collection_id     = (int) $this->import_all()['document_id'];
		$templates         = new Templates();
		$mine              = $templates->create(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $collection_id,
				'title'         => 'Mine',
			)
		)['id'];
		$templates->update( $mine, array( 'is_default' => true ) );

		$this->templates = array( 'template-1' => self::template_page( 'template-1', 'Meeting' ) );
		$this->import_all();
		$this->assertTrue( self::templates_of( $collection_id )['Mine']['is_default'] );
		$this->assertFalse( self::templates_of( $collection_id )['Meeting']['is_default'] );

		// Someone wants no default, and Notion gets a new one.
		$templates->update( $mine, array( 'is_default' => false ) );
		$this->templates = array( 'template-2' => self::template_page( 'template-2', 'Bug' ) ) + $this->templates;
		$this->import_all();
		$this->assertFalse( self::templates_of( $collection_id )['Bug']['is_default'] );
	}

	/**
	 * A template changed in Cortext has no revisions to go back to, so an
	 * import leaves it as it is.
	 *
	 * @dataProvider template_changes
	 *
	 * @param array $change What changed in Cortext.
	 */
	public function test_a_template_changed_in_cortext_is_left_as_it_is( array $change ): void {
		$this->install_final_post_storage();
		$this->query_pages = 1;
		$this->templates   = array( 'template-1' => self::template_page( 'template-1', 'Meeting' ) );
		$this->bodies      = array( 'template-1' => array( self::paragraph_block( 'b1', 'Agenda' ) ) );
		$collection_id     = (int) $this->import_all()['document_id'];
		$id                = self::templates_of( $collection_id )['Meeting']['id'];

		if ( isset( $change['value'] ) ) {
			$field_id = (int) wp_insert_post(
				array(
					'post_type'   => Field::POST_TYPE,
					'post_status' => 'private',
					'post_title'  => 'Mine',
					'meta_input'  => array( 'type' => 'text' ),
				)
			);
			add_post_meta( $collection_id, 'cortext_fields', $field_id );
			$change = array( 'field_values' => array( "field-{$field_id}" => $change['value'] ) );
		}
		( new Templates() )->update( $id, $change );
		$before = self::templates_of( $collection_id );

		$this->templates['template-1']                     = self::template_page( 'template-1', 'Weekly meeting' );
		$this->templates['template-1']['last_edited_time'] = '2026-12-02T10:00:00.000Z';
		$this->bodies['template-1']                        = array( self::paragraph_block( 'b1', 'Notes' ) );
		$this->import_all();

		$this->assertSame( $before, self::templates_of( $collection_id ) );
	}

	public function template_changes(): array {
		return array(
			'its title' => array( array( 'title' => 'Our meeting' ) ),
			'its body'  => array( array( 'content' => '<!-- wp:paragraph --><p>Ours</p><!-- /wp:paragraph -->' ) ),
			'a value'   => array( array( 'value' => 'Ours' ) ),
		);
	}

	public function test_a_template_leaves_out_rows_in_trash(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$collection_id        = $this->import_tasks_and_projects()['collections'][0]['document_id'];
		wp_trash_post( $this->row_id( 'project-1' ) );
		$this->templates = array(
			'template-1' => self::template_page(
				'template-1',
				'Site task',
				array(
					'Project' => array(
						'id'       => 'SB%5Bu',
						'type'     => 'relation',
						'relation' => array( array( 'id' => 'project-1' ), array( 'id' => 'project-2' ) ),
						'has_more' => false,
					),
				)
			),
		);
		$this->import_tasks_and_projects();

		// One in Trash would make a new document lose all of them.
		$this->assertEquals(
			array( 'field-' . $this->field_named( $collection_id, 'Project' ) => array( $this->row_id( 'project-2' ) ) ),
			self::templates_of( $collection_id )['Site task']['field_values']
		);
	}

	public function test_a_template_keeps_everyone_it_assigns(): void {
		$this->query_pages = 1;
		$people            = array();
		$ids               = array();
		foreach ( array( 'ada', 'lin' ) as $name ) {
			$ids[]    = self::factory_user( $name );
			$people[] = array(
				'object' => 'user',
				'id'     => "user-{$name}",
				'type'   => 'person',
				'name'   => $name,
				'person' => array( 'email' => "{$name}@example.com" ),
			);
		}
		$this->schema    = array(
			'Team' => array(
				'id'     => 'tm',
				'type'   => 'people',
				'people' => array(),
			),
		);
		$this->templates = array(
			'template-1' => self::template_page(
				'template-1',
				'Meeting',
				array(
					'Team' => array(
						'id'     => 'tm',
						'type'   => 'people',
						'people' => $people,
					),
				)
			),
		);
		$collection_id   = (int) $this->import_all()['document_id'];

		$this->assertEquals( $ids, self::templates_of( $collection_id )['Meeting']['field_values'][ 'field-' . $this->field_for( $collection_id, 'tm' ) ] );
	}

	private static function factory_user( string $name ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => $name,
				'user_email' => "{$name}@example.com",
				'user_pass'  => 'x',
				'role'       => 'editor',
			)
		);
	}

	public function test_a_template_notion_cannot_give_is_reported_and_the_rest_come_in(): void {
		$this->install_final_post_storage();
		$this->query_pages = 1;
		$this->not_found   = 'template-1';
		$this->templates   = array(
			'template-1' => self::template_page( 'template-1', 'Meeting' ),
			'template-2' => self::template_page( 'template-2', 'Bug' ),
		);
		$job               = $this->import_all();
		$collection_id     = (int) $job['document_id'];

		$this->assertSame( array( 'Bug' ), array_keys( self::templates_of( $collection_id ) ) );
		$this->assertSame(
			array( 'database_template' => 1 ),
			ReportStore::all()[0]['skipped'][ Report::UNREADABLE ]['documents'][ $collection_id ]['kinds']
		);
	}

	public function test_a_template_links_to_the_rows_it_links_to_in_notion(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$this->templates      = array(
			'template-1' => self::template_page(
				'template-1',
				'Site task',
				array(
					'Project' => array(
						'id'       => 'SB%5Bu',
						'type'     => 'relation',
						'relation' => array( array( 'id' => 'project-1' ) ),
						'has_more' => false,
					),
				)
			),
		);
		$collection_id        = $this->import_tasks_and_projects()['collections'][0]['document_id'];
		$this->assertEquals(
			array( 'field-' . $this->field_named( $collection_id, 'Project' ) => array( $this->row_id( 'project-1' ) ) ),
			self::templates_of( $collection_id )['Site task']['field_values']
		);
	}

	public function test_one_job_imports_several_collections_and_counts_each(): void {
		$this->query_pages = 1;
		$started           = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );

		$this->assertSame(
			array( 'Tasks', 'Projects' ),
			array_map( static fn( array $c ): string => (string) get_post_field( 'post_title', $c['document_id'] ), $started['collections'] )
		);
		$this->assertSame( $started['collections'][0]['document_id'], $started['document_id'] );

		$done = $this->tick_until_done( $started['job_id'] );

		$this->assertSame( 'done', $done['status'] );
		$this->assertSame( array( 2, 1 ), array_column( $done['collections'], 'processed' ) );
		$this->assertSame( array( 2, 1 ), array_column( $done['collections'], 'content_done' ) );
		$this->assertSame( 5, $done['processed'], 'Both collections and their three rows.' );
		$this->assertSame( (array) $done['skipped'], (array) $done['collections'][0]['skipped'], 'What Tasks left out counts for Tasks.' );
		$this->assertSame( array(), (array) $done['collections'][1]['skipped'] );
	}

	public function test_a_job_saved_without_the_newer_keys_carries_on(): void {
		$this->query_pages = 1;
		$started           = $this->start_import();
		$option            = "cortext_notion_import_{$started['job_id']}";
		$job               = get_option( $option );
		unset( $job['collections'] );
		update_option( $option, $job, false );
		update_option( "{$option}_content", (string) wp_json_encode( array( 'queue' => array() ) ), false );

		$this->assertSame( 'done', $this->tick_until_done( $started['job_id'] )['status'] );
	}

	public function test_empty_collections_dont_take_a_tick_of_their_own(): void {
		$this->query_pages = 1;
		$started           = $this->start_import( array( self::EMPTY_SOURCE_PREFIX . '1', self::EMPTY_SOURCE_PREFIX . '2', self::DATA_SOURCE_ID ) );

		$ticked = $this->tick( $started['job_id'] );

		$this->assertSame( array( 0, 0, 2 ), array_column( $ticked['collections'], 'processed' ) );
	}

	public function test_start_writes_nothing_when_a_data_source_cant_be_read(): void {
		$response = $this->start_response( array( self::DATA_SOURCE_ID, self::MISSING_SOURCE_ID ) );

		$this->assertSame( 404, $response->get_status() );
		$this->assertSame( array(), $this->documents_and_fields() );
	}

	public function test_start_removes_the_collections_it_made_when_a_later_one_fails(): void {
		$fail_projects = static fn( bool $maybe_empty, array $postarr ): bool => $maybe_empty || 'Projects' === ( $postarr['post_title'] ?? '' );
		add_filter( 'wp_insert_post_empty_content', $fail_projects, 10, 2 );

		$response = $this->start_response( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );

		remove_filter( 'wp_insert_post_empty_content', $fail_projects, 10 );
		$this->assertSame( 500, $response->get_status() );
		$this->assertSame( array(), $this->documents_and_fields(), 'The Tasks collection created first is gone too.' );
	}

	public function test_start_keeps_a_collection_it_updated_when_a_later_one_fails(): void {
		$this->query_pages = 1;
		$tasks             = $this->import_all()['document_id'];
		$fail_projects     = static fn( bool $maybe_empty, array $postarr ): bool => $maybe_empty || 'Projects' === ( $postarr['post_title'] ?? '' );
		add_filter( 'wp_insert_post_empty_content', $fail_projects, 10, 2 );

		$response = $this->start_response( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );

		remove_filter( 'wp_insert_post_empty_content', $fail_projects, 10 );
		$this->assertSame( 500, $response->get_status() );
		$this->assertTrue( Document::is_collection( $tasks ), 'Tasks was there before, so it stays.' );
		$this->assertCount( 2, $this->imported_row_ids() );
	}

	public function test_one_job_updates_a_collection_and_creates_another(): void {
		$this->query_pages = 1;
		$tasks             = $this->import_all()['document_id'];
		$this->deleted     = array( self::row_page_id( 1, 2 ) );
		$this->next_page   = 0;

		$started = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$this->assertSame( $tasks, $started['collections'][0]['document_id'] );
		$this->assertSame( array( true, false ), array_column( $started['collections'], 'updating' ) );

		$done = $this->tick_until_done( $started['job_id'] );

		$this->assertTrue( $done['updating'] );
		$this->assertSame( array( 1, 0 ), array_column( $done['collections'], 'trashed' ), 'Only Tasks had rows from before.' );
		$this->assertSame( array( 0, 1 ), array_column( $done['collections'], 'created' ) );
		$this->assertSame( 1, $done['trashed'] );
	}

	public function test_a_row_of_another_collection_given_the_trait_stays_with_it(): void {
		$both     = $this->import_tasks_and_projects();
		$tasks    = $both['collections'][0]['document_id'];
		$projects = $both['collections'][1]['document_id'];
		$project  = $this->row_id( 'project-1' );
		( new Documents() )->change_memberships( $project, array( $projects, $tasks ) );

		$again = $this->import_all();

		$this->assertSame( 0, $again['trashed'] );
		$this->assertSame( 0, $again['left'] );
		$this->assertSame( 'private', get_post_status( $project ) );
		$this->assertEqualsCanonicalizing( array( $projects, $tasks ), ( new Documents() )->membership_ids( $project ) );
	}

	public function test_a_row_gone_from_notion_that_lives_in_another_collection_only_leaves_this_one(): void {
		$this->schema = array(
			'Points' => array(
				'id'     => 'pts',
				'type'   => 'number',
				'number' => array( 'format' => 'number' ),
			),
		);
		$this->values = array(
			self::row_page_id( 1, 2 ) => array(
				'Points' => array(
					'id'     => 'pts',
					'type'   => 'number',
					'number' => 3,
				),
			),
		);
		$both         = $this->import_tasks_and_projects();
		$tasks        = $both['collections'][0]['document_id'];
		$projects     = $both['collections'][1]['document_id'];
		$shared       = $this->row_id( self::row_page_id( 1, 2 ) );
		$points       = $this->field_for( $tasks, 'pts' );
		( new Documents() )->change_memberships( $shared, array( $tasks, $projects ) );
		$this->deleted = array( self::row_page_id( 1, 2 ) );

		$again = $this->import_all();

		$this->assertSame( 0, $again['trashed'] );
		$this->assertSame( 1, $again['left'] );
		$this->assertSame( array( 1 ), array_column( $again['collections'], 'left' ) );
		$this->assertSame( 'private', get_post_status( $shared ) );
		$this->assertSame( array( $projects ), ( new Documents() )->membership_ids( $shared ) );
		$this->assertSame( '3', (string) get_post_meta( $shared, "field-{$points}", true ), 'Its values stay, for when it joins again.' );
		$this->assertSame( 'private', get_post_status( $this->row_id( self::row_page_id( 1, 1 ) ) ) );

		$once_more = $this->import_all();

		$this->assertSame( 0, $once_more['trashed'] );
		$this->assertSame( 0, $once_more['left'] );
		$this->assertSame( 'private', get_post_status( $shared ) );
		$this->assertSame( array( $projects ), ( new Documents() )->membership_ids( $shared ) );
	}

	public function test_a_row_imported_before_its_collection_was_recorded_only_leaves_this_one(): void {
		$both     = $this->import_tasks_and_projects();
		$tasks    = $both['collections'][0]['document_id'];
		$projects = $both['collections'][1]['document_id'];
		$shared   = $this->row_id( self::row_page_id( 1, 2 ) );
		( new Documents() )->change_memberships( $shared, array( $tasks, $projects ) );
		delete_post_meta( $shared, Importer::META_SYNC_OWNER );
		$this->deleted = array( self::row_page_id( 1, 2 ) );

		$again = $this->import_all();

		$this->assertSame( 0, $again['trashed'] );
		$this->assertSame( 1, $again['left'] );
		$this->assertSame( array( $projects ), ( new Documents() )->membership_ids( $shared ) );
		$this->assertSame( (string) $tasks, get_post_meta( $shared, Importer::META_SYNC_OWNER, true ), 'It stays Tasks\' to come back.' );
	}

	public function test_a_row_gone_from_notion_whose_other_collection_is_archived_goes_to_trash(): void {
		$both     = $this->import_tasks_and_projects();
		$tasks    = $both['collections'][0]['document_id'];
		$projects = $both['collections'][1]['document_id'];
		$shared   = $this->row_id( self::row_page_id( 1, 2 ) );
		( new Documents() )->change_memberships( $shared, array( $tasks, $projects ) );
		$this->hide( $projects, Documents::STATUS_ARCHIVED );
		$this->deleted = array( self::row_page_id( 1, 2 ) );

		$again = $this->import_all();

		$this->assertSame( 1, $again['trashed'] );
		$this->assertSame( 0, $again['left'] );
		$this->assertSame( 'trash', get_post_status( $shared ) );
	}

	public function test_a_row_gone_from_notion_keeps_the_trait_a_kind_of_collection_brings(): void {
		$this->query_pages = 1;
		$tasks             = $this->import_all()['document_id'];
		$bugs              = $this->collection_named( 'Bugs' );
		TraitHierarchy::set_parents( $bugs, array( $tasks ) );
		$bug = $this->row_id( self::row_page_id( 1, 2 ) );
		( new Documents() )->change_memberships( $bug, array( $bugs ) );
		$this->deleted = array( self::row_page_id( 1, 2 ) );

		$again = $this->import_all();

		$this->assertSame( 0, $again['trashed'] );
		$this->assertSame( 0, $again['left'], 'A bug is a task, so it stays one.' );
		$this->assertEqualsCanonicalizing( array( $bugs, $tasks ), ( new Documents() )->membership_ids( $bug ) );
	}

	public function test_a_row_gone_from_notion_that_only_lives_in_what_this_collection_is_a_kind_of_goes_to_trash(): void {
		$both     = $this->import_tasks_and_projects();
		$tasks    = $both['collections'][0]['document_id'];
		$projects = $both['collections'][1]['document_id'];
		$work     = $this->collection_named( 'Work' );
		TraitHierarchy::set_parents( $tasks, array( $work ) );
		$alone  = $this->row_id( self::row_page_id( 1, 1 ) );
		$shared = $this->row_id( self::row_page_id( 1, 2 ) );
		( new Documents() )->change_memberships( $alone, array( $tasks ) );
		( new Documents() )->change_memberships( $shared, array( $tasks, $projects ) );
		$this->deleted = array( self::row_page_id( 1, 1 ), self::row_page_id( 1, 2 ) );

		$again = $this->import_all();

		$this->assertSame( 1, $again['trashed'] );
		$this->assertSame( 1, $again['left'] );
		$this->assertSame( 'trash', get_post_status( $alone ), 'It was only work for being a task.' );
		$this->assertEqualsCanonicalizing( array( $work, $projects ), ( new Documents() )->membership_ids( $shared ), 'Like removing the trait by hand.' );
	}

	public function test_a_row_that_left_joins_back_when_notion_has_it_again(): void {
		$both     = $this->import_tasks_and_projects();
		$tasks    = $both['collections'][0]['document_id'];
		$projects = $both['collections'][1]['document_id'];
		$shared   = $this->row_id( self::row_page_id( 1, 2 ) );
		( new Documents() )->change_memberships( $shared, array( $tasks, $projects ) );
		$this->deleted = array( self::row_page_id( 1, 2 ) );
		$this->import_all();
		$rows = $this->imported_row_ids();

		$this->deleted = array();
		$back          = $this->import_all();

		$this->assertSame( 0, $back['created'] );
		$this->assertSame( 1, $back['updated'] );
		$this->assertSame( $rows, $this->imported_row_ids() );
		$this->assertEqualsCanonicalizing( array( $tasks, $projects ), ( new Documents() )->membership_ids( $shared ) );
	}

	public function test_a_row_that_joins_back_with_other_links_counts_as_updated_once(): void {
		$this->with_relations = true;
		$both                 = $this->import_tasks_and_projects();
		$tasks                = $both['collections'][0]['document_id'];
		$projects             = $both['collections'][1]['document_id'];
		$shared               = $this->row_id( self::row_page_id( 1, 2 ) );
		( new Documents() )->change_memberships( $shared, array( $tasks, $projects ) );
		$this->deleted = array( self::row_page_id( 1, 2 ) );
		$this->import_all();

		$this->deleted                             = array();
		$this->values[ self::row_page_id( 1, 2 ) ] = array(
			'Project' => array(
				'id'       => 'SB%5Bu',
				'type'     => 'relation',
				'relation' => array( array( 'id' => 'project-1' ) ),
				'has_more' => false,
			),
		);
		$back                                      = $this->import_all();

		$this->assertSame( 0, $back['created'] );
		$this->assertSame( 1, $back['updated'] );
	}

	public function test_a_row_whose_trait_was_taken_off_in_cortext_gets_it_back(): void {
		$both     = $this->import_tasks_and_projects();
		$tasks    = $both['collections'][0]['document_id'];
		$projects = $both['collections'][1]['document_id'];
		$shared   = $this->row_id( self::row_page_id( 1, 2 ) );
		( new Documents() )->change_memberships( $shared, array( $projects ) );
		$rows = $this->imported_row_ids();

		$again = $this->import_all();

		$this->assertSame( 0, $again['created'] );
		$this->assertSame( $rows, $this->imported_row_ids() );
		$this->assertEqualsCanonicalizing( array( $tasks, $projects ), ( new Documents() )->membership_ids( $shared ), 'Notion still has it in Tasks.' );
	}

	public function test_a_row_that_left_and_went_to_trash_stays_there(): void {
		$both     = $this->import_tasks_and_projects();
		$tasks    = $both['collections'][0]['document_id'];
		$projects = $both['collections'][1]['document_id'];
		$shared   = $this->row_id( self::row_page_id( 1, 2 ) );
		( new Documents() )->change_memberships( $shared, array( $tasks, $projects ) );
		$this->deleted = array( self::row_page_id( 1, 2 ) );
		$this->import_all();
		wp_trash_post( $shared );
		$rows = $this->imported_row_ids();

		$this->deleted = array();
		$back          = $this->import_all();

		$this->assertSame( 0, $back['created'] );
		$this->assertSame( $rows, $this->imported_row_ids() );
		$this->assertSame( 'trash', get_post_status( $shared ) );
	}

	/**
	 * A collection made in Cortext.
	 *
	 * @param string $title Collection title.
	 */
	private function collection_named( string $title ): int {
		return ( new Documents() )->save(
			array(
				'title'  => $title,
				'status' => 'private',
				'fields' => array(),
			)
		);
	}

	/**
	 * Imports Tasks and Projects in one job, one page of Tasks rows.
	 */
	private function import_tasks_and_projects(): array {
		$this->query_pages = 1;
		$this->next_page   = 0;
		$started           = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );

		return $this->tick_until_done( $started['job_id'] );
	}

	/**
	 * Documents and fields in the store.
	 *
	 * @return \WP_Post[]
	 */
	private function documents_and_fields(): array {
		return array_values(
			array_filter(
				\WorDBless\Posts::init()->posts,
				static fn( $post ): bool => in_array( $post->post_type, array( Document::POST_TYPE, Field::POST_TYPE ), true )
			)
		);
	}

	public function test_lists_collections_with_their_page_relations_and_earlier_import(): void {
		$this->with_relations = true;
		$request              = new WP_REST_Request( 'GET', '/cortext/v1/notion/collections' );

		$before = rest_do_request( $request )->get_data()['collections'];

		$this->assertSame(
			array(
				array(
					'id'               => self::DATA_SOURCE_ID,
					'title'            => 'Tasks',
					'parent_id'        => 'page-1',
					'relation_targets' => array( self::PROJECTS_SOURCE_ID ),
				),
				array(
					'id'               => self::PROJECTS_SOURCE_ID,
					'title'            => 'Projects',
					'parent_id'        => '',
					'relation_targets' => array( self::DATA_SOURCE_ID ),
				),
			),
			$before
		);

		$collection_id = $this->start_import()['document_id'];
		$after         = rest_do_request( $request )->get_data()['collections'];

		$this->assertSame( $collection_id, $after[0]['document_id'] );
		$this->assertSame( get_post_field( 'post_name', $collection_id ), $after[0]['document_slug'] );
		$this->assertArrayNotHasKey( 'document_id', $after[1] );
	}

	public function test_lists_a_collection_in_a_block_under_the_page_holding_the_block(): void {
		$this->projects_block = 'column-1';

		$collections = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/notion/collections' ) )->get_data()['collections'];

		$this->assertSame( 'page-1', $collections[1]['parent_id'] );
	}

	public function test_a_collection_in_a_block_notion_cant_find_is_listed_at_the_top(): void {
		$this->projects_block = 'gone-1';

		$collections = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/notion/collections' ) )->get_data()['collections'];

		$this->assertSame( '', $collections[1]['parent_id'] );
	}

	public function test_a_collection_in_trash_isnt_listed_as_imported(): void {
		$collection_id = $this->start_import()['document_id'];
		wp_update_post(
			array(
				'ID'          => $collection_id,
				'post_status' => 'trash',
			)
		);

		$collections = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/notion/collections' ) )->get_data()['collections'];

		$this->assertArrayNotHasKey( 'document_id', $collections[0] );
	}

	public function test_relations_link_rows_of_the_imported_collections_both_ways(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$started              = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$this->assertSame( 'properties', $started['phase'] );
		$properties_done = $this->tick( $started['job_id'] );
		$this->assertSame( 'rows', $properties_done['phase'] );
		$this->assertSame( array(), array_values( array_filter( $properties_done['notes'], static fn( array $note ): bool => 'Tasks' === $note['collection'] ) ) );

		$tasks         = $started['collections'][0]['document_id'];
		$projects      = $started['collections'][1]['document_id'];
		$project_field = $this->field_named( $tasks, 'Project' );
		$tasks_field   = $this->field_named( $projects, 'Tasks' );
		$this->assertSame( (string) $projects, (string) get_post_meta( $project_field, 'related_collection_id', true ) );
		$this->assertSame( (string) $tasks_field, (string) get_post_meta( $project_field, 'relation_reverse_field_id', true ) );
		$this->assertSame( 'Lb>]', get_post_meta( $tasks_field, Importer::META_FIELD_PROPERTY_ID, true ) );

		$this->assertSame( 'done', $this->tick_until_done( $started['job_id'] )['status'] );

		$task_1    = $this->row_id( self::row_page_id( 1, 1 ) );
		$task_2    = $this->row_id( self::row_page_id( 1, 2 ) );
		$project_1 = $this->row_id( 'project-1' );
		$project_2 = $this->row_id( 'project-2' );
		$this->assertSame( array( $project_1 ), Relations::relation_values( $task_1, $project_field ) );
		$this->assertSame( array( $project_1, $project_2 ), Relations::relation_values( $task_2, $project_field ), 'A list Notion cut short comes across in full.' );
		// Relations fills in the Projects side with one SQL insert, which
		// WorDBless doesn't run, so only the side the import writes shows.
		$this->assertSame( array(), Relations::relation_values( $project_1, $tasks_field ), 'The Projects side isn\'t written a second time.' );
		$this->assertContains(
			'https://api.notion.com/v1/pages/' . self::row_page_id( 1, 2 ) . '/properties/SB%5Bu?page_size=100&start_cursor=items-2',
			$this->requests
		);
	}

	public function test_rollups_come_in_when_cortext_can_calculate_them(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$started              = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$this->tick( $started['job_id'] );
		$tasks    = $started['collections'][0]['document_id'];
		$projects = $started['collections'][1]['document_id'];

		$count = $this->field_named( $projects, 'Task count' );
		$this->assertSame( 'rollup', get_post_meta( $count, 'type', true ) );
		$this->assertSame( 'count', get_post_meta( $count, 'rollup_aggregator', true ) );
		$this->assertSame( (string) $this->field_named( $projects, 'Tasks' ), (string) get_post_meta( $count, 'rollup_relation_field_id', true ) );
		$this->assertSame( '', (string) get_post_meta( $count, 'rollup_target_field_id', true ), 'A count of titles needs no property to read.' );

		$sum = $this->field_named( $projects, 'Total estimate' );
		$this->assertSame( 'sum', get_post_meta( $sum, 'rollup_aggregator', true ) );
		$this->assertSame( (string) $this->field_named( $tasks, 'Estimate' ), (string) get_post_meta( $sum, 'rollup_target_field_id', true ) );
		$this->assertSame( 'number', get_post_meta( $sum, 'rollup_target_type', true ) );
		$this->assertSame( 'count', get_post_meta( $this->field_named( $tasks, 'Project count' ), 'rollup_aggregator', true ) );

		$names = $this->field_named( $projects, 'Task names' );
		$this->assertSame( 'rollup', get_post_meta( $names, 'type', true ), 'Rollups read the related documents\' titles too.' );
		$this->assertSame( 'show_original', get_post_meta( $names, 'rollup_aggregator', true ) );
		$this->assertSame( 'title', get_post_meta( $names, 'rollup_target_type', true ) );
		$this->assertSame( 'number', get_post_meta( $this->field_named( $projects, 'Notes total' ), 'type', true ) );
		$this->assertSame(
			array(
				array(
					'cause'  => 'rollup_unsupported',
					'label'  => 'Done',
					'detail' => 'count_per_group',
				),
				array(
					'cause'  => 'rollup_target_not_imported',
					'label'  => 'Files',
					'detail' => 'Attachments',
				),
				array(
					'cause'  => 'rollup_target_type',
					'label'  => 'Notes total',
					'detail' => 'Notes',
				),
			),
			$this->property_causes( $started['job_id'], $projects, Report::VALUES_ONLY ),
			'Rollups Cortext can’t calculate come in as the values Notion calculated.'
		);

		$this->assertSame( 'done', $this->tick_until_done( $started['job_id'] )['status'] );
		$apollo = $this->row_id( 'project-1' );
		$this->assertEquals( 4, get_post_meta( $apollo, Relations::meta_key( $this->field_named( $projects, 'Notes total' ) ), true ) );
		$this->assertSame( '', (string) get_post_meta( $apollo, Relations::meta_key( $this->field_named( $projects, 'Total estimate' ) ), true ), 'A rollup Cortext calculates keeps nothing.' );
	}

	public function test_checkbox_rollups_keep_their_calculation(): void {
		$relation = array(
			'id'   => 7,
			'type' => 'relation',
		);
		$done     = array(
			'id'   => 8,
			'type' => 'checkbox',
		);
		foreach ( array( 'checked', 'unchecked', 'percent_checked', 'percent_unchecked' ) as $function ) {
			$plan = Importer::rollup_plan(
				array( 'rel' => $relation ),
				self::rollup_property( 'r', $function, 'rel', 'Tasks', 'ck', 'Done' ),
				static fn(): array => array( 'ck' => $done )
			);
			$this->assertSame( $function, $plan['aggregator'] ?? null, $function );
			$this->assertSame( $done, $plan['target'] );
		}
	}

	public function test_a_properties_step_that_runs_again_creates_nothing_twice(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$started              = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$this->tick( $started['job_id'] );
		$fields = array_map( array( Document::class, 'collection_field_ids' ), array_column( $started['collections'], 'document_id' ) );

		// As if the tick had stopped right before moving on.
		$option       = "cortext_notion_import_{$started['job_id']}";
		$job          = get_option( $option );
		$job['phase'] = 'properties';
		update_option( $option, $job, false );
		$content            = json_decode( (string) get_option( "{$option}_content" ), true );
		$content['schemas'] = array(
			self::DATA_SOURCE_ID     => json_decode( $this->fake_notion( false, array(), 'https://api.notion.com/v1/data_sources/' . self::DATA_SOURCE_ID )['body'], true ),
			self::PROJECTS_SOURCE_ID => json_decode( $this->fake_notion( false, array(), 'https://api.notion.com/v1/data_sources/' . self::PROJECTS_SOURCE_ID )['body'], true ),
		);
		update_option( "{$option}_content", (string) wp_json_encode( $content ), false );
		$this->tick( $started['job_id'] );

		$this->assertSame( $fields, array_map( array( Document::class, 'collection_field_ids' ), array_column( $started['collections'], 'document_id' ) ) );
	}

	public function test_links_to_rows_that_were_not_imported_are_counted_by_property(): void {
		$this->with_relations = true;
		foreach ( array( 1, 2 ) as $row ) {
			$this->values[ self::row_page_id( 1, $row ) ] = array(
				'Project' => array(
					'id'       => 'SB%5Bu',
					'type'     => 'relation',
					'relation' => array( array( 'id' => 'project-1' ), array( 'id' => 'not-shared' ), array( 'id' => 'gone' ) ),
					'has_more' => false,
				),
			);
		}

		$job    = $this->import_tasks_and_projects();
		$tasks  = $job['collections'][0]['document_id'];
		$report = $this->job_report( $job['job_id'] );

		$this->assertSame(
			array(
				'count'     => 4,
				'kinds'     => array( 'relation' => 4 ),
				'documents' => array(
					$tasks => array(
						'kinds'  => array( 'relation' => 4 ),
						'labels' => array( 'Project' ),
					),
				),
			),
			$report[ Report::RELATION_LINK_NOT_IMPORTED ]
		);
		$this->assertSame( 4, ( (array) $job['collections'][0]['skipped'] )[ Report::RELATION_LINK_NOT_IMPORTED ]['count'], 'It counts for the collection too.' );
	}

	/**
	 * Text property values, and whether they lose more than plain text has.
	 *
	 * @dataProvider text_values
	 *
	 * @param array $fragment Notion rich text fragment, on top of its text.
	 * @param bool  $loses    Whether the report counts it.
	 */
	public function test_text_values_that_lose_their_formatting_are_counted( array $fragment, bool $loses ): void {
		$this->query_pages = 1;
		$this->schema      = array(
			'Notes' => array(
				'id'        => 'nt',
				'type'      => 'rich_text',
				'rich_text' => array(),
			),
		);

		$this->values[ self::row_page_id( 1, 1 ) ] = array(
			'Notes' => array(
				'id'        => 'nt',
				'type'      => 'rich_text',
				'rich_text' => array(
					$fragment + array(
						'type'       => 'text',
						'plain_text' => 'https://example.com',
					),
				),
			),
		);

		$job   = $this->import_all();
		$entry = $this->job_report( $job['job_id'] )[ Report::FORMATTING_NOT_IMPORTED ] ?? null;

		$this->assertSame( $loses ? 1 : null, $entry['count'] ?? null );
		$this->assertSame( $loses ? array( 'Notes' ) : null, $entry['documents'][ $job['document_id'] ]['labels'] ?? null );
	}

	public function text_values(): array {
		$plain = array(
			'bold'  => false,
			'color' => 'default',
		);
		return array(
			'plain'               => array( array( 'annotations' => $plain ), false ),
			'an address as typed' => array( array( 'href' => 'https://example.com/' ), false ),
			'bold'                => array( array( 'annotations' => array( 'bold' => true ) + $plain ), true ),
			'a color'             => array( array( 'annotations' => array( 'color' => 'red' ) + $plain ), true ),
			'a link'              => array(
				array(
					'plain_text' => 'Docs',
					'href'       => 'https://example.com',
				),
				true,
			),
		);
	}

	public function test_losses_name_the_property_as_cortext_has_it(): void {
		$this->install_final_post_storage();
		$this->query_pages = 1;
		$this->schema      = array(
			'Notes' => array(
				'id'        => 'nt',
				'type'      => 'rich_text',
				'rich_text' => array(),
			),
		);

		$this->values[ self::row_page_id( 1, 1 ) ] = array(
			'Notes' => array(
				'id'        => 'nt',
				'type'      => 'rich_text',
				'rich_text' => array(
					array(
						'plain_text'  => 'Soon',
						'annotations' => array( 'bold' => true ),
					),
				),
			),
		);

		$collection_id = (int) $this->import_all()['document_id'];
		wp_update_post(
			array(
				'ID'         => $this->field_for( $collection_id, 'nt' ),
				'post_title' => 'Details',
			)
		);
		$job = $this->import_all();

		$this->assertSame( array( 'Details' ), $this->job_report( $job['job_id'] )[ Report::FORMATTING_NOT_IMPORTED ]['documents'][ $collection_id ]['labels'] );
	}

	public function test_people_past_notions_limit_are_counted(): void {
		$this->query_pages = 1;
		$this->schema      = array(
			'Team' => array(
				'id'     => 'tm',
				'type'   => 'people',
				'people' => array(),
			),
		);
		foreach ( array( 24, 25 ) as $i => $count ) {
			$this->values[ self::row_page_id( 1, $i + 1 ) ] = array(
				'Team' => array(
					'id'     => 'tm',
					'type'   => 'people',
					'people' => array_map(
						static fn( int $n ): array => array(
							'object' => 'user',
							'type'   => 'person',
							'name'   => "Person {$n}",
						),
						range( 1, $count )
					),
				),
			);
		}

		$job = $this->import_all();

		$this->assertSame( 1, $this->job_report( $job['job_id'] )[ Report::PEOPLE_LIMIT ]['count'] );
	}

	public function test_rows_past_notions_limit_are_noted_once(): void {
		$this->rows_cut_short = true;

		$job = $this->import_all();

		$this->assertSame( array( array( 'Tasks', 'rows_limit' ) ), array_map( static fn( array $note ): array => array( $note['collection'], $note['reason'] ), $job['notes'] ) );
	}

	public function test_a_one_way_relation_gets_a_reverse_property(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$started              = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$this->tick( $started['job_id'] );
		$projects = $started['collections'][1]['document_id'];

		$parent  = $this->field_named( $projects, 'Parent' );
		$related = $this->field_named( $projects, 'Related Projects' );
		$this->assertSame( '', get_post_meta( $related, Importer::META_FIELD_PROPERTY_ID, true ) );
		$this->assertSame( '0', get_post_meta( $parent, 'relation_multiple', true ) );
		$this->assertSame( (string) $related, (string) get_post_meta( $parent, 'relation_reverse_field_id', true ) );
		$this->assertSame(
			array( 'Tasks', 'Task count', 'Total estimate', 'Done', 'Files', 'Task names', 'Notes total', 'Parent', 'Related Projects' ),
			array_map( static fn( int $id ): string => (string) get_post_field( 'post_title', $id ), Document::collection_field_ids( $projects ) ),
			'Properties keep the Notion order, with the new reverse property last.'
		);

		$this->tick_until_done( $started['job_id'] );

		$this->assertSame( array( $this->row_id( 'project-1' ) ), Relations::relation_values( $this->row_id( 'project-2' ), $parent ) );
	}

	public function test_a_relation_to_a_collection_left_out_is_noted_and_skipped(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$started              = $this->start_import();

		$properties_done = $this->tick( $started['job_id'] );

		$this->assertSame( array(), $properties_done['notes'], 'The report says why, so the import keeps no note.' );
		$this->assertSame(
			array(
				array(
					'cause'  => 'relation_target_not_imported',
					'label'  => 'Project',
					'detail' => 'Projects',
				),
			),
			$this->property_causes( $started['job_id'], $started['document_id'] ),
			'The relation names the collection it links to.'
		);
		$this->assertSame(
			array(
				array(
					'cause'  => 'rollup_relation_skipped',
					'label'  => 'Project count',
					'detail' => 'Project',
				),
			),
			$this->property_causes( $started['job_id'], $started['document_id'], Report::VALUES_ONLY ),
			'The rollup comes in as its values, naming the relation it reads.'
		);
		$this->assertSame(
			array( 'Signed off' ),
			$this->job_report( $started['job_id'] )[ Report::UNSUPPORTED_PROPERTY ]['documents'][ $started['document_id'] ]['labels'],
			'Only the property Cortext has no match for is listed as one it doesn\'t have.'
		);
		$skipped = (array) $properties_done['collections'][0]['skipped'];
		$this->assertSame( array( 'relation' => 1 ), $skipped[ Report::PROPERTY_NOT_IMPORTED ]['kinds'], 'They count for the collection too.' );
		$this->assertSame( array( 'rollup' => 1 ), $skipped[ Report::VALUES_ONLY ]['kinds'] );
		$this->assertSame(
			array( 'Estimate', 'Notes', 'Project count' ),
			array_map( static fn( int $id ): string => (string) get_post_field( 'post_title', $id ), Document::collection_field_ids( $started['document_id'] ) )
		);
		$this->assertSame( 'content', $this->tick( $started['job_id'] )['phase'], 'No links to write.' );
	}

	public function test_a_relation_pairs_with_a_collection_imported_before(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$projects_job         = $this->start_import( array( self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $projects_job['job_id'] );
		$projects = $projects_job['document_id'];
		$estimate = $this->field_named( $projects, 'Total estimate' );
		$this->assertSame( 'number', get_post_meta( $estimate, 'type', true ), 'Without Tasks, the rollup comes in as its values.' );
		$this->assertEquals( 4, get_post_meta( $this->row_id( 'project-1' ), Relations::meta_key( $this->field_named( $projects, 'Notes total' ) ), true ) );
		$names = $this->field_named( $projects, 'Task names' );
		$this->assertSame( 'text', get_post_meta( $names, 'type', true ), 'A list of titles comes in as text.' );
		$this->assertSame( sprintf( 'Task %s, Task %s', self::row_page_id( 1, 1 ), self::row_page_id( 1, 2 ) ), get_post_meta( $this->row_id( 'project-1' ), Relations::meta_key( $names ), true ) );

		$started = $this->start_import();
		$this->assertSame( array(), $this->tick( $started['job_id'] )['notes'] );
		$tasks         = $started['document_id'];
		$project_field = $this->field_named( $tasks, 'Project' );
		$tasks_field   = $this->field_named( $projects, 'Tasks' );
		$this->assertSame( (string) $projects, (string) get_post_meta( $project_field, 'related_collection_id', true ) );
		$this->assertSame( (string) $tasks_field, (string) get_post_meta( $project_field, 'relation_reverse_field_id', true ) );
		$this->assertSame( 'Lb>]', get_post_meta( $tasks_field, Importer::META_FIELD_PROPERTY_ID, true ) );
		$this->assertSame( '1', get_post_meta( $tasks_field, 'relation_multiple', true ) );
		$this->assertSame( 'count', get_post_meta( $this->field_named( $tasks, 'Project count' ), 'rollup_aggregator', true ) );

		$this->tick_until_done( $started['job_id'] );

		$task_1    = $this->row_id( self::row_page_id( 1, 1 ) );
		$task_2    = $this->row_id( self::row_page_id( 1, 2 ) );
		$project_1 = $this->row_id( 'project-1' );
		$this->assertSame( array( $project_1 ), Relations::relation_values( $task_1, $project_field ) );
		$this->assertSame( array( $project_1, $this->row_id( 'project-2' ) ), Relations::relation_values( $task_2, $project_field ) );

		// Projects alone again: its side of the pair, created second, writes
		// its links since Tasks isn't in the import, and its rollups read
		// the Tasks properties.
		$fields = Document::collection_field_ids( $tasks );
		$again  = $this->start_import( array( self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $again['job_id'] );

		$this->assertSame( $fields, Document::collection_field_ids( $tasks ), 'No second pair.' );
		$this->assertSame( array( $task_1, $task_2 ), Relations::relation_values( $project_1, $tasks_field ) );
		$this->assertSame( $estimate, $this->field_named( $projects, 'Total estimate' ), 'The values become the rollup, so views showing them keep it.' );
		$this->assertSame( 'rollup', get_post_meta( $estimate, 'type', true ) );
		$this->assertSame( (string) $this->field_named( $tasks, 'Estimate' ), (string) get_post_meta( $estimate, 'rollup_target_field_id', true ) );
		$this->assertSame( 'title', get_post_meta( $names, 'rollup_target_type', true ), 'A rollup of the titles turns live the same way.' );
	}

	public function test_values_a_formula_reads_become_a_rollup_the_formula_keeps_reading(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$projects_job         = $this->start_import( array( self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $projects_job['job_id'] );
		$projects = $projects_job['document_id'];
		$estimate = $this->field_named( $projects, 'Total estimate' );
		$request  = new WP_REST_Request( 'POST', "/cortext/v1/collections/{$projects}/fields" );
		$request->set_body_params(
			array(
				'title'      => 'Twice the estimate',
				'type'       => 'formula',
				'expression' => 'prop("Total estimate") * 2',
			)
		);
		$this->assertSame( 201, rest_do_request( $request )->get_status() );

		$both = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $both['job_id'] );

		$this->assertSame( 'rollup', get_post_meta( $estimate, 'type', true ) );
		$twice = $this->field_named( $projects, 'Twice the estimate' );
		$this->assertSame( '1', get_post_meta( $twice, 'formula_is_volatile', true ), 'The formula now reads the rollup.' );
		$hours = $this->field_named( $both['collections'][0]['document_id'], 'Estimate' );
		update_post_meta( $this->row_id( self::row_page_id( 1, 1 ) ), Relations::meta_key( $hours ), 3 );
		update_post_meta( $this->row_id( self::row_page_id( 1, 2 ) ), Relations::meta_key( $hours ), 4 );
		$project = get_post( $this->row_id( 'project-1' ) );
		// WorDBless doesn't run the SQL that fills in the Projects side.
		foreach ( array( self::row_page_id( 1, 1 ), self::row_page_id( 1, 2 ) ) as $task ) {
			add_post_meta( $project->ID, Relations::meta_key( $this->field_named( $projects, 'Tasks' ) ), (string) $this->row_id( $task ) );
		}
		$this->assertEquals( 7, ( new RowsController() )->rollup_value( $project->ID, $estimate ) );
		$this->assertEquals( 14, FormulaMaterializer::formula_value( $project, $twice ), 'It follows the tasks the rollup reads.' );
	}

	public function test_a_collection_imported_later_pairs_with_one_imported_before(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$tasks_job            = $this->start_import();
		$this->tick_until_done( $tasks_job['job_id'] );
		$tasks = $tasks_job['document_id'];

		$started = $this->start_import( array( self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $started['job_id'] );
		$projects      = $started['document_id'];
		$tasks_field   = $this->field_named( $projects, 'Tasks' );
		$project_field = $this->field_named( $tasks, 'Project' );
		$this->assertSame( (string) $project_field, (string) get_post_meta( $tasks_field, 'relation_reverse_field_id', true ) );
		$this->assertSame( 'SB[u', get_post_meta( $project_field, Importer::META_FIELD_PROPERTY_ID, true ) );

		$task_1    = $this->row_id( self::row_page_id( 1, 1 ) );
		$task_2    = $this->row_id( self::row_page_id( 1, 2 ) );
		$project_1 = $this->row_id( 'project-1' );
		$this->assertSame( array( $task_1, $task_2 ), Relations::relation_values( $project_1, $tasks_field ) );

		// Tasks alone again writes its side, created second, too.
		$fields          = Document::collection_field_ids( $projects );
		$this->next_page = 0;
		$this->tick_until_done( $this->start_import()['job_id'] );

		$this->assertSame( $fields, Document::collection_field_ids( $projects ), 'No second pair.' );
		$this->assertSame( array( $project_1 ), Relations::relation_values( $task_1, $project_field ) );
	}

	/**
	 * A relation to a collection that can't follow Notion stays a note.
	 *
	 * @dataProvider unfollowable_targets
	 *
	 * @param string $state How the earlier collection can't follow Notion.
	 */
	public function test_a_relation_to_a_collection_that_cant_follow_notion_is_noted( string $state ): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$projects_job         = $this->start_import( array( self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $projects_job['job_id'] );
		$projects = $projects_job['document_id'];
		$fields   = Document::collection_field_ids( $projects );

		if ( 'locked' === $state ) {
			DocumentFreeze::freeze( $projects );
		} elseif ( 'forbidden' === $state ) {
			add_filter(
				'map_meta_cap',
				static fn( array $caps, string $cap, int $user_id, array $args ): array => 'edit_post' === $cap && (int) ( $args[0] ?? 0 ) === $projects ? array( 'do_not_allow' ) : $caps,
				10,
				4
			);
		} else {
			$this->hide( $projects, $state );
		}

		$started = $this->start_import();
		$this->tick( $started['job_id'] );
		$causes = $this->property_causes( $started['job_id'], $started['document_id'] );

		// One in Trash isn't found, so importing Projects again brings a
		// copy the relation can link to; the others stay as they are.
		$this->assertSame(
			array(
				'cause'  => 'trash' === $state ? 'relation_target_not_imported' : 'relation_target_unavailable',
				'label'  => 'Project',
				'detail' => 'Projects',
			),
			$causes[0]
		);
		$this->assertSame( $fields, Document::collection_field_ids( $projects ) );
	}

	public static function unfollowable_targets(): array {
		return array(
			'in Trash'  => array( 'trash' ),
			'archived'  => array( 'crtxt_archived' ),
			'locked'    => array( 'locked' ),
			'forbidden' => array( 'forbidden' ),
		);
	}

	/**
	 * A relation waits while another import may still be bringing in the
	 * target's rows, and pairs once that import writes links or content.
	 *
	 * @dataProvider other_import_phases
	 *
	 * @param string $phase    The other import's phase.
	 * @param bool   $all_rows Whether every row of the target is in by then.
	 */
	public function test_a_relation_waits_for_the_rows_another_import_is_bringing_in( string $phase, bool $all_rows ): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$projects_job         = $this->start_import( array( self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $projects_job['job_id'] );
		$option        = "cortext_notion_import_{$projects_job['job_id']}";
		$job           = get_option( $option );
		$job['status'] = 'running';
		$job['phase']  = $phase;
		update_option( $option, $job, false );

		$started = $this->start_import();
		$this->tick( $started['job_id'] );
		$causes = $this->property_causes( $started['job_id'], $started['document_id'] );

		if ( $all_rows ) {
			$this->assertSame( array(), $causes );
			$this->assertSame( (string) $projects_job['document_id'], (string) get_post_meta( $this->field_named( $started['document_id'], 'Project' ), 'related_collection_id', true ) );
		} else {
			$this->assertSame( 'relation_target_unavailable', $causes[0]['cause'] );
		}
	}

	public static function other_import_phases(): array {
		return array(
			'pages'      => array( 'pages', false ),
			'properties' => array( 'properties', false ),
			'views'      => array( 'views', false ),
			'rows'       => array( 'rows', false ),
			'relations'  => array( 'relations', true ),
			'content'    => array( 'content', true ),
		);
	}

	public function test_a_relation_to_a_collection_paired_with_another_copy_is_noted(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$both                 = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $both['job_id'] );
		$projects = $both['collections'][1]['document_id'];
		$fields   = Document::collection_field_ids( $projects );
		$this->hide( $both['collections'][0]['document_id'], 'trash' );

		$this->next_page = 0;
		$started         = $this->start_import();
		$this->tick( $started['job_id'] );
		$causes = $this->property_causes( $started['job_id'], $started['document_id'] );

		$this->assertSame( array( 'Project', 'relation_target_unavailable' ), array( $causes[0]['label'], $causes[0]['cause'] ) );
		$this->assertSame( $fields, Document::collection_field_ids( $projects ), 'Projects keeps its one Tasks property.' );
	}

	public function test_a_one_way_relation_to_a_collection_imported_before_gets_a_reverse_property(): void {
		$projects_job = $this->start_import( array( self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $projects_job['job_id'] );
		$projects     = $projects_job['document_id'];
		$this->schema = array(
			'Sprint' => array(
				'id'       => 'spr',
				'type'     => 'relation',
				'relation' => array(
					'data_source_id'  => self::PROJECTS_SOURCE_ID,
					'type'            => 'single_property',
					'single_property' => array(),
				),
			),
		);

		$started = $this->start_import();
		$this->assertSame( array(), $this->tick( $started['job_id'] )['notes'] );

		$sprint  = $this->field_named( $started['document_id'], 'Sprint' );
		$reverse = $this->field_named( $projects, 'Related Tasks' );
		$this->assertSame( (string) $reverse, (string) get_post_meta( $sprint, 'relation_reverse_field_id', true ) );
		$this->assertSame( '', get_post_meta( $reverse, Importer::META_FIELD_PROPERTY_ID, true ) );
	}

	public function test_links_into_a_collection_that_cant_follow_notion_stay_as_they_are(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$both                 = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $both['job_id'] );
		$project_field = $this->field_named( $both['collections'][0]['document_id'], 'Project' );
		$task_1        = $this->row_id( self::row_page_id( 1, 1 ) );
		DocumentFreeze::freeze( $both['collections'][1]['document_id'] );

		$this->values[ self::row_page_id( 1, 1 ) ] = array(
			'Project' => array(
				'id'       => 'SB%5Bu',
				'type'     => 'relation',
				'relation' => array( array( 'id' => 'project-2' ) ),
				'has_more' => false,
			),
		);
		$this->next_page                           = 0;
		$this->tick_until_done( $this->start_import()['job_id'] );

		$this->assertSame( array( $this->row_id( 'project-1' ) ), Relations::relation_values( $task_1, $project_field ), 'Projects is locked.' );
	}

	public function test_links_spread_over_several_ticks_when_time_runs_out(): void {
		add_filter( 'cortext_notion_content_tick_seconds', '__return_zero' );
		$this->with_relations = true;
		$this->query_pages    = 1;
		$started              = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );

		$relation_ticks = 0;
		do {
			$state           = $this->tick( $started['job_id'] );
			$relation_ticks += 'relations' === $state['phase'] ? 1 : 0;
		} while ( 'running' === $state['status'] && 'content' !== $state['phase'] );

		$this->assertGreaterThan( 1, $relation_ticks, 'One link or request per tick on a zero budget.' );
		$project_field = $this->field_named( $started['collections'][0]['document_id'], 'Project' );
		$this->assertSame(
			array( $this->row_id( 'project-1' ), $this->row_id( 'project-2' ) ),
			Relations::relation_values( $this->row_id( self::row_page_id( 1, 2 ) ), $project_field )
		);
	}

	public function test_importing_again_follows_notion_links_and_keeps_the_order(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$first                = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $first['job_id'] );
		$tasks         = $first['collections'][0]['document_id'];
		$project_field = $this->field_named( $tasks, 'Project' );
		$order         = array_reverse( Document::collection_field_ids( $tasks ) );
		( new Documents() )->save(
			array(
				'id'     => $tasks,
				'fields' => $order,
			)
		);

		$this->values[ self::row_page_id( 1, 1 ) ] = array(
			'Project' => array(
				'id'       => 'SB%5Bu',
				'type'     => 'relation',
				'relation' => array(),
				'has_more' => false,
			),
		);
		$this->next_page                           = 0;
		$again                                     = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $again['job_id'] );

		$this->assertSame( $tasks, $again['collections'][0]['document_id'] );
		$this->assertSame( array(), Relations::relation_values( $this->row_id( self::row_page_id( 1, 1 ) ), $project_field ), 'The link Notion dropped is gone.' );
		$this->assertSame(
			array( $this->row_id( 'project-1' ), $this->row_id( 'project-2' ) ),
			Relations::relation_values( $this->row_id( self::row_page_id( 1, 2 ) ), $project_field ),
			'The links Notion kept stay.'
		);
		$this->assertSame( $order, Document::collection_field_ids( $tasks ), 'The properties keep the order they have in Cortext.' );
	}

	public function test_a_row_whose_only_change_is_its_links_counts_as_updated(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$this->tick_until_done( $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) )['job_id'] );

		$this->next_page = 0;
		$unchanged       = $this->tick_until_done( $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) )['job_id'] );
		$this->assertSame( array( 0, 0 ), array_column( $unchanged['collections'], 'updated' ), 'Links that didn\'t change aren\'t an update.' );

		$this->values[ self::row_page_id( 1, 1 ) ] = array(
			'Project' => array(
				'id'       => 'SB%5Bu',
				'type'     => 'relation',
				'relation' => array( array( 'id' => 'project-2' ) ),
				'has_more' => false,
			),
		);
		$this->next_page                           = 0;
		$relinked                                  = $this->tick_until_done( $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) )['job_id'] );
		$this->assertSame( array( 1, 0 ), array_column( $relinked['collections'], 'updated' ) );
		$this->assertSame( 1, $relinked['updated'] );
	}

	public function test_a_linked_row_in_trash_doesnt_stop_the_other_links(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$first                = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $first['job_id'] );
		$project_field = $this->field_named( $first['collections'][0]['document_id'], 'Project' );
		$this->assertNotFalse( wp_trash_post( $this->row_id( 'project-1' ) ) );

		$this->next_page = 0;
		$again           = $this->tick_until_done( $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) )['job_id'] );

		$this->assertSame( 'done', $again['status'] );
		$this->assertSame(
			array( $this->row_id( 'project-1' ), $this->row_id( 'project-2' ) ),
			Relations::relation_values( $this->row_id( self::row_page_id( 1, 2 ) ), $project_field ),
			'The link to the row in Trash stays for a restore, the rest come in.'
		);
		$this->assertSame( 0, $again['updated'], 'A link to a row in Trash is not a change.' );
		$this->assertArrayNotHasKey( 'relation', (array) $again['skipped'] );
	}

	public function test_importing_other_link_changes_keeps_a_link_to_a_row_in_trash(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$started              = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$this->assertSame( 'done', $this->tick_until_done( $started['job_id'] )['status'] );
		$project_field = $this->field_named( $started['collections'][0]['document_id'], 'Project' );
		$task_2        = $this->row_id( self::row_page_id( 1, 2 ) );
		$project_1     = $this->row_id( 'project-1' );
		$this->assertNotFalse( wp_trash_post( $project_1 ) );

		// Notion now links only project-1, which is in Trash here.
		$changed = ( new Importer() )->import_relation( $task_2, $project_field, array( 'project-1' ) );

		$this->assertTrue( $changed, 'Dropping project-2 is a change.' );
		$this->assertSame( array( $project_1 ), Relations::relation_values( $task_2, $project_field ), 'project-2 goes, the link to the row in Trash stays.' );
	}

	public function test_formulas_come_in_translated_or_as_their_values(): void {
		// Every property added re-saves the collection's body, which
		// WorDBless would slash once more each time.
		$this->install_database_slashing();
		$this->with_formulas = true;
		$this->query_pages   = 1;
		$started             = $this->start_import();
		$tasks               = $started['document_id'];
		$this->assertSame( 'properties', $started['phase'] );
		$this->tick( $started['job_id'] );

		$label = $this->field_named( $tasks, 'Label' );
		$this->assertSame( 'formula', get_post_meta( $label, 'type', true ) );
		$this->assertSame( 'prop("Title") + "!"', get_post_meta( $label, 'expression', true ), 'The title is Title in Cortext.' );
		$this->assertSame( 'formula', get_post_meta( $this->field_named( $tasks, 'Quadruple' ), 'type', true ), 'A formula reading a later one comes in too.' );

		$overdue = $this->field_named( $tasks, 'Overdue' );
		$this->assertSame( 'checkbox', get_post_meta( $overdue, 'type', true ), 'An expression Cortext can\'t run keeps the type of its values.' );
		$this->assertSame(
			array(
				array(
					'cause'  => 'formula_static',
					'label'  => 'Overdue',
					'detail' => 'Unknown function: link',
				),
				array(
					'cause'  => 'formula_static',
					'label'  => 'Maker',
					'detail' => 'It reads a property Cortext formulas can\'t read.',
				),
			),
			$this->property_causes( $started['job_id'], $tasks, Report::VALUES_ONLY ),
			'Formulas don\'t read people, so Maker keeps its values. Each says why.'
		);
		$this->assertSame(
			'dateBetween(now(), prop("Created"), "days")',
			get_post_meta( $this->field_named( $tasks, 'Age' ), 'expression', true ),
			'The import keeps when a page was made, so Age reads Created.'
		);
		$this->assertNotContains(
			'formula',
			array_keys( $this->job_report( $started['job_id'] )[ Report::UNSUPPORTED_PROPERTY ]['kinds'] ?? array() ),
			'A formula kept as values left nothing out.'
		);
		$this->assertSame( 'formula', get_post_meta( $this->field_named( $tasks, 'Late' ), 'type', true ), 'A formula reading one kept as values still comes in.' );
		$this->assertSame(
			array( 'Quadruple', 'Double', 'Label', 'Overdue', 'Late', 'Age', 'Maker', 'Made by', 'Hours', 'Owners', 'Stage', 'Key' ),
			array_map( static fn( int $id ): string => (string) get_post_field( 'post_title', $id ), Document::collection_field_ids( $tasks ) )
		);

		$this->tick( $started['job_id'] );

		$row = $this->row_id( self::row_page_id( 1, 1 ) );
		$this->assertEquals( 4, get_post_meta( $row, 'field-' . $this->field_named( $tasks, 'Double' ), true ) );
		$this->assertEquals( 8, get_post_meta( $row, 'field-' . $this->field_named( $tasks, 'Quadruple' ), true ) );
		$this->assertSame( 'Row 1.1!', get_post_meta( $row, "field-{$label}", true ) );
		$this->assertTrue( (bool) get_post_meta( $row, "field-{$overdue}", true ) );
		$this->assertFalse( (bool) get_post_meta( $this->row_id( self::row_page_id( 1, 2 ) ), "field-{$overdue}", true ) );
		$this->assertSame( 'late', get_post_meta( $row, 'field-' . $this->field_named( $tasks, 'Late' ), true ) );
		$owners = $this->field_named( $tasks, 'Owners' );
		$this->assertSame( 'person', get_post_meta( $owners, 'type', true ) );
		$this->assertSame( array( 'Ada', 'Grace' ), array_column( PersonGuests::read( $row, $owners ), 'name' ), 'People Notion shares no email for come in as guests.' );
	}

	/**
	 * A preview lists the same properties the import then leaves out.
	 *
	 * @dataProvider previewed_imports
	 *
	 * @param string   $knob            Fixture to turn on.
	 * @param string[] $data_source_ids Data sources picked together.
	 */
	public function test_a_preview_foresees_what_the_import_leaves_out_of_properties( string $knob, array $data_source_ids ): void {
		if ( 'with_formulas' === $knob ) {
			// As in the formulas test: every property added re-saves the
			// collection's body, which WorDBless would slash once more.
			$this->install_database_slashing();
		}
		$this->{$knob}     = true;
		$this->query_pages = 1;
		$before            = count( $this->documents_and_fields() );

		$preview = $this->preview( $data_source_ids );

		$this->assertCount( $before, $this->documents_and_fields(), 'A preview writes nothing.' );
		$this->assertSame( $data_source_ids, array_column( $preview['collections'], 'data_source_id' ) );
		$this->assertNotSame( array(), $preview['skipped'] );

		$started = $this->start_import( $data_source_ids );
		$this->tick_until_done( $started['job_id'] );
		$documents = array_column( $started['collections'], 'document_id', 'data_source_id' );

		$this->assertSame(
			$this->property_losses( $this->job_report( $started['job_id'] ), array_flip( $documents ) ),
			$this->previewed_losses( $preview )
		);
	}

	public static function previewed_imports(): array {
		return array(
			'relations and rollups'           => array( 'with_relations', array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) ),
			'a relation to a collection left' => array( 'with_relations', array( self::DATA_SOURCE_ID ) ),
			'formulas'                        => array( 'with_formulas', array( self::DATA_SOURCE_ID ) ),
		);
	}

	public function test_a_preview_compiles_formulas_that_read_the_documents_a_relation_links_to(): void {
		$this->with_relations         = true;
		$this->with_relation_formulas = true;
		$this->query_pages            = 1;

		$preview = $this->preview( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );

		$labels = array_merge(
			...array_map(
				static fn( array $document ): array => $document['labels'],
				array_merge( ...array_column( array_filter( $preview['skipped'], static fn( array $group ): bool => Report::VALUES_ONLY === $group['reason'] ), 'documents' ) )
			)
		);
		$this->assertNotContains( 'Estimated', $labels, 'A formula reading the linked Tasks compiles.' );
		$this->assertContains( 'Task titles', $labels, 'The linked title keeps its Notion name, so this one keeps its values.' );
	}

	public function test_formulas_read_rollups_and_rollups_read_formulas(): void {
		$this->with_relations         = true;
		$this->with_formulas          = true;
		$this->with_relation_formulas = true;
		$this->query_pages            = 1;

		$preview = $this->preview( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$started = $this->start_import( array( self::DATA_SOURCE_ID, self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $started['job_id'] );
		$tasks    = $started['collections'][0]['document_id'];
		$projects = $started['collections'][1]['document_id'];

		$twice = $this->field_named( $projects, 'Twice the estimate' );
		$this->assertSame( 'formula', get_post_meta( $twice, 'type', true ), 'A formula reading a rollup comes in live.' );
		$this->assertSame( 'number', get_post_meta( $twice, 'formula_result_type', true ) );
		$doubles = $this->field_named( $projects, 'Doubles' );
		$this->assertSame( 'rollup', get_post_meta( $doubles, 'type', true ), 'A rollup reading a formula waits for it.' );
		$this->assertSame( (string) $this->field_named( $tasks, 'Double' ), (string) get_post_meta( $doubles, 'rollup_target_field_id', true ) );

		$labels = array_column( $this->property_causes( $started['job_id'], $projects, Report::VALUES_ONLY ), 'label' );
		$this->assertNotContains( 'Twice the estimate', $labels );
		$this->assertNotContains( 'Doubles', $labels );
		$this->assertSame(
			$this->property_losses( $this->job_report( $started['job_id'] ), array_flip( array_column( $started['collections'], 'document_id', 'data_source_id' ) ) ),
			$this->previewed_losses( $preview ),
			'The preview creates them in the same order.'
		);
	}

	public function test_a_preview_of_an_update_starts_from_the_fields_the_collection_has(): void {
		// As in the formulas test: every property added re-saves the
		// collection's body, which WorDBless would slash once more.
		$this->install_database_slashing();
		$this->with_formulas = true;
		$this->query_pages   = 1;
		$this->import_all();
		$this->with_relations = true;

		$preview = $this->preview( array( self::DATA_SOURCE_ID ) );

		$this->assertTrue( $preview['collections'][0]['updating'] );
		$this->assertNotSame( array(), $preview['skipped'], 'The relations Notion gained link to a collection that isn\'t picked.' );
		$started = $this->start_import();
		$this->tick_until_done( $started['job_id'] );
		$this->assertSame(
			$this->property_losses( $this->job_report( $started['job_id'] ), array( $started['document_id'] => self::DATA_SOURCE_ID ) ),
			$this->previewed_losses( $preview )
		);
	}

	public function test_a_preview_pairs_relations_with_a_collection_imported_before(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$this->tick_until_done( $this->start_import( array( self::PROJECTS_SOURCE_ID ) )['job_id'] );

		// Reads the side of the pair the import adds to Projects.
		$this->schema = array( 'Project tasks' => self::rollup_property( 'pt', 'show_original', 'SB%5Bu', 'Project', 'Lb%3E%5D', 'Tasks' ) );

		$preview = $this->preview( array( self::DATA_SOURCE_ID ) );

		$this->assertSame( array(), $this->previewed_losses( $preview )[ Report::PROPERTY_NOT_IMPORTED ] ?? array() );
		$this->assertFalse( $preview['collections'][0]['updating'] );
		$started = $this->start_import();
		$this->tick_until_done( $started['job_id'] );
		$this->assertSame( 'rollup', get_post_meta( $this->field_named( $started['document_id'], 'Project tasks' ), 'type', true ) );
	}

	public function test_a_preview_counts_on_collections_an_earlier_import_brings_in(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;

		$preview = $this->preview( array( self::PROJECTS_SOURCE_ID ), array( self::DATA_SOURCE_ID ) );

		$this->assertSame( array( self::PROJECTS_SOURCE_ID ), array_column( $preview['collections'], 'data_source_id' ) );
		$this->assertCount( 0, $this->documents_and_fields(), 'A preview writes nothing.' );
		$this->assertNotSame(
			$this->previewed_losses( $this->preview( array( self::PROJECTS_SOURCE_ID ) ) ),
			$this->previewed_losses( $preview ),
			'Without Tasks coming, its relation would be left out.'
		);

		$this->tick_until_done( $this->start_import( array( self::DATA_SOURCE_ID ) )['job_id'] );
		$started = $this->start_import( array( self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $started['job_id'] );
		$this->assertSame(
			$this->property_losses( $this->job_report( $started['job_id'] ), array( $started['document_id'] => self::PROJECTS_SOURCE_ID ) ),
			$this->previewed_losses( $preview ),
			'Tasks comes in first, so Projects links to it; what Tasks leaves out is its own import\'s.'
		);
	}

	public function test_a_preview_doesnt_count_on_an_earlier_copy_that_cant_follow_notion(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$tasks                = $this->start_import();
		$this->tick_until_done( $tasks['job_id'] );
		DocumentFreeze::freeze( $tasks['document_id'] );

		$causes = $this->previewed_losses( $this->preview( array( self::PROJECTS_SOURCE_ID ), array( self::DATA_SOURCE_ID ) ) )[ Report::PROPERTY_NOT_IMPORTED ][ self::PROJECTS_SOURCE_ID ]['causes'];

		$this->assertSame( 'relation_target_unavailable', $causes[0]['cause'] );
	}

	public function test_a_preview_names_a_collection_that_cant_take_links(): void {
		$this->with_relations = true;
		$this->query_pages    = 1;
		$projects             = $this->start_import( array( self::PROJECTS_SOURCE_ID ) );
		$this->tick_until_done( $projects['job_id'] );
		DocumentFreeze::freeze( $projects['document_id'] );

		$causes = $this->previewed_losses( $this->preview( array( self::DATA_SOURCE_ID ) ) )[ Report::PROPERTY_NOT_IMPORTED ][ self::DATA_SOURCE_ID ]['causes'];

		$this->assertSame(
			array(
				'cause'  => 'relation_target_unavailable',
				'label'  => 'Project',
				'detail' => 'Projects',
			),
			$causes[0]
		);
	}

	public function test_a_preview_says_why_a_collection_cant_be_updated(): void {
		$first = $this->import_all();
		$this->hide( $first['document_id'], 'crtxt_archived' );

		$preview = $this->preview( array( self::DATA_SOURCE_ID ) );

		$this->assertTrue( $preview['collections'][0]['updating'] );
		$this->assertSame( '“Tasks” was imported before and is archived. Unarchive it to import it again.', $preview['collections'][0]['blocked'] );
	}

	public function test_a_preview_fails_like_start_when_a_data_source_cant_be_read(): void {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/import/preview' );
		$request->set_param( 'data_source_ids', array( self::MISSING_SOURCE_ID ) );

		$this->assertSame( $this->start_response( array( self::MISSING_SOURCE_ID ) )->get_status(), rest_do_request( $request )->get_status() );
	}

	public function test_a_status_comes_in_as_a_select_with_its_options_and_colors(): void {
		$this->install_database_slashing();
		$this->with_formulas = true;
		$this->query_pages   = 1;
		$started             = $this->start_import();
		$stage               = $this->field_named( $started['document_id'], 'Stage' );

		$this->assertSame( 'select', get_post_meta( $stage, 'type', true ) );
		$this->assertSame(
			array(
				array(
					'value' => 'To do',
					'label' => 'To do',
					'color' => 'gray',
				),
				array(
					'value' => 'Doing',
					'label' => 'Doing',
					'color' => 'blue',
				),
			),
			array_map(
				static fn( array $option ): array => array_intersect_key( $option, array_flip( array( 'value', 'label', 'color' ) ) ),
				json_decode( (string) get_post_meta( $stage, 'options', true ), true )
			)
		);

		$this->tick_until_done( $started['job_id'] );
		$this->assertSame( 'Doing', get_post_meta( $this->row_id( self::row_page_id( 1, 1 ) ), "field-{$stage}", true ) );
	}

	public function test_places_bring_their_text_and_coordinates(): void {
		$place  = static fn( ?array $value ): array => array(
			'id'    => 'plce',
			'type'  => 'place',
			'place' => $value,
		);
		$named  = self::row_page_id( 1, 1 );
		$street = self::row_page_id( 1, 2 );
		$bare   = self::row_page_id( 2, 1 );
		$empty  = self::row_page_id( 2, 2 );

		$this->schema['Office']            = array(
			'id'    => 'plce',
			'type'  => 'place',
			'place' => array(),
		);
		$this->values[ $named ]['Office']  = $place(
			array(
				'lat'             => 37.7749,
				'lon'             => -122.4194,
				'name'            => 'San Francisco',
				'address'         => 'California, United States',
				'google_place_id' => null,
			)
		);
		$this->values[ $street ]['Office'] = $place(
			array(
				'lat'     => 40.4168,
				'lon'     => -3.7038,
				'name'    => null,
				'address' => 'Puerta del Sol, Madrid',
			)
		);
		$this->values[ $bare ]['Office']   = $place(
			array(
				'lat' => 48.8566,
				'lon' => 2.3522,
			)
		);
		$this->values[ $empty ]['Office']  = $place( null );

		$done   = $this->import_all();
		$office = $this->field_for( $done['document_id'], 'plce' );
		$coords = PlaceValue::coords_key( $office );

		$this->assertSame( PlaceValue::TYPE, get_post_meta( $office, 'type', true ) );
		$this->assertArrayNotHasKey( 'place', (array) ( ( (array) $done['skipped'] )[ Report::UNSUPPORTED_PROPERTY ]['kinds'] ?? array() ) );
		$expected = array(
			$named  => array( 'San Francisco', '37.7749,-122.4194' ),
			$street => array( 'Puerta del Sol, Madrid', '40.4168,-3.7038' ),
			$bare   => array( '48.8566, 2.3522', '48.8566,2.3522' ),
			$empty  => array( '', '' ),
		);
		foreach ( $expected as $page => [ $text, $point ] ) {
			$row_id = $this->row_id( $page );
			$this->assertSame( $text, get_post_meta( $row_id, "field-{$office}", true ), $page );
			$this->assertSame( $point, get_post_meta( $row_id, $coords, true ), $page );
		}

		// A place without a name goes by its address, which isn't kept twice.
		$address = PlaceValue::address_key( $office );
		$this->assertSame( 'California, United States', get_post_meta( $this->row_id( $named ), $address, true ) );
		$this->assertSame( '', get_post_meta( $this->row_id( $street ), $address, true ) );

		// Moved in Notion: the coordinates follow on the next import.
		$this->values[ $named ]['Office']['place']['lat'] = 37.8;
		$this->import_all();
		$this->assertSame( '37.8,-122.4194', get_post_meta( $this->row_id( $named ), $coords, true ) );
	}

	public function test_a_property_made_a_place_in_cortext_keeps_its_coordinates_until_its_text_changes(): void {
		$text = static fn( string $value ): array => array(
			'id'        => 'offc',
			'type'      => 'rich_text',
			'rich_text' => array( array( 'plain_text' => $value ) ),
		);
		$page = self::row_page_id( 1, 1 );

		$this->schema['Office']          = array(
			'id'        => 'offc',
			'type'      => 'rich_text',
			'rich_text' => array(),
		);
		$this->values[ $page ]['Office'] = $text( 'Madrid' );
		$done                            = $this->import_all();
		$office                          = $this->field_for( $done['document_id'], 'offc' );
		$coords                          = PlaceValue::coords_key( $office );
		update_post_meta( $office, 'type', PlaceValue::TYPE );
		update_post_meta( $this->row_id( $page ), $coords, '40.4168,-3.7038' );

		$this->import_all();
		$this->assertSame( '40.4168,-3.7038', get_post_meta( $this->row_id( $page ), $coords, true ) );

		$this->values[ $page ]['Office'] = $text( 'Porto' );
		$this->import_all();
		$this->assertSame( 'Porto', get_post_meta( $this->row_id( $page ), "field-{$office}", true ) );
		$this->assertSame( array(), get_post_meta( $this->row_id( $page ), $coords, false ) );
	}

	public function test_a_place_made_a_list_in_cortext_keeps_its_details_until_its_text_changes(): void {
		( new PlaceValue() )->register();
		$fields = new FieldsController();
		$type   = static function ( int $field_id, string $type ) use ( $fields ): void {
			$request = new WP_REST_Request( 'POST' );
			$request->set_param( 'field_id', $field_id );
			$request->set_param( 'type', $type );
			$fields->convert( $request );
		};
		$page   = self::row_page_id( 1, 1 );

		$this->schema['Office']          = array(
			'id'    => 'plce',
			'type'  => 'place',
			'place' => array(),
		);
		$this->values[ $page ]['Office'] = array(
			'id'    => 'plce',
			'type'  => 'place',
			'place' => array(
				'name'    => 'Prado',
				'address' => 'Calle de Ruiz de Alarcon 23',
				'lat'     => 40.4138,
				'lon'     => -3.6921,
			),
		);
		$done                            = $this->import_all();
		$office                          = $this->field_for( $done['document_id'], 'plce' );
		$row_id                          = $this->row_id( $page );
		$address                         = PlaceValue::address_key( $office );
		$type( $office, 'multiselect' );

		$this->titles[ $page ] = 'Renamed in Notion';
		$this->import_all();
		$this->assertSame( 'Renamed in Notion', get_post_field( 'post_title', $row_id ) );
		$this->assertSame( array( 'Prado' ), get_post_meta( $row_id, "field-{$office}", false ) );
		$this->assertSame( 'Calle de Ruiz de Alarcon 23', get_post_meta( $row_id, $address, true ) );
		$this->assertSame( '40.4138,-3.6921', get_post_meta( $row_id, PlaceValue::coords_key( $office ), true ) );

		$this->values[ $page ]['Office']['place']['name'] = 'Thyssen';
		$this->import_all();
		$this->assertSame( array( 'Thyssen' ), get_post_meta( $row_id, "field-{$office}", false ) );
		$this->assertSame( '', get_post_meta( $row_id, $address, true ) );
	}

	public function test_a_list_made_a_place_in_cortext_keeps_its_coordinates_on_reimport(): void {
		$page = self::row_page_id( 1, 1 );

		$this->schema['Offices']          = array(
			'id'           => 'offs',
			'type'         => 'multi_select',
			'multi_select' => array(
				'options' => array(
					array( 'name' => 'Madrid' ),
					array( 'name' => 'Porto' ),
				),
			),
		);
		$this->values[ $page ]['Offices'] = array(
			'id'           => 'offs',
			'type'         => 'multi_select',
			'multi_select' => array( array( 'name' => 'Madrid' ), array( 'name' => 'Porto' ) ),
		);
		$done                             = $this->import_all();
		$offices                          = $this->field_for( $done['document_id'], 'offs' );
		$coords                           = PlaceValue::coords_key( $offices );
		$row_id                           = $this->row_id( $page );
		update_post_meta( $offices, 'type', PlaceValue::TYPE );
		delete_post_meta( $row_id, "field-{$offices}" );
		update_post_meta( $row_id, "field-{$offices}", 'Madrid, Porto' );
		update_post_meta( $row_id, $coords, '40.4168,-3.7038' );

		$this->import_all();

		$this->assertSame( 'Madrid, Porto', get_post_meta( $row_id, "field-{$offices}", true ) );
		$this->assertSame( '40.4168,-3.7038', get_post_meta( $row_id, $coords, true ) );
	}

	public function test_notion_ids_keep_their_numbers_and_later_documents_follow_on(): void {
		// Numbers documents as they join a collection.
		$ids = new UniqueIdField();
		$ids->register();
		try {
			$this->install_database_slashing();
			$this->with_formulas = true;
			$this->query_pages   = 1;
			$started             = $this->start_import();
			$this->tick_until_done( $started['job_id'] );
			$key = $this->field_named( $started['document_id'], 'Key' );

			$this->assertSame( UniqueIdField::TYPE, get_post_meta( $key, 'type', true ) );
			$this->assertSame( 'TSK', get_post_meta( $key, UniqueIdField::PREFIX_META, true ) );
			$this->assertSame( '11', get_post_meta( $this->row_id( self::row_page_id( 1, 1 ) ), "field-{$key}", true ) );
			$this->assertSame( '12', get_post_meta( $this->row_id( self::row_page_id( 1, 2 ) ), "field-{$key}", true ) );

			$added = ( new \Cortext\Documents() )->save(
				array(
					'title'  => 'Added later',
					'status' => 'private',
					'trait'  => $started['document_id'],
				)
			);
			$this->assertSame( '13', get_post_meta( $added, "field-{$key}", true ) );
		} finally {
			remove_action( 'set_object_terms', array( $ids, 'number_new_members' ), 20 );
		}
	}

	public function test_a_notion_id_another_document_has_takes_the_next_number(): void {
		// Numbers documents as they join a collection.
		$ids = new UniqueIdField();
		$ids->register();
		try {
			$this->install_database_slashing();
			$this->with_formulas = true;
			$this->query_pages   = 1;
			$started             = $this->start_import();
			$this->tick_until_done( $started['job_id'] );
			$key   = $this->field_named( $started['document_id'], 'Key' );
			$added = ( new \Cortext\Documents() )->save(
				array(
					'title'  => 'Added later',
					'status' => 'private',
					'trait'  => $started['document_id'],
				)
			);
			$this->assertSame( '13', get_post_meta( $added, "field-{$key}", true ) );

			// Notion numbers two new rows 13 and 14; 13 is taken.
			foreach ( array(
				1 => 13,
				2 => 14,
			) as $i => $number ) {
				$this->values[ self::row_page_id( 2, $i ) ] = array(
					'Key' => array(
						'id'        => 'ky',
						'type'      => 'unique_id',
						'unique_id' => array(
							'prefix' => 'TSK',
							'number' => $number,
						),
					),
				);
			}
			$this->next_page   = 0;
			$this->query_pages = 2;
			$this->tick_until_done( $this->start_import()['job_id'] );

			$numbers = array_map(
				fn( string $page ): string => (string) get_post_meta( $this->row_id( $page ), "field-{$key}", true ),
				array( self::row_page_id( 1, 1 ), self::row_page_id( 1, 2 ), self::row_page_id( 2, 1 ), self::row_page_id( 2, 2 ) )
			);
			$this->assertSame( '13', get_post_meta( $added, "field-{$key}", true ), 'The document added in Cortext keeps its number.' );
			$this->assertSame( array( '11', '12' ), array_slice( $numbers, 0, 2 ) );
			$this->assertSame( '14', $numbers[3], 'A free Notion number is kept.' );
			$this->assertNotContains( $numbers[2], array( '', '11', '12', '13', '14' ), 'A taken one gets the next number.' );
		} finally {
			remove_action( 'set_object_terms', array( $ids, 'number_new_members' ), 20 );
		}
	}

	public function test_documents_added_in_cortext_get_a_number_when_notion_adds_an_id(): void {
		$this->install_database_slashing();
		$this->query_pages = 1;
		$started           = $this->start_import();
		$this->tick_until_done( $started['job_id'] );
		$added = ( new \Cortext\Documents() )->save(
			array(
				'title'  => 'Added later',
				'status' => 'private',
				'trait'  => $started['document_id'],
			)
		);

		$this->with_formulas = true;
		$this->next_page     = 0;
		$this->tick_until_done( $this->start_import()['job_id'] );
		$key = $this->field_named( $started['document_id'], 'Key' );

		$this->assertSame( '11', get_post_meta( $this->row_id( self::row_page_id( 1, 1 ) ), "field-{$key}", true ) );
		$this->assertSame( '13', get_post_meta( $added, "field-{$key}", true ), 'Numbered after Notion\'s highest.' );
	}

	public static function hidden_statuses(): array {
		return array(
			'archived' => array( 'crtxt_archived', 'Tasks was archived, so the import stopped.' ),
			'trashed'  => array( 'trash', 'Tasks was moved to Trash, so the import stopped.' ),
		);
	}

	public function test_start_imports_status_groups(): void {
		$this->schema = array(
			'Stage' => array(
				'id'     => 'stage',
				'type'   => 'status',
				'status' => array(
					'options' => array(
						array(
							'id'    => 'opt-done',
							'name'  => 'Done',
							'color' => 'green',
						),
						array(
							'id'    => 'opt-new',
							'name'  => 'Not started',
							'color' => 'default',
						),
						array(
							'id'   => 'opt-orphan',
							'name' => 'Orphan',
						),
					),
					'groups'  => array(
						array(
							'id'         => 'grp-todo',
							'name'       => 'To-do',
							'color'      => 'gray',
							'option_ids' => array( 'opt-new' ),
						),
						array(
							'id'         => 'grp-doing',
							'name'       => 'In progress',
							'color'      => 'blue',
							'option_ids' => array(),
						),
						array(
							'id'         => 'grp-done',
							'name'       => 'Complete',
							'color'      => 'green',
							'option_ids' => array( 'opt-done' ),
						),
					),
				),
			),
		);
		$started      = $this->start_import();
		$field_id     = (int) ( Document::collection_field_ids( $started['document_id'] )[0] ?? 0 );

		$this->assertSame( 'select', get_post_meta( $field_id, 'type', true ) );
		$this->assertSame( '1', get_post_meta( $field_id, 'status_groups', true ) );
		$options = json_decode( (string) get_post_meta( $field_id, 'options', true ), true );
		$this->assertSame( array( 'Not started', 'Orphan', 'Done' ), array_column( $options, 'value' ) );
		$this->assertSame( array( 'todo', 'todo', 'done' ), array_column( $options, 'group' ) );
		$this->assertSame( '{"mode":"value","value":"Not started"}', get_post_meta( $field_id, 'default_value', true ) );
	}

	public function test_every_view_of_the_database_comes_in_as_a_named_view(): void {
		$this->install_database_slashing();
		$this->with_formulas = true;
		$this->query_pages   = 1;
		$this->views         = array(
			// A view of a data source this import doesn't bring in.
			array(
				'id'             => 'v-elsewhere',
				'name'           => 'Elsewhere',
				'type'           => 'table',
				'data_source_id' => 'ds-elsewhere',
			),
			array(
				'id'             => 'v-main',
				'name'           => 'Main',
				'type'           => 'table',
				'data_source_id' => self::DATA_SOURCE_ID,
				'sorts'          => array(
					array(
						'property'  => 'hr',
						'direction' => 'descending',
					),
				),
				'filter'         => array(
					'and' => array(
						array(
							'property' => 'Hours',
							'number'   => array( 'greater_than' => 1 ),
						),
					),
				),
				'configuration'  => array(
					'type'       => 'table',
					'properties' => array(
						array(
							'property_id' => 'title',
							'visible'     => true,
							'width'       => 250,
						),
						// A formula, which exists once the properties phase
						// is done.
						array(
							'property_id' => 'db',
							'visible'     => true,
						),
						array(
							'property_id' => 'hr',
							'visible'     => true,
							'width'       => 120,
						),
						array(
							'property_id' => 'ow',
							'visible'     => false,
						),
					),
				),
			),
			array(
				'id'             => 'v-board',
				'name'           => 'Board',
				'type'           => 'board',
				'data_source_id' => self::DATA_SOURCE_ID,
			),
		);

		$started = $this->start_import();
		$this->assertSame( 'properties', $started['phase'] );
		$this->assertSame( 'views', $this->tick( $started['job_id'] )['phase'] );
		$done = $this->tick_until_done( $started['job_id'] );

		$tasks  = $started['collections'][0]['document_id'];
		$double = 'field-' . $this->field_named( $tasks, 'Double' );
		$hours  = 'field-' . $this->field_named( $tasks, 'Hours' );
		$view   = self::stored_view( $tasks );
		$this->assertSame( 'table', $view['type'] );
		$this->assertSame( array( 'title', $double, $hours ), $view['fields'] );
		$this->assertSame(
			array(
				'title' => array( 'width' => 250 ),
				$hours  => array( 'width' => 120 ),
			),
			$view['layout']['styles']
		);
		$this->assertSame( $view['layout'], $view['layoutByType']['table'] );
		$this->assertSame( 'compact', $view['layout']['density'], 'The rest of the view keeps its defaults.' );
		$this->assertSame(
			array(
				'field'     => $hours,
				'direction' => 'desc',
			),
			$view['sort']
		);
		$this->assertSame(
			array(
				array(
					'field'    => $hours,
					'operator' => 'greaterThan',
					'value'    => 1,
				),
			),
			$view['filters']
		);
		$this->assertSame( 25, $view['perPage'] );

		$views = self::stored_views( $tasks );
		$this->assertSame( array( 'main', 'board' ), array_column( $views, 'slug' ), 'In Notion\'s order, the first one opening.' );
		$this->assertSame( array( 'Main', 'Board' ), array_column( $views, 'title' ) );
		$this->assertSame( 'table', $views[1]['view']['type'], 'A board with no grouping is a table.' );
		$this->assertSame( array(), array_filter( $done['notes'], static fn( array $note ): bool => str_starts_with( $note['reason'], 'view_' ) ) );
		$this->assertContains( 'https://api.notion.com/v1/views?database_id=db-views&page_size=100&start_cursor=2', $this->requests );
		$this->assertStringNotContainsString( 'Board', (string) wp_json_encode( $this->job_report( $started['job_id'] ) ), 'Views aren\'t counted as properties left out.' );
	}

	public function test_a_database_whose_views_cant_be_read_keeps_the_default_view_until_they_can(): void {
		$this->install_database_slashing();
		$this->query_pages  = 1;
		$this->schema       = self::task_properties();
		$this->views        = array( self::board_view() );
		$this->views_status = 404;

		$done  = $this->import_all();
		$tasks = $done['document_id'];

		$this->assertNull( self::stored_view( $tasks ) );
		$this->assertSame( array(), $done['notes'] );

		$this->import_all();
		$this->assertSame( 'field-' . $this->field_named( $tasks, 'Priority' ), self::stored_view( $tasks )['layoutByType']['board']['groupField'] );
	}

	public function test_a_rate_limited_view_request_is_tried_again(): void {
		$this->install_database_slashing();
		$this->query_pages  = 1;
		$this->schema       = self::task_properties();
		$this->views        = array( self::board_view() );
		$this->views_status = 429;
		$started            = $this->start_import();
		$this->assertSame( 'views', $started['phase'] );

		$limited = $this->tick_response( $started['job_id'] );
		$this->assertSame( 429, $limited->get_status() );
		$this->assertSame( 2, $limited->get_data()['data']['retry_after'] );

		$this->tick_until_done( $started['job_id'] );
		$view = self::stored_view( $started['document_id'] );
		$this->assertSame( 'field-' . $this->field_named( $started['document_id'], 'Priority' ), $view['layoutByType']['board']['groupField'] );
	}

	public function test_a_reimport_follows_the_notion_view_until_it_changes_in_cortext(): void {
		$this->install_database_slashing();
		$this->query_pages = 1;
		$this->schema      = self::task_properties();
		$this->views       = array( self::board_view() );
		$tasks             = $this->import_all()['document_id'];
		$hours             = 'field-' . $this->field_named( $tasks, 'Hours' );
		$this->assertSame( 'field-' . $this->field_named( $tasks, 'Priority' ), self::stored_view( $tasks )['layoutByType']['board']['groupField'] );

		// A setting the import doesn't bring in doesn't count as a change.
		self::store_view( $tasks, array( 'perPage' => 50 ) + self::stored_view( $tasks ) );
		$this->views[0]['type']  = 'gallery';
		$this->views[0]['sorts'] = array(
			array(
				'property'  => 'Hours',
				'direction' => 'ascending',
			),
		);
		$this->import_all();
		$view = self::stored_view( $tasks );
		$this->assertSame( 'grid', $view['type'] );
		$this->assertSame( 'cover', $view['mediaField'] );
		$this->assertSame( 50, $view['perPage'] );
		$this->assertSame(
			array(
				'field'     => $hours,
				'direction' => 'asc',
			),
			$view['sort']
		);

		$view['sort'] = null;
		self::store_view( $tasks, $view );
		$this->views[0]['type'] = 'table';
		$this->import_all();
		$this->assertSame( $view, self::stored_view( $tasks ), 'A view changed in Cortext stays as it is.' );
	}

	public function test_a_board_comes_in_as_a_board_and_keeps_a_grouping_changed_in_cortext(): void {
		$this->install_database_slashing();
		$this->query_pages = 1;
		$this->schema      = self::task_properties();
		$this->views       = array( self::board_view() );
		$tasks             = $this->import_all()['document_id'];
		$priority          = 'field-' . $this->field_named( $tasks, 'Priority' );

		$view = self::stored_view( $tasks );
		$this->assertSame( 'board', $view['type'] );
		$this->assertArrayNotHasKey( 'groupBy', $view );
		$this->assertSame( $priority, $view['layout']['groupField'] );
		$this->assertSame( $view['layout'], $view['layoutByType']['board'] );

		$view['layout']['groupField']                = 'field-0';
		$view['layoutByType']['board']['groupField'] = 'field-0';
		self::store_view( $tasks, $view );
		$this->import_all();
		$this->assertSame( 'field-0', self::stored_view( $tasks )['layoutByType']['board']['groupField'], 'A board regrouped in Cortext stays as it is.' );
	}

	public function test_a_calendar_comes_in_as_a_calendar_by_its_date(): void {
		$this->install_database_slashing();
		$this->query_pages = 1;
		$this->schema      = self::task_properties() + array(
			'Due' => array(
				'id'   => 'du',
				'type' => 'date',
				'date' => new \stdClass(),
			),
		);
		$this->views       = array(
			array(
				'id'             => 'v-calendar',
				'name'           => 'Calendar',
				'type'           => 'calendar',
				'data_source_id' => self::DATA_SOURCE_ID,
				'configuration'  => array(
					'type'             => 'calendar',
					'date_property_id' => 'du',
					'view_range'       => 'week',
				),
			),
		);

		$tasks = $this->import_all()['document_id'];
		$view  = self::stored_view( $tasks );
		$this->assertSame( 'calendar', $view['type'] );
		$this->assertSame( 'field-' . $this->field_named( $tasks, 'Due' ), $view['layout']['dateField'] );
		$this->assertSame( 'week', $view['layout']['scale'] );
		$this->assertSame( $view['layout'], $view['layoutByType']['calendar'] );

		$view['layout']['scale']                   = 'month';
		$view['layoutByType']['calendar']['scale'] = 'month';
		self::store_view( $tasks, $view );
		$this->import_all();
		$this->assertSame( 'month', self::stored_view( $tasks )['layoutByType']['calendar']['scale'], 'A calendar changed in Cortext stays as it is.' );
	}

	public function test_a_reimport_leaves_the_view_of_a_collection_imported_before_views_came_in(): void {
		$this->install_database_slashing();
		$this->query_pages = 1;
		$this->schema      = self::task_properties();
		$tasks             = $this->import_all()['document_id'];
		// Collections imported before views came in have no record of the
		// view an import wrote.
		delete_post_meta( $tasks, Importer::META_COLLECTION_VIEW_HASH );

		$this->views = array( self::board_view() );
		$this->import_all();

		$this->assertNull( self::stored_view( $tasks ) );
	}

	public function test_a_reimport_updates_the_views_nobody_changed_in_cortext(): void {
		$this->install_database_slashing();
		$this->query_pages = 1;
		$this->schema      = self::task_properties();
		$this->views       = array( self::table_view( 'v-all', 'All' ), self::board_view(), self::table_view( 'v-old', 'Old' ), self::table_view( 'v-kept', 'Kept' ), self::table_view( 'v-gone', 'Gone' ) );
		$tasks             = $this->import_all()['document_id'];
		$this->assertSame( array( 'all', 'board', 'old', 'kept', 'gone' ), array_column( self::stored_views( $tasks ), 'slug' ) );

		// In Cortext: the board regrouped, Kept renamed, Gone deleted and a
		// view of its own added.
		$config                                 = ViewConfig::saved( $tasks );
		$config['view_list'][1]['view']['sort'] = array(
			'field'     => 'title',
			'direction' => 'desc',
		);
		$config['view_list'][3]['title']        = 'Mine now';
		$config['view_list'][4]                 = array(
			'slug'  => 'own',
			'title' => 'Own',
			'view'  => array( 'type' => 'list' ),
		);
		ViewConfig::save( $tasks, $config );

		// In Notion: All renamed and sorted, Old and Kept deleted, Gone and
		// the board left as they were, and a view added.
		$this->views = array(
			array(
				'name'  => 'Everything',
				'sorts' => array(
					array(
						'property'  => 'Hours',
						'direction' => 'ascending',
					),
				),
			) + self::table_view( 'v-all', 'All' ),
			self::board_view(),
			self::table_view( 'v-gone', 'Gone' ),
			self::table_view( 'v-new', 'New' ),
		);
		$this->import_all();

		$views = self::stored_views( $tasks );
		$this->assertSame( array( 'all', 'board', 'kept', 'own', 'new' ), array_column( $views, 'slug' ), 'Old goes with Notion; Gone stays deleted; New comes last.' );
		$this->assertSame( array( 'Everything', 'Board', 'Mine now', 'Own', 'New' ), array_column( $views, 'title' ) );
		$this->assertSame( 'field-' . $this->field_named( $tasks, 'Hours' ), $views[0]['view']['sort']['field'] );
		$this->assertSame( 'title', $views[1]['view']['sort']['field'], 'A view changed in Cortext stays as it is.' );

		// Kept, renamed in Cortext, is no longer Notion's to take out, and
		// the views brought in this time follow Notion again.
		$this->views[0]['name'] = 'All again';
		$this->import_all();
		$this->assertSame( array( 'All again', 'Board', 'Mine now', 'Own', 'New' ), array_column( self::stored_views( $tasks ), 'title' ) );
	}

	public function test_views_read_over_several_ticks_all_come_in(): void {
		$this->install_database_slashing();
		$this->query_pages = 1;
		$this->schema      = self::task_properties();
		$this->views       = array( self::table_view( 'v-1', 'One' ), self::table_view( 'v-2', 'Two' ), self::table_view( 'v-3', 'Three' ) );
		$one_request       = static fn(): int => 0;
		add_filter( 'cortext_notion_content_tick_seconds', $one_request );
		$tasks             = $this->import_all()['document_id'];
		remove_filter( 'cortext_notion_content_tick_seconds', $one_request );

		$this->assertSame( array( 'One', 'Two', 'Three' ), array_column( self::stored_views( $tasks ), 'title' ) );
	}

	public function test_an_unreadable_view_isnt_taken_for_one_notion_deleted(): void {
		$this->install_database_slashing();
		$this->query_pages = 1;
		$this->schema      = self::task_properties();
		$this->views       = array( self::table_view( 'v-1', 'One' ), self::table_view( 'v-2', 'Two' ) );
		$tasks             = $this->import_all()['document_id'];

		$this->views[1]['status'] = 403;
		$this->import_all();
		$this->assertSame( array( 'One', 'Two' ), array_column( self::stored_views( $tasks ), 'title' ) );
	}

	public function test_a_collection_whose_single_view_changed_in_cortext_keeps_it_first(): void {
		$this->install_database_slashing();
		$this->query_pages = 1;
		$this->schema      = self::task_properties();
		$tasks             = $this->import_all()['document_id'];
		// A view changed in Cortext before named views.
		self::store_view( $tasks, array( 'type' => 'list' ) + DataView::default_view() );

		$this->views = array( self::board_view(), self::table_view( 'v-all', 'All' ) );
		$this->import_all();

		$views = self::stored_views( $tasks );
		$this->assertSame( array( 'list', 'table' ), array_column( array_column( $views, 'view' ), 'type' ), 'It stands for Notion\'s first view; the others come after it.' );
		$this->assertSame( 'All', $views[1]['title'] );
	}

	public function test_a_single_view_an_earlier_import_wrote_gives_way_to_every_notion_view(): void {
		$this->install_database_slashing();
		$this->query_pages = 1;
		$this->schema      = self::task_properties();
		$this->views       = array( self::board_view() );
		$tasks             = $this->import_all()['document_id'];

		// As an import before named views left it: the view on the block,
		// with its hash.
		$view = self::stored_view( $tasks );
		delete_post_meta( $tasks, ViewConfig::META_KEY );
		delete_post_meta( $tasks, Importer::META_COLLECTION_VIEWS );
		self::store_view( $tasks, $view );
		update_post_meta( $tasks, Importer::META_COLLECTION_VIEW_HASH, ( new \ReflectionMethod( Importer::class, 'view_hash' ) )->invoke( null, $view ) );

		$this->views[] = self::table_view( 'v-all', 'All' );
		$this->import_all();

		$this->assertSame( array( 'board', 'all' ), array_column( self::stored_views( $tasks ), 'slug' ) );
	}

	public function test_views_notion_wont_list_on_a_reimport_stay_as_they_are(): void {
		$this->install_database_slashing();
		$this->query_pages = 1;
		$this->schema      = self::task_properties();
		$this->views       = array( self::table_view( 'v-1', 'One' ), self::table_view( 'v-2', 'Two' ) );
		$tasks             = $this->import_all()['document_id'];
		$sources           = get_post_meta( $tasks, Importer::META_COLLECTION_VIEWS, true );

		$this->views_status = 404;
		$this->import_all();

		$this->assertSame( array( 'One', 'Two' ), array_column( self::stored_views( $tasks ), 'title' ) );
		$this->assertSame( $sources, get_post_meta( $tasks, Importer::META_COLLECTION_VIEWS, true ) );
	}

	public function test_a_view_slug_keeps_what_it_can_of_the_name(): void {
		$slug = new \ReflectionMethod( Importer::class, 'view_slug' );

		$this->assertSame( 'board', $slug->invoke( null, "\u{1F4CB} Board", array() ), 'An emoji goes, the words stay.' );
		$this->assertSame( 'board-2', $slug->invoke( null, 'Board', array( 'board' ) ) );
		$this->assertSame( 'view', $slug->invoke( null, "\u{1F4CB}", array() ) );
	}

	public function test_views_cortext_cant_bring_in_are_noted(): void {
		$this->install_database_slashing();
		$this->query_pages = 1;
		$this->schema      = self::task_properties();
		$this->views       = array(
			// Comes first in Notion, but shows no data source of its own.
			array(
				'id'             => 'v-dashboard',
				'name'           => 'Overview',
				'type'           => 'dashboard',
				'data_source_id' => null,
			),
			array(
				'id'     => 'v-private',
				'status' => 403,
			),
			self::board_view(),
		);

		$done  = $this->import_all();
		$tasks = $done['document_id'];

		$this->assertSame( 'field-' . $this->field_named( $tasks, 'Priority' ), self::stored_view( $tasks )['layoutByType']['board']['groupField'] );
		$this->assertSame(
			array(
				array( 'Overview', 'view_not_imported' ),
				array( '', 'view_unreadable' ),
			),
			array_map( static fn( array $note ): array => array( $note['property'], $note['reason'] ), $done['notes'] )
		);
	}

	public function test_a_view_request_notion_turns_down_doesnt_stop_the_import(): void {
		$this->install_database_slashing();
		$this->query_pages  = 1;
		$this->views        = array( self::board_view() );
		$this->views_status = 400;

		$done = $this->import_all();

		$this->assertSame( 3, $done['processed'] );
		$this->assertNull( self::stored_view( $done['document_id'] ) );
	}

	/**
	 * Gives Tasks a parent and a sub-item relation, and links between its
	 * first three rows.
	 *
	 * @param array<int,int[]> $parents   Parents of each row, by number.
	 * @param int|null         $limit     Notion's limit on the parent side.
	 * @param string           $display   How the view shows sub-items.
	 * @param string           $named     Property the view names, encoded.
	 */
	private function nest_tasks( array $parents, ?int $limit, string $display = 'show', string $named = 'par' ): void {
		$this->query_pages = 2;
		$parent            = self::relation_property( 'par', self::DATA_SOURCE_ID, 's%3Ab' );
		$children          = self::relation_property( 's%3Ab', self::DATA_SOURCE_ID, 'par' );

		$parent['relation']['limit']                                   = $limit;
		$parent['relation']['dual_property']['synced_property_name']   = 'Sub-item';
		$children['relation']['dual_property']['synced_property_name'] = 'Parent item';

		$this->schema = array(
			'Parent item' => $parent,
			'Sub-item'    => $children,
		);
		$this->views  = array(
			self::table_view( 'v-all', 'All' ) + array(
				'configuration' => array(
					'type'     => 'table',
					'subtasks' => array(
						'property_id'  => $named,
						'display_mode' => $display,
					),
				),
			),
		);
		for ( $row = 1; $row <= 3; $row++ ) {
			$this->values[ self::task( $row ) ] = array(
				'Parent item' => array(
					'id'       => 'par',
					'type'     => 'relation',
					'relation' => array_map( static fn( int $n ): array => array( 'id' => self::task( $n ) ), $parents[ $row ] ?? array() ),
				),
			);
		}
	}

	/**
	 * Views that nest sub-items, whichever side of the relation they name.
	 *
	 * @dataProvider nesting_views
	 *
	 * @param int|null $limit   Notion's limit on the parent side.
	 * @param string   $display How the view shows sub-items.
	 * @param string   $named   Property the view names.
	 */
	public function test_sub_items_nest_under_their_parent( ?int $limit, string $display, string $named ): void {
		$this->nest_tasks(
			array(
				2 => array( 1 ),
				3 => array( 1 ),
			),
			$limit,
			$display,
			$named
		);

		$job = $this->import_all();

		$collection_id = (int) $job['document_id'];
		$parent        = $this->field_for( $collection_id, 'par' );
		$this->assertSame( $parent, SubItems::parent_field_id( $collection_id ) );
		$this->assertSame( $this->field_for( $collection_id, 's:b' ), SubItems::children_field_id( $collection_id ) );
		$this->assertSame( '0', get_post_meta( $parent, 'relation_multiple', true ), 'A document has one parent.' );
		$this->assertSame( array( $this->row_id( self::task( 1 ) ) ), Relations::relation_values( $this->row_id( self::task( 2 ) ), $parent ) );
		$this->assertSame( array(), $job['notes'] );
	}

	public function nesting_views(): array {
		return array(
			'parent limited to one'     => array( 1, 'show', 'par' ),
			'the sub-item side'         => array( 1, 'hidden', 's%3Ab' ),
			'no limit, one parent each' => array( null, 'show', 's%3Ab' ),
		);
	}

	/**
	 * Links Cortext can't nest stay as a relation, and the import says so.
	 *
	 * @dataProvider links_that_do_not_nest
	 *
	 * @param array<int,int[]> $parents Parents of each row, by number.
	 * @param int|null         $limit   Notion's limit on the parent side.
	 * @param string           $reason  Note it leaves.
	 */
	public function test_sub_items_cortext_cannot_nest_stay_as_a_relation( array $parents, ?int $limit, string $reason ): void {
		$this->nest_tasks( $parents, $limit );

		$job = $this->import_all();

		$collection_id = (int) $job['document_id'];
		$this->assertNull( SubItems::settings( $collection_id ) );
		$this->assertCount( count( $parents[3] ?? array() ), Relations::relation_values( $this->row_id( self::task( 3 ) ), $this->field_for( $collection_id, 'par' ) ) );
		$this->assertSame( array( $reason ), array_column( $job['notes'], 'reason' ) );
	}

	public function links_that_do_not_nest(): array {
		return array(
			'several parents and several sub-items' => array(
				array(
					2 => array( 1 ),
					3 => array( 1, 2 ),
				),
				null,
				'sub_items_off',
			),
			'a loop'                                => array(
				array(
					1 => array( 3 ),
					2 => array( 1 ),
					3 => array( 2 ),
				),
				1,
				'sub_items_off',
			),
			'one sub-item and no limit'             => array( array( 2 => array( 1 ) ), null, 'sub_items_unclear' ),
		);
	}

	public function test_sub_items_stay_off_where_notion_or_cortext_has_them_off(): void {
		$parents = array( 2 => array( 1 ) );
		$this->nest_tasks( $parents, 1, 'disabled' );
		$collection_id = (int) $this->import_all()['document_id'];
		$this->assertNull( SubItems::settings( $collection_id ) );

		$this->nest_tasks( $parents, 1 );
		$this->import_all();
		$this->assertGreaterThan( 0, SubItems::parent_field_id( $collection_id ), 'Importing again turns them on.' );

		SubItems::turn_off( $collection_id );
		$this->import_all();
		$this->assertSame( 0, SubItems::parent_field_id( $collection_id ), 'Someone turned them off in Cortext.' );
	}

	public function test_a_sub_item_outlives_the_parent_notion_no_longer_has(): void {
		$this->nest_tasks( array( 2 => array( 1 ) ), 1 );
		$collection_id = (int) $this->import_all()['document_id'];
		$parent_row    = $this->row_id( self::task( 1 ) );
		$child_row     = $this->row_id( self::task( 2 ) );
		// The other side of the link, which the test database doesn't write.
		update_post_meta( $parent_row, 'field-' . SubItems::children_field_id( $collection_id ), $child_row );

		$this->nest_tasks( array(), 1 );
		$this->deleted = array( self::task( 1 ) );
		$this->import_all();

		$this->assertSame( 'trash', get_post_status( $parent_row ) );
		$this->assertSame( 'private', get_post_status( $child_row ) );
	}

	/**
	 * Sub-items of a parent Notion no longer has that the import has no
	 * reason to move to Trash with it.
	 *
	 * @dataProvider sub_items_that_stay
	 *
	 * @param string $kind What the sub-item is.
	 */
	public function test_retiring_a_parent_leaves_the_rest_of_its_sub_items( string $kind ): void {
		$this->nest_tasks(
			array(
				2 => array( 1 ),
				3 => array( 2 ),
			),
			1
		);
		$collection_id = (int) $this->import_all()['document_id'];
		$children      = 'field-' . SubItems::children_field_id( $collection_id );
		$rows          = array_map( fn( int $row ): int => $this->row_id( self::task( $row ) ), array( 1, 2, 3 ) );
		// The other side of the links, which the test database doesn't write.
		update_post_meta( $rows[0], $children, $rows[1] );
		update_post_meta( $rows[1], $children, $rows[2] );
		$gone = array( self::task( 1 ) );
		$kept = $rows[1];
		if ( 'made in Cortext' === $kind ) {
			delete_post_meta( $rows[1], Importer::META_ROW_PAGE_ID );
		} elseif ( 'locked' === $kind ) {
			update_post_meta( $rows[1], DocumentFreeze::FROZEN_AT_META, time() );
		} else {
			// Its parent goes too, and that one goes with the first.
			$gone[] = self::task( 2 );
			$kept   = $rows[2];
		}

		$this->nest_tasks( array(), 1 );
		$this->deleted = $gone;
		$this->import_all();

		$this->assertSame( 'trash', get_post_status( $rows[0] ) );
		$this->assertSame( 'private', get_post_status( $kept ) );
	}

	public function sub_items_that_stay(): array {
		return array(
			'made in Cortext' => array( 'made in Cortext' ),
			'locked'          => array( 'locked' ),
			'two levels down' => array( 'two levels down' ),
		);
	}

	/**
	 * A sub-item made in Cortext under an imported row, which Notion's list
	 * of sub-items doesn't have.
	 *
	 * @dataProvider sub_items_made_in_cortext
	 *
	 * @param string $change What happened to it before importing again.
	 */
	public function test_a_sub_item_made_in_cortext_stays_under_its_parent( string $change ): void {
		$this->nest_tasks( array( 2 => array( 1 ) ), 1, 'show', 's%3Ab' );
		// The sub-items side comes first, so it's the one that writes.
		$this->schema  = array_reverse( $this->schema );
		$this->values  = array( self::task( 1 ) => array( 'Sub-item' => self::sub_items_value( array( 2 ) ) ) );
		$collection_id = (int) $this->import_all()['document_id'];
		$children      = SubItems::children_field_id( $collection_id );
		$parent_row    = $this->row_id( self::task( 1 ) );
		$mine          = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Mine',
			)
		);
		( new Documents() )->set_memberships( $mine, array( $collection_id ) );
		add_post_meta( $parent_row, "field-{$children}", $mine );

		if ( 'in Trash' === $change ) {
			wp_trash_post( $mine );
		} elseif ( 'sub-items off' === $change ) {
			SubItems::turn_off( $collection_id );
		}

		// Notion moves its own sub-item.
		$this->values = array(
			self::task( 1 ) => array( 'Sub-item' => self::sub_items_value( array( 3 ) ) ),
		);
		$this->import_all();

		$this->assertSame( array( $this->row_id( self::task( 3 ) ), $mine ), Relations::relation_values( $parent_row, $children ) );
	}

	public function sub_items_made_in_cortext(): array {
		return array(
			'as it was'     => array( 'as it was' ),
			'in Trash'      => array( 'in Trash' ),
			'sub-items off' => array( 'sub-items off' ),
		);
	}

	public function test_a_parent_and_its_sub_item_can_swap_places(): void {
		$this->nest_tasks( array( 2 => array( 1 ) ), 1 );
		$collection_id = (int) $this->import_all()['document_id'];

		$this->nest_tasks( array( 1 => array( 2 ) ), 1 );
		$job = $this->import_all();

		$parent = SubItems::parent_field_id( $collection_id );
		$this->assertSame( array( $this->row_id( self::task( 2 ) ) ), Relations::relation_values( $this->row_id( self::task( 1 ) ), $parent ) );
		$this->assertSame( array(), Relations::relation_values( $this->row_id( self::task( 2 ) ), $parent ) );
		$this->assertArrayNotHasKey( Report::SAVE_FAILED, $this->job_report( $job['job_id'] ) );
	}

	/**
	 * What a Tasks row has as its sub-items in Notion.
	 *
	 * @param int[] $rows Row numbers.
	 */
	private static function sub_items_value( array $rows ): array {
		return array(
			'id'       => 's%3Ab',
			'type'     => 'relation',
			'relation' => array_map( static fn( int $n ): array => array( 'id' => self::task( $n ) ), $rows ),
		);
	}

	/**
	 * Page id of a Tasks row, counting across query pages.
	 *
	 * @param int $row Row number, from 1.
	 */
	private static function task( int $row ): string {
		return self::row_page_id( intdiv( $row + 1, 2 ), 2 - $row % 2 );
	}

	/**
	 * A table of Tasks with the given id and name.
	 *
	 * @param string $id   View id.
	 * @param string $name View name.
	 */
	private static function table_view( string $id, string $name ): array {
		return array(
			'id'             => $id,
			'name'           => $name,
			'type'           => 'table',
			'data_source_id' => self::DATA_SOURCE_ID,
		);
	}

	/**
	 * A board of Tasks grouped by Priority, which comes in as a board.
	 */
	private static function board_view(): array {
		return array(
			'id'             => 'v-board',
			'name'           => 'Board',
			'type'           => 'board',
			'data_source_id' => self::DATA_SOURCE_ID,
			'configuration'  => array(
				'type'     => 'board',
				'group_by' => array(
					'type'        => 'select',
					'property_id' => 'pr',
					'sort'        => array( 'type' => 'manual' ),
				),
			),
		);
	}

	/**
	 * Properties for `$schema`: a number and a select.
	 */
	private static function task_properties(): array {
		return array(
			'Hours'    => array(
				'id'     => 'hr',
				'type'   => 'number',
				'number' => array( 'format' => 'number' ),
			),
			'Priority' => array(
				'id'     => 'pr',
				'type'   => 'select',
				'select' => array( 'options' => array() ),
			),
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
		if ( ! str_starts_with( (string) $url, 'https://api.notion.com/' ) ) {
			return $preempt;
		}
		$this->requests[] = (string) $url;

		if ( preg_match( '#/v1/views(?:/([^/?]+))?(?:\?(.*))?$#', (string) $url, $matches ) ) {
			return $this->views_response( $matches[1] ?? '', $matches[2] ?? '' );
		}
		if ( preg_match( '#/data_sources/([^/]+)/templates(?:\?(.*))?$#', (string) $url, $matches ) ) {
			return $this->templates_response( self::DATA_SOURCE_ID === $matches[1] ? $this->templates : array(), $matches[2] ?? '' );
		}
		if ( preg_match( '#/pages/([^/]+)$#', (string) $url, $matches ) && isset( $this->templates[ $matches[1] ] ) && $matches[1] !== $this->not_found ) {
			return $this->json_response( $this->templates[ $matches[1] ] );
		}
		if ( preg_match( '#/databases/db-views$#', (string) $url ) ) {
			return self::error_response( 404, 'object_not_found' );
		}

		if ( '' !== $this->forbidden && ( str_contains( (string) $url, "/blocks/{$this->forbidden}/" ) || str_ends_with( (string) $url, "/pages/{$this->forbidden}" ) ) ) {
			return self::error_response( 403, 'restricted_resource' );
		}
		if (
			str_contains( (string) $url, '/blocks/not-shared/' )
			|| ( '' !== $this->not_found && str_contains( (string) $url, "/blocks/{$this->not_found}/" ) )
			|| ( '' !== $this->not_found && str_ends_with( (string) $url, "/pages/{$this->not_found}" ) )
			|| str_contains( (string) $url, '/data_sources/' . self::MISSING_SOURCE_ID )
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

		if ( str_ends_with( (string) $url, '/v1/search' ) ) {
			$source = fn( string $id ): array => json_decode( $this->fake_notion( false, array(), 'https://api.notion.com/v1/data_sources/' . $id )['body'], true );
			return $this->json_response(
				array(
					'results'     => array(
						array(
							'database_parent' => array(
								'type'    => 'page_id',
								'page_id' => 'page-1',
							),
						) + $source( self::DATA_SOURCE_ID ),
						( '' === $this->projects_block ? array() : array(
							'database_parent' => array(
								'type'     => 'block_id',
								'block_id' => $this->projects_block,
							),
						) ) + $source( self::PROJECTS_SOURCE_ID ),
					),
					'has_more'    => false,
					'next_cursor' => null,
				)
			);
		}

		if ( preg_match( '#/v1/blocks/([^/]+)$#', (string) $url, $matches ) ) {
			return 'column-1' === $matches[1]
				? $this->json_response(
					array(
						'object' => 'block',
						'id'     => 'column-1',
						'parent' => array(
							'type'    => 'page_id',
							'page_id' => 'page-1',
						),
					)
				)
				: array(
					'headers'  => array(),
					'body'     => (string) wp_json_encode( array( 'code' => 'object_not_found' ) ),
					'response' => array(
						'code'    => 404,
						'message' => 'Not Found',
					),
					'cookies'  => array(),
				);
		}

		if ( preg_match( '#/data_sources/(' . self::EMPTY_SOURCE_PREFIX . '\d+)(/query)?$#', (string) $url, $matches ) ) {
			return $this->json_response(
				empty( $matches[2] )
					? array(
						'id'         => $matches[1],
						'title'      => array( array( 'plain_text' => 'Empty' ) ),
						'properties' => array(),
					)
					: array(
						'results'     => array(),
						'has_more'    => false,
						'next_cursor' => null,
					)
			);
		}

		if ( str_ends_with( (string) $url, '/data_sources/' . self::PROJECTS_SOURCE_ID ) ) {
			return $this->json_response(
				array(
					'id'         => self::PROJECTS_SOURCE_ID,
					'title'      => array( array( 'plain_text' => 'Projects' ) ),
					'properties' => array(
						'Name' => array(
							'id'    => 'title',
							'type'  => 'title',
							'title' => array(),
						),
					) + ( $this->with_relations ? array(
						'Tasks'          => self::relation_property( 'Lb%3E%5D', self::DATA_SOURCE_ID, 'SB%5Bu' ),
						'Task count'     => self::rollup_property( 'Zi%7DF', 'count', 'Lb>]', 'Tasks', 'title', 'Task' ),
						'Total estimate' => self::rollup_property( 'qZ%5Bg', 'sum', 'Lb>]', 'Tasks', 'y]kq', 'Estimate' ),
						'Done'           => self::rollup_property( 'dn%3Fx', 'count_per_group', 'Lb>]', 'Tasks', 'ck', 'Done' ),
						'Files'          => self::rollup_property( 'as%3Ag', 'show_original', 'Lb>]', 'Tasks', 'w[OI', 'Attachments' ),
						'Task names'     => self::rollup_property( 'tn', 'show_original', 'Lb>]', 'Tasks', 'title', 'Name' ),
						'Notes total'    => self::rollup_property( 'nt', 'sum', 'Lb>]', 'Tasks', 'nts', 'Notes' ),
						'Parent'         => array(
							'id'       => 'p%7Bnt',
							'type'     => 'relation',
							'relation' => array(
								'data_source_id'  => self::PROJECTS_SOURCE_ID,
								'type'            => 'single_property',
								'limit'           => 1,
								'single_property' => array(),
							),
						),
					) : array() ) + ( $this->with_relation_formulas ? array(
						'Estimated'          => self::formula_property( 'es', 'prop("Tasks").map(current.prop("Estimate")).sum()' ),
						// Cortext names the title Title, so this one keeps its values.
						'Task titles'        => self::formula_property( 'tt', 'prop("Tasks").map(current.prop("Name")).join(", ")' ),
						// Reads a rollup, so it comes after the rollups.
						'Twice the estimate' => self::formula_property( 'te', 'prop("Total estimate") * 2' ),
						// Reads the Tasks formula Double, so it comes after the
						// formulas.
						'Doubles'            => self::rollup_property( 'ds', 'count_values', 'Lb>]', 'Tasks', 'db', 'Double' ),
					) : array() ),
				)
			);
		}

		if ( str_ends_with( (string) $url, '/data_sources/' . self::PROJECTS_SOURCE_ID . '/query' ) ) {
			return $this->json_response(
				array(
					'results'     => $this->with_relations
						? array(
							self::project_row( 'project-1', 'Apollo', array( self::row_page_id( 1, 1 ), self::row_page_id( 1, 2 ) ), array() ),
							self::project_row( 'project-2', 'Gemini', array( self::row_page_id( 1, 2 ) ), array( 'project-1' ) ),
						)
						: array( self::project_row( 'project-1', 'Apollo', null, null ) ),
					'has_more'    => false,
					'next_cursor' => null,
				)
			);
		}

		if ( preg_match( '#/pages/([^/]+)/properties/SB%5Bu\?(.*)$#', (string) $url, $matches ) ) {
			parse_str( $matches[2], $query );
			$first = empty( $query['start_cursor'] );
			return $this->json_response(
				array(
					'results'     => array(
						array(
							'object'   => 'property_item',
							'type'     => 'relation',
							'relation' => array( 'id' => $first ? 'project-1' : 'project-2' ),
						),
					),
					'has_more'    => $first,
					'next_cursor' => $first ? 'items-2' : null,
				)
			);
		}

		if ( preg_match( '#/pages/([0-9a-f-]{36})$#', (string) $url, $matches ) ) {
			if ( $this->rate_limit_next_page ) {
				$this->rate_limit_next_page = false;
				return self::rate_limited();
			}
			$page = array(
				'id'         => $matches[1],
				'properties' => $this->page_values[ $matches[1] ] ?? $this->values[ $matches[1] ] ?? array(),
			);
			if ( self::row_page_id( 1, 1 ) === $matches[1] ) {
				$page['icon']  = self::hosted_file( 'icon.png', 'fresh' );
				$page['cover'] = self::hosted_file( 'cover.png', 'fresh' );
			}
			if ( null !== $this->native_icon ) {
				$page['icon'] = $this->native_icon;
			}
			return $this->json_response( $page );
		}

		if ( preg_match( '#/v1/users/([^/?]+)$#', (string) $url, $matches ) && 'me' !== $matches[1] ) {
			$id = rawurldecode( $matches[1] );
			return isset( $this->notion_users[ $id ] )
				? $this->json_response(
					array(
						'object' => 'user',
						'id'     => $id,
						'type'   => 'person',
						'person' => array( 'email' => $this->notion_users[ $id ] ),
					)
				)
				: self::error_response( 404, 'object_not_found' );
		}

		if ( preg_match( '#/blocks/([^/]+)/children\?(.*)$#', (string) $url, $matches ) ) {
			if ( $this->rate_limit_next_children ) {
				$this->rate_limit_next_children = false;
				return self::rate_limited();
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
					'parent'     => $this->with_media || array() !== $this->views
						? array(
							'type'        => 'database_id',
							'database_id' => $this->with_media ? 'db-1' : 'db-views',
						)
						: array(),
					'title'      => array( array( 'plain_text' => 'Tasks' ) ),
					'properties' => array(
						'Name'       => array(
							'id'    => 'title',
							'type'  => 'title',
							'title' => array(),
						),
						'Signed off' => array(
							'id'           => 'so',
							'type'         => 'verification',
							'verification' => array(),
						),
					) + $this->schema + ( $this->with_relations ? array(
						'Project'       => self::relation_property( 'SB%5Bu', self::PROJECTS_SOURCE_ID, 'Lb%3E%5D' ),
						'Estimate'      => array(
							'id'     => 'y%5Dkq',
							'type'   => 'number',
							'number' => array( 'format' => 'number' ),
						),
						'Notes'         => array(
							'id'        => 'nts',
							'type'      => 'rich_text',
							'rich_text' => array(),
						),
						'Project count' => self::rollup_property( 'pc', 'count', 'SB[u', 'Project', 'title', 'Name' ),
					) : array() ) + ( $this->with_formulas ? array(
						// Quadruple reads Double, which comes after it.
						'Quadruple' => self::formula_property( 'qd', 'prop("Double") * 2' ),
						'Double'    => self::formula_property( 'db', 'prop("Hours") * 2' ),
						'Label'     => self::formula_property( 'lb', 'prop("Name") + "!"' ),
						'Overdue'   => self::formula_property( 'ov', 'prop("Hours") > 2 and empty(link("a", "b"))' ),
						// Reads Overdue, which only exists once it's kept as values.
						'Late'      => self::formula_property( 'lt', 'if(prop("Overdue"), "late", "on time")' ),
						'Age'       => self::formula_property( 'ag', 'dateBetween(now(), prop("Made"), "days")' ),
						'Made'      => array(
							'id'           => 'md',
							'type'         => 'created_time',
							'created_time' => array(),
						),
						'Maker'     => self::formula_property( 'mk', 'prop("Made by")' ),
						'Made by'   => array(
							'id'         => 'mb',
							'type'       => 'created_by',
							'created_by' => array(),
						),
						'Hours'     => array(
							'id'     => 'hr',
							'type'   => 'number',
							'number' => array( 'format' => 'number' ),
						),
						'Owners'    => array(
							'id'     => 'ow',
							'type'   => 'people',
							'people' => array(),
						),
						'Stage'     => array(
							'id'     => 'st',
							'type'   => 'status',
							'status' => array(
								'options' => array(
									array(
										'id'    => 'o1',
										'name'  => 'To do',
										'color' => 'gray',
									),
									array(
										'id'    => 'o2',
										'name'  => 'Doing',
										'color' => 'blue',
									),
								),
								'groups'  => array(),
							),
						),
						'Key'       => array(
							'id'        => 'ky',
							'type'      => 'unique_id',
							'unique_id' => array( 'prefix' => 'TSK' ),
						),
					) : array() ),
				)
			);
		}

		if ( str_ends_with( (string) $url, '/data_sources/' . self::DATA_SOURCE_ID . '/query' ) ) {
			// The rows read for formula types aren't part of paging.
			$body = json_decode( (string) ( $args['body'] ?? '' ), true );
			if ( 25 === (int) ( $body['page_size'] ?? 0 ) ) {
				return $this->json_response(
					array(
						'results'     => array(
							array( 'properties' => self::formula_row_properties( 1 ) ),
							array( 'properties' => self::formula_row_properties( 2 ) ),
						),
						'has_more'    => false,
						'next_cursor' => null,
					)
				);
			}
			++$this->next_page;
			$results = array();
			for ( $i = 1; $i <= 2; $i++ ) {
				$page_id = self::row_page_id( $this->next_page, $i );
				if ( in_array( $page_id, $this->deleted, true ) ) {
					continue;
				}
				$results[] = array(
					'id'               => $page_id,
					'created_time'     => $this->created[ $page_id ] ?? '2026-11-01T08:15:00.000Z',
					'last_edited_time' => $this->edited[ $page_id ] ?? '2026-12-01T10:00:00.000Z',
					'icon'             => $this->row_icon( $i ),
					'cover'            => $this->with_media && 1 === $i ? self::hosted_file( 'cover.png', 'stale' ) : null,
					'properties'       => array(
						'Name' => array(
							'id'    => 'title',
							'type'  => 'title',
							'title' => array( array( 'plain_text' => $this->titles[ $page_id ] ?? "Row {$this->next_page}.{$i}" ) ),
						),
					) + ( $this->values[ $page_id ] ?? array() ) + ( $this->with_formulas ? self::formula_row_properties( $i ) : array() ) + ( $this->with_relations ? array(
						// The second row's list is cut short, so the import
						// fetches the rest.
						'Project' => array(
							'id'       => 'SB%5Bu',
							'type'     => 'relation',
							'relation' => array( array( 'id' => 'project-1' ) ),
							'has_more' => 2 === $i,
						),
					) : array() ),
				);
			}
			$has_more = $this->next_page < $this->query_pages;
			return $this->json_response(
				array(
					'results'     => $results,
					'has_more'    => $has_more,
					'next_cursor' => $has_more ? 'cursor-' . $this->next_page : null,
				) + ( $this->rows_cut_short ? array(
					'request_status' => array(
						'type'              => 'incomplete',
						'incomplete_reason' => 'query_result_limit_reached',
					),
				) : array() )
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

		if ( isset( $this->bodies[ $block_id ] ) ) {
			return array(
				'results'     => $this->bodies[ $block_id ],
				'has_more'    => false,
				'next_cursor' => null,
			);
		}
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
						'id'           => 'unsupported-1',
						'type'         => 'unsupported',
						'has_children' => false,
						'unsupported'  => array(),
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
		if ( null !== $this->native_icon ) {
			return $this->native_icon;
		}
		if ( null !== $this->emoji ) {
			return array(
				'type'  => 'emoji',
				'emoji' => $this->emoji,
			);
		}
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

	/**
	 * Notion's answer when it's asked too much too quickly.
	 */
	private static function rate_limited(): array {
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

	/**
	 * Gives the data source a Files property and a row these files in it.
	 * Fetched on its own, the row's page signs Notion's files anew.
	 *
	 * @param string  $page_id Row page id.
	 * @param array[] $files   Notion file objects.
	 * @param string  $name    Property name.
	 * @param string  $id      Property id.
	 */
	private function with_files( string $page_id, array $files, string $name = 'Files', string $id = 'fl' ): void {
		$this->schema[ $name ]             = array(
			'id'    => $id,
			'type'  => 'files',
			'files' => array(),
		);
		$property                          = array(
			'id'   => $id,
			'type' => 'files',
		);
		$this->values[ $page_id ][ $name ] = $property + array( 'files' => $files );

		$fresh = array();
		foreach ( $files as $file ) {
			if ( 'file' === $file['type'] ) {
				$file = self::hosted_file( wp_basename( (string) strtok( $file['file']['url'], '?' ) ), 'fresh' );
			}
			$fresh[] = $file;
		}
		$this->page_values[ $page_id ][ $name ] = $property + array( 'files' => $fresh );
	}

	/**
	 * Imports the data source's first page of rows from start to end.
	 *
	 * @return array The final job state, with its id.
	 */
	private function import_files(): array {
		$this->query_pages = 1;
		$this->next_page   = 0;
		$started           = $this->start_import();

		return $this->run_to_the_end( $started['job_id'] ) + array( 'job_id' => $started['job_id'] );
	}

	/**
	 * The Files field of the collection an import made.
	 *
	 * @param array $job Final job state.
	 */
	private function files_field( array $job ): int {
		return $this->field_named( $job['collections'][0]['document_id'], 'Files' );
	}

	/**
	 * Attachment ids in a row's Files value, in order.
	 *
	 * @param array $job    Final job state.
	 * @param int   $row_id Row document ID.
	 * @return int[]
	 */
	private function stored_files( array $job, int $row_id ): array {
		return array_map( 'intval', get_post_meta( $row_id, 'field-' . $this->files_field( $job ), false ) );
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

	/**
	 * A two-way Notion relation property.
	 *
	 * @param string $id        Property id, encoded as Notion sends it.
	 * @param string $target_ds Data source it points to.
	 * @param string $synced_id The other side's property id.
	 */
	private static function relation_property( string $id, string $target_ds, string $synced_id ): array {
		return array(
			'id'       => $id,
			'type'     => 'relation',
			'relation' => array(
				'data_source_id' => $target_ds,
				'type'           => 'dual_property',
				'limit'          => null,
				'dual_property'  => array(
					'synced_property_id'   => $synced_id,
					'synced_property_name' => self::DATA_SOURCE_ID === $target_ds ? 'Project' : 'Tasks',
				),
			),
		);
	}

	/**
	 * A Notion rollup property.
	 *
	 * @param string $id            Property id, encoded as Notion sends it.
	 * @param string $calculation   Notion rollup function.
	 * @param string $relation_id   Relation property id, decoded.
	 * @param string $relation_name Relation property name.
	 * @param string $target_id     Rolled up property id, decoded.
	 * @param string $target_name   Rolled up property name.
	 */
	private static function rollup_property( string $id, string $calculation, string $relation_id, string $relation_name, string $target_id, string $target_name ): array {
		return array(
			'id'     => $id,
			'type'   => 'rollup',
			'rollup' => array(
				'function'               => $calculation,
				'relation_property_id'   => $relation_id,
				'relation_property_name' => $relation_name,
				'rollup_property_id'     => $target_id,
				'rollup_property_name'   => $target_name,
			),
		);
	}

	/**
	 * A Projects row, with its relation values when given.
	 *
	 * @param string        $id      Page id.
	 * @param string        $title   Row title.
	 * @param string[]|null $tasks   Linked Tasks pages.
	 * @param string[]|null $parents Linked parent project.
	 */
	private static function project_row( string $id, string $title, ?array $tasks, ?array $parents ): array {
		$properties = array(
			'Name' => array(
				'id'    => 'title',
				'type'  => 'title',
				'title' => array( array( 'plain_text' => $title ) ),
			),
		);
		if ( null !== $tasks ) {
			$properties['Tasks']  = array(
				'id'       => 'Lb%3E%5D',
				'type'     => 'relation',
				'relation' => array_map( static fn( string $page ): array => array( 'id' => $page ), $tasks ),
				'has_more' => false,
			);
			$properties['Parent'] = array(
				'id'       => 'p%7Bnt',
				'type'     => 'relation',
				'relation' => array_map( static fn( string $page ): array => array( 'id' => $page ), (array) $parents ),
				'has_more' => false,
			);
			// What Notion calculated for the rollups Cortext can't.
			$properties['Task names']     = array(
				'id'     => 'tn',
				'type'   => 'rollup',
				'rollup' => array(
					'type'     => 'array',
					'function' => 'show_original',
					'array'    => array_map(
						static fn( string $page ): array => array(
							'type'  => 'title',
							'title' => array( array( 'plain_text' => "Task {$page}" ) ),
						),
						$tasks
					),
				),
			);
			$properties['Total estimate'] = array(
				'id'     => 'qZ%5Bg',
				'type'   => 'rollup',
				'rollup' => array(
					'type'     => 'number',
					'function' => 'sum',
					'number'   => 3 * count( $tasks ),
				),
			);
			$properties['Notes total']    = array(
				'id'     => 'nt',
				'type'   => 'rollup',
				'rollup' => array(
					'type'     => 'number',
					'function' => 'sum',
					'number'   => 2 * count( $tasks ),
				),
			);
		}

		return array(
			'id'         => $id,
			'properties' => $properties,
		);
	}

	/**
	 * A collection's field by its title.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $title         Field title.
	 */
	private function field_named( int $collection_id, string $title ): int {
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			if ( get_post_field( 'post_title', $field_id ) === $title ) {
				return $field_id;
			}
		}
		$this->fail( "No field named {$title}." );
	}

	/**
	 * A Notion formula property.
	 *
	 * @param string $id         Property id.
	 * @param string $expression Formula expression.
	 */
	private static function formula_property( string $id, string $expression ): array {
		return array(
			'id'      => $id,
			'type'    => 'formula',
			'formula' => array( 'expression' => $expression ),
		);
	}


	/**
	 * A Tasks row's formula, people and status values.
	 *
	 * @param int $i Row on its page, from 1.
	 */
	private static function formula_row_properties( int $i ): array {
		return array(
			'Hours'   => array(
				'id'     => 'hr',
				'type'   => 'number',
				'number' => $i + 1,
			),
			'Overdue' => array(
				'id'      => 'ov',
				'type'    => 'formula',
				'formula' => array(
					'type'    => 'boolean',
					'boolean' => 1 === $i,
				),
			),
			'Owners'  => array(
				'id'     => 'ow',
				'type'   => 'people',
				'people' => array(
					array( 'name' => 'Ada' ),
					array( 'name' => 'Grace' ),
				),
			),
			'Stage'   => array(
				'id'     => 'st',
				'type'   => 'status',
				'status' => array( 'name' => 'Doing' ),
			),
			'Key'     => array(
				'id'        => 'ky',
				'type'      => 'unique_id',
				'unique_id' => array(
					'prefix' => 'TSK',
					'number' => 10 + $i,
				),
			),
		);
	}

	/**
	 * What Notion answers for the Tasks database's views: the list, two
	 * at a time, or one of them.
	 *
	 * @param string $view_id View asked for, or '' for the list.
	 * @param string $query   Query string of the request.
	 */
	private function views_response( string $view_id, string $query ): array {
		if ( '' !== $view_id ) {
			foreach ( $this->views as $view ) {
				if ( $view['id'] === $view_id ) {
					return isset( $view['status'] )
						? self::error_response( $view['status'], 'restricted_resource' )
						: $this->json_response( $view + array( 'object' => 'view' ) );
				}
			}
			return self::error_response( 404, 'object_not_found' );
		}

		if ( 200 !== $this->views_status ) {
			$status             = $this->views_status;
			$this->views_status = 200;
			return self::error_response( $status, 429 === $status ? 'rate_limited' : 'object_not_found' );
		}

		parse_str( $query, $args );
		$offset = (int) ( $args['start_cursor'] ?? 0 );
		$ids    = array_column( $this->views, 'id' );
		$more   = count( $ids ) > $offset + 2;
		return $this->json_response(
			array(
				'object'      => 'list',
				'results'     => array_map(
					static fn( string $id ): array => array(
						'object' => 'view',
						'id'     => $id,
					),
					array_slice( $ids, $offset, 2 )
				),
				'has_more'    => $more,
				'next_cursor' => $more ? (string) ( $offset + 2 ) : null,
			)
		);
	}

	/**
	 * A Notion error answer.
	 *
	 * @param int    $status HTTP status.
	 * @param string $code   Notion error code.
	 */
	private static function error_response( int $status, string $code ): array {
		return array(
			'headers'  => 429 === $status ? array( 'retry-after' => '2' ) : array(),
			'body'     => (string) wp_json_encode(
				array(
					'code'    => $code,
					'message' => 'Fake error.',
				)
			),
			'response' => array(
				'code'    => $status,
				'message' => 'Error',
			),
			'cookies'  => array(),
		);
	}

	/**
	 * The first of a collection's saved named views, or, without any, the
	 * view its data view block stores, or null.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	private static function stored_view( int $collection_id ): ?array {
		$views = self::stored_views( $collection_id );
		if ( null !== $views ) {
			return $views[0]['view'];
		}
		foreach ( parse_blocks( (string) get_post_field( 'post_content', $collection_id ) ) as $block ) {
			if ( 'cortext/data-view' === $block['blockName'] && (int) ( $block['attrs']['collectionId'] ?? 0 ) === $collection_id ) {
				return $block['attrs']['view'] ?? null;
			}
		}
		return null;
	}

	/**
	 * A collection's saved named views, or null.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	private static function stored_views( int $collection_id ): ?array {
		return ViewConfig::saved( $collection_id )['view_list'] ?? null;
	}

	/**
	 * Saves a view as a collection's first named view, as the editor does,
	 * or on its data view block when it has no named views.
	 *
	 * @param int   $collection_id Collection document ID.
	 * @param array $view          View.
	 */
	private static function store_view( int $collection_id, array $view ): void {
		$config = ViewConfig::saved( $collection_id );
		if ( null !== $config ) {
			$config['view_list'][0]['view'] = $view;
			ViewConfig::save( $collection_id, $config );
			return;
		}
		$blocks = parse_blocks( (string) get_post_field( 'post_content', $collection_id ) );
		foreach ( $blocks as $i => $block ) {
			if ( 'cortext/data-view' === $block['blockName'] ) {
				$blocks[ $i ]['attrs']['view'] = $view;
			}
		}
		wp_update_post(
			array(
				'ID'           => $collection_id,
				'post_content' => wp_slash( serialize_blocks( $blocks ) ),
			)
		);
	}

	/**
	 * The list of templates, one per page.
	 *
	 * @param array<string,array> $templates Templates of the data source.
	 * @param string              $query     Query string.
	 */
	private function templates_response( array $templates, string $query ): array {
		parse_str( $query, $params );
		$at   = (int) ( $params['start_cursor'] ?? 0 );
		$id   = array_keys( $templates )[ $at ] ?? null;
		$more = $at + 1 < count( $templates );
		return $this->json_response(
			array(
				'templates'   => null === $id ? array() : array(
					array(
						'id'         => $id,
						'name'       => $templates[ $id ]['properties']['Name']['title'][0]['plain_text'],
						'is_default' => 0 === $at,
					),
				),
				'has_more'    => $more,
				'next_cursor' => $more ? (string) ( $at + 1 ) : null,
			)
		);
	}

	/**
	 * A template of Tasks, as Notion gives its page.
	 *
	 * @param string $id         Page id.
	 * @param string $title      Title.
	 * @param array  $properties Property values, by name.
	 */
	private static function template_page( string $id, string $title, array $properties = array() ): array {
		return array(
			'object'           => 'page',
			'id'               => $id,
			'last_edited_time' => '2026-12-01T10:00:00.000Z',
			'icon'             => null,
			'cover'            => null,
			'properties'       => array(
				'Name' => array(
					'id'    => 'title',
					'type'  => 'title',
					'title' => array( array( 'plain_text' => $title ) ),
				),
			) + $properties,
		);
	}

	private static function paragraph_block( string $id, string $text ): array {
		return array(
			'id'           => $id,
			'type'         => 'paragraph',
			'has_children' => false,
			'paragraph'    => array( 'rich_text' => array( array( 'plain_text' => $text ) ) ),
		);
	}

	/**
	 * The templates a collection has, by title.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array<string,array>
	 */
	private static function templates_of( int $collection_id ): array {
		$posts = get_posts(
			array(
				'post_type'      => Template::POST_TYPE,
				'post_status'    => 'any',
				'posts_per_page' => -1,
				'orderby'        => 'ID',
				'order'          => 'ASC',
			)
		);
		$found = array_filter(
			array_map( static fn( \WP_Post $post ): array => ( new Templates() )->format_template( $post ), $posts ),
			static fn( array $template ): bool => $template['collection_id'] === $collection_id
		);
		return array_column( $found, null, 'title' );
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

	/**
	 * Starts an import of the given data sources and returns the job
	 * state.
	 *
	 * @param string[] $data_source_ids Data sources to import.
	 */
	private function start_import( array $data_source_ids = array( self::DATA_SOURCE_ID ) ): array {
		$response = $this->start_response( $data_source_ids );
		$this->assertSame( 200, $response->get_status() );
		$data = $response->get_data();
		$this->assertGreaterThan( 0, $data['document_id'] );
		$this->assertCount( count( $data_source_ids ), $data['collections'] );

		return $data;
	}

	/**
	 * Sends the start request for the given data sources.
	 *
	 * @param string[] $data_source_ids Data sources to import.
	 */
	private function start_response( array $data_source_ids ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/import/start' );
		$request->set_param( 'data_source_ids', $data_source_ids );

		return rest_do_request( $request );
	}

	private function finish( string $job_id, string $message = '' ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$job_id}/finish" );
		$request->set_param( 'job_id', $job_id );
		if ( '' !== $message ) {
			$request->set_param( 'message', $message );
		}

		return rest_do_request( $request );
	}

	/**
	 * A tick response's counts by reason and kind, without the files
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
	 * Files a job couldn't copy, by kind.
	 *
	 * @param array $job Job state.
	 * @return array<string,int>
	 */
	private static function files_not_copied( array $job ): array {
		return self::losses( $job )[ Report::FILE_NOT_COPIED ] ?? array();
	}

	/**
	 * Previews importing the given data sources together.
	 *
	 * @param string[] $data_source_ids Data sources.
	 * @param string[] $arriving_ids    Data sources an earlier import brings in.
	 */
	private function preview( array $data_source_ids, array $arriving_ids = array() ): array {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/import/preview' );
		$request->set_param( 'data_source_ids', $data_source_ids );
		$request->set_param( 'arriving_ids', $arriving_ids );
		$response = rest_do_request( $request );
		$this->assertSame( 200, $response->get_status() );

		return $response->get_data();
	}

	/**
	 * What a job's report left out of properties, by reason, then data
	 * source.
	 *
	 * @param array             $report      Job report.
	 * @param array<int,string> $data_source Data source of each collection.
	 */
	private function property_losses( array $report, array $data_source ): array {
		$losses = array();
		foreach ( array( Report::UNSUPPORTED_PROPERTY, Report::PROPERTY_NOT_IMPORTED, Report::VALUES_ONLY ) as $reason ) {
			foreach ( $report[ $reason ]['documents'] ?? array() as $id => $entry ) {
				$losses[ $reason ][ $data_source[ $id ] ] = array(
					'kinds'  => $entry['kinds'],
					'labels' => $entry['labels'] ?? array(),
					'causes' => $entry['causes'] ?? array(),
				);
			}
		}
		return $losses;
	}

	/**
	 * A preview's losses in `property_losses()`'s shape.
	 *
	 * @param array $preview Preview response.
	 */
	private function previewed_losses( array $preview ): array {
		$losses = array();
		foreach ( $preview['skipped'] as $group ) {
			foreach ( $group['documents'] as $document ) {
				$losses[ $group['reason'] ][ $document['id'] ] = array(
					'kinds'  => (array) $document['kinds'],
					'labels' => $document['labels'],
					'causes' => array_map( static fn( array $cause ): array => array_filter( $cause, 'strlen' ), $document['causes'] ),
				);
			}
		}
		return $losses;
	}

	/**
	 * A workspace member with an email, as an Editor.
	 *
	 * @param string $email        Email address.
	 * @param string $display_name Display name, or '' for the default.
	 */
	private function create_member( string $email, string $display_name = '' ): int {
		return (int) wp_insert_user(
			array(
				'user_login'   => uniqid( 'member_', false ),
				'user_pass'    => 'password',
				'user_email'   => $email,
				'role'         => 'editor',
				'display_name' => $display_name,
			)
		);
	}

	/**
	 * WorDBless can't run user queries, so answer the display name searches
	 * matching by name makes from its in-memory users.
	 *
	 * @param array|null    $results Results so far.
	 * @param WP_User_Query $query   The query.
	 * @return int[]
	 */
	public function answer_user_search( $results, WP_User_Query $query ): array {
		$vars = $query->query_vars;
		$ids  = array();
		foreach ( array_keys( Users::init()->users ) as $id ) {
			$user = get_userdata( (int) $id );
			if (
				$user instanceof WP_User
				&& ( empty( $vars['capability'] ) || user_can( $user, $vars['capability'] ) )
				&& 0 === strcasecmp( $user->display_name, (string) $vars['search'] )
			) {
				$ids[] = (int) $user->ID;
			}
		}
		return $ids;
	}

	/**
	 * A Notion user as a people value lists it. Notion leaves the email
	 * out when the connection can't read emails.
	 *
	 * @param string $id    Notion user id.
	 * @param string $name  Name.
	 * @param string $email Email, or '' for none.
	 */
	private static function notion_person( string $id, string $name, string $email ): array {
		return array(
			'object' => 'user',
			'id'     => $id,
			'type'   => 'person',
			'name'   => $name,
			'person' => '' === $email ? array() : array( 'email' => $email ),
		);
	}

	/**
	 * The whole report the job keeps, with its documents.
	 *
	 * @param string $job_id Job identifier.
	 */
	private function job_report( string $job_id ): array {
		return (array) ( get_option( "cortext_notion_import_{$job_id}" )['skipped'] ?? array() );
	}

	/**
	 * Why each property of a collection didn't come in, from the job's
	 * report.
	 *
	 * @param string $job_id        Job identifier.
	 * @param int    $collection_id Collection.
	 * @param string $reason        `Report` reason.
	 */
	private function property_causes( string $job_id, int $collection_id, string $reason = Report::PROPERTY_NOT_IMPORTED ): array {
		return $this->job_report( $job_id )[ $reason ]['documents'][ $collection_id ]['causes'] ?? array();
	}

	/**
	 * Runs a whole import of the data source, as the Import screen does.
	 */
	private function import_all(): array {
		$this->next_page = 0;
		$started         = $this->start_import();

		return $this->tick_until_done( $started['job_id'] );
	}

	/**
	 * Ticks a job until it finishes.
	 *
	 * @param string $job_id Job identifier.
	 */
	private function tick_until_done( string $job_id ): array {
		for ( $i = 0; $i < 20; $i++ ) {
			$state = $this->tick( $job_id );
			if ( ! $state['has_more'] ) {
				$this->assertSame( 'done', $state['status'] );
				return $state;
			}
		}
		$this->fail( 'The import never finished.' );
	}

	/**
	 * The field a collection has for a Notion property.
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $property_id   Notion property id.
	 */
	private function field_for( int $collection_id, string $property_id ): int {
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			if ( get_post_meta( $field_id, Importer::META_FIELD_PROPERTY_ID, true ) === $property_id ) {
				return $field_id;
			}
		}
		$this->fail( "No field for {$property_id}." );
	}

	/**
	 * The collection's own view.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	private function view( int $collection_id ): array {
		return self::stored_view( $collection_id ) ?? $this->fail( 'The collection has no view.' );
	}

	private function tick_response( string $job_id ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$job_id}/tick" );
		$request->set_param( 'job_id', $job_id );

		return rest_do_request( $request );
	}

	private function tick( string $job_id ): array {
		$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$job_id}/tick" );
		$request->set_param( 'job_id', $job_id );

		$response = rest_do_request( $request );
		$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );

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
