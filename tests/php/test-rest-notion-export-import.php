<?php
/**
 * Tests for importing a Notion HTML export someone uploads: the upload in
 * chunks, unpacking, and the page tree it imports, which runs the same
 * phases as an import through Notion's API.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\FieldValues\PersonGuests;
use Cortext\Import\Report;
use Cortext\Import\ReportStore;
use Cortext\Notion\Export\Export;
use Cortext\Notion\Importer;
use Cortext\Notion\MediaLibrary;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Field;
use Cortext\Rest\FieldsController;
use Cortext\Rest\NotionController;
use Cortext\Rest\NotionExportController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;
use ZipArchive;

final class Test_Rest_Notion_Export_Import extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;
	use FakeNotionFiles;
	use DatabaseSlashing;

	private const HANDBOOK    = 'a1000000-0000-4000-8000-000000000001';
	private const ONBOARDING  = 'a1000000-0000-4000-8000-000000000002';
	private const ENGINEERING = 'a1000000-0000-4000-8000-000000000003';
	private const RELEASE     = 'a1000000-0000-4000-8000-000000000004';
	private const ELSEWHERE   = 'a1000000-0000-4000-8000-000000000099';
	private const WORKSPACE   = 'a2000000-0000-4000-8000-000000000001';
	private const PROJECTS    = 'a2000000-0000-4000-8000-000000000002';
	private const TASKS       = 'a2000000-0000-4000-8000-000000000003';
	private const ALPHA       = 'a2000000-0000-4000-8000-000000000011';
	private const BETA        = 'a2000000-0000-4000-8000-000000000012';
	private const WRITE_DOCS  = 'a2000000-0000-4000-8000-000000000021';
	private const REVIEW      = 'a2000000-0000-4000-8000-000000000022';
	private const DOCS_NOTES  = 'a2000000-0000-4000-8000-000000000023';
	private const BOARD       = 'a2000000-0000-4000-8000-000000000031';
	private const TASKS_VIEW  = 'a2000000-0000-4000-8000-000000000032';
	private const OTHER_VIEW  = 'a2000000-0000-4000-8000-000000000033';

	/**
	 * Chunk size the upload is asked to use, small so the fixtures come in
	 * several chunks.
	 */
	private const CHUNK = 1024;

	/**
	 * Archives the tests wrote, removed afterwards.
	 *
	 * @var string[]
	 */
	private array $archives = array();

	public function set_up(): void {
		parent::set_up();
		delete_option( ReportStore::OPTION );

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->install_fake_notion_files();

		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new NotionController() )->register();
		( new NotionExportController() )->register();
		( new FieldsController() )->register();
		do_action( 'rest_api_init' );

		wp_set_current_user( $this->create_admin() );
	}

	public function tear_down(): void {
		foreach ( $this->archives as $archive ) {
			wp_delete_file( $archive );
		}
		$this->remove_tree( $this->uploads_dir . '/cortext-imports' );
		$this->uninstall_database_slashing();
		$this->uninstall_fake_notion_files();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );

		parent::tear_down();
	}

	public function test_an_upload_in_chunks_unpacks_into_a_summary_of_the_export(): void {
		$upload = $this->upload( $this->archive( $this->handbook() ) );

		$this->assertSame( 'ready', $upload['status'] );
		$this->assertSame(
			array(
				'pages'       => array(
					array(
						'id'        => self::HANDBOOK,
						'title'     => 'Handbook',
						'parent_id' => '',
					),
					array(
						'id'        => self::ENGINEERING,
						'title'     => 'Engineering',
						'parent_id' => self::HANDBOOK,
					),
					array(
						'id'        => self::RELEASE,
						'title'     => 'Release process',
						'parent_id' => self::ENGINEERING,
					),
					array(
						'id'        => self::ONBOARDING,
						'title'     => 'Onboarding',
						'parent_id' => self::HANDBOOK,
					),
				),
				'collections' => array(),
				'rows'        => 0,
				'main_page'   => self::HANDBOOK,
			),
			$upload['summary']
		);
	}

	public function test_a_page_picked_on_its_own_imports_with_what_is_in_it(): void {
		$this->import( $this->upload( $this->archive( $this->handbook() ) ), array( self::ENGINEERING ) );

		$this->assertSame( array( 'Engineering' => array( 'Release process' => array() ) ), $this->tree( 0 ) );
		$this->assertSame( array(), $this->documents( self::HANDBOOK ) );
	}

	public function test_the_lists_name_what_an_earlier_import_brought_in(): void {
		$this->import( $this->upload( $this->archive( $this->handbook() ) ) );
		$upload = $this->upload( $this->archive( $this->handbook() ) );

		$pages = array_column( $upload['summary']['pages'], null, 'id' );
		$this->assertSame( $this->document( self::ENGINEERING ), $pages[ self::ENGINEERING ]['document_id'] );
	}

	public function test_imports_the_page_tree_in_page_order(): void {
		$job = $this->import( $this->upload( $this->archive( $this->handbook() ) ) );

		$this->assertSame( 'done', $job['status'] );
		$this->assertSame(
			array(
				'Handbook' => array(
					'Onboarding'  => array(),
					'Engineering' => array( 'Release process' => array() ),
				),
			),
			$this->tree( 0 )
		);
	}

	public function test_the_content_converts_like_an_import_through_the_api(): void {
		$this->import( $this->upload( $this->archive( $this->handbook() ) ) );

		$content = $this->content( self::HANDBOOK );
		$this->assertStringContainsString( '<!-- wp:heading --><h2 class="wp-block-heading">Welcome</h2><!-- /wp:heading -->', $content );
		$this->assertStringContainsString( '<p>Read <strong>this</strong> first.</p>', $content );
		$this->assertStringContainsString( '<!-- wp:list-item {"checked":true} --><li>Done</li><!-- /wp:list-item -->', $content );
		$this->assertStringContainsString( '<!-- wp:cortext/callout {"icon":null,"backgroundColor":"yellow-tint"} --><!-- wp:paragraph --><p>A tip.</p>', $content );
		$this->assertStringContainsString( '<details class="wp-block-details"><summary>More</summary><!-- wp:paragraph --><p>Hidden</p>', $content );
	}

	public function test_child_pages_and_links_between_pages_point_at_the_imported_documents(): void {
		$this->import( $this->upload( $this->archive( $this->handbook() ) ) );

		$content = $this->content( self::HANDBOOK );
		$this->assertStringContainsString( $this->mention( $this->document( self::ONBOARDING ) ), $content );
		$this->assertStringContainsString( $this->mention( $this->document( self::ENGINEERING ) ), $content );
		$this->assertStringContainsString( 'Ship with ' . $this->mention( $this->document( self::ENGINEERING ) ), $this->content( self::RELEASE ) );
	}

	public function test_a_link_to_a_page_outside_the_export_is_counted(): void {
		$job = $this->import( $this->upload( $this->archive( $this->handbook() ) ) );

		$this->assertSame( array( 'mention' => 1 ), $job['skipped']->{ Report::LINK_NOT_IMPORTED }['kinds'] ?? array() );
		$documents = ReportStore::all()[0]['skipped'][ Report::LINK_NOT_IMPORTED ]['documents'];
		$this->assertSame( Report::CAUSE_PAGE_NOT_IMPORTED, current( $documents )['causes'][0]['cause'], 'It keeps the page it links to.' );
		$this->assertNotEmpty( current( $documents )['causes'][0]['detail'] );
	}

	public function test_files_in_the_export_are_copied_into_the_media_library(): void {
		$this->import( $this->upload( $this->archive( $this->handbook() ) ) );

		$content = $this->content( self::ONBOARDING );
		$this->assertMatchesRegularExpression( '/<!-- wp:image \{"id":(\d+),"sizeSlug":"full"\} -->/', $content );
		preg_match( '/"id":(\d+)/', $content, $matches );
		$this->assertMatchesRegularExpression( '#^notion-export:[0-9a-f]{32}/Handbook/Onboarding/chart\.png$#', (string) get_post_meta( (int) $matches[1], MediaLibrary::META_FILE, true ) );
		$this->assertSame( array(), $this->file_downloads );
	}

	public function test_a_file_the_export_lacks_is_counted(): void {
		$job = $this->import( $this->upload( $this->archive( $this->handbook( false ) ) ) );

		$this->assertSame( array( 'image' => 1 ), $job['skipped']->{ Report::FILE_NOT_COPIED }['kinds'] ?? array() );
		$this->assertSame(
			array( array( 'cause' => Report::CAUSE_FILE_NOT_IN_EXPORT ) ),
			ReportStore::all()[0]['skipped'][ Report::FILE_NOT_COPIED ]['documents'][ $this->document( self::ONBOARDING ) ]['causes'],
			'The report says the export left it out.'
		);
		$this->assertSame( array(), $this->file_downloads, 'Nothing is downloaded for it.' );
	}

	public function test_icons_come_along(): void {
		$this->import( $this->upload( $this->archive( $this->handbook() ) ) );

		$this->assertSame( '{"type":"emoji","value":"📘"}', get_post_meta( $this->document( self::HANDBOOK ), DocumentIdentity::META_KEY, true ) );
	}

	public function test_a_row_without_an_icon_doesnt_take_one_from_its_properties(): void {
		$files = $this->workspace();
		$alpha = 'Workspace/Projects/Alpha ' . self::hex( self::ALPHA ) . '.html';
		$beta  = 'Workspace/Projects/Beta ' . self::hex( self::BETA ) . '.html';

		$linked          = '<tr class="property-row property-row-relation"><th><span class="icon property-icon"><img class="icon" src="https://app.notion.com/icons/arrow-northeast_gray.svg"/></span>Tasks</th><td><a href="../Tasks/Write%20docs%20' . self::hex( self::WRITE_DOCS ) . '.html" data-notion-page-id="' . self::WRITE_DOCS . '"><span class="icon" data-emoji="📷"></span>Write docs</a></td></tr>';
		$files[ $alpha ] = self::row_page( self::ALPHA, 'Alpha', $linked, '' );
		$files[ $beta ]  = str_replace( '<h1 class="page-title"', '<div class="page-header-icon undefined"><span class="icon" data-emoji="🚀"></span></div><h1 class="page-title"', self::row_page( self::BETA, 'Beta', $linked, '' ) );

		$this->import( $this->upload( $this->archive( $files ) ) );

		$this->assertSame( '', get_post_meta( $this->document( self::ALPHA ), DocumentIdentity::META_KEY, true ) );
		$this->assertSame( '{"type":"emoji","value":"🚀"}', get_post_meta( $this->document( self::BETA ), DocumentIdentity::META_KEY, true ), 'Its own icon still comes in.' );
		$this->assertSame( array(), $this->icon_downloads );
	}

	public function test_the_report_says_what_the_export_leaves_out(): void {
		$files = $this->workspace();

		$files[ 'Workspace/Projects/New project ' . self::hex( self::ELSEWHERE ) . '.html' ] = self::row_page( self::ELSEWHERE, 'New project', '', '<p>Goals</p>' );
		$files[ 'Board ' . self::hex( self::BOARD ) . '.html' ]                              = self::page(
			self::BOARD,
			'Board',
			'',
			self::linked_view( self::TASKS_VIEW, 'Tasks', self::WRITE_DOCS, 'Workspace/Tasks/Write%20docs%20' . self::hex( self::WRITE_DOCS ) . '.html' )
		);

		$this->import( $this->upload( $this->archive( $files ) ), array( self::BOARD, self::WORKSPACE ) );

		$projects = $this->collection( 'Projects' );
		$reports  = array_column( ReportStore::all(), 'skipped' );
		$this->assertSame( array( $projects, $this->collection( 'Tasks' ) ), array_keys( $reports[0][ Report::VIEWS_NOT_IN_EXPORT ]['documents'] ) );
		$this->assertSame( array( 'Status' ), $reports[0][ Report::STATUS_GROUPS_NOT_IN_EXPORT ]['documents'][ $projects ]['labels'] );
		$this->assertSame( array( 'New project' ), $reports[0][ Report::ROWS_NOT_IN_EXPORT ]['documents'][ $projects ]['labels'] );
		$this->assertSame( 1, $reports[0][ Report::ROWS_NOT_IN_EXPORT ]['count'], 'Rows with and without a page are in the list.' );
		$this->assertSame( array( $this->document( self::BOARD ) ), array_keys( $reports[1][ Report::VIEWS_NOT_IN_EXPORT ]['documents'] ?? array() ), 'A linked database loses its view too.' );
	}

	public function test_an_export_without_collections_leaves_nothing_of_theirs_out(): void {
		$job = $this->import( $this->upload( $this->archive( $this->handbook() ) ) );

		$this->assertSame( array( Report::LINK_NOT_IMPORTED ), array_keys( (array) $job['skipped'] ) );
	}

	public function test_icons_from_notions_own_set_come_across_as_their_drawing(): void {
		$files = $this->handbook();

		$files[ 'Handbook/Onboarding ' . self::hex( self::ONBOARDING ) . '.html' ] = str_replace(
			'<h1 class="page-title"',
			'<div class="page-header-icon undefined"><img class="icon notion-static-icon" src="https://app.notion.com/icons/megaphone_orange.svg"/></div><h1 class="page-title"',
			self::page(
				self::ONBOARDING,
				'Onboarding',
				'',
				'<aside class="callout" data-notion-callout="" data-notion-callout-icon="/icons/light-bulb_gray.svg" id="b2000000-0000-4000-8000-000000000002" dir="ltr"><div style="font-size:1.5em"><img class="icon notion-static-icon" src="https://app.notion.com/icons/light-bulb_gray.svg"/></div><div style="width:100%"><p id="b2000000-0000-4000-8000-000000000003" class="" dir="auto">Ask ' . self::mention_link( self::HANDBOOK, '../Handbook', '<img class="icon notion-static-icon" src="https://app.notion.com/icons/book_gray.svg"/>Handbook' ) . '.</p></div></aside>'
			)
		);

		$job = $this->import( $this->upload( $this->archive( $files ) ) );

		$this->assertSame( self::stored_native_icon( 'orange' ), json_decode( (string) get_post_meta( $this->document( self::ONBOARDING ), DocumentIdentity::META_KEY, true ), true ) );
		$callout = array_values( array_filter( parse_blocks( $this->content( self::ONBOARDING ) ), static fn( array $block ): bool => 'cortext/callout' === $block['blockName'] ) );
		$this->assertSame( self::stored_native_icon( null ), $callout[0]['attrs']['icon'] ?? null );
		$this->assertSame( array( 'https://www.notion.so/icons/megaphone_gray.svg', 'https://www.notion.so/icons/light-bulb_gray.svg' ), $this->icon_downloads );
		$this->assertArrayNotHasKey( Report::FILE_NOT_COPIED, (array) $job['skipped'] );
	}

	public function test_the_recent_imports_name_the_export_as_the_source(): void {
		$job = $this->import( $this->upload( $this->archive( $this->handbook() ) ) );

		$imports = ReportStore::all();
		$this->assertSame( $job['job_id'], $imports[0]['id'] );
		$this->assertSame( 'notion-export', $imports[0]['source'] );
	}

	public function test_importing_the_export_again_updates_what_came_in_before(): void {
		$this->import( $this->upload( $this->archive( $this->handbook() ) ) );
		$job = $this->import( $this->upload( $this->archive( $this->handbook() ) ) );

		$this->assertSame( 'done', $job['status'] );
		$this->assertCount( 1, $this->documents( self::HANDBOOK ) );
		$this->assertCount( 1, $this->documents( self::RELEASE ) );
		$this->assertSame( 0, $job['created'] );
	}

	public function test_a_big_export_split_into_parts_is_unpacked_whole(): void {
		$files = $this->handbook();
		$first = $this->archive( array_slice( $files, 0, 2, true ) );
		$rest  = $this->archive( array_slice( $files, 2, null, true ) );
		$outer = $this->archive(
			array(
				'Export-Part-1.zip' => (string) file_get_contents( $first ), // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
				'Export-Part-2.zip' => (string) file_get_contents( $rest ), // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
			)
		);

		$upload = $this->upload( $outer );

		$this->assertCount( 4, $upload['summary']['pages'] );
	}

	/**
	 * Paths a ZIP file can name to get out of the folder it's unpacked in.
	 *
	 * @dataProvider outside_paths
	 *
	 * @param string $path Path in the archive.
	 */
	public function test_entries_that_would_land_outside_the_export_are_left_out( string $path ): void {
		$files = $this->handbook();

		$files[ sprintf( $path, self::hex( self::ELSEWHERE ) ) ] = self::page( self::ELSEWHERE, 'Outside', '', '<p>Nope</p>' );
		$upload = $this->upload( $this->archive( $files ) );

		$this->assertSame( 'ready', $upload['status'] );
		$this->assertNotContains( self::ELSEWHERE, array_column( $upload['summary']['pages'], 'id' ) );
		$this->assertFalse( strpos( implode( ' ', array_map( 'strval', iterator_to_array( new \RecursiveIteratorIterator( new \RecursiveDirectoryIterator( $this->uploads_dir, \FilesystemIterator::SKIP_DOTS ) ), false ) ) ), 'outside' ) );
	}

	public static function outside_paths(): array {
		return array(
			'up'                  => array( '../../outside %s.html' ),
			'up from a folder'    => array( 'Handbook/../../../outside %s.html' ),
			'up with backslashes' => array( '..\\..\\outside %s.html' ),
			'absolute'            => array( '/tmp/outside %s.html' ),
			'a Windows drive'     => array( 'C:\\outside %s.html' ),
		);
	}

	public function test_a_link_in_the_archive_is_never_followed(): void {
		$path = $this->archive( $this->handbook( false ) );
		$zip  = new ZipArchive();
		$zip->open( $path );
		$zip->addFromString( 'Handbook/Onboarding/chart.png', ABSPATH . 'wp-load.php' );
		$zip->setExternalAttributesName( 'Handbook/Onboarding/chart.png', ZipArchive::OPSYS_UNIX, 0120777 << 16 );
		$zip->close();

		$job = $this->import( $this->upload( $path ) );

		$this->assertSame( array( 'image' => 1 ), $job['skipped']->{ Report::FILE_NOT_COPIED }['kinds'] ?? array(), 'What it points to isn\'t copied.' );
		foreach ( new \RecursiveIteratorIterator( new \RecursiveDirectoryIterator( $this->uploads_dir, \FilesystemIterator::SKIP_DOTS ) ) as $file ) {
			$this->assertFalse( $file->isLink() );
		}
	}

	public function test_uploading_an_export_takes_being_able_to_upload_files(): void {
		$user = get_userdata( $this->create_admin() );
		$user->add_cap( 'upload_files', false );
		wp_set_current_user( $user->ID );

		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/exports' );
		$request->set_param( 'size', 10 );

		$this->assertSame( 403, rest_do_request( $request )->get_status() );
	}

	public function test_the_summary_names_the_one_page_everything_is_in(): void {
		$handbook   = $this->handbook();
		$workspace  = $this->workspace();
		$collection = array_filter( $workspace, static fn( string $path ): bool => str_starts_with( $path, 'Workspace/Projects' ), ARRAY_FILTER_USE_KEY );

		$this->assertSame( self::HANDBOOK, $this->upload( $this->archive( $handbook ) )['summary']['main_page'] );
		$this->assertSame( self::WORKSPACE, $this->upload( $this->archive( $workspace ) )['summary']['main_page'], 'Collections in the page don\'t count.' );
		$this->assertSame( '', $this->upload( $this->archive( $handbook + $workspace ) )['summary']['main_page'] );
		$this->assertSame( '', $this->upload( $this->archive( $collection ) )['summary']['main_page'], 'A collection isn\'t a page.' );
	}

	public function test_a_markdown_export_asks_for_html(): void {
		$response = $this->upload_response( $this->archive( array( 'Handbook a1000000000040008000000000000001.md' => "# Handbook\n" ) ) );

		$this->assertSame( 400, $response->get_status() );
		$this->assertStringContainsString( 'pick HTML', $response->get_data()['message'] );
	}

	public function test_a_file_that_isnt_a_zip_is_turned_down(): void {
		$path             = wp_tempnam( 'not-a-zip' );
		$this->archives[] = $path;
		file_put_contents( $path, 'plain text' ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents

		$response = $this->upload_response( $path );

		$this->assertSame( 400, $response->get_status() );
	}

	public function test_a_chunk_that_skips_ahead_is_turned_down(): void {
		$export = $this->create_export( 4096 );

		$response = $this->send_chunk( $export['id'], str_repeat( 'x', 10 ), 100 );

		$this->assertSame( 409, $response->get_status() );
	}

	public function test_a_chunk_sent_again_replaces_what_came_in(): void {
		$export = $this->create_export( 20 );

		$this->send_chunk( $export['id'], str_repeat( 'a', 10 ), 0 );
		$this->send_chunk( $export['id'], str_repeat( 'b', 10 ), 0 );
		$response = $this->send_chunk( $export['id'], str_repeat( 'c', 10 ), 10 );

		$this->assertSame( 20, $response->get_data()['received'] );
		$this->assertSame( str_repeat( 'b', 10 ) . str_repeat( 'c', 10 ), file_get_contents( $this->uploads_dir . '/cortext-imports/' . $export['id'] . '/export.zip' ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
	}

	public function test_the_last_chunk_sent_again_is_taken_as_it_came(): void {
		$export = $this->create_export( 20 );
		$this->send_chunk( $export['id'], str_repeat( 'a', 10 ), 0 );
		$this->send_chunk( $export['id'], str_repeat( 'b', 10 ), 10 );

		$response = $this->send_chunk( $export['id'], str_repeat( 'b', 10 ), 10 );

		$this->assertSame( 200, $response->get_status() );
	}

	public function test_an_export_bigger_than_the_site_takes_is_turned_down(): void {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/exports' );
		$request->set_param( 'size', Export::max_bytes() + 1 );

		$this->assertSame( 413, rest_do_request( $request )->get_status() );
	}

	public function test_an_export_too_big_once_unpacked_stops(): void {
		$limit    = static fn(): int => 2048;
		add_filter( 'cortext_notion_export_max_bytes', $limit );
		$response = $this->upload_response( $this->archive( array( 'Big a1000000000040008000000000000001.html' => str_repeat( 'a', 8000 ) ) ) );
		remove_filter( 'cortext_notion_export_max_bytes', $limit );

		$this->assertSame( 400, $response->get_status() );
		$this->assertStringContainsString( 'too big', $response->get_data()['message'] );
		$this->assertSame( array(), glob( $this->uploads_dir . '/cortext-imports/*', GLOB_ONLYDIR ), 'A turned-down export leaves nothing behind.' );
	}

	public function test_a_split_export_with_a_part_too_big_stops_before_writing_it(): void {
		$limit = static fn(): int => 2048;
		add_filter( 'cortext_notion_export_max_bytes', $limit );
		// A part stored without compression inflates the small upload.
		$path             = wp_tempnam( 'part' );
		$this->archives[] = $path;
		$zip              = new ZipArchive();
		$zip->open( $path, ZipArchive::CREATE | ZipArchive::OVERWRITE );
		$zip->addFromString( 'Big a1000000000040008000000000000001.html', str_repeat( 'a', 8000 ) );
		$zip->setCompressionName( 'Big a1000000000040008000000000000001.html', ZipArchive::CM_STORE );
		$zip->close();
		$response = $this->upload_response( $this->archive( array( 'Export-Part-1.zip' => (string) file_get_contents( $path ) ) ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
		remove_filter( 'cortext_notion_export_max_bytes', $limit );

		$this->assertSame( 400, $response->get_status() );
		$this->assertStringContainsString( 'too big', $response->get_data()['message'] );
	}

	public function test_an_unpack_already_running_is_waited_for(): void {
		$export = $this->create_export( 10 );
		update_option( 'cortext_notion_export_' . $export['id'] . '_lock', (string) ( time() + 60 ), false );

		$request  = new WP_REST_Request( 'POST', '/cortext/v1/notion/exports/' . $export['id'] . '/unpack' );
		$response = rest_do_request( $request );

		$this->assertSame( 429, $response->get_status() );
	}

	public function test_files_in_an_export_are_copied_whatever_the_upload_limit(): void {
		$limit = static fn(): int => 10;
		add_filter( 'upload_size_limit', $limit );
		$this->import( $this->upload( $this->archive( $this->handbook() ) ) );
		remove_filter( 'upload_size_limit', $limit );

		$this->assertStringContainsString( '<!-- wp:image {"id":', $this->content( self::ONBOARDING ) );
	}

	public function test_nothing_in_an_export_can_run_or_show_on_the_site(): void {
		$files                              = $this->handbook();
		$files['Handbook/shell.php']        = '<?php echo 1;';
		$files['Handbook/.htaccess']        = 'Require all granted';
		$files['Handbook/Onboarding/x.svg'] = '<svg onload="alert(1)"/>';
		$upload                             = $this->upload( $this->archive( $files ) );

		$stored = array_map( 'wp_basename', (array) glob( $this->uploads_dir . '/cortext-imports/' . $upload['id'] . '/files/{,.}*', GLOB_BRACE ) );
		$stored = array_values( array_diff( $stored, array( '.', '..' ) ) );
		$this->assertNotEmpty( $stored );
		foreach ( $stored as $name ) {
			$this->assertMatchesRegularExpression( '/^[0-9a-f]{40}\.txt$/', $name );
		}
	}

	public function test_a_split_export_unpacked_over_several_requests_keeps_every_part(): void {
		add_filter( 'cortext_notion_export_unpack_seconds', '__return_zero' );
		$files = $this->handbook();
		$parts = array();
		foreach ( array_chunk( $files, 2, true ) as $index => $chunk ) {
			$parts[ 'Export-Part-' . ( $index + 1 ) . '.zip' ] = (string) file_get_contents( $this->archive( $chunk ) ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
		}

		$upload = $this->upload( $this->archive( $parts ) );
		remove_filter( 'cortext_notion_export_unpack_seconds', '__return_zero' );
		$this->import( $upload );

		$this->assertSame(
			array(
				'Handbook' => array(
					'Onboarding'  => array(),
					'Engineering' => array( 'Release process' => array() ),
				),
			),
			$this->tree( 0 )
		);
	}

	public function test_someone_else_cant_use_the_export(): void {
		$upload = $this->upload( $this->archive( $this->handbook() ) );
		wp_set_current_user( $this->create_admin() );

		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/import/start' );
		$request->set_param( 'export_id', $upload['id'] );
		$request->set_param( 'page_id', self::HANDBOOK );

		$this->assertSame( 404, rest_do_request( $request )->get_status() );
	}

	public function test_an_export_unused_for_a_day_is_deleted(): void {
		$upload = $this->upload( $this->archive( $this->handbook() ) );
		$folder = $this->uploads_dir . '/cortext-imports/' . $upload['id'];
		$this->assertDirectoryExists( $folder );

		update_option( 'cortext_notion_export_' . $upload['id'], array( 'touched' => time() - 2 * DAY_IN_SECONDS ) + get_option( 'cortext_notion_export_' . $upload['id'] ) );
		Export::expire( $upload['id'] );

		$this->assertDirectoryDoesNotExist( $folder );
		$this->assertFalse( get_option( 'cortext_notion_export_' . $upload['id'] ) );
	}

	public function test_the_summary_counts_databases_and_their_row_pages(): void {
		$upload = $this->upload( $this->archive( $this->workspace() ) );

		$this->assertSame( array( self::WORKSPACE ), array_column( $upload['summary']['pages'], 'id' ), 'Row pages aren\'t listed.' );
		$this->assertSame(
			array(
				array(
					'id'               => 'export-ds-' . self::PROJECTS,
					'title'            => 'Projects',
					'parent_id'        => self::WORKSPACE,
					'relation_targets' => array( 'export-ds-' . self::TASKS ),
				),
				array(
					'id'               => 'export-ds-' . self::TASKS,
					'title'            => 'Tasks',
					'parent_id'        => self::WORKSPACE,
					'relation_targets' => array( 'export-ds-' . self::PROJECTS ),
				),
			),
			$upload['summary']['collections']
		);
		$this->assertSame( 5, $upload['summary']['rows'], 'Every row of each CSV, not just the ones with a page.' );
	}

	public function test_collections_picked_together_import_as_one_job(): void {
		$job = $this->import( $this->upload( $this->archive( $this->workspace() ) ), array( 'export-ds-' . self::PROJECTS, 'export-ds-' . self::TASKS ) );

		$this->assertSame( 'done', $job['status'] );
		$this->assertSame( array( 'Alpha', 'Beta', 'Gamma' ), $this->row_titles( $this->collection( 'Projects' ) ) );
		$this->assertSame( array( $this->row( $this->collection( 'Tasks' ), 'Write docs' ) ), $this->links( $this->row( $this->collection( 'Projects' ), 'Alpha' ), $this->field( $this->collection( 'Projects' ), 'Tasks' ) ) );
		$this->assertSame( array(), $this->documents( self::WORKSPACE ) );
	}

	public function test_databases_become_collections_with_every_row_of_their_csv(): void {
		$job = $this->import( $this->upload( $this->archive( $this->workspace() ) ) );

		$this->assertSame( 'done', $job['status'] );
		$this->assertSame( array( 'Alpha', 'Beta', 'Gamma' ), $this->row_titles( $this->collection( 'Projects' ) ) );
		$this->assertSame( array( 'Write docs', 'Review' ), $this->row_titles( $this->collection( 'Tasks' ) ) );
		$this->assertSame( 'Draft the guide.', wp_strip_all_tags( $this->content( self::WRITE_DOCS ) ) );
	}

	public function test_a_page_inside_a_row_comes_in_under_it(): void {
		$files = $this->workspace();
		$row   = 'Workspace/Tasks/Write docs ' . self::hex( self::WRITE_DOCS ) . '.html';
		// Notion keeps a row's pages in a folder named after the row.
		$files[ $row ] = str_replace(
			'Draft the guide.</p>',
			'Draft the guide.</p>' . self::page_link( self::DOCS_NOTES, 'Write%20docs/Notes', 'Notes' ),
			$files[ $row ]
		);
		$files[ 'Workspace/Tasks/Write docs/Notes ' . self::hex( self::DOCS_NOTES ) . '.html' ] = self::page( self::DOCS_NOTES, 'Notes', '', '<p>Outline first.</p>' );

		$job = $this->import( $this->upload( $this->archive( $files ) ) );

		$this->assertSame( 'done', $job['status'] );
		$notes = $this->document( self::DOCS_NOTES );
		$this->assertSame( $this->document( self::WRITE_DOCS ), (int) get_post_field( 'post_parent', $notes ) );
		$this->assertSame( 'Outline first.', wp_strip_all_tags( $this->content( self::DOCS_NOTES ) ) );
		$this->assertStringContainsString( $this->mention( $notes ), $this->content( self::WRITE_DOCS ) );
		$this->assertSame( 9, $job['total'], 'The page in the row counts too.' );
		$this->assertSame( $job['total'], $job['processed'] );
	}

	public function test_a_database_on_its_own_page_is_mentioned_and_one_in_the_page_shows_there(): void {
		$this->import( $this->upload( $this->archive( $this->workspace() ) ) );

		$content = $this->content( self::WORKSPACE );
		$this->assertStringContainsString( $this->mention( $this->collection( 'Projects' ) ), $content );
		$this->assertStringContainsString( '<!-- wp:cortext/data-view {"collectionId":' . $this->collection( 'Tasks' ) . '} /-->', $content );
	}

	public function test_a_linked_database_shows_the_collection_its_rows_belong_to(): void {
		$files = $this->workspace();

		$files[ 'Board ' . self::hex( self::BOARD ) . '.html' ] = self::page(
			self::BOARD,
			'Board',
			'',
			self::linked_view( self::TASKS_VIEW, 'Tasks', self::WRITE_DOCS, 'Workspace/Tasks/Write%20docs%20' . self::hex( self::WRITE_DOCS ) . '.html' )
			. self::linked_view( self::OTHER_VIEW, 'Elsewhere', self::ELSEWHERE, 'Elsewhere/Thing%20' . self::hex( self::ELSEWHERE ) . '.html' )
		);

		$job = $this->import( $this->upload( $this->archive( $files ) ), array( self::WORKSPACE, self::BOARD ) );

		$tasks = $this->collection( 'Tasks' );
		$this->assertStringContainsString( '<!-- wp:cortext/data-view {"collectionId":' . $tasks . '} /-->', $this->content( self::BOARD ) );
		$this->assertCount( 1, array_filter( \WorDBless\Posts::init()->posts, static fn( $post ): bool => 'Tasks' === $post->post_title && Document::is_collection( (int) $post->ID ) ), 'The linked view brings in no collection of its own.' );
		$this->assertSame( array( 'child_database' => 1 ), $job['skipped']->{ Report::UNSUPPORTED_BLOCK }['kinds'] ?? array(), 'A view of rows the export doesn\'t hold is counted, as before.' );
	}

	/**
	 * An export counts what an import brings in before it starts, and the
	 * import ends on that count.
	 *
	 * @dataProvider data_picks
	 *
	 * @param string[] $picked   What's picked, the last of it a job of its own.
	 * @param int      $expected Documents the last job brings in.
	 */
	public function test_an_export_import_knows_its_total_and_ends_on_it( array $picked, int $expected ): void {
		$files = $this->workspace();

		$files[ 'Board ' . self::hex( self::BOARD ) . '.html' ] = self::page(
			self::BOARD,
			'Board',
			'',
			self::linked_view( self::TASKS_VIEW, 'Tasks', self::WRITE_DOCS, 'Workspace/Tasks/Write%20docs%20' . self::hex( self::WRITE_DOCS ) . '.html' )
		);

		$job = $this->import( $this->upload( $this->archive( $files ) ), $picked );

		$this->assertSame( 'done', $job['status'] );
		$this->assertSame( $expected, $job['total'] );
		$this->assertSame( $job['total'], $job['processed'] );
	}

	public function test_a_page_trees_total_counts_every_page_in_it(): void {
		$job = $this->import( $this->upload( $this->archive( $this->handbook() ) ), array( self::HANDBOOK ) );

		$this->assertSame( 4, $job['total'] );
		$this->assertSame( 4, $job['processed'] );
	}

	public function test_an_import_that_leaves_a_document_alone_ends_below_its_total(): void {
		$files = $this->workspace();
		$this->import( $this->upload( $this->archive( $files ) ), array( self::WORKSPACE ) );
		wp_trash_post( $this->document( self::REVIEW ) );

		$job = $this->import( $this->upload( $this->archive( $files ) ), array( self::WORKSPACE ) );

		$this->assertSame( 'done', $job['status'] );
		$this->assertSame( 8, $job['total'] );
		$this->assertSame( 7, $job['processed'], 'The row in Trash stays there.' );
	}

	public static function data_picks(): array {
		return array(
			'a page with its collections and their rows' => array( array( self::WORKSPACE ), 8 ),
			'collections picked together'                => array( array( 'export-ds-' . self::PROJECTS, 'export-ds-' . self::TASKS ), 7 ),
			'a page with only a linked view'             => array( array( self::WORKSPACE, self::BOARD ), 1 ),
		);
	}

	public function test_rows_keep_their_notion_ids_or_the_one_a_link_gives_them(): void {
		$this->import( $this->upload( $this->archive( $this->workspace() ) ) );

		$this->assertCount( 1, $this->documents( self::ALPHA ) );
		$this->assertCount( 1, $this->documents( self::BETA ), 'Beta has no page, but a task links to it.' );
		$this->assertCount( 1, $this->documents( self::REVIEW ), 'Neither has Review.' );
		$gamma = $this->row( $this->collection( 'Projects' ), 'Gamma' );
		$this->assertStringStartsWith( Importer::MADE_UP_ID_PREFIX, (string) get_post_meta( $gamma, Importer::META_ROW_PAGE_ID, true ) );
	}

	public function test_property_types_come_from_the_row_pages_the_table_and_the_values(): void {
		$this->import( $this->upload( $this->archive( $this->workspace() ) ) );

		$this->assertSame(
			array(
				'Status' => 'select',
				'Budget' => 'number',
				'Tasks'  => 'relation',
				'Owner'  => 'text',
			),
			$this->field_types( $this->collection( 'Projects' ) )
		);
		$this->assertSame(
			array(
				'Project'  => 'relation',
				'Done'     => 'checkbox',
				'Estimate' => 'number',
				'Due'      => 'date',
			),
			$this->field_types( $this->collection( 'Tasks' ) )
		);
		$budget = $this->field( $this->collection( 'Projects' ), 'Budget' );
		$this->assertStringContainsString( 'dollar', (string) get_post_meta( $budget, 'number_format', true ) );
		$status = $this->field( $this->collection( 'Projects' ), 'Status' );
		$this->assertStringContainsString( 'blue', (string) get_post_meta( $status, 'options', true ) );
	}

	public function test_row_values_come_from_the_csv(): void {
		$this->import( $this->upload( $this->archive( $this->workspace() ) ) );

		$projects = $this->collection( 'Projects' );
		$alpha    = $this->row( $projects, 'Alpha' );
		$this->assertSame( 'Doing', get_post_meta( $alpha, 'field-' . $this->field( $projects, 'Status' ), true ) );
		$this->assertEquals( 1000, get_post_meta( $alpha, 'field-' . $this->field( $projects, 'Budget' ), true ) );

		$tasks  = $this->collection( 'Tasks' );
		$review = $this->row( $tasks, 'Review' );
		$this->assertSame( '2026-11-01', get_post_meta( $review, 'field-' . $this->field( $tasks, 'Due' ), true ) );
		$this->assertEquals( 1, get_post_meta( $review, 'field-' . $this->field( $tasks, 'Estimate' ), true ) );
	}

	public function test_a_rows_created_date_comes_from_its_created_property(): void {
		$this->install_database_slashing();
		$notes = 'a4000000-0000-4000-8000-000000000002';
		$files = array(
			'Workspace ' . self::hex( self::WORKSPACE ) . '.html' => self::page(
				self::WORKSPACE,
				'Workspace',
				'',
				'<div id="' . $notes . '" class="collection-content" dir="ltr"><h4 class="collection-title">Notes</h4><div class="collection-content-wrapper"><table class="collection-content"><thead><tr>'
				. self::header_cell( 'font', 'Name' ) . self::header_cell( 'clock', 'Created' )
				. '</tr></thead><tbody></tbody></table></div></div>'
			),
			'Workspace/Notes ' . self::hex( $notes ) . '.csv'      => "Name,Created\nKickoff,\"November 20, 2026 12:40 PM\"\n",
		);
		$this->import( $this->upload( $this->archive( $files ) ) );

		$row = $this->row( $this->collection( 'Notes' ), 'Kickoff' );
		$this->assertSame( '2026-11-20 12:40:00', get_post_field( 'post_date_gmt', $row ) );
		// With no edited property, the row counts as edited on every import,
		// so its content follows the export.
		$this->assertSame( '', get_post_meta( $row, Importer::META_ROW_EDITED_TIME, true ) );
	}

	public function test_a_rows_created_date_is_the_earliest_of_its_clock_columns(): void {
		$this->install_database_slashing();
		$notes = 'a4000000-0000-4000-8000-000000000003';
		$files = array(
			'Workspace ' . self::hex( self::WORKSPACE ) . '.html' => self::page(
				self::WORKSPACE,
				'Workspace',
				'',
				'<div id="' . $notes . '" class="collection-content" dir="ltr"><h4 class="collection-title">Notes</h4><div class="collection-content-wrapper"><table class="collection-content"><thead><tr>'
				. self::header_cell( 'font', 'Name' ) . self::header_cell( 'clock', 'Created' ) . self::header_cell( 'clock', 'Edited' )
				. '</tr></thead><tbody></tbody></table></div></div>'
			),
			'Workspace/Notes ' . self::hex( $notes ) . '.csv'      => "Name,Created,Edited\nKickoff,\"November 20, 2026 12:40 PM\",\"December 3, 2026 1:17 PM\"\n",
		);
		$this->import( $this->upload( $this->archive( $files ) ) );

		$row = $this->row( $this->collection( 'Notes' ), 'Kickoff' );
		$this->assertSame( '2026-11-20 12:40:00', get_post_field( 'post_date_gmt', $row ) );
		$this->assertSame( '2026-12-03T13:17:00', get_post_meta( $row, Importer::META_ROW_EDITED_TIME, true ) );
	}

	public function test_formulas_come_in_as_their_values_and_the_report_says_so(): void {
		$job = $this->import( $this->upload( $this->archive( $this->workspace() ) ) );

		$this->assertSame(
			array(
				array(
					'cause' => 'values_only',
					'label' => 'Estimate',
				),
			),
			ReportStore::all()[0]['skipped'][ Report::VALUES_ONLY ]['documents'][ $this->collection( 'Tasks' ) ]['causes']
		);
		$this->assertArrayNotHasKey( Report::UNSUPPORTED_PROPERTY, (array) $job['skipped'] );
	}

	public function test_a_preview_of_collections_from_an_export_foresees_their_report(): void {
		$upload = $this->upload( $this->archive( $this->workspace() ) );
		$picked = array( 'export-ds-' . self::PROJECTS, 'export-ds-' . self::TASKS );

		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/import/preview' );
		$request->set_param( 'export_id', $upload['id'] );
		$request->set_param( 'data_source_ids', $picked );
		$response = rest_do_request( $request );
		$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
		$preview = $response->get_data();

		$this->assertSame( array( 'Projects', 'Tasks' ), array_column( $preview['collections'], 'title' ) );
		$this->assertSame( array( Report::VALUES_ONLY ), array_column( $preview['skipped'], 'reason' ), 'The relations pair up, and the formula comes in as values.' );
		$this->assertSame( 'export-ds-' . self::TASKS, $preview['skipped'][0]['documents'][0]['id'] );
		$this->assertSame( 'Tasks', $preview['skipped'][0]['documents'][0]['title'] );

		$this->import( $upload, $picked );
		$this->assertSame(
			ReportStore::all()[0]['skipped'][ Report::VALUES_ONLY ]['documents'][ $this->collection( 'Tasks' ) ]['causes'],
			array_map( static fn( array $cause ): array => array_filter( $cause, 'strlen' ), $preview['skipped'][0]['documents'][0]['causes'] )
		);
	}

	public function test_relations_pair_up_and_link_the_rows(): void {
		$this->import( $this->upload( $this->archive( $this->workspace() ) ) );

		$projects = $this->collection( 'Projects' );
		$tasks    = $this->collection( 'Tasks' );
		$this->assertSame( $tasks, (int) get_post_meta( $this->field( $projects, 'Tasks' ), 'related_collection_id', true ) );
		$this->assertSame( $this->field( $tasks, 'Project' ), (int) get_post_meta( $this->field( $projects, 'Tasks' ), 'relation_reverse_field_id', true ), 'The two relations are one pair.' );
		$this->assertSame( array( $this->row( $tasks, 'Write docs' ) ), $this->links( $this->row( $projects, 'Alpha' ), $this->field( $projects, 'Tasks' ) ) );
		$this->assertSame( array( $this->row( $tasks, 'Review' ) ), $this->links( $this->row( $projects, 'Beta' ), $this->field( $projects, 'Tasks' ) ) );
	}

	public function test_importing_again_finds_every_row_including_the_ones_named_by_title(): void {
		$this->import( $this->upload( $this->archive( $this->workspace() ) ) );
		$job = $this->import( $this->upload( $this->archive( $this->workspace() ) ) );

		$this->assertSame( 0, $job['created'] );
		$this->assertSame( array( 'Alpha', 'Beta', 'Gamma' ), $this->row_titles( $this->collection( 'Projects' ) ) );
		$this->assertSame( array( 'Write docs', 'Review' ), $this->row_titles( $this->collection( 'Tasks' ) ) );
	}

	public function test_a_row_takes_the_page_with_its_own_title_before_one_that_starts_it(): void {
		$plan     = 'a3000000-0000-4000-8000-000000000001';
		$planning = 'a3000000-0000-4000-8000-000000000002';
		$files    = $this->workspace();
		$csv      = 'Workspace/Projects ' . self::hex( self::PROJECTS ) . '.csv';

		$files[ $csv ] .= "Planning,,,,\nPlan,,,,\n";
		$files[ 'Workspace/Projects/Plan ' . self::hex( $plan ) . '.html' ]         = self::row_page( $plan, 'Plan', '', '' );
		$files[ 'Workspace/Projects/Planning ' . self::hex( $planning ) . '.html' ] = self::row_page( $planning, 'Planning', '', '' );
		$this->import( $this->upload( $this->archive( $files ) ) );

		$this->assertSame( 'Plan', get_post_field( 'post_title', $this->document( $plan ) ) );
		$this->assertSame( 'Planning', get_post_field( 'post_title', $this->document( $planning ) ) );
	}

	public function test_a_row_without_a_title_takes_its_untitled_page(): void {
		$untitled = 'a3000000-0000-4000-8000-000000000003';
		$files    = $this->workspace();
		$csv      = 'Workspace/Projects ' . self::hex( self::PROJECTS ) . '.csv';

		$files[ $csv ] .= ",,,,\n";
		$files[ 'Workspace/Projects/Untitled ' . self::hex( $untitled ) . '.html' ] = self::row_page( $untitled, '', '', '<p id="b5000000-0000-4000-8000-000000000001" class="" dir="auto">No title here.</p>' );
		$this->import( $this->upload( $this->archive( $files ) ) );

		$this->assertSame( 'No title here.', wp_strip_all_tags( $this->content( $untitled ) ) );
	}

	public function test_rows_without_a_title_take_the_page_that_shows_their_values(): void {
		$amy   = 'a3000000-0000-4000-8000-000000000005';
		$zed   = 'a3000000-0000-4000-8000-000000000006';
		$files = $this->workspace();
		$csv   = 'Workspace/Projects ' . self::hex( self::PROJECTS ) . '.csv';
		$owner = static fn( string $name ): string => '<tr class="property-row property-row-text"><th>Owner</th><td>' . $name . '</td></tr>';

		// The CSV lists Zed's row first; the file names sort Amy's first.
		$files[ $csv ] .= ",,,,Zed\n,,,,Amy\n";
		$files[ 'Workspace/Projects/Untitled ' . self::hex( $amy ) . '.html' ] = self::row_page( $amy, '', $owner( 'Amy' ), '<p id="b6000000-0000-4000-8000-000000000001" class="" dir="auto">Amy notes.</p>' );
		$files[ 'Workspace/Projects/Untitled ' . self::hex( $zed ) . '.html' ] = self::row_page( $zed, '', $owner( 'Zed' ), '<p id="b6000000-0000-4000-8000-000000000002" class="" dir="auto">Zed notes.</p>' );
		$this->import( $this->upload( $this->archive( $files ) ) );

		$field = 'field-' . $this->field( $this->collection( 'Projects' ), 'Owner' );
		$this->assertSame( 'Zed', get_post_meta( $this->document( $zed ), $field, true ) );
		$this->assertSame( 'Zed notes.', wp_strip_all_tags( $this->content( $zed ) ) );
		$this->assertSame( 'Amy', get_post_meta( $this->document( $amy ), $field, true ) );
	}

	public function test_people_in_an_export_come_in_as_guests_by_name(): void {
		$files = $this->workspace();
		$csv   = 'Workspace/Projects ' . self::hex( self::PROJECTS ) . '.csv';
		$page  = 'Workspace/Projects/Alpha ' . self::hex( self::ALPHA ) . '.html';
		// An export has names only, never emails.
		$files[ $csv ]  = str_replace( ".html),Ada\n", '.html),"Ada, Zed"' . "\n", $files[ $csv ] );
		$files[ $page ] = str_replace( '</tbody></table></header>', '<tr class="property-row property-row-person"><th>Owner</th><td>Ada, Zed</td></tr></tbody></table></header>', $files[ $page ] );

		$job = $this->import( $this->upload( $this->archive( $files ) ) );

		$owner = $this->field( $this->collection( 'Projects' ), 'Owner' );
		$alpha = $this->document( self::ALPHA );
		$this->assertSame( 'person', get_post_meta( $owner, 'type', true ) );
		$this->assertSame( array(), get_post_meta( $alpha, "field-{$owner}", false ) );
		$this->assertSame( array( 'Ada', 'Zed' ), array_column( PersonGuests::read( $alpha, $owner ), 'name' ) );
		$this->assertSame(
			array( 'people_by_name' ),
			array_values( array_filter( array_column( (array) $job['notes'], 'reason' ), static fn( string $reason ): bool => 'people_by_name' === $reason ) )
		);
	}

	public function test_a_row_that_gets_a_page_keeps_the_row_its_made_up_id_named(): void {
		$this->import( $this->upload( $this->archive( $this->workspace() ) ) );
		$gamma = $this->row( $this->collection( 'Projects' ), 'Gamma' );

		$id    = 'a3000000-0000-4000-8000-000000000004';
		$files = $this->workspace();
		$files[ 'Workspace/Projects/Gamma ' . self::hex( $id ) . '.html' ] = self::row_page( $id, 'Gamma', '', '' );
		$this->import( $this->upload( $this->archive( $files ) ) );

		$this->assertSame( array( 'Alpha', 'Beta', 'Gamma' ), $this->row_titles( $this->collection( 'Projects' ) ) );
		$this->assertSame( $gamma, $this->document( $id ) );
	}

	public function test_a_row_with_a_made_up_id_taken_out_in_cortext_joins_back_when_it_gets_a_page(): void {
		$this->import( $this->upload( $this->archive( $this->workspace() ) ) );
		$projects = $this->collection( 'Projects' );
		$gamma    = $this->row( $projects, 'Gamma' );
		( new Documents() )->change_memberships( $gamma, array( $this->collection( 'Tasks' ) ) );

		$id    = 'a3000000-0000-4000-8000-000000000004';
		$files = $this->workspace();
		$files[ 'Workspace/Projects/Gamma ' . self::hex( $id ) . '.html' ] = self::row_page( $id, 'Gamma', '', '' );
		$this->import( $this->upload( $this->archive( $files ) ) );

		$this->assertSame( $gamma, $this->document( $id ), 'No second Gamma comes in.' );
		$this->assertContains( $projects, ( new Documents() )->membership_ids( $gamma ), 'It joins Projects back, as a row that left does.' );
	}

	public function test_a_file_changed_in_notion_is_copied_again(): void {
		$this->import( $this->upload( $this->archive( $this->handbook() ) ) );
		$first = $this->content( self::ONBOARDING );

		$files                                   = $this->handbook();
		$files['Handbook/Onboarding/chart.png'] .= "\0";
		$this->import( $this->upload( $this->archive( $files ) ) );

		$this->assertNotSame( $first, $this->content( self::ONBOARDING ) );
	}

	public function test_a_row_gone_from_the_export_goes_to_trash_unless_its_id_was_made_up(): void {
		$this->import( $this->upload( $this->archive( $this->workspace() ) ) );
		$this->import( $this->upload( $this->archive( $this->workspace( false ) ) ) );

		$this->assertSame( array( 'Alpha', 'Gamma' ), $this->row_titles( $this->collection( 'Projects' ) ) );
		// Review has no link left to name it, so it's a new row with a
		// made-up id now, and the row with its Notion id goes.
		$this->assertSame( array( 'Write docs', 'Review' ), $this->row_titles( $this->collection( 'Tasks' ) ) );
		$this->assertStringStartsWith( Importer::MADE_UP_ID_PREFIX, (string) get_post_meta( $this->row( $this->collection( 'Tasks' ), 'Review' ), Importer::META_ROW_PAGE_ID, true ) );
	}

	/**
	 * A small exported page tree: a page with two child pages, one of them
	 * with its own child page, written the way Notion's HTML export writes
	 * them.
	 *
	 * @param bool $with_chart Whether the export holds the image a page
	 *                         shows.
	 * @return array<string,string> File contents by path.
	 */
	private function handbook( bool $with_chart = true ): array {
		$files = array(
			'Handbook ' . self::hex( self::HANDBOOK ) . '.html'                                  => self::page(
				self::HANDBOOK,
				'Handbook',
				'📘',
				'<h1 id="b1000000-0000-4000-8000-000000000001" class="" dir="auto">Welcome</h1>'
				. '<p id="b1000000-0000-4000-8000-000000000002" class="" dir="auto">Read <strong>this</strong> first.</p>'
				. '<ul id="b1000000-0000-4000-8000-000000000003" class="to-do-list" dir="auto"><li><input type="checkbox" class="checkbox checkbox-on" disabled="" checked=""/> <span class="to-do-children-checked">Done</span><div class="indented"></div></li></ul>'
				. '<aside class="block-color-yellow_background callout" data-notion-callout="" data-notion-callout-background="yellow_background" id="b1000000-0000-4000-8000-000000000004" dir="ltr"><div style="width:100%"><p id="b1000000-0000-4000-8000-000000000005" class="" dir="auto">A tip.</p></div></aside>'
				. '<details id="b1000000-0000-4000-8000-000000000006" open="" class="toggle" dir="auto"><summary>More</summary><div class="indented"><p id="b1000000-0000-4000-8000-000000000007" class="" dir="auto">Hidden</p></div></details>'
				. self::page_link( self::ONBOARDING, 'Handbook/Onboarding', 'Onboarding' )
				. self::page_link( self::ENGINEERING, 'Handbook/Engineering', 'Engineering' )
				. '<p id="b1000000-0000-4000-8000-000000000008" class="" dir="auto">See ' . self::mention_link( self::ELSEWHERE, 'Somewhere%20else', 'Somewhere else' ) . '.</p>'
			),
			'Handbook/Onboarding ' . self::hex( self::ONBOARDING ) . '.html'                   => self::page(
				self::ONBOARDING,
				'Onboarding',
				'',
				'<figure id="b2000000-0000-4000-8000-000000000001" class="image" data-notion-image="Onboarding/chart.png" dir="ltr"><a href="Onboarding/chart.png"><img src="Onboarding/chart.png"/></a><figcaption>A chart</figcaption></figure>'
			),
			'Handbook/Engineering ' . self::hex( self::ENGINEERING ) . '.html'                 => self::page(
				self::ENGINEERING,
				'Engineering',
				'',
				self::page_link( self::RELEASE, 'Engineering/Release%20process', 'Release process' )
			),
			'Handbook/Engineering/Release process ' . self::hex( self::RELEASE ) . '.html' => self::page(
				self::RELEASE,
				'Release process',
				'',
				'<p id="b3000000-0000-4000-8000-000000000001" class="" dir="auto">Ship with ' . self::mention_link( self::ENGINEERING, '../Engineering', 'Engineering' ) . '</p>'
			),
		);
		if ( $with_chart ) {
			// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode
			$files['Handbook/Onboarding/chart.png'] = (string) base64_decode( 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' );
		}
		return $files;
	}

	/**
	 * A page with two databases, the way Notion's HTML export writes them:
	 * Projects opens as its own page, Tasks sits in the page. Alpha and
	 * Write docs have pages of their own; Beta and Review only show up in
	 * the links between them, and Gamma nowhere but its CSV line.
	 *
	 * @param bool $with_beta Whether Beta and Gamma are still in Projects.
	 * @return array<string,string> File contents by path.
	 */
	private function workspace( bool $with_beta = true ): array {
		$hex = static fn( string $id ): string => self::hex( $id );

		$projects_csv = "\xEF\xBB\xBFName,Status,Budget,Tasks,Owner\n"
			. 'Alpha,Doing,"$1,000.00",Write docs (Tasks/Write%20docs%20' . $hex( self::WRITE_DOCS ) . ".html),Ada\n";
		$tasks_csv    = "\xEF\xBB\xBFName,Project,Done,Estimate,Due\n"
			. 'Write docs,Alpha (Projects/Alpha%20' . $hex( self::ALPHA ) . ".html),Yes,2,\n";
		if ( $with_beta ) {
			$projects_csv .= 'Beta,Done,$50.00,Review (Tasks/Review%20' . $hex( self::REVIEW ) . ".html),\n";
			$tasks_csv    .= 'Review,Beta (Projects/Beta%20' . $hex( self::BETA ) . '.html),No,1,"November 1, 2026"' . "\n";
		} else {
			$tasks_csv .= 'Review,,No,1,"November 1, 2026"' . "\n";
		}
		$projects_csv .= "Gamma,,,,\n";

		return array(
			'Workspace ' . $hex( self::WORKSPACE ) . '.html'                          => self::page(
				self::WORKSPACE,
				'Workspace',
				'',
				self::page_link( self::PROJECTS, 'Workspace/Projects', 'Projects' )
				. '<div id="' . self::TASKS . '" class="collection-content" dir="ltr"><h4 class="collection-title">Tasks</h4><div class="collection-content-wrapper"><table class="collection-content"><thead><tr>'
				. self::header_cell( 'font', 'Name' ) . self::header_cell( 'arrow-northeast', 'Project' ) . self::header_cell( 'checkmark-square', 'Done' )
				. '</tr></thead><tbody><tr id="' . self::WRITE_DOCS . '"><td class="cell-title"><a href="Workspace/Tasks/Write%20docs%20' . $hex( self::WRITE_DOCS ) . '.html">Write docs</a></td><td class="cell-pr1"></td><td class="cell-dn1"><input type="checkbox" class="checkbox checkbox-on" disabled="" checked=""/></td></tr></tbody></table></div></div>'
			),
			'Workspace/Projects ' . $hex( self::PROJECTS ) . '.html'                  => '<html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"/></head><body><article id="' . self::PROJECTS . '" class="page sans"><header><h1 class="page-title">Projects</h1></header><div class="page-body"><table class="collection-content"><thead><tr>'
				. self::header_cell( 'font', 'Name' ) . self::header_cell( 'burst', 'Status' ) . self::header_cell( 'hashtag', 'Budget' )
				. '</tr></thead><tbody><tr id="' . self::ALPHA . '"><td class="cell-title"><a href="Projects/Alpha%20' . $hex( self::ALPHA ) . '.html">Alpha</a></td><td class="cell-st1"><span class="status-value select-value-color-blue"><div class="status-dot status-dot-color-blue"></div>Doing</span></td><td class="cell-bu1">$1,000.00</td></tr></tbody></table></div></article></body></html>',
			'Workspace/Projects ' . $hex( self::PROJECTS ) . '.csv'                   => $projects_csv,
			'Workspace/Projects/Alpha ' . $hex( self::ALPHA ) . '.html'               => self::row_page(
				self::ALPHA,
				'Alpha',
				'<tr class="property-row property-row-status"><th>Status</th><td><span class="status-value select-value-color-blue"><div class="status-dot status-dot-color-blue"></div>Doing</span></td></tr>'
				. '<tr class="property-row property-row-number"><th>Budget</th><td>$1,000.00</td></tr>'
				. '<tr class="property-row property-row-relation"><th>Tasks</th><td><a href="../Tasks/Write%20docs%20' . $hex( self::WRITE_DOCS ) . '.html" data-notion-page-id="' . self::WRITE_DOCS . '">Write docs</a></td></tr>',
				''
			),
			'Workspace/Tasks ' . $hex( self::TASKS ) . '.csv'                         => $tasks_csv,
			'Workspace/Tasks/Write docs ' . $hex( self::WRITE_DOCS ) . '.html' => self::row_page(
				self::WRITE_DOCS,
				'Write docs',
				'<tr class="property-row property-row-relation"><th>Project</th><td><a href="../Projects/Alpha%20' . $hex( self::ALPHA ) . '.html" data-notion-page-id="' . self::ALPHA . '">Alpha</a></td></tr>'
				. '<tr class="property-row property-row-checkbox"><th>Done</th><td><input type="checkbox" class="checkbox checkbox-on" disabled="" checked=""/></td></tr>'
				. '<tr class="property-row property-row-formula"><th>Estimate</th><td>2</td></tr>',
				'<p id="b4000000-0000-4000-8000-000000000001" class="" dir="auto">Draft the guide.</p>'
			),
		);
	}

	private static function row_page( string $id, string $title, string $properties, string $body ): string {
		return '<html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"/></head><body><article id="' . $id . '" class="page sans"><header><h1 class="page-title">' . $title . '</h1><table class="properties"><tbody>' . $properties . '</tbody></table></header>'
			. '<div class="page-body">' . $body . '</div></article></body></html>';
	}

	/**
	 * A database linked on a page, as Notion exports it: the rows it shows,
	 * here one, linked by title, with no word of the database itself.
	 *
	 * @param string $id     Block id.
	 * @param string $title  Database title.
	 * @param string $row_id The row shown.
	 * @param string $href   Where the row's page is.
	 */
	private static function linked_view( string $id, string $title, string $row_id, string $href ): string {
		return '<div id="' . $id . '" class="collection-content" dir="ltr"><h4 class="collection-title">' . $title . '</h4><div class="collection-content-wrapper"><table class="collection-content"><thead><tr>'
			. self::header_cell( 'font', 'Name' )
			. '</tr></thead><tbody><tr id="' . $row_id . '"><td class="cell-title"><a href="' . $href . '" data-notion-page-id="' . $row_id . '">Row</a></td></tr></tbody></table></div></div>';
	}

	private static function header_cell( string $icon, string $name ): string {
		return '<th><span class="icon property-icon"><img src="https://app.notion.com/icons/' . $icon . '_gray.svg"/></span>' . $name . '</th>';
	}

	private static function page( string $id, string $title, string $emoji, string $body ): string {
		$icon = '' === $emoji ? '' : '<div class="page-header-icon undefined"><span class="icon" data-emoji="' . $emoji . '"></span></div>';
		return '<html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"/><title>' . $title . '</title><style>body { white-space: pre-wrap; }</style></head>'
			. '<body><article id="' . $id . '" class="page sans"><header>' . $icon . '<h1 class="page-title" dir="auto">' . $title . '</h1><p class="page-description" dir="auto"></p></header>'
			. '<div class="page-body">' . $body . '</div></article><span class="sans" style="font-size:14px;padding-top:2em"></span></body></html>';
	}

	private static function page_link( string $id, string $path, string $title ): string {
		return '<figure id="' . $id . '" class="link-to-page"><a href="' . $path . '%20' . self::hex( $id ) . '.html" data-notion-page-id="' . $id . '">' . $title . '</a></figure>';
	}

	private static function mention_link( string $id, string $path, string $title ): string {
		return '<a href="' . $path . '%20' . self::hex( $id ) . '.html" data-notion-page-id="' . $id . '">' . $title . '</a>';
	}

	private static function hex( string $id ): string {
		return str_replace( '-', '', $id );
	}

	/**
	 * Writes a ZIP file holding the given files.
	 *
	 * @param array<string,string> $files File contents by path.
	 * @return string Path of the ZIP file.
	 */
	private function archive( array $files ): string {
		$path             = wp_tempnam( 'notion-export' );
		$this->archives[] = $path;
		$zip              = new ZipArchive();
		$zip->open( $path, ZipArchive::CREATE | ZipArchive::OVERWRITE );
		foreach ( $files as $name => $contents ) {
			$zip->addFromString( $name, $contents );
		}
		$zip->close();
		return $path;
	}

	/**
	 * Uploads a file in chunks and unpacks it.
	 *
	 * @param string $path File to upload.
	 * @return array The last `unpack` answer, with the export's `id`.
	 */
	private function upload( string $path ): array {
		$response = $this->upload_response( $path );
		$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
		return $response->get_data();
	}

	private function upload_response( string $path ): \WP_REST_Response {
		$bytes  = (string) file_get_contents( $path ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
		$export = $this->create_export( strlen( $bytes ) );
		foreach ( str_split( $bytes, self::CHUNK ) as $index => $chunk ) {
			$this->assertSame( 200, $this->send_chunk( $export['id'], $chunk, $index * self::CHUNK )->get_status() );
		}

		for ( $i = 0; $i < 100; $i++ ) {
			$request  = new WP_REST_Request( 'POST', '/cortext/v1/notion/exports/' . $export['id'] . '/unpack' );
			$response = rest_do_request( $request );
			if ( 200 !== $response->get_status() || 'ready' === $response->get_data()['status'] ) {
				break;
			}
		}
		if ( 200 === $response->get_status() ) {
			$response->set_data( $response->get_data() + array( 'id' => $export['id'] ) );
		}
		return $response;
	}

	private function create_export( int $size ): array {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/exports' );
		$request->set_param( 'size', $size );
		$response = rest_do_request( $request );
		$this->assertSame( 201, $response->get_status() );
		return $response->get_data();
	}

	private function send_chunk( string $export_id, string $bytes, int $offset ): \WP_REST_Response {
		$path             = wp_tempnam( 'chunk' );
		$this->archives[] = $path;
		file_put_contents( $path, $bytes ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents

		$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/exports/' . $export_id . '/chunks' );
		$request->set_param( 'offset', $offset );
		$request->set_file_params(
			array(
				'chunk' => array(
					'name'     => 'blob',
					'tmp_name' => $path,
					'size'     => strlen( $bytes ),
					'error'    => UPLOAD_ERR_OK,
				),
			)
		);
		return rest_do_request( $request );
	}

	/**
	 * Imports what's picked in an uploaded export, the way the screen does:
	 * each page in a job of its own, the collections together in one.
	 *
	 * @param array         $upload The upload's last `unpack` answer.
	 * @param string[]|null $picked Ids picked; everything at the top when
	 *                              null.
	 * @return array The last job's final state.
	 */
	private function import( array $upload, ?array $picked = null ): array {
		$items = array_merge( $upload['summary']['pages'], $upload['summary']['collections'] );
		$ids   = $picked ?? array_column( array_filter( $items, static fn( array $item ): bool => '' === $item['parent_id'] ), 'id' );

		$starts      = array();
		$collections = array();
		foreach ( $ids as $id ) {
			if ( str_starts_with( $id, 'export-ds-' ) ) {
				$collections[] = $id;
			} else {
				$starts[] = array( 'page_id' => $id );
			}
		}
		if ( array() !== $collections ) {
			$starts[] = array( 'data_source_ids' => $collections );
		}

		$job = array();
		foreach ( $starts as $params ) {
			$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/import/start' );
			$request->set_param( 'export_id', $upload['id'] );
			foreach ( $params as $name => $value ) {
				$request->set_param( $name, $value );
			}
			$response = rest_do_request( $request );
			$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
			$job = $response->get_data();

			for ( $i = 0; $i < 100 && $job['has_more']; $i++ ) {
				$request = new WP_REST_Request( 'POST', "/cortext/v1/notion/import/{$job['job_id']}/tick" );
				$request->set_param( 'job_id', $job['job_id'] );
				$response = rest_do_request( $request );
				$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
				$job = $response->get_data();
			}
			$this->assertFalse( $job['has_more'] );
		}
		return $job;
	}

	/**
	 * Documents imported from a Notion page, oldest first.
	 *
	 * @param string $id Notion page id.
	 * @return int[]
	 */
	private function documents( string $id ): array {
		$ids = array();
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			if (
				Document::POST_TYPE === $post->post_type
				&& 'trash' !== $post->post_status
				&& get_post_meta( (int) $post->ID, Importer::META_ROW_PAGE_ID, true ) === $id
			) {
				$ids[] = (int) $post->ID;
			}
		}
		sort( $ids );
		return $ids;
	}

	private function document( string $id ): int {
		$ids = $this->documents( $id );
		$this->assertCount( 1, $ids, "Expected one document from page {$id}." );
		return $ids[0];
	}

	/**
	 * Titles of the documents in the page tree under `$parent_id`, nested.
	 *
	 * @param int $parent_id Parent document.
	 */
	private function tree( int $parent_id ): array {
		$children = array();
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			if (
				Document::POST_TYPE === $post->post_type
				&& $parent_id === (int) $post->post_parent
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

	private function content( string $id ): string {
		// WorDBless stores post data still slashed.
		return wp_unslash( (string) get_post_field( 'post_content', $this->document( $id ) ) );
	}

	private function mention( int $document_id ): string {
		return sprintf(
			'<a class="cortext-mention" data-crtxt-mention="%d" href="%s">%s</a>',
			$document_id,
			esc_url( (string) get_permalink( $document_id ) ),
			esc_html( (string) get_post_field( 'post_title', $document_id ) )
		);
	}

	private function remove_tree( string $folder ): void {
		if ( ! is_dir( $folder ) ) {
			return;
		}
		$iterator = new \RecursiveIteratorIterator(
			new \RecursiveDirectoryIterator( $folder, \FilesystemIterator::SKIP_DOTS ),
			\RecursiveIteratorIterator::CHILD_FIRST
		);
		foreach ( $iterator as $file ) {
			if ( $file->isDir() ) {
				rmdir( $file->getPathname() ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir
			} else {
				unlink( $file->getPathname() ); // phpcs:ignore WordPress.WP.AlternativeFunctions.unlink_unlink
			}
		}
		rmdir( $folder ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir
	}

	/**
	 * The newest collection with a title.
	 *
	 * @param string $title Collection title.
	 */
	private function collection( string $title ): int {
		$found = 0;
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			if ( Document::POST_TYPE === $post->post_type && $title === $post->post_title && Document::is_collection( (int) $post->ID ) && 'trash' !== $post->post_status ) {
				$found = max( $found, (int) $post->ID );
			}
		}
		$this->assertGreaterThan( 0, $found, "No collection {$title}." );
		return $found;
	}

	/**
	 * Titles of a collection's rows not in Trash, oldest first.
	 *
	 * @param int $collection_id Collection.
	 * @return string[]
	 */
	private function row_titles( int $collection_id ): array {
		$titles = array();
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			if (
				Document::POST_TYPE === $post->post_type
				&& 'trash' !== $post->post_status
				&& $this->in_collection( (int) $post->ID, $collection_id )
				&& ! Document::is_collection( (int) $post->ID )
			) {
				$titles[ (int) $post->ID ] = $post->post_title;
			}
		}
		ksort( $titles );
		return array_values( $titles );
	}

	private function in_collection( int $post_id, int $collection_id ): bool {
		return has_term( TraitTaxonomy::term_slug_for_trait( $collection_id ), TraitTaxonomy::TAXONOMY, $post_id );
	}

	private function row( int $collection_id, string $title ): int {
		foreach ( \WorDBless\Posts::init()->posts as $post ) {
			if ( Document::POST_TYPE === $post->post_type && $title === $post->post_title && 'trash' !== $post->post_status && $this->in_collection( (int) $post->ID, $collection_id ) ) {
				return (int) $post->ID;
			}
		}
		$this->fail( "No row {$title}." );
	}

	/**
	 * Each property's Cortext type, by title, without the ones Cortext
	 * adds itself.
	 *
	 * @param int $collection_id Collection.
	 */
	private function field_types( int $collection_id ): array {
		$types = array();
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			if ( '' !== (string) get_post_meta( $field_id, Importer::META_FIELD_PROPERTY_ID, true ) ) {
				$types[ (string) get_post_field( 'post_title', $field_id ) ] = (string) get_post_meta( $field_id, 'type', true );
			}
		}
		return $types;
	}

	private function field( int $collection_id, string $title ): int {
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			if ( (string) get_post_field( 'post_title', $field_id ) === $title ) {
				return (int) $field_id;
			}
		}
		$this->fail( "No property {$title}." );
	}

	/**
	 * The rows a relation links a row to.
	 *
	 * @param int $row_id   Row.
	 * @param int $field_id Relation.
	 * @return int[]
	 */
	private function links( int $row_id, int $field_id ): array {
		$ids = \Cortext\Relations::relation_values( $row_id, $field_id );
		sort( $ids );
		return $ids;
	}

	private function create_admin(): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_export_', false ),
				'user_pass'  => 'password',
				'role'       => 'administrator',
			)
		);
	}
}
