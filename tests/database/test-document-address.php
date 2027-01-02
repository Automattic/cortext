<?php
/**
 * Runs the addresses of nested documents against a real database, with the
 * requests a site gets.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\PostType\Document;
use Cortext\PostType\PublishedOnPages;
use PHPUnit\Framework\TestCase;
use RuntimeException;
use WP_REST_Request;

final class Test_Document_Address extends TestCase {

	/** Documents made by each test, to delete them after it. */
	private array $created = array();

	private int $upper = 0;

	private int $setup = 0;

	private int $tools = 0;

	public static function setUpBeforeClass(): void {
		self::use_permalinks( '/%postname%/' );
	}

	public static function tearDownAfterClass(): void {
		self::use_permalinks( '' );
	}

	protected function setUp(): void {
		$this->upper = $this->create( 'Upper level', 'private' );
		$this->setup = $this->create( 'Setup', 'publish', $this->upper, 'One<!--nextpage-->Two' );
		$this->tools = $this->create( 'Tools', 'publish', $this->setup );
	}

	protected function tearDown(): void {
		wp_set_current_user( 0 );
		foreach ( array_reverse( $this->created ) as $id ) {
			wp_delete_post( $id, true );
		}
		$_SERVER['REQUEST_URI'] = '/';
		$_GET                   = array();
		unset( $GLOBALS['post'] );
	}

	public function test_public_documents_keep_every_name(): void {
		$this->set_status( $this->upper, 'publish' );

		$this->assertSame( home_url( '/cortext/upper-level/setup/tools/' ), get_permalink( $this->tools ) );
		$this->assertSame( array( $this->tools, '' ), $this->visit( '/cortext/upper-level/setup/tools/' ) );
	}

	/**
	 * Whoever asks, since addresses are copied and shared.
	 *
	 * @dataProvider not_public
	 *
	 * @param string $status Status of the document above.
	 */
	public function test_address_uses_the_number_while_something_above_is_not_public( string $status ): void {
		$this->set_status( $this->upper, $status );

		foreach ( array( 0, 1 ) as $user_id ) {
			wp_set_current_user( $user_id );
			$this->assertSame( home_url( "/cortext/{$this->setup}/setup/" ), get_permalink( $this->setup ) );
			$this->assertSame( home_url( "/cortext/{$this->tools}/tools/" ), get_permalink( $this->tools ) );
			$this->assertSame( array( $this->tools, '' ), $this->visit( "/cortext/{$this->tools}/tools/" ) );
		}
	}

	public static function not_public(): array {
		return array(
			'private' => array( 'private' ),
			'draft'   => array( 'draft' ),
			'pending' => array( 'pending' ),
			'archive' => array( 'crtxt_archived' ),
			'trash'   => array( 'trash' ),
		);
	}

	public function test_a_collection_without_address_counts_as_not_public(): void {
		$publish = array(
			'ID'          => $this->upper,
			'post_status' => 'publish',
		);
		PublishedOnPages::publish_with_page( static fn() => wp_update_post( $publish ) );

		$this->assertSame( home_url( "/cortext/{$this->setup}/setup/" ), get_permalink( $this->setup ) );
	}

	public function test_addresses_without_pretty_permalinks(): void {
		self::use_permalinks( '' );
		try {
			$current = home_url( "/?crtxt_document={$this->setup}/setup" );
			$this->assertSame( $current, get_permalink( $this->setup ) );
			$this->assertSame( array( $this->setup, '' ), $this->visit( "/?crtxt_document={$this->setup}/setup" ) );
			$this->assertSame( array( $this->setup, $current ), $this->visit( '/?crtxt_document=upper-level/setup' ) );
			$link = '<p><a href="%s">Setup</a></p>';
			$this->assertSame(
				sprintf( $link, $current ),
				trim( apply_filters( 'the_content', sprintf( $link, home_url( '/?crtxt_document=upper-level/setup' ) ) ) )
			);
		} finally {
			self::use_permalinks( '/%postname%/' );
		}
	}

	public function test_numbered_address_survives_publishing_renaming_and_moving(): void {
		$shared = "/cortext/{$this->setup}/setup/";

		$this->set_status( $this->upper, 'publish' );
		$this->assertSame( array( $this->setup, home_url( '/cortext/upper-level/setup/' ) ), $this->visit( $shared ) );

		wp_update_post(
			array(
				'ID'        => $this->setup,
				'post_name' => 'first-steps',
			)
		);
		$this->assertSame( array( $this->setup, home_url( '/cortext/upper-level/first-steps/' ) ), $this->visit( $shared ) );

		wp_update_post(
			array(
				'ID'          => $this->setup,
				'post_parent' => 0,
			)
		);
		$this->assertSame( array( $this->setup, home_url( '/cortext/first-steps/' ) ), $this->visit( $shared ) );
	}

	public function test_a_name_ending_in_the_number_is_another_document(): void {
		$other  = $this->create( 'Setup ' . $this->setup, 'publish' );
		$digits = $this->create( (string) $this->setup, 'publish' );

		$this->assertSame( array( $other, '' ), $this->visit( "/cortext/setup-{$this->setup}/" ) );
		$this->assertSame( array( $this->setup, '' ), $this->visit( "/cortext/{$this->setup}/setup/" ) );
		$this->assertSame( array( $digits, '' ), $this->visit( (string) wp_parse_url( get_permalink( $digits ), PHP_URL_PATH ) ) );
	}

	public function test_earlier_address_leads_to_the_current_one(): void {
		$current = home_url( "/cortext/{$this->setup}/setup/" );

		$this->assertSame( array( $this->setup, $current ), $this->visit( '/cortext/upper-level/setup/' ) );
		$this->assertSame( array( $this->setup, $current . 'embed/' ), $this->visit( '/cortext/upper-level/setup/embed/' ) );
		$this->assertSame( array( $this->setup, $current . '?view=two' ), $this->visit( '/cortext/upper-level/setup/?view=two' ) );
		$this->assertSame( array( $this->setup, $current . '?page=2' ), $this->visit( '/cortext/upper-level/setup/2/' ) );
	}

	/**
	 * Names the visitor can't see count as invented ones.
	 *
	 * @dataProvider pairs
	 *
	 * @param string $first  Path, with the ID of the document above as `%d`.
	 * @param string $second Path with an invented name or number.
	 */
	public function test_same_answer_whatever_the_names_above( string $first, string $second ): void {
		$this->create( 'Notes', 'private', $this->upper );
		$this->create( 'Twice', 'publish', $this->upper );
		$this->create( 'Twice', 'publish', $this->setup );

		$first = sprintf( $first, $this->upper );
		$this->assertSame( $this->visit( $second ), $this->visit( $first ) );

		$find = static fn( string $address ): int => url_to_postid( home_url( (string) wp_parse_url( $address, PHP_URL_PATH ) ) );
		$this->assertSame( $find( $second ), $find( $first ) );
	}

	public function test_wordpress_finds_the_document_behind_an_address(): void {
		$this->assertSame( $this->setup, url_to_postid( home_url( "/cortext/{$this->setup}/setup/" ) ) );
		$this->assertSame( $this->setup, url_to_postid( home_url( '/cortext/upper-level/setup/' ) ) );

		$this->set_status( $this->upper, 'publish' );
		$this->assertSame( $this->setup, url_to_postid( home_url( '/cortext/upper-level/setup/' ) ) );
	}

	public static function pairs(): array {
		return array(
			'public document'     => array( '/cortext/upper-level/setup/', '/cortext/invented/setup/' ),
			'private document'    => array( '/cortext/upper-level/notes/', '/cortext/invented/notes/' ),
			'two with that name'  => array( '/cortext/upper-level/twice/', '/cortext/invented/twice/' ),
			'the one above'       => array( '/cortext/upper-level/', '/cortext/invented/' ),
			'its number'          => array( '/cortext/%d/upper-level/', '/cortext/99999999/upper-level/' ),
			'its number, no name' => array( '/cortext/%d/', '/cortext/99999999/' ),
			'as a page name'      => array( '/page/1/?post_type=crtxt_document&pagename=upper-level/setup', '/page/1/?post_type=crtxt_document&pagename=invented/setup' ),
			'with its number too' => array( '/page/1/?post_type=crtxt_document&p=%d&pagename=upper-level/setup', '/page/1/?post_type=crtxt_document&p=99999999&pagename=invented/setup' ),
			'invented child'      => array( '/cortext/upper-level/nothing/', '/cortext/invented/nothing/' ),
		);
	}

	public function test_unpublished_document_is_not_found_at_its_number(): void {
		$this->create( 'Setup', 'publish' );
		$this->set_status( $this->setup, 'private' );

		$this->assertSame( array( 0, '' ), $this->visit( "/cortext/{$this->setup}/setup/" ) );
	}

	public function test_people_who_can_read_everything_above_are_taken_there(): void {
		$this->create( 'Twice', 'publish' );
		$twice = $this->create( 'Twice', 'private', $this->upper );
		wp_set_current_user( 1 );

		$this->assertSame( array( $twice, get_permalink( $twice ) ), $this->visit( '/cortext/upper-level/twice/' ) );
	}

	public function test_every_printed_address_is_the_current_one(): void {
		$file = $this->attach( $this->setup );
		global $wpdb;
		$wpdb->update( $wpdb->posts, array( 'guid' => home_url( '/cortext/upper-level/setup/' ) ), array( 'ID' => $this->setup ) );
		clean_post_cache( $this->setup );

		$item = rest_do_request( new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents/' . $this->setup ) );
		$this->assertSame( 200, $item->get_status() );
		$list = rest_do_request( new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' ) );
		$this->assertSame( 200, $list->get_status() );

		$printed = wp_json_encode( array( $item->get_data(), $list->get_data() ), JSON_UNESCAPED_SLASHES )
			. get_the_guid( $this->setup ) . wp_get_canonical_url( $this->setup ) . wp_get_shortlink( $this->setup )
			. get_post_embed_url( $this->setup ) . get_attachment_link( $file );
		$this->assertStringContainsString( "/cortext/{$this->setup}/setup/", $printed );
		$this->assertStringNotContainsStringIgnoringCase( 'upper', $printed );
	}

	public function test_breadcrumbs_leave_out_what_the_viewer_cannot_open(): void {
		$this->visit( "/cortext/{$this->tools}/tools/" );
		the_post();

		$visitor = do_blocks( '<!-- wp:breadcrumbs /-->' );
		$this->assertStringContainsString( '>Setup</a>', $visitor );
		$this->assertStringNotContainsStringIgnoringCase( 'upper', $visitor );

		wp_set_current_user( 1 );
		$this->assertStringContainsString( 'Upper level', do_blocks( '<!-- wp:breadcrumbs /-->' ) );

		wp_set_current_user( 0 );
		$this->set_status( $this->upper, 'draft' );
		$this->assertStringNotContainsStringIgnoringCase( 'upper', do_blocks( '<!-- wp:breadcrumbs /-->' ) );
	}

	/**
	 * Links saved in a text keep the address of that day.
	 *
	 * @dataProvider saved
	 *
	 * @param string $saved   Saved address.
	 * @param string $printed Address printed, with the document's ID as `%d`.
	 */
	public function test_saved_addresses_are_printed_as_they_are_now( string $saved, string $printed ): void {
		$html = '<p><a href="%1$s">%1$s</a>.</p>';
		$post = $this->create( 'Hub', 'publish', 0, sprintf( $html, home_url( sprintf( $saved, $this->setup ) ) ) );

		$this->assertSame(
			sprintf( $html, home_url( sprintf( $printed, $this->setup ) ) ),
			trim( apply_filters( 'the_content', get_post( $post )->post_content ) )
		);
	}

	public static function saved(): array {
		return array(
			'nested'                => array( '/cortext/upper-level/setup/', '/cortext/%d/setup/' ),
			'with a fragment'       => array( '/cortext/upper-level/setup/#top', '/cortext/%d/setup/#top' ),
			'embedded'              => array( '/cortext/upper-level/setup/embed/', '/cortext/%d/setup/embed/' ),
			'name above since then' => array( '/cortext/earlier-name/setup/', '/cortext/%d/setup/' ),
			'document gone'         => array( '/cortext/upper-level/gone/', '/cortext/gone/' ),
			'already current'       => array( '/cortext/%d/setup/', '/cortext/%d/setup/' ),
			'not a document'        => array( '/upper-level/setup/', '/upper-level/setup/' ),
		);
	}

	public function test_saved_address_of_a_file_is_printed_as_it_is_now(): void {
		$file = $this->attach( $this->setup );
		$link = '<p><a href="%s">Map</a></p>';

		$this->assertSame(
			sprintf( $link, home_url( '/?attachment_id=' . $file ) ),
			trim( apply_filters( 'the_content', sprintf( $link, home_url( '/cortext/upper-level/setup/map/' ) ) ) )
		);
	}

	public function test_navigation_prints_current_addresses(): void {
		$link = sprintf( '<!-- wp:navigation-link {"label":"Setup","url":"%s"} /-->', home_url( '/cortext/upper-level/setup/' ) );

		$menu = do_blocks( '<!-- wp:navigation -->' . $link . '<!-- /wp:navigation -->' );

		$this->assertStringContainsString( "/cortext/{$this->setup}/setup/", $menu );
		$this->assertStringNotContainsString( 'upper-level', $menu );
		$this->assertStringNotContainsString( 'upper-level', apply_filters( 'wp_nav_menu', $link, (object) array() ) );
	}

	/**
	 * Opens an address as WordPress would.
	 *
	 * @param string $path Path and query.
	 * @return array{0:int,1:string} Document found, or 0, and where it redirects.
	 */
	private function visit( string $path ): array {
		$_SERVER['REQUEST_URI'] = $path;
		$_GET                   = array();
		wp_parse_str( (string) wp_parse_url( $path, PHP_URL_QUERY ), $_GET );

		global $wp, $wp_query, $wp_the_query;
		$wp->query_vars = array();
		$wp->parse_request();
		$wp_the_query = new \WP_Query();
		$wp_query     = $wp_the_query;
		$wp->query_posts();
		$wp->handle_404();
		if ( ! is_singular() ) {
			$this->assertTrue( is_404() );
			return array( 0, '' );
		}

		$stop = static function ( string $location ): never {
			throw new RuntimeException( $location );
		};
		add_filter( 'wp_redirect', $stop );
		$location = '';
		try {
			do_action( 'template_redirect' );
		} catch ( RuntimeException $redirect ) {
			$location = $redirect->getMessage();
		} finally {
			remove_filter( 'wp_redirect', $stop );
		}
		return array( get_queried_object_id(), $location );
	}

	private function create( string $title, string $status, int $parent_id = 0, string $content = '' ): int {
		$user_id = get_current_user_id();
		wp_set_current_user( 1 );
		$id = wp_insert_post(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_title'   => $title,
				'post_status'  => $status,
				'post_parent'  => $parent_id,
				'post_content' => $content,
			),
			true
		);
		wp_set_current_user( $user_id );
		$this->assertIsInt( $id );
		$this->created[] = $id;
		return $id;
	}

	private function attach( int $parent_id ): int {
		$id              = wp_insert_attachment(
			array(
				'post_title'     => 'Map',
				'post_mime_type' => 'text/plain',
				'post_status'    => 'inherit',
			),
			'map.txt',
			$parent_id
		);
		$this->created[] = $id;
		return $id;
	}

	/** Changes only one document, without what Cortext does to those inside. */
	private function set_status( int $id, string $status ): void {
		global $wpdb;
		$wpdb->update( $wpdb->posts, array( 'post_status' => $status ), array( 'ID' => $id ) );
		clean_post_cache( $id );
	}

	private static function use_permalinks( string $structure ): void {
		global $wp_rewrite;
		$wp_rewrite->set_permalink_structure( $structure );
		( new Document() )->register_post_type();
		$wp_rewrite->flush_rules( false );
	}
}
