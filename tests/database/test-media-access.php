<?php
/**
 * Who finds which files in the media library, on every route that lists or
 * reads them: the media window, wp-admin's library, REST, attachment pages
 * and XML-RPC.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\Documents;
use Cortext\Media\CortextMedia;
use Cortext\Media\MediaUses;
use Cortext\Migrations;
use Cortext\PostType\Document;
use Cortext\PostType\PublishedOnPages;
use PHPUnit\Framework\TestCase;
use WP_Query;
use WP_REST_Request;

final class Test_Media_Access extends TestCase {

	/**
	 * User IDs by name.
	 *
	 * @var array<string,int>
	 */
	private static array $users = array();

	/**
	 * Posts and files to delete after each test.
	 *
	 * @var int[]
	 */
	private array $created = array();

	public static function setUpBeforeClass(): void {
		require_once ABSPATH . 'wp-admin/includes/ajax-actions.php';
		require_once ABSPATH . 'wp-admin/includes/post.php';
		require_once ABSPATH . WPINC . '/class-IXR.php';
		require_once ABSPATH . WPINC . '/class-wp-xmlrpc-server.php';

		foreach (
			array(
				'owner'  => 'author',
				'author' => 'author',
				'editor' => 'editor',
				'admin'  => 'administrator',
				// Invited to Cortext: can upload, but not publish on the site.
				'guest'  => 'contributor',
				'reader' => 'subscriber',
			) as $name => $role
		) {
			self::$users[ $name ] = (int) wp_insert_user(
				array(
					'user_login' => 'media-' . $name,
					'user_pass'  => 'password',
					'role'       => $role,
				)
			);
		}
		get_user_by( 'id', self::$users['guest'] )->add_cap( 'upload_files' );
		self::$users['visitor'] = 0;
	}

	public static function tearDownAfterClass(): void {
		require_once ABSPATH . 'wp-admin/includes/user.php';
		foreach ( array_filter( self::$users ) as $user_id ) {
			wp_delete_user( $user_id );
		}
		wp_set_current_user( 1 );
	}

	protected function tearDown(): void {
		wp_set_current_user( 1 );
		foreach ( $this->created as $id ) {
			wp_delete_post( $id, true );
		}
		update_option( Migrations::VERSION_OPTION, Migrations::DATA_VERSION );
	}

	public function test_a_file_of_a_private_document_is_for_those_who_can_read_it(): void {
		$document = $this->document( 'private' );
		$file     = $this->file( $document );
		$this->write( $document, $this->image( $file ) );

		$this->assertFound( array( 'owner', 'editor', 'admin' ), $file );
	}

	public function test_whoever_uploaded_a_file_keeps_it(): void {
		$file = $this->file( $this->document( 'private' ), 'author' );

		// The document's author has it for being able to read the document.
		$this->assertFound( array( 'owner', 'author', 'editor', 'admin' ), $file );
	}

	public function test_a_collection_published_only_on_pages_hides_its_files(): void {
		$collection = $this->document( 'private' );
		$file       = $this->file( $collection );
		$publish    = static fn() => wp_update_post(
			array(
				'ID'          => $collection,
				'post_status' => 'publish',
			)
		);
		PublishedOnPages::publish_with_page( $publish );

		// Authors use Cortext, where they can open it.
		$this->assertFound( array( 'owner', 'author', 'editor', 'admin' ), $file );

		PublishedOnPages::open_address( $collection );

		$this->assertFound( $this->uploaders(), $file );
	}

	/**
	 * @dataProvider unreadable_statuses
	 */
	public function test_documents_nobody_else_can_read_hide_their_files( string $status ): void {
		$this->assertFound( array( 'owner', 'editor', 'admin' ), $this->file( $this->document( $status ) ) );
	}

	/**
	 * @return array<string,string[]>
	 */
	public static function unreadable_statuses(): array {
		return array(
			'draft'    => array( 'draft' ),
			'archived' => array( Documents::STATUS_ARCHIVED ),
			'trash'    => array( 'trash' ),
		);
	}

	public function test_a_password_hides_the_files_of_a_published_document(): void {
		$document = $this->document( 'publish' );
		$file     = $this->file( $document );
		$this->assertFound( $this->uploaders(), $file );

		wp_update_post(
			array(
				'ID'            => $document,
				'post_password' => 'secret',
			)
		);
		$this->assertFound( array( 'owner', 'editor', 'admin' ), $file );
	}

	public function test_a_file_follows_its_document_from_private_to_public_and_back(): void {
		$document = $this->document( 'private' );
		$file     = $this->file( $document );
		$this->assertFound( array( 'owner', 'editor', 'admin' ), $file );

		$this->set_status( $document, 'publish' );
		$this->assertFound( $this->uploaders(), $file );

		$this->set_status( $document, 'private' );
		$this->assertFound( array( 'owner', 'editor', 'admin' ), $file );
	}

	/**
	 * @dataProvider uses
	 *
	 * @param string $use How the second document uses the file.
	 */
	public function test_a_file_used_in_a_published_document_is_found( string $use ): void {
		$file      = $this->file( $this->document( 'private' ) );
		$published = $this->document( 'publish' );
		$this->assertFound( array( 'owner', 'editor', 'admin' ), $file );

		$this->add_use( $published, $use, $file );
		$this->assertInWindow( $this->uploaders(), $file );

		$this->set_status( $published, 'private' );
		$this->assertInWindow( array( 'owner', 'editor', 'admin' ), $file );

		$this->set_status( $published, 'publish' );
		$this->remove_use( $published, $use, $file );
		$this->assertInWindow( array( 'owner', 'editor', 'admin' ), $file );
	}

	/**
	 * @return array<string,string[]>
	 */
	public static function uses(): array {
		return array(
			'cover'          => array( 'cover' ),
			'icon'           => array( 'icon' ),
			'files property' => array( 'files' ),
			'image block'    => array( 'block' ),
			'callout icon'   => array( 'callout' ),
			'classic image'  => array( 'classic' ),
			'gallery'        => array( 'gallery' ),
		);
	}

	public function test_a_file_also_used_in_a_post_is_found(): void {
		$file = $this->file( $this->document( 'private' ) );
		$post = $this->post( 'publish', 'editor' );
		$this->as( 'editor' );
		$this->write( $post, $this->image( $file ) );
		$this->assertInWindow( $this->uploaders(), $file );

		$this->set_status( $post, 'draft' );
		$this->assertInWindow( array( 'owner', 'editor', 'admin' ), $file );
	}

	public function test_files_from_outside_cortext_are_always_found(): void {
		$unused   = $this->file( 0, 'editor' );
		$in_post  = $this->file( $this->post( 'private', 'editor' ), 'editor' );
		$as_cover = $this->file( 0, 'editor' );
		update_post_meta( $this->document( 'private' ), '_thumbnail_id', $as_cover );
		MediaUses::record_pending();

		$this->assertFound( $this->uploaders(), $unused );
		$this->as( 'author' );
		$this->assertTrue( $this->has_attachment_page( $unused ) );
		$this->assertFound( $this->uploaders(), $as_cover );
		$this->assertInWindow( $this->uploaders(), $in_post );
	}

	public function test_deleting_a_document_does_not_show_its_files(): void {
		$parent   = $this->document( 'publish' );
		$document = $this->document( 'private', $parent );
		$file     = $this->file( $document );

		wp_delete_post( $document, true );

		$this->assertSame( 0, (int) get_post( $file )->post_parent );
		$this->assertFound( array( 'owner', 'editor', 'admin' ), $file );
	}

	public function test_writing_the_id_of_a_hidden_file_does_not_show_it(): void {
		$file = $this->file( $this->document( 'private' ) );
		$post = $this->post( 'draft', 'author' );

		$this->as( 'author' );
		$this->write( $post, $this->image( $file ) );
		update_post_meta( $post, '_thumbnail_id', $file );
		MediaUses::record_pending();
		$this->assertFound( array( 'owner', 'editor', 'admin' ), $file );

		// Nor when WP-Cron publishes it, without a user.
		wp_set_current_user( 0 );
		wp_publish_post( $post );
		$this->assertFound( array( 'owner', 'editor', 'admin' ), $file );
	}

	public function test_a_file_in_use_stays_when_its_document_becomes_private(): void {
		$document = $this->document( 'publish' );
		$file     = $this->file( $document );
		$post     = $this->post( 'draft', 'author' );
		$this->as( 'author' );
		$this->write( $post, $this->image( $file ) );

		$this->set_status( $document, 'private' );
		$this->as( 'author' );
		$this->write( $post, $this->image( $file ) . '<p>More.</p>' );

		$this->assertInWindow( array( 'owner', 'author', 'editor', 'admin' ), $file );
	}

	public function test_content_from_before_is_recorded_once_and_hides_nothing_until_then(): void {
		$file = $this->file( $this->document( 'private' ) );
		$post = $this->post( 'publish', 'author' );
		$this->as( 'editor' );
		$this->write( $post, $this->image( $file ) );
		$hidden = $this->file( $this->document( 'private' ) );
		delete_post_meta( $post, MediaUses::META_KEY );
		$this->assertInWindow( array( 'owner', 'editor', 'admin' ), $file );

		update_option( Migrations::VERSION_OPTION, 1 );
		$this->assertInWindow( $this->uploaders(), $hidden );

		// Two posts per request, so it takes several.
		for ( $i = 0; $i < 200 && (int) get_option( Migrations::VERSION_OPTION ) < Migrations::DATA_VERSION; $i++ ) {
			( new Migrations( 2, 0.0 ) )->run();
		}
		$this->assertGreaterThan( 1, $i );
		$this->assertInWindow( $this->uploaders(), $file );
		$this->assertInWindow( array( 'owner', 'editor', 'admin' ), $hidden );
	}

	public function test_code_without_a_user_still_gets_every_file(): void {
		$file = $this->file( $this->document( 'private' ) );

		wp_set_current_user( 0 );
		$query = new WP_Query(
			array(
				'post_type'      => 'attachment',
				'post_status'    => 'inherit',
				'posts_per_page' => -1,
				'fields'         => 'ids',
			)
		);
		$this->assertContains( $file, $query->posts );
	}

	/**
	 * Checks who finds a file on every route.
	 *
	 * @param string[] $names Users who do. Visitors and people who can't
	 *                        upload never get to a library.
	 * @param int      $file  Attachment ID.
	 */
	private function assertFound( array $names, int $file ): void {
		$this->assertInWindow( $names, $file );
		$from_cortext = has_term( CortextMedia::TERM, CortextMedia::TAXONOMY, $file );

		foreach ( array_keys( self::$users ) as $name ) {
			$expected = in_array( $name, $names, true );
			$this->as( $name );

			if ( current_user_can( 'upload_files' ) ) {
				$this->assertSame( $expected, $this->ajax( 'wp_ajax_get_attachment', array( 'id' => $file ) )['success'], "Media window, one file: {$name}" );
				$this->assertSame( $expected, in_array( $file, $this->admin_list(), true ), "wp-admin's list: {$name}" );
				$this->assertSame( $expected, $this->in_xmlrpc_library( $file ), "XML-RPC: {$name}" );
			}
			if ( current_user_can( 'edit_posts' ) ) {
				$list = rest_do_request( $this->request( '/wp/v2/media', array( 'include' => array( $file ) ) ) );
				$this->assertSame( $expected ? array( $file ) : array(), array_column( $list->get_data(), 'id' ), "REST list: {$name}" );
				$this->assertSame( $expected ? 1 : 0, (int) $list->get_headers()['X-WP-Total'], "REST total: {$name}" );
				$this->assertSame( $expected, 200 === rest_do_request( $this->request( "/wp/v2/media/{$file}" ) )->get_status(), "REST, one file: {$name}" );
			} elseif ( $from_cortext && ! $expected ) {
				$this->assertNotSame( 200, rest_do_request( $this->request( "/wp/v2/media/{$file}" ) )->get_status(), "REST, one file: {$name}" );
			}
			// Everyone can open the page of a file in a published document.
			if ( ! $expected && $names !== $this->uploaders() ) {
				$this->assertFalse( $this->has_attachment_page( $file ), "Attachment page: {$name}" );
			}
		}
	}

	/**
	 * Checks who finds a file in the media window, listed and searched.
	 *
	 * @param string[] $names Users who do.
	 * @param int      $file  Attachment ID.
	 */
	private function assertInWindow( array $names, int $file ): void {
		foreach ( array_keys( self::$users ) as $name ) {
			$this->as( $name );
			foreach ( array( array(), array( 's' => 'media-file' ) ) as $query ) {
				$response = $this->ajax( 'wp_ajax_query_attachments', array( 'query' => $query + array( 'posts_per_page' => -1 ) ) );
				$listed   = $response['success'] ? array_column( $response['data'], 'id' ) : array();
				$this->assertSame( in_array( $name, $names, true ), in_array( $file, $listed, true ), "Media window: {$name}" );
			}
		}
	}

	/**
	 * Everyone who can open the library.
	 *
	 * @return string[]
	 */
	private function uploaders(): array {
		return array( 'owner', 'author', 'editor', 'admin', 'guest' );
	}

	/**
	 * Runs an AJAX handler, after the checks hooked before it.
	 *
	 * @param callable-string     $handler Core's handler.
	 * @param array<string,mixed> $params  Request parameters.
	 * @return array{success:bool,data?:mixed}
	 */
	private function ajax( string $handler, array $params ): array {
		$_REQUEST = $params;
		$_POST    = $params;
		$die      = static fn(): callable => static function (): void {
			throw new \RuntimeException( 'ajax-done' );
		};
		add_filter( 'wp_doing_ajax', '__return_true' );
		add_filter( 'wp_die_ajax_handler', $die );
		$hook = 'wp_ajax_' . str_replace( '_', '-', substr( $handler, strlen( 'wp_ajax_' ) ) );
		add_action( $hook, $handler, 1 );
		// PHPUnit has printed by now, so core can't send its headers.
		set_error_handler( static fn( int $level, string $message ): bool => str_contains( $message, 'headers already sent' ), E_WARNING ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_set_error_handler
		ob_start();
		try {
			do_action( $hook );
		} catch ( \RuntimeException $done ) {
			$this->assertSame( 'ajax-done', $done->getMessage() );
		} finally {
			$output = (string) ob_get_clean();
			restore_error_handler();
			remove_action( $hook, $handler, 1 );
			remove_filter( 'wp_die_ajax_handler', $die );
			remove_filter( 'wp_doing_ajax', '__return_true' );
			$_REQUEST = array();
			$_POST    = array();
		}
		return (array) json_decode( $output, true );
	}

	/**
	 * IDs wp-admin's library lists, as `upload.php` queries them.
	 *
	 * @return int[]
	 */
	private function admin_list(): array {
		$query = new WP_Query( array( 'posts_per_page' => -1 ) + wp_edit_attachments_query_vars( array() ) );
		return wp_list_pluck( $query->posts, 'ID' );
	}

	private function in_xmlrpc_library( int $file ): bool {
		// Skips the password check, which is slow on purpose.
		$user   = wp_get_current_user();
		$log_in = static fn(): \WP_User => $user;
		add_filter( 'authenticate', $log_in, 1 );
		$items = ( new \wp_xmlrpc_server() )->wp_getMediaLibrary(
			array( 1, $user->user_login, 'password', array( 'number' => 500 ) )
		);
		remove_filter( 'authenticate', $log_in, 1 );
		$this->assertIsArray( $items );
		return in_array( (string) $file, array_column( $items, 'attachment_id' ), true );
	}

	private function has_attachment_page( int $file ): bool {
		global $wp_query, $wp_the_query;
		$before = array( $wp_query, $wp_the_query );
		$query  = new WP_Query();
		// Both, so that it is the main query.
		$wp_query     = $query; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
		$wp_the_query = $query; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
		$found        = $query->query( array( 'attachment_id' => $file ) );
		// Core would redirect to an address with the names of the file and its document.
		$redirect = apply_filters( 'redirect_canonical', 'http://example.org/document/file/', 'http://example.org/' );
		list( $wp_query, $wp_the_query ) = $before; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited
		$this->assertSame( array() !== $found, false !== $redirect, 'Redirect to the attachment page' );
		return array() !== $found;
	}

	/**
	 * @param string              $route  REST route.
	 * @param array<string,mixed> $params Query parameters.
	 */
	private function request( string $route, array $params = array() ): WP_REST_Request {
		$request = new WP_REST_Request( 'GET', $route );
		$request->set_query_params( $params );
		return $request;
	}

	private function as( string $name ): void {
		wp_set_current_user( self::$users[ $name ] );
	}

	private function document( string $status, int $parent = 0 ): int {
		return $this->insert(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_parent' => $parent,
			),
			'owner'
		);
	}

	private function post( string $status, string $author ): int {
		return $this->insert( array( 'post_status' => $status ), $author );
	}

	private function file( int $parent, string $uploader = 'owner' ): int {
		return $this->insert(
			array(
				'post_type'      => 'attachment',
				'post_status'    => 'inherit',
				'post_parent'    => $parent,
				'post_mime_type' => 'image/jpeg',
				'post_title'     => 'media-file',
			),
			$uploader
		);
	}

	/**
	 * @param array<string,mixed> $post   Post data.
	 * @param string              $author Who creates it.
	 */
	private function insert( array $post, string $author ): int {
		$this->as( $author );
		$id = wp_insert_post( $post + array( 'post_title' => 'Untitled', 'post_author' => self::$users[ $author ] ), true );
		$this->assertIsInt( $id );
		$this->created[] = $id;
		return $id;
	}

	private function set_status( int $id, string $status ): void {
		wp_set_current_user( 1 );
		wp_update_post(
			array(
				'ID'          => $id,
				'post_status' => $status,
			)
		);
	}

	private function write( int $id, string $content ): void {
		wp_update_post(
			array(
				'ID'           => $id,
				'post_content' => wp_slash( $content ),
			)
		);
	}

	private function image( int $file ): string {
		return "<!-- wp:image {\"id\":{$file},\"sizeSlug\":\"large\"} --><figure><img src=\"x.jpg\"/></figure><!-- /wp:image -->";
	}

	private function add_use( int $document, string $use, int $file ): void {
		$this->as( 'owner' );
		$content = array(
			'block'   => $this->image( $file ),
			'callout' => "<!-- wp:cortext/callout {\"icon\":{\"type\":\"image\",\"id\":{$file}}} /-->",
			'classic' => "<img class=\"alignnone wp-image-{$file}\" src=\"x.jpg\"/>",
			'gallery' => "[gallery ids=\"1,{$file}\"]",
		);
		if ( isset( $content[ $use ] ) ) {
			$this->write( $document, $content[ $use ] );
		} elseif ( 'cover' === $use ) {
			update_post_meta( $document, '_thumbnail_id', $file );
		} elseif ( 'icon' === $use ) {
			update_post_meta( $document, 'cortext_document_icon', wp_slash( wp_json_encode( array( 'type' => 'image', 'id' => $file ) ) ) );
		} else {
			add_post_meta( $document, 'field-' . $this->files_property(), (string) $file );
		}
		MediaUses::record_pending();
		$this->assertSame( array( (string) $file ), get_post_meta( $document, MediaUses::META_KEY, false ) );
	}

	private function remove_use( int $document, string $use, int $file ): void {
		$this->as( 'owner' );
		$this->write( $document, '<p>Nothing.</p>' );
		foreach ( array_keys( (array) get_post_meta( $document ) ) as $key ) {
			if ( in_array( $key, array( '_thumbnail_id', 'cortext_document_icon' ), true ) || str_starts_with( $key, 'field-' ) ) {
				delete_post_meta( $document, $key );
			}
		}
		MediaUses::record_pending();
		$this->assertSame( array(), get_post_meta( $document, MediaUses::META_KEY, false ), "{$use} of {$file}" );
	}

	private function files_property(): int {
		$id = $this->insert(
			array(
				'post_type'   => 'crtxt_field',
				'post_status' => 'private',
			),
			'owner'
		);
		update_post_meta( $id, 'type', 'files' );
		return $id;
	}
}
