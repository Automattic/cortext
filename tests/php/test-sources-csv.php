<?php
/**
 * Tests for synced collections of a published CSV file.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Rest\CsvController;
use Cortext\Rest\SourcesController;
use Cortext\Runtime\Experiments;
use Cortext\Sources\CsvFile;
use Cortext\Sources\Sources;
use Cortext\Sync\SyncRunner;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Sources_Csv extends BaseTestCase {

	use SyncedCollectionsHarness;

	private const URL = 'https://example.com/files/team.csv';

	/**
	 * Answers by address: `{ status, type, body }`.
	 *
	 * @var array<string,array>
	 */
	private array $files = array();

	/**
	 * Addresses asked for, in order.
	 *
	 * @var string[]
	 */
	private array $requests = array();

	public function set_up(): void {
		parent::set_up();
		$this->set_up_synced_collections();

		$this->files    = array();
		$this->requests = array();
		add_filter( 'pre_http_request', array( $this, 'fake_http' ), 10, 3 );
		add_filter( 'cortext_sources', array( CsvFile::class, 'register' ) );

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new SourcesController() )->register();
		( new CsvController() )->register();
		do_action( 'rest_api_init' );

		wp_set_current_user( $this->create_user( 'administrator' ) );
	}

	public function tear_down(): void {
		remove_filter( 'pre_http_request', array( $this, 'fake_http' ), 10 );
		$this->tear_down_synced_collections();
		parent::tear_down();
	}

	/**
	 * A column's values make its type.
	 *
	 * @dataProvider column_values
	 *
	 * @param string[] $values Values.
	 * @param string   $type   Type.
	 */
	public function test_a_column_type_comes_from_its_values( array $values, string $type ): void {
		$this->assertSame( $type, CsvFile::column_type( $values ) );
	}

	public static function column_values(): array {
		return array(
			'numbers'             => array( array( '1', '2.5', '-3', '' ), 'number' ),
			'booleans'            => array( array( 'TRUE', 'false', 'True' ), 'checkbox' ),
			'dates'               => array( array( '2026-12-08', '2025-01-31' ), 'date' ),
			'a date out of range' => array( array( '2026-12-08', '2026-02-30' ), 'text' ),
			'addresses'           => array( array( 'https://a.test', 'HTTP://b.test/x' ), 'url' ),
			'mixed'               => array( array( '1', 'two' ), 'text' ),
			'postal codes'        => array( array( '02134', '10001' ), 'text' ),
			'phone numbers'       => array( array( '+34600000000' ), 'text' ),
			'zero and decimals'   => array( array( '0', '0.5', '-0.25' ), 'number' ),
			'empty'               => array( array( '', '' ), 'text' ),
		);
	}

	public function test_the_first_sync_brings_every_line_with_typed_properties(): void {
		$this->file(
			"Name,Age,Active,Joined,Site,Notes\n" .
			"Ada,36,TRUE,2026-01-05,https://ada.test,\"Likes commas, and\nline breaks\"\n" .
			"Grace,85,false,2025-12-09,https://grace.test,\"Says \"\"hi\"\"\"\n"
		);
		$id = $this->synced_collection();

		$this->sync_until_done( $id );

		$rows   = $this->rows( $id );
		$fields = SyncRunner::source_fields( $id );
		$this->assertSame( array( 'Ada', 'Grace' ), array_keys( $rows ) );
		$this->assertSame(
			array(
				'Age'    => 'number',
				'Active' => 'checkbox',
				'Joined' => 'date',
				'Site'   => 'url',
				'Notes'  => 'text',
			),
			array_map( static fn( array $field ): string => $field['type'], $fields )
		);
		$this->assertArrayNotHasKey( 'Name', $fields, 'The title column isn\'t a property.' );
		$this->assertSame( 'Ada', get_post_field( 'post_title', $rows['Ada'] ) );
		$this->assertSame( 'Likes commas, and line breaks', $this->value( $rows['Ada'], $fields['Notes'] ), 'A quoted value keeps its comma and line break, which text stores as a space.' );
		$this->assertSame( 'Says "hi"', $this->value( $rows['Grace'], $fields['Notes'] ) );
		$this->assertSame( '1', $this->value( $rows['Ada'], $fields['Active'] ) );
		$this->assertSame( '', $this->value( $rows['Grace'], $fields['Active'] ), 'FALSE leaves the box unchecked.' );
		$this->assertSame( '2026-01-05', $this->value( $rows['Ada'], $fields['Joined'] ) );
		$this->assertSame( 'Google Sheet or CSV', Sources::describe( $id )['name'] );
		$this->assertSame( 'team.csv', Sources::describe( $id )['label'] );
		$this->assertSame( self::URL, Sources::describe( $id )['url'] );
		$this->assertSame( 300, Sources::describe( $id )['stale_after'] );
	}

	public function test_a_byte_order_mark_is_not_part_of_the_first_header(): void {
		$this->file( "\xEF\xBB\xBFName,Team\nAda,Engines\n" );

		$id = $this->synced_collection();
		$this->sync_until_done( $id );

		$this->assertSame( 'Name', Sources::of( $id )['config']['title_column'] );
		$this->assertSame( array( 'Ada' ), array_keys( $this->rows( $id ) ) );
	}

	public function test_the_id_column_tells_lines_apart_and_the_first_with_an_id_wins(): void {
		$this->file( "Name,Email\nAda,ada@example.com\nAda again,ada@example.com\nNobody,\nGrace,grace@example.com\nZero,0\n" );
		$id = $this->synced_collection( array( 'id_column' => 'Email' ) );

		$this->sync_until_done( $id );

		$rows = $this->rows( $id );
		$this->assertSame( array( '0', 'ada@example.com', 'grace@example.com' ), array_map( 'strval', array_keys( $rows ) ) );
		$this->assertSame( 'Ada', get_post_field( 'post_title', $rows['ada@example.com'] ) );
		$this->assertSame( 'ada@example.com', $this->value( $rows['ada@example.com'], SyncRunner::source_fields( $id )['Email'] ), 'The id column is a property too.' );

		$this->sync_until_done( $id );
		$this->assertCount( 3, $this->rows( $id ), 'Syncing again makes no copies, even of an id like 0.' );
	}

	public function test_a_changed_cell_updates_its_document_and_a_removed_line_leaves(): void {
		$this->file( "Name,Team\nAda,Engines\nGrace,Compilers\n" );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$rows = $this->rows( $id );

		$this->file( "Name,Team\nAda,Looms\n" );
		$this->requests = array();
		$result         = $this->sync_until_done( $id );

		$this->assertSame( 'Looms', $this->value( $rows['Ada'], SyncRunner::source_fields( $id )['Team'] ) );
		$this->assertSame( 1, $result['counts']['updated'] );
		$this->assertSame( 1, $result['counts']['trashed'] + $result['counts']['left'] );
		$this->assertSame( 'trash', get_post_status( $rows['Grace'] ) );
		$this->assertCount( 1, $this->requests, 'A sync downloads the file once.' );
	}

	public function test_a_sync_pages_through_the_file_without_downloading_it_again(): void {
		$lines = "Name\n";
		for ( $i = 1; $i <= 450; $i++ ) {
			$lines .= "Item {$i}\n";
		}
		$this->file( $lines );
		$id = $this->synced_collection();
		add_filter( 'cortext_sync_tick_seconds', '__return_zero' );
		$this->requests = array();

		$first = $this->sync( $id )->get_data();
		$this->assertFalse( $first['done'] );
		$this->assertSame( 200, $first['counts']['created'] );
		$this->sync_until_done( $id );

		$this->assertCount( 450, $this->rows( $id ) );
		$this->assertCount( 1, $this->requests );
	}

	public function test_a_renamed_header_is_a_new_property_and_the_old_one_keeps_its_values(): void {
		$this->file( "Name,Team\nAda,Engines\n" );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$row  = $this->rows( $id )['Ada'];
		$team = SyncRunner::source_fields( $id )['Team'];

		$this->file( "Name,Squad\nAda,Looms\n" );
		$this->sync_until_done( $id );

		$fields = SyncRunner::source_fields( $id );
		$this->assertSame( 'Engines', $this->value( $row, $team ) );
		$this->assertSame( 'Looms', $this->value( $row, $fields['Squad'] ) );
	}

	public function test_a_file_past_the_caps_doesnt_sync_halfway(): void {
		$this->file( "Name\n" . str_repeat( "x\n", 10001 ) );
		$this->assertSame( 'cortext_csv_too_long', $this->create()->get_data()['code'] );

		$this->file( "Name\n" . str_repeat( 'x', CsvFile::MAX_BYTES ) );
		$this->assertSame( 'cortext_csv_too_big', $this->create()->get_data()['code'] );

		$this->file( "Name\nAda\n" );
		$id = $this->synced_collection();
		$this->sync_until_done( $id );
		$this->file( "Name\nAda\n" . str_repeat( "x\n", 10000 ) );

		$response = $this->sync( $id );

		$this->assertSame( 'cortext_csv_too_long', $response->get_data()['code'] );
		$this->assertCount( 1, $this->rows( $id ) );
		$this->assertStringStartsWith( 'Couldn\'t', Sources::describe( $id )['error'] );
	}

	public function test_a_google_sheets_edit_link_needs_publishing(): void {
		$edit = 'https://docs.google.com/spreadsheets/d/abc123/edit#gid=7';
		$this->files['https://docs.google.com/spreadsheets/d/abc123/export?format=csv&gid=7'] = array(
			'status' => 200,
			'type'   => 'text/html; charset=utf-8',
			'body'   => '<html>Sign in</html>',
		);

		$response = $this->create_synced( CsvFile::TYPE, array( 'url' => $edit ) );

		$this->assertSame( 'cortext_csv_not_published', $response->get_data()['code'] );
		$this->assertStringContainsString( 'Publish to web', $response->get_data()['message'] );

		$this->file( "Name\nAda\n", 'https://docs.google.com/spreadsheets/d/abc123/export?format=csv&gid=7' );
		$shared = $this->create_synced( CsvFile::TYPE, array( 'url' => $edit ) );
		$this->assertSame( 201, $shared->get_status(), 'A sheet that answers as CSV works.' );
		$this->assertSame( 'Google Sheet', $shared->get_data()['source']['label'] );
	}

	public function test_a_published_sheet_link_works_as_is(): void {
		$published = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vabc/pub?output=csv';
		$this->file( "Name\nAda\n", $published );

		$id = (int) $this->create_synced( CsvFile::TYPE, array( 'url' => $published ) )->get_data()['id'];
		$this->sync_until_done( $id );

		$this->assertSame( array( $published ), array_unique( $this->requests ) );
		$this->assertSame( array( 'Ada' ), array_keys( $this->rows( $id ) ) );
	}

	public function test_only_https_addresses_and_known_columns(): void {
		$this->file( "Name\nAda\n", 'http://example.com/team.csv' );
		$this->assertSame( 'cortext_csv_address', $this->create_synced( CsvFile::TYPE, array( 'url' => 'http://example.com/team.csv' ) )->get_data()['code'] );

		$this->file( "Name\nAda\n" );
		$this->assertSame( 'cortext_csv_column', $this->create( array( 'title_column' => 'Nope' ) )->get_data()['code'] );
	}

	public function test_the_columns_route_returns_the_header_row(): void {
		$this->file( "\xEF\xBB\xBFName,Team, Email \nAda,Engines,ada@example.com\n" );

		$response = $this->columns( self::URL );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( array( 'Name', 'Team', 'Email' ), $response->get_data() );
		$this->assertSame( 'cortext_csv_address', $this->columns( 'ftp://example.com/x.csv' )->get_data()['code'] );

		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$this->assertSame( 403, $this->columns( self::URL )->get_status() );

		wp_set_current_user( $this->create_user( 'administrator' ) );
		update_option( Experiments::OPTION, array() );
		$this->assertSame( 404, $this->columns( self::URL )->get_status() );
	}

	/**
	 * Answers requests from the files in memory.
	 *
	 * @param mixed  $preempt Earlier answer.
	 * @param array  $args    Request arguments.
	 * @param string $url     Address.
	 * @return mixed
	 */
	public function fake_http( $preempt, array $args, string $url ) {
		$this->requests[] = $url;
		$file             = $this->files[ $url ] ?? array(
			'status' => 404,
			'type'   => 'text/html',
			'body'   => 'Not found',
		);
		return array(
			'headers'  => array( 'content-type' => $file['type'] ),
			'body'     => $file['body'],
			'response' => array(
				'code'    => $file['status'],
				'message' => '',
			),
			'cookies'  => array(),
		);
	}

	/**
	 * Puts a CSV file at an address, or changes it.
	 *
	 * @param string $body The file.
	 * @param string $url  Address.
	 */
	private function file( string $body, string $url = self::URL ): void {
		$this->files[ $url ] = array(
			'status' => 200,
			'type'   => 'text/csv; charset=utf-8',
			'body'   => $body,
		);
	}

	private function create( array $config = array() ): \WP_REST_Response {
		return $this->create_synced( CsvFile::TYPE, array( 'url' => self::URL ) + $config );
	}

	private function synced_collection( array $config = array() ): int {
		$response = $this->create( $config );
		$this->assertSame( 201, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
		return (int) $response->get_data()['id'];
	}

	private function columns( string $url ): \WP_REST_Response {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/sources/csv/columns' );
		$request->set_param( 'url', $url );
		return rest_do_request( $request );
	}

	/**
	 * A row's value for a source field.
	 *
	 * @param int   $row_id Row document ID.
	 * @param array $field  `{ id, type }`.
	 */
	private function value( int $row_id, array $field ): string {
		return (string) get_post_meta( $row_id, 'field-' . $field['id'], true );
	}
}
