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

	private const HANDBOOK    = 'a1000000-0000-4000-8000-000000000001';
	private const ONBOARDING  = 'a1000000-0000-4000-8000-000000000002';
	private const ENGINEERING = 'a1000000-0000-4000-8000-000000000003';
	private const RELEASE     = 'a1000000-0000-4000-8000-000000000004';
	private const ELSEWHERE   = 'a1000000-0000-4000-8000-000000000099';

	/**
	 * Chunk size the upload is asked to use, small so the fixtures come in
	 * several chunks.
	 */
	private const CHUNK = 1024;

	/**
	 * Files the fixtures add to the export, by path.
	 *
	 * @var array<string,string>
	 */
	private array $extra = array();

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
		$this->extra = array();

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
				'format'    => 'html',
				'roots'     => array(
					array(
						'id'    => self::HANDBOOK,
						'title' => 'Handbook',
						'kind'  => 'page',
					),
				),
				'pages'     => 4,
				'databases' => 0,
				'rows'      => 0,
			),
			$upload['summary']
		);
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
	}

	public function test_files_in_the_export_are_copied_into_the_media_library(): void {
		$this->import( $this->upload( $this->archive( $this->handbook() ) ) );

		$content = $this->content( self::ONBOARDING );
		$this->assertMatchesRegularExpression( '/<!-- wp:image \{"id":(\d+),"sizeSlug":"full"\} -->/', $content );
		preg_match( '/"id":(\d+)/', $content, $matches );
		$this->assertSame( 'notion-export:Handbook/Onboarding/chart.png', get_post_meta( (int) $matches[1], MediaLibrary::META_FILE, true ) );
		$this->assertSame( array(), $this->file_downloads );
	}

	public function test_a_file_the_export_lacks_is_counted(): void {
		$job = $this->import( $this->upload( $this->archive( $this->handbook( false ) ) ) );

		$this->assertSame( array( 'image' => 1 ), $job['skipped']->{ Report::FILE_NOT_COPIED }['kinds'] ?? array() );
	}

	public function test_icons_come_along(): void {
		$this->import( $this->upload( $this->archive( $this->handbook() ) ) );

		$this->assertSame( '{"type":"emoji","value":"📘"}', get_post_meta( $this->document( self::HANDBOOK ), DocumentIdentity::META_KEY, true ) );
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

		$this->assertSame( 4, $upload['summary']['pages'] );
	}

	public function test_entries_that_would_land_outside_the_export_are_left_out(): void {
		$files                       = $this->handbook();
		$files['../../outside.html'] = '<p>Nope</p>';
		$upload                      = $this->upload( $this->archive( $files ) );

		$this->assertSame( 'ready', $upload['status'] );
		$this->assertFileDoesNotExist( $this->uploads_dir . '/outside.html' );
		$this->assertFileDoesNotExist( $this->uploads_dir . '/cortext-imports/outside.html' );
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

	public function test_deleting_the_export_removes_its_files(): void {
		$upload = $this->upload( $this->archive( $this->handbook() ) );

		$request = new WP_REST_Request( 'DELETE', '/cortext/v1/notion/exports/' . $upload['id'] );
		$this->assertSame( 204, rest_do_request( $request )->get_status() );

		$this->assertDirectoryDoesNotExist( $this->uploads_dir . '/cortext-imports/' . $upload['id'] );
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
	 * Imports each page at the top of an uploaded export.
	 *
	 * @param array $upload The upload's last `unpack` answer.
	 * @return array The last job's final state.
	 */
	private function import( array $upload ): array {
		$job = array();
		foreach ( $upload['summary']['roots'] as $root ) {
			$request = new WP_REST_Request( 'POST', '/cortext/v1/notion/import/start' );
			$request->set_param( 'export_id', $upload['id'] );
			$request->set_param( 'page_id', $root['id'] );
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
