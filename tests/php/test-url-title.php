<?php
/**
 * Tests for the titles URL properties show: where they're stored, which
 * responses carry them, and who can have them read.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Block\DataView;
use Cortext\Block\PublishedView;
use Cortext\Documents;
use Cortext\Documents\DocumentDuplicator;
use Cortext\Fields\PropertyText;
use Cortext\FieldValues\UrlTitle;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\RemoteIcon;
use Cortext\Rest\RowsController;
use Cortext\Rest\UrlTitlesController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Url_Title extends BaseTestCase {

	use DatabaseSlashing;
	use PublishedViewTokens;
	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private const URL = 'https://example.com/post';

	private int $collection_id;
	private int $field_id;

	/**
	 * Rows of the collection.
	 *
	 * @var int[]
	 */
	private array $row_ids = array();

	/**
	 * Addresses read over HTTP.
	 *
	 * @var string[]
	 */
	private array $read = array();

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new RowsController() )->register();
		( new UrlTitlesController() )->register();
		( new UrlTitle() )->register();
		$this->install_database_slashing();
		do_action( 'rest_api_init' );

		$this->collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => 'Albums',
			)
		);
		$this->field_id      = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Link',
				'meta_input'  => array( 'type' => 'url' ),
			)
		);
		add_post_meta( $this->collection_id, 'cortext_fields', (string) $this->field_id );

		foreach ( array( 'First', 'Second' ) as $title ) {
			$row_id = (int) wp_insert_post(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => 'publish',
					'post_title'  => $title,
				)
			);
			wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $this->collection_id ) ), TraitTaxonomy::TAXONOMY, false );
			DocumentPlacement::place_outside_tree( $row_id );
			$this->row_ids[] = $row_id;
		}
	}

	public function tear_down(): void {
		remove_all_filters( 'pre_http_request' );
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		unset( $_COOKIE[ 'wp-postpass_' . COOKIEHASH ] );

		parent::tear_down();
	}

	/**
	 * Cases shared with `tests/js/utils/urlLabel.test.js`.
	 *
	 * @return array<string,array{0:array}>
	 */
	public static function shared_labels(): array {
		$fixture = json_decode(
			(string) file_get_contents( dirname( __DIR__ ) . '/fixtures/url-labels.json' ), // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local fixture file.
			true
		);
		return array_map( static fn( array $test_case ): array => array( $test_case ), array_column( $fixture['cases'], null, 'name' ) );
	}

	/**
	 * Builds each shared case's label the way the editor does.
	 *
	 * @dataProvider shared_labels
	 *
	 * @param array $test_case Fixture case.
	 */
	public function test_labels_match_the_editors( array $test_case ): void {
		$this->assertSame( $test_case['expected'], UrlTitle::label( $test_case['url'], $test_case['title'] ) );
	}

	/**
	 * Keeps a page's own title only.
	 *
	 * @dataProvider provide_page_titles
	 *
	 * @param string $title    Title the page gives.
	 * @param string $url      Address.
	 * @param string $expected Stored title.
	 */
	public function test_normalizes_page_titles( string $title, string $url, string $expected ): void {
		$this->assertSame( $expected, UrlTitle::normalize( $title, $url ) );
	}

	/**
	 * Titles as pages give them.
	 *
	 * @return array<string,array{0:string,1:string,2:string}>
	 */
	public static function provide_page_titles(): array {
		$issue = 'https://github.com/Automattic/cortext/issues/438';
		$pull  = 'https://github.com/Automattic/cortext/pull/1017';
		return array(
			'issue'                    => array( 'Add a graph view · Issue #438 · Automattic/cortext · GitHub', $issue, 'Add a graph view' ),
			'issue without the site'   => array( 'Add a graph view · Issue #438 · Automattic/cortext', $issue, 'Add a graph view' ),
			'pull request'             => array( 'Nest sub-items by octo-cat · Pull Request #1017 · Automattic/cortext · GitHub', $pull, 'Nest sub-items' ),
			'pull request from a bot'  => array( 'Bump tar by dependabot[bot] · Pull Request #1017 · Automattic/cortext · GitHub', $pull, 'Bump tar' ),
			'title with a middle dot'  => array( 'One · two · Issue #438 · Automattic/cortext · GitHub', $issue, 'One · two' ),
			'the same words elsewhere' => array( 'A · Issue #438 · a/b · GitHub', self::URL, 'A · Issue #438 · a/b · GitHub' ),
			'several lines'            => array( "One\n  two", self::URL, 'One two' ),
		);
	}

	public function test_a_title_only_counts_for_the_address_it_came_from(): void {
		$row_id = $this->row_with_title( 'Old page' );
		$this->assertSame( 'Old page', UrlTitle::for_row( $row_id, $this->field_id )['title'] );

		// A write that skips the hooks can't show the old title either.
		remove_all_actions( 'updated_post_meta' );
		update_post_meta( $row_id, "field-{$this->field_id}", 'https://example.com/other' );

		$this->assertNull( UrlTitle::for_row( $row_id, $this->field_id ) );
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$this->assertArrayNotHasKey( UrlTitle::key( $this->field_id ), $this->row_meta( $row_id ) );
	}

	public function test_another_address_deletes_the_title_and_the_same_one_keeps_it(): void {
		$row_id = $this->row_with_title( 'Page' );

		delete_post_meta( $row_id, "field-{$this->field_id}" );
		add_post_meta( $row_id, "field-{$this->field_id}", self::URL );
		$this->assertNotNull( UrlTitle::for_row( $row_id, $this->field_id ) );

		update_post_meta( $row_id, "field-{$this->field_id}", 'https://example.com/other' );
		$this->assertSame( '', get_post_meta( $row_id, UrlTitle::key( $this->field_id ), true ) );
	}

	public function test_editors_and_visitors_get_the_title_and_icon(): void {
		$row_id = $this->row_with_title( 'Page' );
		$key    = UrlTitle::key( $this->field_id );
		$title  = array(
			'url'   => self::URL,
			'title' => 'Page',
			'icon'  => 'https://example.com/icon.png',
		);
		$this->assertSame( $title, $this->row_meta( $row_id, $this->visitor_params() )[ $key ] );

		wp_set_current_user( $this->create_user( 'administrator' ) );
		$this->assertSame( $title, $this->row_meta( $row_id )[ $key ] );
	}

	public function test_a_published_view_sends_no_title_for_a_property_it_hides(): void {
		$row_id = $this->row_with_title( 'Secret plan' );
		$params = $this->visitor_params( array( 'title' ) );

		$response = $this->query_rows( $params );

		$this->assertSame( 200, $response->get_status() );
		$this->assertStringNotContainsString( 'Secret plan', (string) wp_json_encode( $response->get_data() ) );
		$this->assertStringNotContainsString( 'icon.png', (string) wp_json_encode( $response->get_data() ) );
		$this->assertArrayNotHasKey( UrlTitle::key( $this->field_id ), $this->row_meta( $row_id, $params ) );
	}

	public function test_sends_no_title_with_the_setting_off(): void {
		$row_id = $this->row_with_title( 'Page' );
		update_post_meta( $this->field_id, Field::URL_FULL_ADDRESS_META, true );

		$response = $this->query_rows( $this->visitor_params() );

		$this->assertTrue( $response->get_data()['fields'][0]['fullAddress'] );
		$this->assertArrayNotHasKey( UrlTitle::key( $this->field_id ), $this->row_meta( $row_id, $this->visitor_params() ) );
		$this->assertStringContainsString( '>' . self::URL . '</a>', $this->markup( $row_id, true ) );
		$this->assertStringNotContainsString( 'icon.png', $this->markup( $row_id, true ) );
	}

	public function test_reading_rows_reads_no_page(): void {
		update_post_meta( $this->row_ids[0], "field-{$this->field_id}", self::URL );
		$this->serve( '<title>Page</title>' );

		$this->query_rows( $this->visitor_params() );
		$this->markup( $this->row_ids[0] );
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$this->query_rows( array() );

		$this->assertSame( array(), $this->read );
	}

	public function test_escapes_a_title_in_markup(): void {
		$row_id = $this->row_with_title( '"><img src=x onerror=alert(1)>' );

		$markup = $this->markup( $row_id );

		$this->assertStringNotContainsString( '<img', $markup );
		$this->assertStringContainsString( 'title="' . self::URL . '"', $markup );
	}

	public function test_only_a_rows_page_shows_the_icon(): void {
		$row_id = $this->row_with_title( 'Page' );

		$this->assertStringContainsString(
			'<img class="cortext-property__site-icon" src="https://example.com/icon.png" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()" />Page</a>',
			$this->markup( $row_id, true )
		);
		$this->assertStringNotContainsString( '<img', $this->markup( $row_id ) );
	}

	/**
	 * Leaves out icons a page shouldn't load, even ones already stored.
	 *
	 * @dataProvider provide_unsafe_icons
	 *
	 * @param string $icon Icon address.
	 */
	public function test_leaves_out_icons_that_are_no_web_address( string $icon ): void {
		$row_id = $this->row_with_title( 'Page' );
		update_post_meta(
			$row_id,
			UrlTitle::key( $this->field_id ),
			wp_slash(
				(string) wp_json_encode(
					array(
						'url'   => self::URL,
						'title' => 'Page',
						'icon'  => $icon,
					)
				)
			)
		);

		$this->assertSame( '', $this->row_meta( $row_id, $this->visitor_params() )[ UrlTitle::key( $this->field_id ) ]['icon'] );
		$this->assertStringNotContainsString( '<img', $this->markup( $row_id, true ) );
	}

	/**
	 * Addresses that aren't http or https.
	 *
	 * @return array<string,array{0:string}>
	 */
	public static function provide_unsafe_icons(): array {
		return array(
			'script'   => array( 'javascript:alert(1)' ),
			'data'     => array( 'data:image/svg+xml,<svg/>' ),
			'relative' => array( '/favicon.ico' ),
			'ftp'      => array( 'ftp://example.com/icon.png' ),
		);
	}

	public function test_escapes_an_icons_address(): void {
		$markup = RemoteIcon::markup( 'https://example.com/a.png" onerror="alert(1)', 'icon' );

		$this->assertStringNotContainsString( 'png" onerror', $markup );
	}

	public function test_visitors_and_subscribers_cannot_have_titles_read(): void {
		$this->serve( '<title>Page</title>' );
		$this->assertSame( 401, $this->request_titles( array( $this->row_ids[0] ) )->get_status() );

		wp_set_current_user( $this->create_user( 'subscriber' ) );
		$this->assertSame( 403, $this->request_titles( array( $this->row_ids[0] ) )->get_status() );
		$this->assertSame( array(), $this->read );
	}

	public function test_a_row_someone_cannot_edit_gives_nothing_away(): void {
		$row_id = $this->row_with_title( 'Secret plan' );
		$this->serve( '<title>Page</title>' );
		wp_set_current_user( $this->create_user( 'contributor' ) );

		$answer = $this->request_titles( array( $row_id ), true )->get_data()['titles'][0];

		$this->assertSame( array( '', '', '' ), array( $answer['url'], $answer['title'], $answer['icon'] ) );
		$this->assertSame( array(), $this->read );
	}

	public function test_reads_and_stores_titles_in_one_request(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		foreach ( $this->row_ids as $row_id ) {
			update_post_meta( $row_id, "field-{$this->field_id}", "https://example.com/{$row_id}" );
		}
		$this->serve( '<html><head><title>Tom &amp; "Jerry" \\ &lt;b&gt;</title></head></html>' );

		$titles = $this->request_titles( $this->row_ids )->get_data()['titles'];

		$this->assertSame( $this->row_ids, array_column( $titles, 'row' ) );
		$this->assertSame( array( true, true ), array_column( $titles, 'loaded' ) );
		$this->assertCount( 2, $this->read );
		$stored = UrlTitle::for_row( $this->row_ids[0], $this->field_id )['title'];
		$this->assertStringContainsString( 'Tom & "Jerry" \\', $stored );
		$this->assertSame( "https://example.com/{$this->row_ids[0]}", get_post_meta( $this->row_ids[0], "field-{$this->field_id}", true ) );

		// Stored now, so nothing is read again.
		$this->request_titles( $this->row_ids );
		$this->assertCount( 2, $this->read );
	}

	public function test_a_page_without_a_title_is_left_alone_until_refreshed(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		update_post_meta( $this->row_ids[0], "field-{$this->field_id}", self::URL );
		$this->serve( 'plain text' );

		$this->assertFalse( $this->request_titles( array( $this->row_ids[0] ) )->get_data()['titles'][0]['loaded'] );
		$this->request_titles( array( $this->row_ids[0] ) );
		$this->assertCount( 1, $this->read );
		$this->assertSame( '', get_post_meta( $this->row_ids[0], UrlTitle::key( $this->field_id ), true ) );

		$this->serve( '<title>Page</title>' );
		$this->assertSame( 'Page', $this->request_titles( array( $this->row_ids[0] ), true )->get_data()['titles'][0]['title'] );
	}

	public function test_a_failed_refresh_keeps_the_title(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$row_id = $this->row_with_title( 'Page' );
		$this->serve( 'Not found', 404 );

		$answer = $this->request_titles( array( $row_id ), true )->get_data()['titles'][0];

		$this->assertFalse( $answer['loaded'] );
		$this->assertSame( 'Page', $answer['title'] );
	}

	public function test_does_not_read_when_the_setting_is_off_or_the_value_is_no_link(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$this->serve( '<title>Page</title>' );
		update_post_meta( $this->row_ids[0], "field-{$this->field_id}", 'javascript:alert(1)' );
		$this->request_titles( array( $this->row_ids[0] ) );

		update_post_meta( $this->field_id, Field::URL_FULL_ADDRESS_META, true );
		update_post_meta( $this->row_ids[1], "field-{$this->field_id}", self::URL );
		$this->request_titles( array( $this->row_ids[1] ) );

		$this->assertSame( array(), $this->read );
	}

	public function test_duplicating_a_row_copies_its_title(): void {
		wp_set_current_user( $this->create_user( 'administrator' ) );
		$row_id = $this->row_with_title( 'A "quoted" page' );

		$result = ( new DocumentDuplicator( new Documents() ) )->duplicate( get_post( $row_id ) );

		$this->assertSame( 'A "quoted" page', UrlTitle::for_row( (int) $result['document']->ID, $this->field_id )['title'] );
	}

	/**
	 * Gives the first row an address and a stored title for it.
	 *
	 * @param string $title Title.
	 * @return int Row ID.
	 */
	private function row_with_title( string $title ): int {
		$row_id = $this->row_ids[0];
		update_post_meta( $row_id, "field-{$this->field_id}", self::URL );
		UrlTitle::store( $row_id, $this->field_id, self::URL, $title, 'https://example.com/icon.png' );
		return $row_id;
	}

	/**
	 * Answers every page read with the same body.
	 *
	 * @param string $body   Body.
	 * @param int    $status Status.
	 */
	private function serve( string $body, int $status = 200 ): void {
		remove_all_filters( 'pre_http_request' );
		add_filter(
			'pre_http_request',
			function ( $response, $args, $url ) use ( $body, $status ) {
				unset( $response, $args );
				$this->read[] = $url;
				return array(
					'headers'  => array(),
					'body'     => $body,
					'response' => array(
						'code'    => $status,
						'message' => '',
					),
					'cookies'  => array(),
				);
			},
			10,
			3
		);
	}

	/**
	 * Asks for link titles as the current user.
	 *
	 * @param int[] $row_ids Rows to read the link titles of.
	 * @param bool  $refresh Whether to read them again.
	 */
	private function request_titles( array $row_ids, bool $refresh = false ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/cortext/v1/url-titles' );
		$request->set_param(
			'items',
			array_map(
				fn( int $row_id ): array => array(
					'row'   => $row_id,
					'field' => $this->field_id,
				),
				$row_ids
			)
		);
		$request->set_param( 'refresh', $refresh );
		return rest_do_request( $request );
	}

	private function markup( int $row_id, bool $on_its_page = false ): string {
		return ( new PropertyText( new RowsController() ) )->markup_for_row( $row_id, (string) $this->field_id, $on_its_page );
	}

	/**
	 * What a published page that shows some properties asks rows with.
	 *
	 * @param string[]|null $fields Shown properties, or null for the link.
	 */
	private function visitor_params( ?array $fields = null ): array {
		$source_id = $this->create_page(
			array(
				'collectionId' => $this->collection_id,
				'view'         => array( 'fields' => $fields ?? array( 'field-' . $this->field_id ) ),
			)
		);
		$this->install_database_slashing();
		return array(
			'context'            => 'view',
			PublishedView::PARAM => self::view_token( $source_id, $this->collection_id ),
		);
	}

	private function row_meta( int $row_id, array $params = array() ): array {
		$rows = $this->query_rows( $params )->get_data()['rows'];
		return array_column( $rows, 'meta', 'id' )[ $row_id ];
	}

	private function create_page( array $attributes, string $password = '' ): int {
		// Keep the block JSON as a database would, unslashed.
		$this->install_final_post_storage();
		$page_id = (int) wp_insert_post(
			array(
				'post_type'     => Document::POST_TYPE,
				'post_status'   => 'publish',
				'post_password' => $password,
				'post_title'    => 'Page',
				'post_content'  => serialize_block( $this->parsed_block( $attributes ) ),
			)
		);
		$this->uninstall_database_slashing();
		return $page_id;
	}

	private function parsed_block( array $attributes ): array {
		return array(
			'blockName'    => DataView::BLOCK_NAME,
			'attrs'        => $attributes,
			'innerBlocks'  => array(),
			'innerHTML'    => '',
			'innerContent' => array(),
		);
	}

	private function query_rows( array $params ): \WP_REST_Response {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
		$request->set_param( 'trait', $this->collection_id );
		foreach ( $params as $key => $value ) {
			$request->set_param( $key, $value );
		}
		return rest_do_request( $request );
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => $role . '-' . wp_generate_password( 6, false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
