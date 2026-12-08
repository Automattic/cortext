<?php
/**
 * Tests for importing a standalone Notion page with everything nested in
 * it: child pages, databases on the page, links between them, icons and
 * covers.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Collections\ViewConfig;
use Cortext\Documents;
use Cortext\Import\Report;
use Cortext\Import\ReportStore;
use Cortext\Notion\Connection;
use Cortext\Notion\Importer;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\PostType\TrashCascade;
use Cortext\Rest\FieldsController;
use Cortext\Rest\NotionController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Rest_Notion_Page_Import extends BaseTestCase {

	use DatabaseSlashing;
	use InMemoryPostsQuery;
	use InMemoryTermStore;
	use FakeNotionFiles;

	private const HANDBOOK    = 1;
	private const ONBOARDING  = 2;
	private const ENGINEERING = 3;
	private const CODE_REVIEW = 4;
	private const HOTFIX      = 5;
	private const POLICIES    = 6;
	private const POLICIES_2  = 7;
	private const NEW_PAGE    = 8;
	private const READING     = 20;
	private const LINKED_VIEW = 21;
	private const ROW_1       = 30;
	private const ROW_2       = 31;
	private const ROW_NOTES   = 32;
	private const QUOTE       = 33;
	private const QUOTES      = 22;
	private const QUOTES_DS   = 41;
	private const DATA_SOURCE = 40;

	private const COVER_URL = 'https://images.example.test/photo-1234';

	private ArchiveCascade $archive_cascade;

	/**
	 * Every Notion URL requested, in order.
	 *
	 * @var string[]
	 */
	private array $requests = array();

	/**
	 * Notion paths that answer 429 once, the next time they're requested.
	 *
	 * @var string[]
	 */
	private array $rate_limit_once = array();

	/**
	 * Notion paths that answer 404.
	 *
	 * @var string[]
	 */
	private array $not_found = array();

	/**
	 * Page titles changed in Notion, by fixture number.
	 *
	 * @var array<int,string>
	 */
	private array $renamed = array();

	/**
	 * Pages whose icon and cover were taken away in Notion, with when that
	 * edit happened, by fixture number.
	 *
	 * @var array<int,string>
	 */
	private array $plain = array();

	/**
	 * Icons pages have in Notion instead of none, by fixture number.
	 *
	 * @var array<int,array>
	 */
	private array $icons = array();

	/**
	 * Child pages each page has in Notion instead of the default ones, by
	 * fixture number.
	 *
	 * @var array<int,int[]>
	 */
	private array $child_pages = array();

	/**
	 * Block each page sits in, like a column or a toggle, by fixture
	 * number. Pages not listed sit on their parent page.
	 *
	 * @var array<int,string>
	 */
	private array $in_block = array();

	/**
	 * Pages the first search batch also finds, by fixture number.
	 *
	 * @var int[]
	 */
	private array $also_found = array();

	/**
	 * Properties the Reading list has besides the default ones, by name.
	 *
	 * @var array<string,array>
	 */
	private array $reading_properties = array();

	/**
	 * Notion views of each database, first tab first, by fixture number.
	 *
	 * @var array<int,array[]>
	 */
	private array $views = array();

	/**
	 * Whether the "Shared list" on the handbook is a linked view of the
	 * Reading list the integration can open, rather than one it can't.
	 */
	private bool $linked = false;

	/**
	 * Blocks each page has after its default ones, by fixture number.
	 *
	 * @var array<int,array[]>
	 */
	private array $extra_blocks = array();

	public function set_up(): void {
		parent::set_up();
		delete_option( ReportStore::OPTION );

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

		$this->requests           = array();
		$this->rate_limit_once    = array();
		$this->not_found          = array();
		$this->renamed            = array();
		$this->child_pages        = array();
		$this->plain              = array();
		$this->reading_properties = array();
		$this->views              = array();
		$this->linked             = false;
		$this->extra_blocks       = array();
		$this->icons              = array();
		add_filter( 'pre_http_request', array( $this, 'fake_notion' ), 10, 3 );
		$this->install_fake_notion_files();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new NotionController() )->register();
		( new FieldsController() )->register();
		( new DocumentPlacement() )->register();
		do_action( 'rest_api_init' );

		$admin_id = $this->create_admin();
		( new Connection( $admin_id ) )->save( 'secret', 'Workspace' );
		wp_set_current_user( $admin_id );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'fake_notion' ), 10 );
		remove_all_filters( 'cortext_notion_content_tick_seconds' );
		$this->uninstall_database_slashing();
		$this->uninstall_fake_notion_files();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_imports_a_four_level_tree_in_page_order(): void {
		$job = $this->run_import();

		$this->assertSame( 'done', $job['status'] );
		$root = $this->document( self::HANDBOOK );
		$this->assertSame( $root, $job['document_id'] );
		$this->assertSame( 0, (int) get_post_field( 'post_parent', $root ) );
		$this->assertTrue( Document::is_collection( $this->collection() ) );

		$this->assertSame(
			array(
				'Team handbook' => array(
					'Onboarding'   => array( 'Policies' => array() ),
					'Engineering'  => array(
						'Code review' => array( 'Hotfix checklist' => array() ),
					),
					'Reading list' => array(),
					'Policies'     => array(),
				),
			),
			$this->tree( 0 )
		);
		// Every page, collection and row, each counted once.
		$this->assertSame( 10, $job['processed'] );
		$this->assertSame( 9, $job['content_done'] );
	}

	public function test_pages_keep_when_they_were_created_and_last_edited_in_notion(): void {
		$this->install_final_post_storage();
		$this->run_import();

		foreach ( array( self::HANDBOOK, self::ENGINEERING, self::HOTFIX ) as $number ) {
			$document = $this->document( $number );
			$this->assertSame( gmdate( 'Y-m-d H:i:s', strtotime( self::created_time( $number ) ) ), get_post_field( 'post_date_gmt', $document ) );
			$this->assertSame( '2026-12-01 10:00:00', get_post_field( 'post_modified_gmt', $document ) );
		}
	}

	public function test_a_page_renamed_in_notion_takes_its_new_edit_time_and_keeps_its_creation_date(): void {
		$this->install_final_post_storage();
		$this->run_import();
		$policies = $this->document( self::POLICIES );

		$this->renamed[ self::POLICIES ]     = 'Rules';
		$this->plain[ self::POLICIES ]       = '2026-12-02T09:00:00.000Z';
		$this->child_pages[ self::HANDBOOK ] = array( self::ONBOARDING, self::POLICIES );
		$this->run_import();

		$this->assertSame( 'Rules', get_post_field( 'post_title', $policies ) );
		$this->assertSame( gmdate( 'Y-m-d H:i:s', strtotime( self::created_time( self::POLICIES ) ) ), get_post_field( 'post_date_gmt', $policies ) );
		$this->assertSame( '2026-12-02 09:00:00', get_post_field( 'post_modified_gmt', $policies ) );
	}

	public function test_a_collection_view_on_a_page_shows_created_where_notion_had_it(): void {
		$this->install_final_post_storage();
		$this->reading_properties = array(
			'Added' => array(
				'id'           => 'add',
				'type'         => 'created_time',
				'created_time' => array(),
			),
		);
		$this->run_import();

		foreach ( parse_blocks( $this->content( self::HANDBOOK ) ) as $block ) {
			if ( 'cortext/data-view' === $block['blockName'] ) {
				$this->assertContains( 'created_at', $block['attrs']['view']['fields'] ?? array() );
				return;
			}
		}
		$this->fail( 'The page has no collection view.' );
	}

	public function test_a_collection_view_changed_in_cortext_doesnt_count_as_a_change_to_the_page(): void {
		$this->install_final_post_storage();
		$this->reading_properties = array(
			'Added' => array(
				'id'           => 'add',
				'type'         => 'created_time',
				'created_time' => array(),
			),
		);
		$this->run_import();

		$config                                   = ViewConfig::saved( $this->collection() );
		$config['view_list'][0]['view']['fields'] = array( 'title' );
		ViewConfig::save( $this->collection(), $config );
		$mine = $this->content( self::HANDBOOK ) . '<!-- wp:paragraph --><p>Mine</p><!-- /wp:paragraph -->';
		wp_update_post(
			array(
				'ID'           => $this->document( self::HANDBOOK ),
				'post_content' => wp_slash( $mine ),
			)
		);

		// Edited in Notion, same body.
		$this->plain[ self::HANDBOOK ] = '2026-12-01T11:00:00.000Z';
		$this->run_import();

		$this->assertStringContainsString( '<p>Mine</p>', $this->content( self::HANDBOOK ) );
	}

	public function test_links_between_imported_pages_open_the_imported_documents(): void {
		$this->run_import();

		$root = $this->content( self::HANDBOOK );
		$this->assertStringContainsString( '<p>Start with ' . $this->mention( $this->document( self::CODE_REVIEW ) ) . '.</p>', $root );
		// Child pages sit where they were, as links.
		$this->assertStringContainsString( '<!-- wp:paragraph --><p>' . $this->mention( $this->document( self::ONBOARDING ) ) . '</p><!-- /wp:paragraph -->', $root );
		$this->assertStringContainsString( '<p>' . $this->mention( $this->document( self::ENGINEERING ) ) . '</p>', $root );
		$this->assertStringContainsString( '<!-- wp:cortext/data-view {"collectionId":' . $this->collection() . '} /-->', $root );

		$this->assertStringContainsString(
			'<!-- wp:paragraph --><p>' . $this->mention( $this->document( self::HANDBOOK ) ) . '</p><!-- /wp:paragraph -->',
			$this->content( self::HOTFIX )
		);
	}

	public function test_a_database_on_a_page_becomes_a_child_collection_with_its_rows(): void {
		$this->run_import();

		$collection = $this->collection();
		$this->assertSame( $this->document( self::HANDBOOK ), (int) get_post_field( 'post_parent', $collection ) );
		$this->assertSame( '{"type":"emoji","value":"📚"}', get_post_meta( $collection, DocumentIdentity::META_KEY, true ) );

		$people = 0;
		foreach ( Document::collection_field_ids( $collection ) as $field_id ) {
			if ( 'people' === get_post_meta( $field_id, Importer::META_FIELD_NOTION_TYPE, true ) ) {
				$people = $field_id;
			}
		}
		$this->assertGreaterThan( 0, $people );
		$this->assertSame( 'person', get_post_meta( $people, 'type', true ) );

		$row = $this->document( self::ROW_1 );
		$this->assertContains( $collection, ( new \Cortext\Documents() )->membership_ids( $row ) );
		// A person Notion can't name is left out.
		$this->assertSame( array( 'Ada', 'Grace' ), array_column( \Cortext\FieldValues\PersonGuests::read( $row, $people ), 'name' ) );
		$this->assertStringContainsString( '<p>Worth a read.</p>', $this->content( self::ROW_1 ) );
	}

	public function test_pages_and_databases_inside_a_row_come_in_under_it(): void {
		$this->linked                          = true;
		$this->child_pages[ self::ROW_1 ]      = array( self::ROW_NOTES );
		$this->extra_blocks[ self::ROW_1 ]     = array(
			array(
				'id'             => self::id( self::LINKED_VIEW ),
				'type'           => 'child_database',
				'has_children'   => false,
				'child_database' => array( 'title' => 'Shared list' ),
			),
		);
		$this->extra_blocks[ self::ROW_NOTES ] = array( $this->paragraph( array( $this->text( 'Chapter one.' ) ) ) );

		$job = $this->run_import();

		$row   = $this->document( self::ROW_1 );
		$notes = $this->document( self::ROW_NOTES );
		$this->assertSame( $row, (int) get_post_field( 'post_parent', $notes ), 'The page sits under its row.' );
		$this->assertTrue( DocumentPlacement::is_in_tree( $notes ) );
		$this->assertStringContainsString( '<p>Chapter one.</p>', $this->content( self::ROW_NOTES ) );
		$this->assertStringContainsString( $this->mention( $notes ), $this->content( self::ROW_1 ), 'The row links to it where it sat.' );
		$this->assertCount( 1, $this->data_views( self::ROW_1 ), 'The database in the row shows as a view.' );
		$this->assertArrayNotHasKey( Report::UNSUPPORTED_BLOCK, (array) $job['skipped'] );
	}

	public function test_a_database_inside_a_row_comes_in_under_it_with_its_rows(): void {
		$quotes                            = array(
			'id'             => self::id( self::QUOTES ),
			'type'           => 'child_database',
			'has_children'   => false,
			'child_database' => array( 'title' => 'Quotes' ),
		);
		$this->extra_blocks[ self::ROW_1 ] = array( $quotes );

		$job = $this->run_import();

		$this->assertSame( 'done', $job['status'] );
		$row        = $this->document( self::ROW_1 );
		$collection = $this->collection_for( self::QUOTES_DS );
		$this->assertSame( $row, (int) get_post_field( 'post_parent', $collection ) );
		$this->assertContains( $collection, ( new Documents() )->membership_ids( $this->document( self::QUOTE ) ) );
		$this->assertSame( array( $collection ), array_column( $this->data_views( self::ROW_1 ), 'collectionId' ) );

		// Imported again, it's the same collection.
		$this->plain[ self::ROW_1 ] = '2026-12-02T09:00:00.000Z';
		$this->run_import();
		$this->assertSame( $collection, $this->collection_for( self::QUOTES_DS ) );
	}

	public function test_a_view_in_a_row_notes_what_it_cant_bring(): void {
		$this->linked                      = true;
		$this->extra_blocks[ self::ROW_1 ] = array(
			array(
				'id'             => self::id( self::LINKED_VIEW ),
				'type'           => 'child_database',
				'has_children'   => false,
				'child_database' => array( 'title' => 'Shared list' ),
			),
		);
		$this->views[ self::LINKED_VIEW ]  = array(
			array(
				'id'     => 'view-linked-1',
				'name'   => 'Either',
				'type'   => 'table',
				'filter' => array(
					'or' => array(
						array(
							'property'  => 'abc',
							'rich_text' => array( 'equals' => 'Ada' ),
						),
						array(
							'property'  => 'title',
							'rich_text' => array( 'equals' => 'Dune' ),
						),
					),
				),
			),
		);

		$job = $this->run_import();

		// One from the handbook's copy of the view, one from the row's.
		$this->assertCount( 2, array_filter( $job['notes'], static fn( array $note ): bool => 'Either' === $note['property'] ) );
	}

	public function test_a_block_notion_wont_show_in_a_row_keeps_the_pages_under_it(): void {
		$this->child_pages[ self::ROW_1 ] = array( self::ROW_NOTES );
		$this->run_import();
		$notes = $this->document( self::ROW_NOTES );

		// The page went into a toggle Notion no longer lets the import read,
		// beside one it still can, so the row goes back for its pages.
		$this->child_pages[ self::ROW_1 ]  = array( self::NEW_PAGE );
		$this->extra_blocks[ self::ROW_1 ] = array(
			array(
				'id'           => 'toggle-hidden',
				'type'         => 'toggle',
				'has_children' => true,
				'toggle'       => array( 'rich_text' => array( $this->text( 'Hidden' ) ) ),
			),
		);
		$this->not_found[]                 = '/blocks/toggle-hidden/children';
		$this->plain[ self::ROW_1 ]        = '2026-12-02T09:00:00.000Z';
		$this->run_import();

		$this->assertSame( 'private', get_post_status( $notes ) );
		$this->assertSame( $this->document( self::ROW_1 ), (int) get_post_field( 'post_parent', $this->document( self::NEW_PAGE ) ) );
	}

	public function test_a_page_inside_an_unchanged_row_follows_notion(): void {
		$this->child_pages[ self::ROW_1 ]      = array( self::ROW_NOTES );
		$this->extra_blocks[ self::ROW_NOTES ] = array( $this->paragraph( array( $this->text( 'Chapter one.' ) ) ) );
		$this->run_import();

		// Only the page inside the row changed in Notion.
		$this->extra_blocks[ self::ROW_NOTES ] = array( $this->paragraph( array( $this->text( 'Chapter two.' ) ) ) );
		$this->plain[ self::ROW_NOTES ]        = '2026-12-02T09:00:00.000Z';
		$this->run_import();

		$this->assertStringContainsString( '<p>Chapter two.</p>', $this->content( self::ROW_NOTES ) );
	}

	public function test_a_page_notion_took_out_of_a_page_inside_a_row_goes_to_trash(): void {
		$this->child_pages[ self::ROW_1 ]     = array( self::ROW_NOTES );
		$this->child_pages[ self::ROW_NOTES ] = array( self::NEW_PAGE );
		$this->run_import();
		$deeper = $this->document( self::NEW_PAGE );
		$this->assertSame( $this->document( self::ROW_NOTES ), (int) get_post_field( 'post_parent', $deeper ) );

		$this->child_pages[ self::ROW_NOTES ] = array();
		$this->plain[ self::ROW_NOTES ]       = '2026-12-02T09:00:00.000Z';
		$this->run_import();

		$this->assertSame( 'trash', get_post_status( $deeper ) );
		$this->assertSame( 'private', get_post_status( $this->document( self::ROW_NOTES ) ) );
	}

	public function test_a_row_is_fetched_again_only_while_it_holds_pages(): void {
		$row_children = '#/blocks/' . self::id( self::ROW_1 ) . '/children#';

		$this->child_pages[ self::ROW_1 ] = array( self::ROW_NOTES );
		$this->run_import();
		$this->requests = array();
		$this->run_import();
		$this->assertNotEmpty( preg_grep( $row_children, $this->requests ), 'An unchanged row holding a page is fetched again.' );

		$this->child_pages[ self::ROW_1 ] = array();
		$this->plain[ self::ROW_1 ]       = '2026-12-02T09:00:00.000Z';
		$this->run_import();
		$this->requests = array();
		$this->run_import();
		$this->assertEmpty( preg_grep( $row_children, $this->requests ), 'Once it holds nothing, it is fetched only when it changes.' );
	}

	public function test_a_row_with_only_a_linked_view_is_fetched_only_when_it_changes(): void {
		$this->linked                      = true;
		$this->extra_blocks[ self::ROW_1 ] = array(
			array(
				'id'             => self::id( self::LINKED_VIEW ),
				'type'           => 'child_database',
				'has_children'   => false,
				'child_database' => array( 'title' => 'Shared list' ),
			),
		);
		$this->run_import();
		$this->requests = array();
		$this->run_import();

		$this->assertEmpty( preg_grep( '#/blocks/' . self::id( self::ROW_1 ) . '/children#', $this->requests ) );
	}

	public function test_a_page_inside_a_row_left_in_trash_stays_there(): void {
		$this->child_pages[ self::ROW_1 ] = array( self::ROW_NOTES );
		$this->run_import();
		$notes = $this->document( self::ROW_NOTES );
		wp_trash_post( $notes );

		$this->plain[ self::ROW_1 ] = '2026-12-02T09:00:00.000Z';
		$this->run_import();

		$this->assertSame( array( $notes ), $this->documents( self::ROW_NOTES ) );
		$this->assertSame( 'trash', get_post_status( $notes ) );
	}

	public function test_a_page_notion_took_out_of_a_row_goes_to_trash_and_one_added_in_cortext_stays(): void {
		$this->child_pages[ self::ROW_1 ] = array( self::ROW_NOTES );
		$this->run_import();
		$row   = $this->document( self::ROW_1 );
		$notes = $this->document( self::ROW_NOTES );
		$own   = wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'My notes',
				'post_parent' => $row,
			)
		);

		// Imported again unchanged: the page is found, not copied.
		$this->plain[ self::ROW_1 ] = '2026-12-02T09:00:00.000Z';
		$this->run_import();
		$this->assertSame( array( $notes ), $this->documents( self::ROW_NOTES ) );
		$this->assertSame( 'private', get_post_status( $notes ) );

		$this->child_pages[ self::ROW_1 ] = array();
		$this->plain[ self::ROW_1 ]       = '2026-12-03T09:00:00.000Z';
		$this->run_import();

		$this->assertSame( 'trash', get_post_status( $notes ) );
		$this->assertSame( 'private', get_post_status( $own ), 'A page made in Cortext stays.' );
	}

	public function test_relations_between_databases_on_the_page_come_in_once_they_all_exist(): void {
		$this->run_import();

		$next = 0;
		foreach ( Document::collection_field_ids( $this->collection() ) as $field_id ) {
			if ( 'Next' === get_post_field( 'post_title', $field_id ) ) {
				$next = $field_id;
			}
		}
		$this->assertGreaterThan( 0, $next );
		$this->assertSame( (string) $this->collection(), (string) get_post_meta( $next, 'related_collection_id', true ) );
		$this->assertSame( array( $this->document( self::ROW_2 ) ), \Cortext\Relations::relation_values( $this->document( self::ROW_1 ), $next ) );
	}

	public function test_a_view_of_a_database_elsewhere_keeps_its_title_and_is_counted(): void {
		$job = $this->run_import();

		$this->assertSame( 1, $job['skipped']->{ Report::UNSUPPORTED_BLOCK }['kinds']['child_database'] ?? 0 );
		$this->assertStringContainsString( '<p>Shared list</p>', $this->content( self::HANDBOOK ) );
	}

	public function test_an_inline_database_shows_its_first_notion_view(): void {
		$this->install_final_post_storage();
		$this->views[ self::READING ] = array(
			array(
				'id'     => 'view-reading-1',
				'name'   => 'By author',
				'type'   => 'table',
				'filter' => array(
					'property'  => 'abc',
					'rich_text' => array( 'contains' => 'Ada' ),
				),
				'sorts'  => array(
					array(
						'property'  => 'abc',
						'direction' => 'descending',
					),
				),
			),
			array(
				'id'   => 'view-reading-2',
				'name' => 'Second tab',
				'type' => 'list',
			),
		);

		$job = $this->run_import();

		$author = 'field-' . $this->field( 'Author' );
		$views  = $this->data_views( self::HANDBOOK );
		$this->assertSame( $this->collection(), $views[0]['collectionId'] );
		$this->assertSame( 'table', $views[0]['view']['type'] );
		$this->assertSame(
			array(
				'field'     => $author,
				'direction' => 'desc',
			),
			$views[0]['view']['sort']
		);
		$this->assertSame( $author, $views[0]['view']['filters'][0]['field'] );
		$this->assertSame( 'Ada', $views[0]['view']['filters'][0]['value'] );
		// The database's view is reported with its collection's, once.
		$this->assertSame( array(), array_values( array_filter( $job['notes'], static fn( array $note ): bool => 'By author' === $note['property'] ) ) );
	}

	public function test_a_database_without_views_keeps_the_default_view(): void {
		$this->run_import();

		$this->assertSame( array( 'collectionId' => $this->collection() ), $this->data_views( self::HANDBOOK )[0] );
	}

	public function test_a_linked_database_shows_the_collection_with_its_own_view_and_makes_no_copy(): void {
		$this->linked                     = true;
		$this->views[ self::LINKED_VIEW ] = array(
			array(
				'id'     => 'view-linked-1',
				'name'   => 'Ada only',
				'type'   => 'list',
				'filter' => array(
					'property'  => 'abc',
					'rich_text' => array( 'equals' => 'Ada' ),
				),
			),
		);

		$job = $this->run_import();

		$collections = array_filter(
			\WorDBless\Posts::init()->posts,
			fn( $post ): bool => self::id( self::DATA_SOURCE ) === get_post_meta( (int) $post->ID, Importer::META_COLLECTION_DS_ID, true )
		);
		$this->assertCount( 1, $collections );
		$this->assertArrayNotHasKey( Report::UNSUPPORTED_BLOCK, (array) $job['skipped'] );

		$views = $this->data_views( self::HANDBOOK );
		$this->assertCount( 2, $views );
		$this->assertSame( $this->collection(), $views[1]['collectionId'] );
		$this->assertSame( 'list', $views[1]['view']['type'] );
		$this->assertSame( 'field-' . $this->field( 'Author' ), $views[1]['view']['filters'][0]['field'] );
		$this->assertStringNotContainsString( '<p>Shared list</p>', $this->content( self::HANDBOOK ) );
	}

	public function test_a_linked_database_of_a_collection_imported_before_points_to_it(): void {
		$this->run_import();
		$collection                           = $this->collection();
		$this->linked                         = true;
		$this->extra_blocks[ self::NEW_PAGE ] = array(
			array(
				'id'             => self::id( self::LINKED_VIEW ),
				'type'           => 'child_database',
				'has_children'   => false,
				'child_database' => array( 'title' => 'Untitled' ),
			),
		);
		$this->views[ self::LINKED_VIEW ]     = array(
			array(
				'id'    => 'view-linked-1',
				'name'  => 'By title',
				'type'  => 'table',
				'sorts' => array(
					array(
						'property'  => 'title',
						'direction' => 'ascending',
					),
				),
			),
		);

		$this->run_import( self::NEW_PAGE );

		$views = $this->data_views( self::NEW_PAGE );
		$this->assertCount( 1, $views );
		$this->assertSame( $collection, $views[0]['collectionId'] );
		$this->assertSame(
			array(
				'field'     => 'title',
				'direction' => 'asc',
			),
			$views[0]['view']['sort']
		);
		$this->assertSame( $collection, $this->collection() );
	}

	public function test_what_a_linked_view_cant_bring_is_noted_and_a_filter_comes_whole_or_not_at_all(): void {
		$this->linked                     = true;
		$this->views[ self::LINKED_VIEW ] = array(
			array(
				'id'     => 'view-linked-1',
				'name'   => 'Either',
				'type'   => 'table',
				'filter' => array(
					'or' => array(
						array(
							'property'  => 'abc',
							'rich_text' => array( 'equals' => 'Ada' ),
						),
						array(
							'property'  => 'title',
							'rich_text' => array( 'equals' => 'Dune' ),
						),
					),
				),
			),
		);

		$job = $this->run_import();

		$this->assertSame( array(), $this->data_views( self::HANDBOOK )[1]['view']['filters'] );
		$notes = array_values( array_filter( $job['notes'], static fn( array $note ): bool => 'Either' === $note['property'] ) );
		$this->assertSame(
			array(
				array(
					'collection'    => 'Reading list',
					'collection_id' => $this->collection(),
					'property'      => 'Either',
					'type'          => 'table',
					'reason'        => 'view_filter',
				),
			),
			$notes
		);
	}

	public function test_a_linked_view_follows_notion_only_when_it_or_the_page_changed_there(): void {
		$this->linked                     = true;
		$this->views[ self::LINKED_VIEW ] = array(
			array(
				'id'   => 'view-linked-1',
				'name' => 'Table',
				'type' => 'table',
			),
		);
		$this->run_import();

		// Changed in Cortext, and a property added there: Notion didn't
		// change, so the page stays.
		$content = str_replace( '"type":"table"', '"type":"grid"', $this->content( self::HANDBOOK ) );
		wp_update_post(
			array(
				'ID'           => $this->document( self::HANDBOOK ),
				'post_content' => wp_slash( $content ),
			)
		);
		$added = wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_title'  => 'Rating',
				'post_status' => 'publish',
			)
		);
		add_post_meta( $this->collection(), 'cortext_fields', $added );
		$this->run_import();
		$this->assertSame( 'grid', $this->data_views( self::HANDBOOK )[1]['view']['type'] );

		// Changed in Notion: the block follows.
		$this->views[ self::LINKED_VIEW ][0]['type'] = 'list';
		$this->run_import();
		$this->assertSame( 'list', $this->data_views( self::HANDBOOK )[1]['view']['type'] );
	}

	public function test_pages_with_the_same_title_get_their_own_address(): void {
		$this->run_import();

		$first  = $this->document( self::POLICIES );
		$second = $this->document( self::POLICIES_2 );
		$this->assertNotSame( $first, $second );
		$this->assertSame( 'Policies', get_post_field( 'post_title', $second ) );
		$this->assertNotSame( get_permalink( $first ), get_permalink( $second ) );
	}

	public function test_emoji_icons_and_covers_come_along(): void {
		$this->run_import();

		$root = $this->document( self::HANDBOOK );
		$this->assertSame( '{"type":"emoji","value":"📘"}', get_post_meta( $root, DocumentIdentity::META_KEY, true ) );
		$cover = (int) get_post_thumbnail_id( $root );
		$this->assertGreaterThan( 0, $cover );
		$this->assertSame( 'image/png', get_post_mime_type( $cover ) );

		$names = array_column( parse_blocks( $this->content( self::HANDBOOK ) ), 'blockName' );
		$this->assertSame( array( 'cortext/document-cover', 'cortext/document-icon', 'core/post-title' ), array_slice( $names, 0, 3 ) );
	}

	public function test_notion_icons_on_pages_come_across_as_their_drawing(): void {
		$this->icons         = array(
			self::ONBOARDING  => self::native_icon( 'rocket', 'green' ),
			self::ENGINEERING => self::native_icon( 'gone', 'gray' ),
		);
		$this->missing_icons = array( 'gone_gray' );

		$job = $this->run_import();

		$onboarding = $this->document( self::ONBOARDING );
		$this->assertSame( self::stored_native_icon( 'green' ), json_decode( (string) get_post_meta( $onboarding, DocumentIdentity::META_KEY, true ), true ) );
		$this->assertSame( array( 'cortext/document-icon', 'core/post-title' ), array_slice( array_column( parse_blocks( $this->content( self::ONBOARDING ) ), 'blockName' ), 0, 2 ) );
		$this->assertFalse( metadata_exists( 'post', $this->document( self::ENGINEERING ), DocumentIdentity::META_KEY ) );
		$this->assertSame( 1, $job['skipped']->{ Report::FILE_NOT_COPIED }['kinds']['icon'] ?? 0 );
	}

	public function test_a_nested_collection_that_fails_is_reported_without_its_properties(): void {
		$fail_owner = static fn( bool $empty, array $postarr ): bool => $empty || ( Field::POST_TYPE === ( $postarr['post_type'] ?? '' ) && 'Owner' === ( $postarr['post_title'] ?? '' ) );
		add_filter( 'wp_insert_post_empty_content', $fail_owner, 10, 2 );

		$this->run_import();
		remove_filter( 'wp_insert_post_empty_content', $fail_owner, 10 );

		$skipped = ReportStore::all()[0]['skipped'];
		$this->assertArrayNotHasKey( Report::UNSUPPORTED_PROPERTY, $skipped, 'The deleted collection\'s properties aren\'t reported.' );
		$this->assertSame(
			array( 'Reading list' ),
			array_merge( ...array_column( $skipped[ Report::SAVE_FAILED ]['documents'], 'labels' ) )
		);
	}

	public function test_a_cover_that_wont_download_is_counted(): void {
		$this->not_found[] = self::COVER_URL;

		$job = $this->run_import();

		$this->assertSame( 'done', $job['status'] );
		$this->assertSame( 1, $job['skipped']->{ Report::FILE_NOT_COPIED }['kinds']['cover'] ?? 0 );
		$this->assertSame(
			array( $this->document( self::HANDBOOK ) ),
			array_keys( ReportStore::all()[0]['skipped'][ Report::FILE_NOT_COPIED ]['documents'] )
		);
		$this->assertSame( 0, (int) get_post_thumbnail_id( $this->document( self::HANDBOOK ) ) );
	}

	public function test_files_on_a_page_are_copied_before_its_content_waits_for_the_rest(): void {
		$this->run_import();

		$policies = $this->document( self::POLICIES );
		$image    = (int) get_posts(
			array(
				'post_type'   => 'attachment',
				'post_status' => 'inherit',
				'post_parent' => $policies,
				'fields'      => 'ids',
			)
		)[0];
		$this->assertStringContainsString( 'class="wp-image-' . $image . '"', $this->content( self::POLICIES ) );
		$this->assertStringNotContainsString( 'files.notion.test', $this->content( self::POLICIES ) );
		$this->assertSame( array( self::notion_file_url( 'policy.png' ) ), $this->file_downloads );
	}

	public function test_a_file_on_a_page_that_cant_be_copied_keeps_its_address_and_is_counted(): void {
		$this->expired_files = array( 'policy.png' );

		$job = $this->run_import();

		$this->assertSame( array( 'image' => 1 ), $job['skipped']->{ Report::FILE_NOT_COPIED }['kinds'] ?? array() );
		$this->assertSame(
			array( $this->document( self::POLICIES ) ),
			array_keys( ReportStore::all()[0]['skipped'][ Report::FILE_NOT_COPIED ]['documents'] )
		);
		$this->assertStringContainsString( esc_url( self::notion_file_url( 'policy.png' ) ), $this->content( self::POLICIES ) );
	}

	public function test_short_ticks_and_rate_limits_create_every_document_once(): void {
		add_filter( 'cortext_notion_content_tick_seconds', '__return_zero' );
		$this->rate_limit_once = array(
			'/blocks/' . self::id( self::ENGINEERING ) . '/children',
			'/pages/' . self::id( self::CODE_REVIEW ),
			'/databases/' . self::id( self::READING ),
		);

		$job = $this->run_import();

		$this->assertSame( 'done', $job['status'] );
		$this->assertSame( array(), $this->rate_limit_once );
		$this->assertSame(
			array(
				'Team handbook' => array(
					'Onboarding'   => array( 'Policies' => array() ),
					'Engineering'  => array(
						'Code review' => array( 'Hotfix checklist' => array() ),
					),
					'Reading list' => array(),
					'Policies'     => array(),
				),
			),
			$this->tree( 0 )
		);
		// Author, Owner, and Next with its reverse property.
		$this->assertCount( 4, Document::collection_field_ids( $this->collection() ) );
		$this->assertStringContainsString( $this->mention( $this->document( self::CODE_REVIEW ) ), $this->content( self::HANDBOOK ) );
	}

	public function test_the_root_page_is_fetched_once(): void {
		$this->run_import();

		$root = 'https://api.notion.com/v1/pages/' . self::id( self::HANDBOOK );
		$this->assertCount( 1, array_keys( $this->requests, $root, true ) );
	}

	public function test_once_time_runs_out_a_tick_writes_one_page_at_most(): void {
		add_filter( 'cortext_notion_content_tick_seconds', '__return_zero' );
		$job = $this->start();

		while ( $job['has_more'] ) {
			$before   = $job['content_done'];
			$response = $this->tick_response( $job['job_id'] );
			$this->assertSame( 200, $response->get_status() );
			$job = $response->get_data();
			$this->assertLessThanOrEqual( $before + 1, $job['content_done'] );
		}

		$this->assertSame( 9, $job['content_done'] );
	}

	public function test_a_child_page_gone_from_notion_is_counted_and_the_rest_come_across(): void {
		$this->not_found[] = '/pages/' . self::id( self::POLICIES_2 );

		$job = $this->run_import();

		$this->assertSame( 'done', $job['status'] );
		$this->assertSame( 1, $job['skipped']->{ Report::UNREADABLE }['kinds']['page'] ?? 0 );
		$this->assertSame(
			array( $this->document( self::POLICIES_2 ) ),
			array_keys( ReportStore::all()[0]['skipped'][ Report::UNREADABLE ]['documents'] )
		);
		$this->assertStringContainsString( 'Fix it fast.', $this->content( self::HOTFIX ) );
	}

	public function test_importing_a_page_again_updates_its_tree_instead_of_copying_it(): void {
		$first  = $this->run_import();
		$second = $this->run_import();

		$this->assertSame( $first['document_id'], $second['document_id'] );
		$this->assertTrue( $second['updating'] );
		$this->assertSame( 0, $second['created'] );
		$this->assertSame( 0, $second['trashed'] );
		// One document per page and row, and one collection.
		foreach ( array( self::HANDBOOK, self::ONBOARDING, self::ENGINEERING, self::CODE_REVIEW, self::HOTFIX, self::POLICIES, self::POLICIES_2, self::ROW_1, self::ROW_2 ) as $number ) {
			$this->document( $number );
		}
		$collections = array_filter(
			\WorDBless\Posts::init()->posts,
			fn( $post ): bool => self::id( self::DATA_SOURCE ) === get_post_meta( (int) $post->ID, Importer::META_COLLECTION_DS_ID, true )
		);
		$this->assertCount( 1, $collections );
		$this->assertStringContainsString( '<p>Start with ' . $this->mention( $this->document( self::CODE_REVIEW ) ) . '.</p>', $this->content( self::HANDBOOK ) );
		foreach ( array( $this->document( self::HOTFIX ), $this->collection() ) as $id ) {
			$this->assertSame( (string) $first['document_id'], get_post_meta( $id, Importer::META_SYNC_OWNER, true ), 'The page the import started from brought it in.' );
		}
	}

	public function test_a_collection_on_the_page_counts_as_a_document_and_as_new_when_it_is(): void {
		$first = $this->run_import();
		wp_delete_post( $this->collection(), true );
		$second = $this->run_import();

		// Seven pages, the collection and its two rows.
		$this->assertSame( 10, $first['processed'] );
		$this->assertSame( 10, $second['processed'] );
		$this->assertSame( 3, $second['created'], 'The collection, made again, and its two rows.' );
	}

	public function test_renamed_moved_new_and_deleted_pages_follow_notion(): void {
		$this->run_import();
		$engineering = $this->document( self::ENGINEERING );
		$mine        = (int) ( new \Cortext\Documents() )->save(
			array(
				'title'  => 'Written in Cortext',
				'status' => 'private',
				'parent' => $engineering,
			)
		);

		$this->renamed[ self::ONBOARDING ]      = 'Welcome';
		$this->child_pages[ self::ONBOARDING ]  = array( self::POLICIES_2, self::HOTFIX );
		$this->child_pages[ self::CODE_REVIEW ] = array();
		$this->child_pages[ self::HANDBOOK ]    = array( self::ONBOARDING, self::NEW_PAGE );
		$job                                    = $this->run_import();

		$this->assertSame( 1, $job['created'] );
		$this->assertSame( 1, $job['trashed'], 'Policies, gone from Notion.' );
		$this->assertSame( 'trash', get_post_status( $this->document( self::POLICIES ) ) );
		$this->assertSame( 'private', get_post_status( $mine ), 'A page written in Cortext stays.' );
		$this->assertSame(
			array(
				'Team handbook' => array(
					'Welcome'       => array(
						'Policies'         => array(),
						'Hotfix checklist' => array(),
					),
					'Engineering'   => array(
						'Code review'        => array(),
						'Written in Cortext' => array(),
					),
					'Reading list'  => array(),
					'New in Notion' => array(),
				),
			),
			$this->tree( 0 )
		);
	}

	public function test_an_icon_and_cover_taken_away_in_notion_go_away(): void {
		$this->run_import();
		$root = $this->document( self::HANDBOOK );
		$this->assertGreaterThan( 0, (int) get_post_thumbnail_id( $root ) );

		$this->plain[ self::HANDBOOK ] = '2026-12-01T11:00:00.000Z';
		$this->run_import();

		$this->assertFalse( metadata_exists( 'post', $root, DocumentIdentity::META_KEY ) );
		$this->assertSame( 0, (int) get_post_thumbnail_id( $root ) );
		$content = $this->content( self::HANDBOOK );
		$this->assertFalse( has_block( 'cortext/document-icon', $content ) );
		$this->assertFalse( has_block( 'cortext/document-cover', $content ) );
	}

	public function test_a_page_trashed_in_cortext_stays_there(): void {
		$this->run_import();
		$code_review = $this->document( self::CODE_REVIEW );
		wp_trash_post( $code_review );

		$this->run_import();

		$this->assertSame( array( $code_review ), $this->documents( self::CODE_REVIEW ) );
		$this->assertSame( 'trash', get_post_status( $code_review ) );
		$this->assertSame( 'trash', get_post_status( $this->document( self::HOTFIX ) ) );
	}

	public function test_nothing_goes_to_trash_when_part_of_the_tree_cant_be_read(): void {
		$this->run_import();
		$this->child_pages[ self::HANDBOOK ] = array( self::ONBOARDING );
		$this->not_found[]                   = '/pages/' . self::id( self::ONBOARDING );

		$job = $this->run_import();

		$this->assertSame( 0, $job['trashed'] );
		$this->assertSame( 'private', get_post_status( $this->document( self::POLICIES ) ) );
	}

	public function test_an_import_of_the_page_overtaken_by_a_newer_one_stops(): void {
		$this->run_import();
		$older = $this->start();
		$this->start();

		$stopped = $this->tick( $older['job_id'] );

		$this->assertSame( 'error', $stopped['status'] );
		$this->assertSame( 'A newer import of this page started, so this one stopped.', $stopped['message'] );
	}

	public function test_pages_the_import_leaves_alone_stay_with_what_is_under_them(): void {
		$this->run_import();
		$onboarding  = $this->document( self::ONBOARDING );
		$policies    = $this->document( self::POLICIES_2 );
		$engineering = $this->document( self::ENGINEERING );
		$code_review = $this->document( self::CODE_REVIEW );
		update_post_meta( $onboarding, DocumentFreeze::FROZEN_AT_META, time() );
		$deny = static function ( array $caps, string $cap, int $user_id, array $args ) use ( $engineering ): array {
			unset( $user_id );
			return 'edit_post' === $cap && $engineering === (int) ( $args[0] ?? 0 ) ? array( 'do_not_allow' ) : $caps;
		};
		add_filter( 'map_meta_cap', $deny, 10, 4 );

		$job = $this->run_import();
		remove_filter( 'map_meta_cap', $deny, 10 );

		$this->assertSame( 0, $job['trashed'] );
		foreach ( array( $onboarding, $policies, $engineering, $code_review ) as $id ) {
			$this->assertSame( 'private', get_post_status( $id ) );
		}
	}

	public function test_an_older_copy_outside_trash_is_the_one_updated(): void {
		$first = $this->run_import();
		$newer = ( new Importer() )->create_page( 'Team handbook', self::id( self::HANDBOOK ), 0, self::created_time( self::HANDBOOK ), '2026-12-01T10:00:00.000Z' );
		wp_trash_post( $newer );

		$again = $this->run_import();

		$this->assertSame( $first['document_id'], $again['document_id'] );
		$this->assertCount( 2, $this->documents( self::HANDBOOK ) );
	}

	public function test_a_copy_in_the_tree_wins_over_a_newer_one_elsewhere(): void {
		$this->run_import();
		$in_tree   = $this->document( self::CODE_REVIEW );
		$elsewhere = ( new Importer() )->create_page( 'Code review', self::id( self::CODE_REVIEW ), 0, self::created_time( self::CODE_REVIEW ), '2026-12-01T10:00:00.000Z' );

		$job = $this->run_import();

		$this->assertSame( 0, $job['trashed'] );
		$this->assertSame( 'private', get_post_status( $in_tree ) );
		$this->assertSame( $this->document( self::ENGINEERING ), (int) get_post_field( 'post_parent', $in_tree ) );
		$this->assertSame( 0, (int) get_post_field( 'post_parent', $elsewhere ), 'The other copy stays where it is.' );
	}

	public function test_a_page_import_leaves_the_rows_of_a_collection_a_newer_import_took_over(): void {
		$this->run_import();
		$page = $this->start();
		for ( $i = 0; $i < 50 && 'rows' !== $page['phase']; $i++ ) {
			$page = $this->tick( $page['job_id'] );
		}
		$this->assertSame( 'rows', $page['phase'] );

		$database = $this->start( 'data_source_ids', self::DATA_SOURCE );
		for ( $i = 0; $i < 50 && $page['has_more']; $i++ ) {
			$page = $this->tick( $page['job_id'] );
		}

		$this->assertNotSame( $page['job_id'], get_post_meta( $this->document( self::ROW_1 ), Importer::META_ROW_SYNC_RUN, true ) );
		unset( $database );
	}

	public function test_a_collection_imported_on_its_own_stays_under_a_page_that_syncs_again(): void {
		$this->run_database_import();
		$collection = $this->collection();
		$rows       = array( $this->document( self::ROW_1 ), $this->document( self::ROW_2 ) );
		$this->run_import( self::ENGINEERING );
		wp_update_post(
			array(
				'ID'          => $collection,
				'post_parent' => $this->document( self::ENGINEERING ),
			)
		);

		$first  = $this->run_import( self::ENGINEERING );
		$second = $this->run_import( self::ENGINEERING );
		$this->run_database_import();

		$this->assertSame( 0, $first['trashed'] );
		$this->assertSame( 0, $second['trashed'] );
		$this->assertSame( $collection, $this->collection() );
		foreach ( array_merge( array( $collection ), $rows ) as $id ) {
			$this->assertNotSame( 'trash', get_post_status( $id ) );
		}
	}

	public function test_a_page_another_import_brought_in_stays_under_a_page_that_syncs_again(): void {
		$this->run_import( self::ENGINEERING );
		$this->run_import( self::ONBOARDING );
		$engineering = $this->document( self::ENGINEERING );
		$onboarding  = $this->document( self::ONBOARDING );
		$policies    = $this->document( self::POLICIES_2 );
		foreach ( array( $onboarding, $policies ) as $id ) {
			wp_update_post(
				array(
					'ID'          => $id,
					'post_parent' => $engineering,
				)
			);
		}

		$first  = $this->run_import( self::ENGINEERING );
		$second = $this->run_import( self::ENGINEERING );

		$this->assertSame( 0, $first['trashed'] );
		$this->assertSame( 0, $second['trashed'] );
		$this->assertSame( 'private', get_post_status( $onboarding ), 'The page the other import started from stays too.' );
		$this->assertSame( 'private', get_post_status( $policies ) );

		$this->run_import( self::ONBOARDING );

		$this->assertSame( array( $policies ), $this->documents( self::POLICIES_2 ) );
		$this->assertSame( $onboarding, (int) get_post_field( 'post_parent', $policies ), 'Its own import takes it back.' );
	}

	public function test_a_page_gone_from_notion_goes_to_trash_from_under_a_page_another_import_brought_in(): void {
		$this->run_import( self::ENGINEERING );
		$this->run_import( self::ONBOARDING );
		$policies    = $this->document( self::POLICIES_2 );
		$code_review = $this->document( self::CODE_REVIEW );
		wp_update_post(
			array(
				'ID'          => $policies,
				'post_parent' => $this->document( self::ENGINEERING ),
			)
		);
		wp_update_post(
			array(
				'ID'          => $code_review,
				'post_parent' => $policies,
			)
		);

		$this->child_pages[ self::ENGINEERING ] = array();
		$job                                    = $this->run_import( self::ENGINEERING );

		$this->assertSame( 1, $job['trashed'] );
		$this->assertSame( 'trash', get_post_status( $code_review ) );
		$this->assertSame( 'private', get_post_status( $policies ) );
	}

	public function test_a_page_gone_from_notion_goes_to_trash_when_a_page_it_sits_in_was_also_imported_on_its_own(): void {
		$this->run_import();
		$this->run_import( self::ENGINEERING );

		$this->child_pages[ self::CODE_REVIEW ] = array();
		$job                                    = $this->run_import();

		$this->assertSame( 1, $job['trashed'] );
		$this->assertSame( 'trash', get_post_status( $this->document( self::HOTFIX ) ) );
	}

	public function test_a_page_imported_on_its_own_still_trashes_its_pages_after_the_page_it_sits_in_syncs(): void {
		$this->run_import();
		$this->run_import( self::ENGINEERING );
		$this->run_import();

		$this->child_pages[ self::CODE_REVIEW ] = array();
		$job                                    = $this->run_import( self::ENGINEERING );

		$this->assertSame( 1, $job['trashed'] );
		$this->assertSame( 'trash', get_post_status( $this->document( self::HOTFIX ) ) );
	}

	public function test_a_page_given_a_collections_trait_stays_when_the_collection_is_imported_again(): void {
		$this->run_import();
		$collection  = $this->collection();
		$code_review = $this->document( self::CODE_REVIEW );
		( new Documents() )->change_memberships( $code_review, array( $collection ) );

		$job = $this->start( 'data_source_ids', self::DATA_SOURCE );
		for ( $i = 0; $i < 50 && $job['has_more']; $i++ ) {
			$job = $this->tick( $job['job_id'] );
		}

		$this->assertSame( 0, $job['trashed'] );
		$this->assertSame( 0, $job['left'] );
		$this->assertSame( 'private', get_post_status( $code_review ) );
		$this->assertSame( 'private', get_post_status( $this->document( self::HOTFIX ) ) );
		$this->assertSame( array( $collection ), ( new Documents() )->membership_ids( $code_review ) );
	}

	public function test_a_row_moved_under_a_page_stays_when_the_page_is_imported_again(): void {
		$this->run_import();
		$row = $this->document( self::ROW_1 );
		DocumentPlacement::place_in_tree( $row );
		wp_update_post(
			array(
				'ID'          => $row,
				'post_parent' => $this->document( self::ENGINEERING ),
			)
		);

		$job = $this->run_import();

		$this->assertSame( 0, $job['trashed'] );
		$this->assertSame( 'private', get_post_status( $row ) );
		$this->assertSame( array( $this->collection() ), ( new Documents() )->membership_ids( $row ) );
	}

	public function test_a_row_moved_into_the_tree_keeps_following_the_pages_inside_it(): void {
		$this->child_pages[ self::ROW_1 ]      = array( self::ROW_NOTES );
		$this->extra_blocks[ self::ROW_NOTES ] = array( $this->paragraph( array( $this->text( 'Chapter one.' ) ) ) );
		$this->run_import();
		$notes = $this->document( self::ROW_NOTES );
		DocumentPlacement::place_in_tree( $this->document( self::ROW_1 ) );

		$this->extra_blocks[ self::ROW_NOTES ] = array( $this->paragraph( array( $this->text( 'Chapter two.' ) ) ) );
		$this->plain[ self::ROW_NOTES ]        = '2026-12-02T09:00:00.000Z';
		$this->run_import();
		$this->assertStringContainsString( '<p>Chapter two.</p>', $this->content( self::ROW_NOTES ) );

		$this->child_pages[ self::ROW_1 ] = array();
		$this->plain[ self::ROW_1 ]       = '2026-12-03T09:00:00.000Z';
		$this->run_import();
		$this->assertSame( 'trash', get_post_status( $notes ) );

		$this->requests = array();
		$this->run_import();
		$this->assertEmpty( preg_grep( '#/blocks/' . self::id( self::ROW_1 ) . '/children#', $this->requests ), 'Once it holds nothing, it is fetched only when it changes.' );
	}

	public function test_a_page_that_left_the_tree_is_updated_where_it_is_with_what_is_inside_it(): void {
		$this->run_import();
		$engineering = $this->document( self::ENGINEERING );
		$code_review = $this->document( self::CODE_REVIEW );
		$this->take_out_of_tree( $engineering );

		$this->plain[ self::ENGINEERING ] = '2026-12-02T09:00:00.000Z';
		$job                              = $this->run_import();

		$this->assertSame( 0, $job['created'] );
		$this->assertSame( array( $engineering ), $this->documents( self::ENGINEERING ), 'No copy comes in.' );
		$this->assertFalse( DocumentPlacement::is_in_tree( $engineering ) );
		$this->assertSame( 0, (int) get_post_field( 'post_parent', $engineering ) );
		$this->assertSame( $engineering, (int) get_post_field( 'post_parent', $code_review ) );
	}

	public function test_the_page_an_import_started_from_isnt_taken_for_a_row_once_it_leaves_the_tree(): void {
		$first = $this->run_import();
		$this->take_out_of_tree( $first['document_id'] );

		$job = $this->run_database_import();

		$this->assertSame( 0, $job['trashed'] );
		$this->assertSame( 0, $job['left'] );
		$this->assertSame( 'private', get_post_status( $first['document_id'] ) );
		$this->assertSame( $first['document_id'], $this->run_import()['document_id'] );
	}

	public function test_a_page_imported_before_owners_were_recorded_isnt_trashed_once_it_leaves_the_tree(): void {
		$this->run_import();
		$code_review = $this->document( self::CODE_REVIEW );
		delete_post_meta( $code_review, Importer::META_SYNC_OWNER );
		$this->take_out_of_tree( $code_review );

		$job = $this->run_database_import();

		$this->assertSame( 0, $job['trashed'] );
		$this->assertSame( 0, $job['left'] );
		$this->assertSame( 'private', get_post_status( $code_review ) );
		$this->assertSame( array( $this->collection() ), ( new Documents() )->membership_ids( $code_review ) );
	}

	public function test_a_page_counts_as_updated_once(): void {
		$this->run_import();

		$this->renamed[ self::HANDBOOK ] = 'Handbook';
		$renamed                         = $this->run_import();

		$this->renamed[ self::HANDBOOK ] = 'Our handbook';
		$this->plain[ self::HANDBOOK ]   = '2026-12-01T11:00:00.000Z';
		$renamed_and_plain               = $this->run_import();

		$this->assertSame( 1, $renamed['updated'], 'A renamed page the import started from counts.' );
		$this->assertSame( 1, $renamed_and_plain['updated'], 'A page renamed that lost its icon counts once.' );
	}

	public function test_the_import_stops_when_the_page_is_archived(): void {
		$started = $this->start();
		$this->assertIsArray( $this->archive_cascade->archive( $started['document_id'] ) );

		$ticked = $this->tick( $started['job_id'] );

		$this->assertSame( 'error', $ticked['status'] );
		$this->assertSame( 'The page was archived, so the import stopped.', $ticked['message'] );
	}

	public function test_finish_drops_the_trees_of_pages_still_waiting_for_content(): void {
		add_filter( 'cortext_notion_content_tick_seconds', '__return_zero' );
		$started = $this->start();
		$job_id  = $started['job_id'];
		$root    = $started['document_id'];
		// One request per tick: the root page, its tree, its databases.
		for ( $i = 0; $i < 10 && false === get_option( "cortext_notion_import_{$job_id}_blocks_{$root}" ); $i++ ) {
			$this->tick( $job_id );
		}
		$this->assertNotFalse( get_option( "cortext_notion_import_{$job_id}_blocks_{$root}" ) );

		$this->assertIsArray( $this->archive_cascade->archive( $root ) );
		$this->tick( $job_id );
		$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$job_id}/finish" );
		$request->set_param( 'job_id', $job_id );
		$this->assertSame( 200, rest_do_request( $request )->get_status() );

		$this->assertFalse( get_option( "cortext_notion_import_{$job_id}_blocks_{$root}" ) );
	}

	public function test_lists_standalone_pages_without_database_rows(): void {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/notion/pages' );

		$first = rest_do_request( $request )->get_data();

		$this->assertSame(
			array(
				array(
					'id'        => self::id( self::HANDBOOK ),
					'title'     => 'Team handbook',
					'parent_id' => '',
				),
				array(
					'id'        => self::id( self::ONBOARDING ),
					'title'     => 'Onboarding',
					'parent_id' => self::id( self::HANDBOOK ),
				),
			),
			$first['pages']
		);
		$this->assertSame( 'search-2', $first['next_cursor'] );

		$request->set_param( 'cursor', 'search-2' );
		$second = rest_do_request( $request )->get_data();

		$this->assertSame( array( self::id( self::ENGINEERING ) ), array_column( $second['pages'], 'id' ) );
		$this->assertNull( $second['next_cursor'] );
		$this->assertSame( array(), preg_grep( '#/v1/blocks/#', $this->requests ) );
	}

	public function test_lists_a_page_in_a_block_under_the_page_holding_the_block(): void {
		$this->in_block   = array(
			self::ONBOARDING  => 'toggle-1',
			self::POLICIES    => 'column-1',
			self::CODE_REVIEW => 'gone-1',
		);
		$this->also_found = array( self::POLICIES, self::CODE_REVIEW );

		$pages = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/notion/pages' ) )->get_data()['pages'];

		$this->assertSame(
			array(
				self::id( self::HANDBOOK )    => '',
				self::id( self::ONBOARDING )  => self::id( self::HANDBOOK ),
				self::id( self::POLICIES )    => self::id( self::HANDBOOK ),
				self::id( self::CODE_REVIEW ) => '',
			),
			array_column( $pages, 'parent_id', 'id' )
		);
		// Each block is asked for once, and the one Notion can't find
		// leaves its page at the top.
		$this->assertSame(
			array(
				'https://api.notion.com/v1/blocks/toggle-1',
				'https://api.notion.com/v1/blocks/column-1',
				'https://api.notion.com/v1/blocks/gone-1',
			),
			array_values( preg_grep( '#/v1/blocks/#', $this->requests ) )
		);

		// Listing again only asks for the block it couldn't read, which
		// sharing it in Notion would make readable.
		$this->requests = array();
		rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/notion/pages' ) );
		$this->assertSame(
			array( 'https://api.notion.com/v1/blocks/gone-1' ),
			array_values( preg_grep( '#/v1/blocks/#', $this->requests ) )
		);
	}

	public function test_changing_the_token_forgets_the_blocks_the_lists_read(): void {
		$this->in_block = array( self::ONBOARDING => 'toggle-1' );
		$request        = new WP_REST_Request( 'GET', '/cortext/v1/notion/pages' );
		rest_do_request( $request );

		$connect = new WP_REST_Request( 'PUT', '/cortext/v1/notion/connection' );
		$connect->set_param( 'token', 'another-secret' );
		$this->assertSame( 200, rest_do_request( $connect )->get_status() );
		$this->requests = array();
		rest_do_request( $request );

		$this->assertSame(
			array(
				'https://api.notion.com/v1/blocks/toggle-1',
				'https://api.notion.com/v1/blocks/column-1',
			),
			array_values( preg_grep( '#/v1/blocks/#', $this->requests ) )
		);
	}

	public function test_disconnecting_forgets_the_blocks_the_lists_read(): void {
		$this->in_block = array( self::ONBOARDING => 'toggle-1' );
		$request        = new WP_REST_Request( 'GET', '/cortext/v1/notion/pages' );
		rest_do_request( $request );

		rest_do_request( new WP_REST_Request( 'DELETE', '/cortext/v1/notion/connection' ) );
		( new Connection( get_current_user_id() ) )->save( 'secret', 'Workspace' );
		$this->requests = array();
		rest_do_request( $request );

		$this->assertSame(
			array(
				'https://api.notion.com/v1/blocks/toggle-1',
				'https://api.notion.com/v1/blocks/column-1',
			),
			array_values( preg_grep( '#/v1/blocks/#', $this->requests ) )
		);
	}

	public function test_listing_pages_again_after_a_rate_limit_picks_up_where_it_stopped(): void {
		$this->in_block        = array( self::ONBOARDING => 'toggle-1' );
		$this->rate_limit_once = array( '/blocks/column-1' );
		$request               = new WP_REST_Request( 'GET', '/cortext/v1/notion/pages' );

		$this->assertSame( 429, rest_do_request( $request )->get_status() );
		$this->requests = array();
		$pages          = rest_do_request( $request )->get_data()['pages'];

		$this->assertSame( self::id( self::HANDBOOK ), array_column( $pages, 'parent_id', 'id' )[ self::id( self::ONBOARDING ) ] );
		$this->assertSame(
			array( 'https://api.notion.com/v1/blocks/column-1' ),
			array_values( preg_grep( '#/v1/blocks/#', $this->requests ) )
		);
	}

	public function test_lists_the_pages_an_earlier_import_brought_in(): void {
		$this->run_import();
		$request = new WP_REST_Request( 'GET', '/cortext/v1/notion/pages' );

		$pages = array_column( rest_do_request( $request )->get_data()['pages'], null, 'id' );

		$handbook = $this->document( self::HANDBOOK );
		$this->assertSame( $handbook, $pages[ self::id( self::HANDBOOK ) ]['document_id'] );
		$this->assertSame( get_post_field( 'post_name', $handbook ), $pages[ self::id( self::HANDBOOK ) ]['document_slug'] );
		$this->assertSame( $this->document( self::ONBOARDING ), $pages[ self::id( self::ONBOARDING ) ]['document_id'] );
	}

	public function test_start_needs_a_page_or_a_data_source(): void {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/import/start' );

		$this->assertSame( 400, rest_do_request( $request )->get_status() );
	}

	/**
	 * Answers Notion API requests from the fixture below, and image
	 * downloads with a tiny PNG.
	 *
	 * @param mixed  $preempt Earlier short-circuit value.
	 * @param array  $args    Request arguments.
	 * @param string $url     Request URL.
	 * @return mixed
	 */
	public function fake_notion( $preempt, $args, $url ) {
		$url = (string) $url;
		if ( str_starts_with( $url, self::COVER_URL ) ) {
			if ( in_array( self::COVER_URL, $this->not_found, true ) ) {
				return $this->error_response( 404, 'object_not_found' );
			}
			// A 1×1 PNG, written where `download_url` streams to.
			file_put_contents( $args['filename'], base64_decode( 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=' ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents, WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode
			return array(
				'headers'  => array( 'content-type' => 'image/png' ),
				'body'     => '',
				'response' => array(
					'code'    => 200,
					'message' => 'OK',
				),
				'cookies'  => array(),
				'filename' => $args['filename'],
			);
		}
		if ( ! str_starts_with( $url, 'https://api.notion.com/v1' ) ) {
			return $preempt;
		}
		$this->requests[] = $url;

		$path = (string) wp_parse_url( substr( $url, strlen( 'https://api.notion.com/v1' ) ), PHP_URL_PATH );
		$path = rawurldecode( $path );

		$limited = array_search( $path, $this->rate_limit_once, true );
		if ( false !== $limited ) {
			unset( $this->rate_limit_once[ $limited ] );
			$this->rate_limit_once = array_values( $this->rate_limit_once );
			return $this->error_response( 429, 'rate_limited' );
		}
		if ( in_array( $path, $this->not_found, true ) ) {
			return $this->error_response( 404, 'object_not_found' );
		}

		// The Reading list's views, when it has properties of its own.
		if ( array() !== $this->reading_properties && '/views' === $path ) {
			return $this->json_response(
				array(
					'object'      => 'list',
					'results'     => array(
						array(
							'object' => 'view',
							'id'     => 'v-reading',
						),
					),
					'has_more'    => false,
					'next_cursor' => null,
				)
			);
		}
		if ( array() !== $this->reading_properties && '/views/v-reading' === $path ) {
			return $this->json_response(
				array(
					'object'         => 'view',
					'id'             => 'v-reading',
					'name'           => 'All',
					'type'           => 'table',
					'data_source_id' => self::id( self::DATA_SOURCE ),
				)
			);
		}

		if ( '/users/me' === $path ) {
			return $this->json_response(
				array(
					'object' => 'user',
					'type'   => 'bot',
					'bot'    => array( 'workspace_name' => 'Workspace' ),
				)
			);
		}

		if ( '/search' === $path ) {
			$body = json_decode( (string) $args['body'], true );
			return 'search-2' === ( $body['start_cursor'] ?? null )
				? $this->json_response(
					array(
						'results'     => array( $this->page_object( self::ENGINEERING ) ),
						'has_more'    => false,
						'next_cursor' => null,
					)
				)
				: $this->json_response(
					array(
						'results'     => array_merge(
							array(
								$this->page_object( self::HANDBOOK ),
								$this->page_object( self::ROW_1 ),
								$this->page_object( self::ONBOARDING ),
							),
							array_map( array( $this, 'page_object' ), $this->also_found )
						),
						'has_more'    => true,
						'next_cursor' => 'search-2',
					)
				);
		}

		if ( preg_match( '#^/pages/(.+)$#', $path, $matches ) ) {
			$number = $this->number( $matches[1] );
			return null === $number ? $this->error_response( 404, 'object_not_found' ) : $this->json_response( $this->page_object( $number ) );
		}

		// A toggle inside a column on the handbook page.
		$blocks = array(
			'column-1' => array(
				'type'    => 'page_id',
				'page_id' => self::id( self::HANDBOOK ),
			),
			'toggle-1' => array(
				'type'     => 'block_id',
				'block_id' => 'column-1',
			),
		);
		if ( preg_match( '#^/blocks/([^/]+)$#', $path, $matches ) && isset( $blocks[ $matches[1] ] ) ) {
			return $this->json_response(
				array(
					'object' => 'block',
					'id'     => $matches[1],
					'parent' => $blocks[ $matches[1] ],
				)
			);
		}

		if ( preg_match( '#^/blocks/(.+)/children$#', $path, $matches ) ) {
			return $this->json_response(
				array(
					'results'     => $this->children( $matches[1] ),
					'has_more'    => false,
					'next_cursor' => null,
				)
			);
		}

		if ( '/databases/' . self::id( self::READING ) === $path ) {
			return $this->json_response(
				array(
					'object'       => 'database',
					'id'           => self::id( self::READING ),
					'is_inline'    => true,
					'icon'         => array(
						'type'  => 'emoji',
						'emoji' => '📚',
					),
					'data_sources' => array(
						array(
							'id'   => self::id( self::DATA_SOURCE ),
							'name' => 'Reading list',
						),
					),
				)
			);
		}

		if ( $this->linked && '/databases/' . self::id( self::LINKED_VIEW ) === $path ) {
			// A view of the Reading list placed on the page: a database of
			// its own over another database's data source.
			return $this->json_response(
				array(
					'object'       => 'database',
					'id'           => self::id( self::LINKED_VIEW ),
					'is_inline'    => true,
					'data_sources' => array(
						array(
							'id'   => self::id( self::DATA_SOURCE ),
							'name' => 'Reading list',
						),
					),
				)
			);
		}

		if ( '/views' === $path ) {
			parse_str( (string) wp_parse_url( $url, PHP_URL_QUERY ), $query );
			$number = $this->number( (string) ( $query['database_id'] ?? '' ) );
			$views  = $this->views[ $number ] ?? array();
			return $this->json_response(
				array(
					'results'     => array_slice( array_map( static fn( array $view ): array => array( 'id' => $view['id'] ), $views ), 0, (int) ( $query['page_size'] ?? 100 ) ),
					'has_more'    => false,
					'next_cursor' => null,
				)
			);
		}

		if ( preg_match( '#^/views/(.+)$#', $path, $matches ) ) {
			foreach ( $this->views as $number => $views ) {
				foreach ( $views as $view ) {
					if ( $view['id'] === $matches[1] ) {
						return $this->json_response(
							$view + array(
								'object'         => 'view',
								'parent'         => array(
									'type'        => 'database_id',
									'database_id' => self::id( $number ),
								),
								'data_source_id' => self::id( self::DATA_SOURCE ),
								'filter'         => null,
								'sorts'          => null,
								'configuration'  => null,
							)
						);
					}
				}
			}
		}

		if ( '/data_sources/' . self::id( self::DATA_SOURCE ) === $path ) {
			return $this->json_response(
				array(
					'id'         => self::id( self::DATA_SOURCE ),
					'title'      => array( array( 'plain_text' => 'Reading list' ) ),
					'parent'     => array(
						'type'        => 'database_id',
						'database_id' => self::id( self::READING ),
					),
					'properties' => array(
						'Name'    => array(
							'id'    => 'title',
							'type'  => 'title',
							'title' => array(),
						),
						'Author'  => array(
							'id'   => 'abc',
							'type' => 'rich_text',
						),
						'Related' => array(
							'id'       => 'rel',
							'type'     => 'relation',
							'relation' => array(),
						),
						'Owner'   => array(
							'id'     => 'own',
							'type'   => 'people',
							'people' => array(),
						),
						'Next'    => array(
							'id'       => 'nxt',
							'type'     => 'relation',
							'relation' => array(
								'data_source_id'  => self::id( self::DATA_SOURCE ),
								'type'            => 'single_property',
								'single_property' => array(),
							),
						),
					) + $this->reading_properties,
				)
			);
		}

		if ( '/data_sources/' . self::id( self::DATA_SOURCE ) . '/query' === $path ) {
			return $this->json_response(
				array(
					'results'     => array( $this->page_object( self::ROW_1 ), $this->page_object( self::ROW_2 ) ),
					'has_more'    => false,
					'next_cursor' => null,
				)
			);
		}

		// A database of its own inside the first Reading list row.
		if ( '/databases/' . self::id( self::QUOTES ) === $path ) {
			return $this->json_response(
				array(
					'object'       => 'database',
					'id'           => self::id( self::QUOTES ),
					'is_inline'    => true,
					'data_sources' => array(
						array(
							'id'   => self::id( self::QUOTES_DS ),
							'name' => 'Quotes',
						),
					),
				)
			);
		}
		if ( '/data_sources/' . self::id( self::QUOTES_DS ) === $path ) {
			return $this->json_response(
				array(
					'id'         => self::id( self::QUOTES_DS ),
					'title'      => array( array( 'plain_text' => 'Quotes' ) ),
					'parent'     => array(
						'type'        => 'database_id',
						'database_id' => self::id( self::QUOTES ),
					),
					'properties' => array(
						'Quote' => array(
							'id'    => 'title',
							'type'  => 'title',
							'title' => array(),
						),
					),
				)
			);
		}
		if ( '/data_sources/' . self::id( self::QUOTES_DS ) . '/query' === $path ) {
			return $this->json_response(
				array(
					'results'     => array( $this->page_object( self::QUOTE ) ),
					'has_more'    => false,
					'next_cursor' => null,
				)
			);
		}

		return $this->error_response( 404, 'object_not_found' );
	}

	/**
	 * The Notion page object for a fixture page or row.
	 *
	 * @param int $number Fixture number.
	 */
	private function page_object( int $number ): array {
		$titles  = array(
			self::HANDBOOK    => 'Team handbook',
			self::ONBOARDING  => 'Onboarding',
			self::ENGINEERING => 'Engineering',
			self::CODE_REVIEW => 'Code review',
			self::HOTFIX      => 'Hotfix checklist',
			self::POLICIES    => 'Policies',
			self::POLICIES_2  => 'Policies',
			self::NEW_PAGE    => 'New in Notion',
			self::ROW_1       => 'Shape Up',
			self::ROW_2       => 'Working in Public',
			self::ROW_NOTES   => 'Reading notes',
			self::QUOTE       => 'Appetite for distraction',
		);
		$parents = array(
			self::ONBOARDING  => self::HANDBOOK,
			self::ENGINEERING => self::HANDBOOK,
			self::POLICIES    => self::HANDBOOK,
			self::CODE_REVIEW => self::ENGINEERING,
			self::HOTFIX      => self::CODE_REVIEW,
			self::POLICIES_2  => self::ONBOARDING,
			self::ROW_NOTES   => self::ROW_1,
		);

		if ( isset( $this->in_block[ $number ] ) ) {
			$parent = array(
				'type'     => 'block_id',
				'block_id' => $this->in_block[ $number ],
			);
		} elseif ( isset( $parents[ $number ] ) ) {
			$parent = array(
				'type'    => 'page_id',
				'page_id' => self::id( $parents[ $number ] ),
			);
		} else {
			$parent = array(
				'type'      => 'workspace',
				'workspace' => true,
			);
		}

		$page = array(
			'object'           => 'page',
			'id'               => self::id( $number ),
			'parent'           => $parent,
			'icon'             => null,
			'cover'            => null,
			'created_time'     => self::created_time( $number ),
			'last_edited_time' => '2026-12-01T10:00:00.000Z',
			'properties'       => array(
				'title' => array(
					'id'    => 'title',
					'type'  => 'title',
					'title' => array( array( 'plain_text' => $this->renamed[ $number ] ?? $titles[ $number ] ) ),
				),
			),
		);

		if ( isset( $this->plain[ $number ] ) ) {
			$page['last_edited_time'] = $this->plain[ $number ];
		} elseif ( self::HANDBOOK === $number ) {
			$page['icon']  = array(
				'type'  => 'emoji',
				'emoji' => '📘',
			);
			$page['cover'] = array(
				'type'     => 'external',
				'external' => array( 'url' => self::COVER_URL . '?w=1200' ),
			);
		}

		if ( isset( $this->icons[ $number ] ) ) {
			$page['icon'] = $this->icons[ $number ];
		}

		if ( self::ROW_1 === $number || self::ROW_2 === $number ) {
			$page['parent']              = array(
				'type'           => 'data_source_id',
				'data_source_id' => self::id( self::DATA_SOURCE ),
				'database_id'    => self::id( self::READING ),
			);
			$page['properties']['Owner'] = array(
				'id'     => 'own',
				'type'   => 'people',
				'people' => self::ROW_1 === $number
					? array(
						array(
							'object' => 'user',
							'id'     => 'u1',
							'name'   => 'Ada',
						),
						array(
							'object' => 'user',
							'id'     => 'u2',
						),
						array(
							'object' => 'user',
							'id'     => 'u3',
							'name'   => 'Grace',
						),
					)
					: array(),
			);
			$page['properties']['Next']  = array(
				'id'       => 'nxt',
				'type'     => 'relation',
				'relation' => self::ROW_1 === $number ? array( array( 'id' => self::id( self::ROW_2 ) ) ) : array(),
				'has_more' => false,
			);
		}

		return $page;
	}

	/**
	 * Children of a fixture page or block.
	 *
	 * @param string $id Notion id.
	 */
	private function children( string $id ): array {
		$number   = $this->number( $id );
		$children = array_merge( $this->default_children( $id ), $this->extra_blocks[ $number ] ?? array() );
		if ( null === $number || ! isset( $this->child_pages[ $number ] ) ) {
			return $children;
		}
		// Swap the page's child pages for the ones it has now, keeping
		// everything else where it is.
		$children = array_values(
			array_filter(
				$children,
				static fn( array $block ): bool => 'child_page' !== $block['type']
			)
		);
		foreach ( $this->child_pages[ $number ] as $child ) {
			$children[] = $this->child_page( $child, $this->page_object( $child )['properties']['title']['title'][0]['plain_text'] );
		}
		return $children;
	}

	/**
	 * Children of a fixture page or block as first imported.
	 *
	 * @param string $id Notion id.
	 */
	private function default_children( string $id ): array {
		switch ( $this->number( $id ) ?? $id ) {
			case self::HANDBOOK:
				return array(
					$this->paragraph(
						array(
							$this->text( 'Start with ' ),
							array(
								'type'       => 'mention',
								'plain_text' => 'Code review',
								'mention'    => array(
									'type' => 'page',
									'page' => array( 'id' => self::id( self::CODE_REVIEW ) ),
								),
							),
							$this->text( '.' ),
						)
					),
					$this->child_page( self::ONBOARDING, 'Onboarding' ),
					// A child page inside a toggle is still a child page.
					array(
						'id'           => 'toggle-1',
						'type'         => 'toggle',
						'has_children' => true,
						'toggle'       => array( 'rich_text' => array( $this->text( 'Teams' ) ) ),
					),
					array(
						'id'             => self::id( self::READING ),
						'type'           => 'child_database',
						'has_children'   => false,
						'child_database' => array( 'title' => 'Reading list' ),
					),
					$this->child_page( self::POLICIES, 'Policies' ),
					array(
						'id'             => self::id( self::LINKED_VIEW ),
						'type'           => 'child_database',
						'has_children'   => false,
						'child_database' => array( 'title' => 'Shared list' ),
					),
				);
			case 'toggle-1':
				return array( $this->child_page( self::ENGINEERING, 'Engineering' ) );
			case self::ONBOARDING:
				return array( $this->child_page( self::POLICIES_2, 'Policies' ) );
			case self::ENGINEERING:
				return array( $this->child_page( self::CODE_REVIEW, 'Code review' ) );
			case self::CODE_REVIEW:
				return array( $this->child_page( self::HOTFIX, 'Hotfix checklist' ) );
			case self::HOTFIX:
				return array(
					$this->paragraph( array( $this->text( 'Fix it fast.' ) ) ),
					array(
						'id'           => 'link-1',
						'type'         => 'link_to_page',
						'has_children' => false,
						'link_to_page' => array(
							'type'    => 'page_id',
							'page_id' => self::id( self::HANDBOOK ),
						),
					),
				);
			case self::ROW_1:
				return array( $this->paragraph( array( $this->text( 'Worth a read.' ) ) ) );
			case self::POLICIES:
				return array(
					array(
						'id'           => 'image-1',
						'type'         => 'image',
						'has_children' => false,
						'image'        => self::notion_file( 'policy.png' ),
					),
				);
		}
		return array();
	}

	private function child_page( int $number, string $title ): array {
		return array(
			'id'               => self::id( $number ),
			'type'             => 'child_page',
			'created_time'     => self::created_time( $number ),
			'last_edited_time' => $this->page_object( $number )['last_edited_time'],
			'has_children'     => true,
			'child_page'       => array( 'title' => $title ),
		);
	}

	/**
	 * When a page was created in Notion: an hour apart for each page.
	 *
	 * @param int $number Page number.
	 */
	private static function created_time( int $number ): string {
		return gmdate( 'Y-m-d\\TH:i:s.000\\Z', strtotime( '2026-11-01T00:00:00Z' ) + $number * HOUR_IN_SECONDS );
	}

	private function paragraph( array $rich_text ): array {
		static $count = 0;
		++$count;
		return array(
			'id'           => "paragraph-{$count}",
			'type'         => 'paragraph',
			'has_children' => false,
			'paragraph'    => array( 'rich_text' => $rich_text ),
		);
	}

	private function text( string $content ): array {
		return array(
			'type'       => 'text',
			'plain_text' => $content,
			'text'       => array( 'content' => $content ),
		);
	}

	/**
	 * A Notion-style id for a fixture number.
	 *
	 * @param int $number Fixture number.
	 */
	private static function id( int $number ): string {
		return sprintf( '41eb53d3-f058-81a2-b8a5-%012d', $number );
	}

	private function number( string $id ): ?int {
		return preg_match( '/^41eb53d3-f058-81a2-b8a5-(\d{12})$/', $id, $matches ) ? (int) $matches[1] : null;
	}

	/**
	 * Starts a page import and ticks it to the end, waiting out busy and
	 * rate-limited ticks the way the client does.
	 */
	private function run_import( int $number = self::HANDBOOK ): array {
		$job = $this->start( 'page_id', $number );
		for ( $i = 0; $i < 200 && $job['has_more']; $i++ ) {
			$response = $this->tick_response( $job['job_id'] );
			if ( 429 === $response->get_status() ) {
				continue;
			}
			$this->assertSame( 200, $response->get_status() );
			$job = $response->get_data();
		}
		$this->assertFalse( $job['has_more'] );
		return $job;
	}

	/**
	 * Gives a page the collection's trait and leaves it only there, with the
	 * collection out of the page first.
	 *
	 * @param int $document_id Page document ID.
	 */
	private function take_out_of_tree( int $document_id ): void {
		wp_update_post(
			array(
				'ID'          => $this->collection(),
				'post_parent' => 0,
			)
		);
		( new Documents() )->change_memberships( $document_id, array( $this->collection() ) );
		$request = new \WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $document_id );
		$request->set_param( DocumentPlacement::REST_FIELD, false );
		$this->assertSame( 200, rest_do_request( $request )->get_status() );
	}

	private function run_database_import(): array {
		$job = $this->start( 'data_source_ids', self::DATA_SOURCE );
		for ( $i = 0; $i < 50 && $job['has_more']; $i++ ) {
			$job = $this->tick( $job['job_id'] );
		}
		$this->assertFalse( $job['has_more'] );
		return $job;
	}

	private function start( string $param = 'page_id', int $number = self::HANDBOOK ): array {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/import/start' );
		// Collections go in as a list, so several can import together.
		$request->set_param( $param, 'data_source_ids' === $param ? array( self::id( $number ) ) : self::id( $number ) );

		$response = rest_do_request( $request );
		$this->assertSame( 200, $response->get_status() );

		return $response->get_data();
	}

	private function tick_response( string $job_id ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$job_id}/tick" );
		$request->set_param( 'job_id', $job_id );

		return rest_do_request( $request );
	}

	private function tick( string $job_id ): array {
		$response = $this->tick_response( $job_id );
		$this->assertSame( 200, $response->get_status() );
		return $response->get_data();
	}

	/**
	 * Documents imported from a fixture page, oldest first.
	 *
	 * @param int $number Fixture number.
	 * @return int[]
	 */
	private function documents( int $number ): array {
		$ids = array();
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			if (
				Document::POST_TYPE === $post->post_type
				&& self::id( $number ) === get_post_meta( (int) $post->ID, Importer::META_ROW_PAGE_ID, true )
			) {
				$ids[] = (int) $post->ID;
			}
		}
		sort( $ids );
		return $ids;
	}

	private function document( int $number ): int {
		$ids = $this->documents( $number );
		$this->assertCount( 1, $ids, "Expected one document from fixture {$number}." );
		return $ids[0];
	}

	private function collection_for( int $data_source ): int {
		$ids = array();
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			if ( self::id( $data_source ) === get_post_meta( (int) $post->ID, Importer::META_COLLECTION_DS_ID, true ) ) {
				$ids[] = (int) $post->ID;
			}
		}
		$this->assertCount( 1, $ids, "Expected one collection from data source {$data_source}." );
		return $ids[0];
	}

	private function collection(): int {
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			if ( self::id( self::DATA_SOURCE ) === get_post_meta( (int) $post->ID, Importer::META_COLLECTION_DS_ID, true ) ) {
				return (int) $post->ID;
			}
		}
		$this->fail( 'No collection imported.' );
	}

	/**
	 * Titles of the documents in the page tree under `$parent`, nested, in
	 * the order the tree shows them.
	 *
	 * @param int $parent Parent document.
	 */
	private function tree( int $parent ): array {
		$children = array();
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			if (
				Document::POST_TYPE === $post->post_type
				&& $parent === (int) $post->post_parent
				&& 'trash' !== $post->post_status
				&& \Cortext\PostType\DocumentPlacement::is_in_tree( (int) $post->ID )
			) {
				$children[ (int) $post->ID ] = $post;
			}
		}
		ksort( $children );

		$tree = array();
		foreach ( $children as $id => $post ) {
			$tree[ $post->post_title ] = $this->tree( $id );
		}
		return $tree;
	}

	/**
	 * Attributes of the collection view blocks on a fixture page, in order.
	 *
	 * @param int $number Fixture number.
	 * @return array[]
	 */
	private function data_views( int $number ): array {
		$views = array();
		foreach ( parse_blocks( $this->content( $number ) ) as $block ) {
			if ( 'cortext/data-view' === $block['blockName'] ) {
				$views[] = $block['attrs'];
			}
		}
		return $views;
	}

	/**
	 * The Reading list field with a title.
	 *
	 * @param string $title Field title.
	 */
	private function field( string $title ): int {
		foreach ( Document::collection_field_ids( $this->collection() ) as $field_id ) {
			if ( get_post_field( 'post_title', $field_id ) === $title ) {
				return $field_id;
			}
		}
		$this->fail( "No field {$title}." );
	}

	private function content( int $number ): string {
		// WorDBless stores post data still slashed; the database would
		// hold it unslashed.
		return wp_unslash( (string) get_post_field( 'post_content', $this->document( $number ) ) );
	}

	private function mention( int $document_id ): string {
		return sprintf(
			'<a class="cortext-mention" data-crtxt-mention="%d" href="%s">%s</a>',
			$document_id,
			esc_url( (string) get_permalink( $document_id ) ),
			esc_html( (string) get_post_field( 'post_title', $document_id ) )
		);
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

	private function error_response( int $status, string $code ): array {
		return array(
			'headers'  => array( 'retry-after' => '1' ),
			'body'     => (string) wp_json_encode(
				array(
					'code'    => $code,
					'message' => 'Fake Notion error.',
				)
			),
			'response' => array(
				'code'    => $status,
				'message' => '',
			),
			'cookies'  => array(),
		);
	}

	private function create_admin(): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_notion_', false ),
				'user_pass'  => 'password',
				'role'       => 'administrator',
			)
		);
	}
}
