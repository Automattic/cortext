<?php
/**
 * Runs the documents search against a real database, with and without the
 * copy of each document's text, and the update that fills that copy.
 *
 * @package Cortext
 */

declare( strict_types=1 );

// phpcs:disable WordPress.DB.DirectDatabaseQuery -- The table is what these tests are about.

namespace Cortext\Tests\Database;

use Cortext\Documents;
use Cortext\Documents\SearchText;
use Cortext\PostType\Document;
use PHPUnit\Framework\TestCase;
use WP_Query;
use WP_REST_Request;

final class Test_Search_Text extends TestCase {

	/**
	 * Documents made by the test.
	 *
	 * @var int[]
	 */
	private array $ids = array();

	protected function setUp(): void {
		wp_set_current_user( 1 );
		( new SearchText( 50, INF ) )->run();
	}

	protected function tearDown(): void {
		foreach ( $this->ids as $id ) {
			wp_delete_post( $id, true );
		}
		SearchText::uninstall();
	}

	public function test_markup_is_not_a_result_and_text_is(): void {
		$id = $this->document( 'Walnut', 'Quarterly numbers', '{"textColor":"vivid"}' );

		$this->assertSame( array( $id ), $this->search( 'numbers' ) );
		$this->assertSame( array(), $this->search( 'vivid' ) );
		$this->assertSame( array(), $this->search( 'paragraph' ) );
	}

	public function test_finds_link_addresses_and_alternative_text(): void {
		$uploads = wp_get_upload_dir()['baseurl'];
		$link    = $this->document( 'Bread', '<a href="https://www.seriouseats.com/focaccia">Recipe</a>' );
		$image   = $this->document( 'Trip', '<img src="' . $uploads . '/beach.png" alt="Playa de Lisboa"/>' );

		$this->assertSame( array( $link ), $this->search( 'seriouseats' ) );
		$this->assertSame( array( $image ), $this->search( 'lisboa' ) );
		$this->assertSame( array(), $this->search( 'wp-content' ) );
	}

	/**
	 * Without a table, before the update reaches a document, or when something
	 * wrote the document without its hooks, search reads the markup.
	 */
	public function test_search_answers_as_before_until_the_copy_is_current(): void {
		global $wpdb;
		$id = $this->document( 'Walnut', 'Quarterly numbers', '{"textColor":"vivid"}' );

		SearchText::reset();
		$this->assertSame( array( $id ), $this->search( 'numbers' ) );
		$this->assertSame( array( $id ), $this->search( 'vivid' ) );

		SearchText::uninstall();
		$this->assertSame( array( $id ), $this->search( 'numbers' ) );
		$this->assertSame( array( $id ), $this->search( 'vivid' ) );

		( new SearchText( 50, INF ) )->run();
		$wpdb->update(
			$wpdb->posts,
			array(
				'post_content'      => '<p>Rewritten</p>',
				'post_modified_gmt' => '2030-01-01 00:00:00',
			),
			array( 'ID' => $id )
		);
		wp_cache_flush();
		$this->assertSame( array( $id ), $this->search( 'rewritten' ) );
		$this->assertSame( array(), $this->search( 'numbers' ) );
	}

	public function test_every_change_reaches_the_copy(): void {
		$id = $this->document( 'Walnut', 'First' );

		// The editor and the API.
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $id );
		$request->set_param( 'content', '<p>Second</p>' );
		$this->assertSame( 200, rest_do_request( $request )->get_status() );
		$this->assertCopy( $id, 'Second' );

		// A title, a slug or a status keeps the text and moves the date.
		( new Documents() )->save(
			array(
				'id'     => $id,
				'title'  => 'Chestnut',
				'status' => 'private',
			)
		);
		wp_update_post(
			array(
				'ID'        => $id,
				'post_name' => 'chestnut-2',
			)
		);
		$this->assertCopy( $id, 'Second' );

		// Going back to an earlier version.
		$revision = wp_save_post_revision( $id );
		wp_update_post(
			array(
				'ID'           => $id,
				'post_content' => '<p>Third</p>',
			)
		);
		$this->assertCopy( $id, 'Third' );
		$revisions = wp_get_post_revisions( $id );
		$second    = array_filter( $revisions, static fn( $entry ) => str_contains( $entry->post_content, 'Second' ) );
		$this->assertNotEmpty( $second, 'Revision ' . (string) $revision );
		wp_restore_post_revision( array_key_first( $second ) );
		$this->assertCopy( $id, 'Second' );

		// Trash, back, and gone.
		wp_trash_post( $id );
		$this->assertCopy( $id, 'Second' );
		wp_untrash_post( $id );
		$this->assertCopy( $id, 'Second' );
		wp_delete_post( $id, true );
		$this->assertNull( $this->copy_of( $id ) );
	}

	public function test_the_update_stops_and_goes_on_where_it_was(): void {
		$ids = array();
		foreach ( range( 1, 5 ) as $number ) {
			$ids[] = $this->document( "Walnut $number", "Text $number" );
		}
		SearchText::reset();

		update_option( SearchText::CURSOR_OPTION, $ids[0] - 1, false );
		$step = new SearchText( 2, 0.0 );
		$step->run();
		$this->assertSame( 2, $this->copies( $ids ) );
		$this->assertFalse( SearchText::status()['finished'] );
		$this->assertCount( 5, $this->search( 'text' ) );

		// Saved while the update is halfway, on both sides of it.
		wp_update_post(
			array(
				'ID'           => $ids[0],
				'post_content' => '<p>Changed first</p>',
			)
		);
		wp_update_post(
			array(
				'ID'           => $ids[4],
				'post_content' => '<p>Changed last</p>',
			)
		);

		// Two batches left, and one run that finds nothing.
		$step->run();
		$step->run();
		$step->run();
		$this->assertTrue( SearchText::status()['finished'] );
		$this->assertSame( 5, $this->copies( $ids ) );
		$this->assertCopy( $ids[0], 'Changed first' );
		$this->assertCopy( $ids[4], 'Changed last' );
		$this->assertFalse( get_option( SearchText::CURSOR_OPTION ) );
		$this->assertFalse( get_option( SearchText::LOCK_OPTION ) );
	}

	public function test_only_one_request_updates_at_a_time(): void {
		$id = $this->document( 'Walnut', 'Text' );
		SearchText::reset();
		update_option( SearchText::LOCK_OPTION, time() + 60, false );

		( new SearchText() )->run();
		$this->assertNull( $this->copy_of( $id ) );

		// A request that died leaves a lock that runs out.
		update_option( SearchText::LOCK_OPTION, time() - 1, false );
		( new SearchText() )->run();
		$this->assertCopy( $id, 'Text' );
	}

	/**
	 * Going back to a version without the copy and forward again.
	 */
	public function test_a_new_version_repairs_what_an_old_one_left(): void {
		global $wpdb;
		$edited  = $this->document( 'Walnut', 'Before' );
		$deleted = $this->document( 'Walnut', 'Deleted' );
		$wpdb->update(
			$wpdb->posts,
			array(
				'post_content'      => '<p>After</p>',
				'post_modified_gmt' => '2030-01-01 00:00:00',
			),
			array( 'ID' => $edited )
		);
		$wpdb->delete( $wpdb->posts, array( 'ID' => $deleted ) );
		wp_cache_flush();
		update_option( SearchText::STATE_OPTION, array( 'checked' => '0.0.1' ) + get_option( SearchText::STATE_OPTION ) );

		( new SearchText( 50, INF ) )->run();

		$this->assertCopy( $edited, 'After' );
		$this->assertNull( $this->copy_of( $deleted ) );
	}

	/**
	 * Copies of an earlier schema are made again on the same Cortext version,
	 * all of them, even if that run hadn't finished.
	 */
	public function test_a_new_schema_copies_everything_again(): void {
		global $wpdb;
		$id = $this->document( 'Bread', '<a href="https://www.seriouseats.com/">Recipe</a>' );
		$wpdb->update( SearchText::table_name(), array( 'content' => 'Recipe' ), array( 'document_id' => $id ) );
		update_option( SearchText::STATE_OPTION, array( 'schema' => 1 ) + get_option( SearchText::STATE_OPTION ) );
		update_option( SearchText::CURSOR_OPTION, $id, false );
		$this->assertSame( array( $id ), $this->search( 'seriouseats' ) );

		( new SearchText( 50, INF ) )->run();

		$this->assertCopy( $id, 'Recipe https://www.seriouseats.com/' );
		$this->assertTrue( SearchText::status()['finished'] );
	}

	/**
	 * Someone who can only edit their own documents finds nothing else, whatever
	 * its status, with and without the copy.
	 */
	public function test_search_only_finds_documents_the_user_can_open(): void {
		$author = self::user( 'author' );
		$text   = 'Passphrase <a href="https://secret-address.example/">x</a><img src="/a.png" alt="Secretpicture"/>';
		$theirs = array();
		foreach ( array( 'publish', 'draft', 'private' ) as $status ) {
			$theirs[] = $this->document( "Walnut $status", $text, '', array( 'post_status' => $status ) );
		}
		$theirs[] = $this->document( 'Walnut protected', $text, '', array( 'post_password' => 'x' ) );
		$trashed  = $this->document( 'Walnut trashed', $text );
		wp_trash_post( $trashed );
		$archived = $this->document( 'Walnut archived', $text, '', array( 'post_status' => Documents::STATUS_ARCHIVED ) );
		$own      = $this->document( 'Walnut own', $text, '', array( 'post_author' => $author ) );

		foreach ( array( true, false ) as $copied ) {
			if ( ! $copied ) {
				SearchText::reset();
			}
			wp_set_current_user( $author );
			foreach ( array( 'passphrase', 'secret-address', 'secretpicture' ) as $word ) {
				$this->assertSame( array( $own ), $this->search( $word ) );
				$this->assertSame( array(), $this->search( $word, Documents::STATUS_TRASH ) );
				$this->assertSame( array(), $this->search( $word, Documents::STATUS_ARCHIVED ) );
			}

			wp_set_current_user( 1 );
			$this->assertEqualsCanonicalizing( array( ...$theirs, $own ), $this->search( 'passphrase' ) );
			$this->assertSame( array( $trashed ), $this->search( 'passphrase', Documents::STATUS_TRASH ) );
			$this->assertSame( array( $archived ), $this->search( 'passphrase', Documents::STATUS_ARCHIVED ) );
		}

		// The endpoint itself stays closed to anyone who can't use Cortext.
		foreach ( array( 0, self::user( 'subscriber' ) ) as $user_id ) {
			wp_set_current_user( $user_id );
			$request = new WP_REST_Request( 'GET', '/cortext/v1/documents' );
			$request->set_param( 'search', 'passphrase' );
			$this->assertContains( rest_do_request( $request )->get_status(), array( 401, 403 ) );
		}
	}

	/**
	 * The public site's search and WordPress's own API never read the copy: a
	 * text only the copy holds finds nothing there.
	 */
	public function test_public_searches_do_not_read_the_copy(): void {
		global $wpdb;
		$id = $this->document( 'Walnut', 'Visible' );
		$wpdb->update( SearchText::table_name(), array( 'content' => 'onlyinthecopy' ), array( 'document_id' => $id ) );
		$this->assertSame( array( $id ), $this->search( 'onlyinthecopy' ) );

		foreach ( array( 0, 1 ) as $user_id ) {
			wp_set_current_user( $user_id );
			$this->assertSame( array(), ( new WP_Query( array( 's' => 'onlyinthecopy' ) ) )->posts );
			foreach ( array( '/wp/v2/crtxt_documents', '/wp/v2/search' ) as $route ) {
				$request = new WP_REST_Request( 'GET', $route );
				$request->set_param( 'search', 'onlyinthecopy' );
				$this->assertSame( array(), rest_do_request( $request )->get_data(), $route );
			}
		}
	}

	public function test_text_ranks_after_the_title(): void {
		$text  = $this->document( 'Other', 'About walnut trees' );
		$title = $this->document( 'Walnut', 'Nothing', '', array( 'post_date' => '2020-01-01 00:00:00' ) );

		$this->assertSame( array( $title, $text ), $this->search( 'walnut' ) );
	}

	/**
	 * Quotes and excluded words, which WordPress reads when no collection has
	 * a text property.
	 */
	public function test_quotes_and_excluded_words(): void {
		global $wpdb;
		$together = $this->document( 'One', 'walnut table' );
		$apart    = $this->document( 'Two', 'table of walnut' );
		// Other tests leave collections with text properties.
		$wpdb->update( $wpdb->postmeta, array( 'meta_key' => 'hidden_fields' ), array( 'meta_key' => 'cortext_fields' ) ); // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
		wp_cache_flush();

		$this->assertSame( array( $together ), $this->search( '"walnut table"' ) );
		$this->assertSame( array( $together ), $this->search( 'walnut -of' ) );
		$this->assertEqualsCanonicalizing( array( $together, $apart ), $this->search( 'walnut table' ) );

		$wpdb->update( $wpdb->postmeta, array( 'meta_key' => 'cortext_fields' ), array( 'meta_key' => 'hidden_fields' ) ); // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
		wp_cache_flush();
	}

	public function test_a_lost_table_does_not_break_search(): void {
		global $wpdb;
		$id = $this->document( 'Walnut', 'Text' );
		$wpdb->query( 'DROP TABLE ' . SearchText::table_name() ); // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared
		$this->forget_table();

		$this->assertSame( array( $id ), $this->search( 'text' ) );
		( new SearchText( 50, INF ) )->run();
		$this->assertCopy( $id, 'Text' );
	}

	public function test_uninstall_leaves_the_documents_and_nothing_else(): void {
		global $wpdb;
		$id = $this->document( 'Walnut', 'Text' );

		SearchText::uninstall();

		$this->assertNull( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', SearchText::table_name() ) ) );
		$this->assertFalse( get_option( SearchText::STATE_OPTION ) );
		$this->assertStringContainsString( 'Text', get_post( $id )->post_content );
	}

	public function test_a_deleted_site_takes_its_table(): void {
		global $wpdb;
		$this->assertContains( $wpdb->get_blog_prefix( 7 ) . 'cortext_search_text', apply_filters( 'wpmu_drop_tables', array(), 7 ) ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound
	}

	private function document( string $title, string $text, string $attributes = '', array $post = array() ): int {
		$id = wp_insert_post(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_status'  => 'publish',
				'post_author'  => 1,
				'post_title'   => $title,
				'post_content' => wp_slash( trim( "<!-- wp:paragraph $attributes" ) . " -->\n<p>$text</p>\n<!-- /wp:paragraph -->" ),
				...$post,
			),
			true
		);
		$this->assertIsInt( $id );
		$this->ids[] = $id;
		return $id;
	}

	/**
	 * Documents of this test that a search finds, in order.
	 *
	 * @param string      $search Search text.
	 * @param string|null $status Status to look in, or null for the usual ones.
	 * @return int[]
	 */
	private function search( string $search, ?string $status = null ): array {
		global $wpdb;
		$found = ( new Documents() )->list(
			array(
				'search'   => $search,
				'status'   => $status,
				'per_page' => 100,
			)
		)['documents'];
		$this->assertSame( '', $wpdb->last_error );
		// Other tests leave documents of their own.
		return array_values( array_intersect( array_column( $found, 'id' ), $this->ids ) );
	}

	private function copy_of( int $id ): ?string {
		global $wpdb;
		$table = SearchText::table_name();
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return $wpdb->get_var( $wpdb->prepare( "SELECT content FROM {$table} INNER JOIN {$wpdb->posts} ON ID = document_id AND post_modified_gmt = modified_gmt WHERE document_id = %d", $id ) );
	}

	private function assertCopy( int $id, string $text ): void {
		$this->assertSame( $text, $this->copy_of( $id ) );
	}

	private function copies( array $ids ): int {
		return count( array_filter( array_map( array( $this, 'copy_of' ), $ids ), 'is_string' ) );
	}

	private function forget_table(): void {
		( new \ReflectionProperty( SearchText::class, 'found' ) )->setValue( null, array() );
	}

	private static function user( string $role ): int {
		$user = get_user_by( 'login', "search-$role" );
		return $user ? $user->ID : wp_insert_user(
			array(
				'user_login' => "search-$role",
				'user_pass'  => 'x',
				'role'       => $role,
			)
		);
	}
}
