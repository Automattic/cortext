<?php
/**
 * Tests for copying Notion files into the media library.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Media\CortextMedia;
use Cortext\Notion\MediaLibrary;
use Cortext\PostType\Document;
use WorDBless\BaseTestCase;

final class Test_Notion_Media_Library extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;
	use FakeNotionFiles;

	private MediaLibrary $library;

	private int $document_id;

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		$media = new CortextMedia();
		$media->register_taxonomy();
		add_action( 'add_attachment', array( $media, 'tag_if_from_cortext' ) );

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->install_fake_notion_files();

		wp_set_current_user(
			(int) wp_insert_user(
				array(
					'user_login' => uniqid( 'cortext_media_', false ),
					'user_pass'  => 'password',
					'role'       => 'administrator',
				)
			)
		);

		$this->library     = new MediaLibrary();
		$this->document_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_title'  => 'Doc',
				'post_status' => 'private',
			)
		);
	}

	public function tear_down(): void {
		remove_all_actions( 'add_attachment' );
		remove_all_filters( 'upload_size_limit' );
		$this->uninstall_fake_notion_files();
		wp_set_current_user( 0 );
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();

		parent::tear_down();
	}

	public function test_copies_a_notion_file_into_the_media_library(): void {
		$attachment_id = $this->library->copy( self::notion_file( 'photo.png' ), $this->document_id );

		$this->assertIsInt( $attachment_id );
		$this->assertSame( 'attachment', get_post_type( $attachment_id ) );
		$this->assertSame( $this->document_id, (int) get_post_field( 'post_parent', $attachment_id ) );
		$this->assertSame( 'image/png', get_post_mime_type( $attachment_id ) );
		$this->assertSame( 'http://example.org/wp-content/uploads/photo.png', wp_get_attachment_url( $attachment_id ) );
		$this->assertFileExists( (string) get_attached_file( $attachment_id ) );
		$this->assertTrue( has_term( CortextMedia::TERM, CortextMedia::TAXONOMY, $attachment_id ), 'The copy shows up as Cortext media.' );
		$this->assertFileDoesNotExist( $this->download_targets[0] );
	}

	public function test_a_file_in_an_export_is_never_read_from_outside_the_export(): void {
		$outside = wp_tempnam( 'outside.png' );
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents, WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode
		file_put_contents( $outside, base64_decode( 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' ) );

		$copied = $this->library->copy(
			array(
				'type' => 'file',
				'file' => array(
					'url'  => 'notion-export:Page/outside.png',
					'path' => $outside,
				),
			),
			$this->document_id
		);
		wp_delete_file( $outside );

		$this->assertInstanceOf( \WP_Error::class, $copied );
	}

	public function test_a_file_copied_before_is_reused_when_notion_signs_it_again(): void {
		$first = $this->library->copy( self::notion_file( 'photo.png', 'first' ), $this->document_id );

		$second = $this->library->copy( self::notion_file( 'photo.png', 'second' ), $this->document_id );

		$this->assertSame( $first, $second );
		$this->assertCount( 1, $this->file_downloads );
	}

	public function test_an_address_notion_no_longer_serves_is_an_error(): void {
		$this->expired_files = array( 'photo.png' );

		$result = $this->library->copy( self::notion_file( 'photo.png' ), $this->document_id );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_notion_media_expired', $result->get_error_code() );
		$this->assertFileDoesNotExist( $this->download_targets[0] );
		$this->assertSame( 0, $this->library->find( self::notion_file( 'photo.png' ) ) );
	}

	public function test_a_file_notion_lost_is_damaged(): void {
		$this->lost_files = array( 'photo.png' );

		$result = $this->library->copy( self::notion_file( 'photo.png' ), $this->document_id );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_notion_media_damaged', $result->get_error_code() );
		$this->assertSame( array( 'file_damaged', '' ), MediaLibrary::cause_of( $result ) );
	}

	public function test_a_file_that_is_not_what_its_name_says_is_damaged(): void {
		$this->damaged_files = array( 'cover.png' );

		$result = $this->library->copy( self::notion_file( 'cover.png' ), $this->document_id );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_notion_media_damaged', $result->get_error_code() );
		$this->assertFileDoesNotExist( $this->download_targets[0] );
	}

	public function test_a_file_over_the_upload_limit_is_an_error(): void {
		add_filter( 'upload_size_limit', static fn(): int => 10 );

		$result = $this->library->copy( self::notion_file( 'photo.png' ), $this->document_id );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertSame( 'cortext_notion_media_too_large', $result->get_error_code() );
		$this->assertFileDoesNotExist( $this->download_targets[0] );
	}

	public function test_a_file_type_the_site_does_not_accept_is_an_error(): void {
		$result = $this->library->copy( self::notion_file( 'installer.exe' ), $this->document_id );

		$this->assertInstanceOf( \WP_Error::class, $result );
		$this->assertFileDoesNotExist( $this->download_targets[0] );
	}

	public function test_someone_who_cannot_upload_files_gets_no_new_copy(): void {
		$first = $this->library->copy( self::notion_file( 'photo.png' ), $this->document_id );
		wp_set_current_user(
			(int) wp_insert_user(
				array(
					'user_login' => uniqid( 'cortext_media_', false ),
					'user_pass'  => 'password',
					'role'       => 'contributor',
				)
			)
		);

		$reused  = $this->library->copy( self::notion_file( 'photo.png', 'second' ), $this->document_id );
		$refused = $this->library->copy( self::notion_file( 'other.png' ), $this->document_id );

		$this->assertSame( $first, $reused, 'A copy made earlier can still be used.' );
		$this->assertInstanceOf( \WP_Error::class, $refused );
		$this->assertSame( 'cortext_notion_media_not_allowed', $refused->get_error_code() );
		$this->assertCount( 1, $this->file_downloads );
	}

	public function test_a_file_hosted_elsewhere_is_told_apart_by_its_whole_address(): void {
		$first  = $this->library->copy( self::external_file( 'https://images.test/photo?id=1' ), $this->document_id );
		$second = $this->library->copy( self::external_file( 'https://images.test/photo?id=2' ), $this->document_id );
		$again  = $this->library->copy( self::external_file( 'https://images.test/photo?id=1' ), $this->document_id );

		$this->assertIsInt( $first );
		$this->assertIsInt( $second );
		$this->assertNotSame( $first, $second );
		$this->assertSame( $first, $again );
		$this->assertSame( 'image/png', get_post_mime_type( $first ), 'An address without an extension is named after the image downloaded.' );
	}

	public function test_only_files_notion_hosts_count_as_hosted(): void {
		$this->assertTrue(
			MediaLibrary::is_hosted(
				array(
					'type' => 'file',
					'file' => array( 'url' => self::notion_file_url( 'photo.png' ) ),
				)
			)
		);
		$this->assertFalse(
			MediaLibrary::is_hosted(
				array(
					'type'     => 'external',
					'external' => array( 'url' => 'https://example.com/photo.png' ),
				)
			)
		);
		$this->assertFalse(
			MediaLibrary::is_hosted(
				array(
					'type'  => 'emoji',
					'emoji' => '📘',
				)
			)
		);
		$this->assertFalse( MediaLibrary::is_hosted( null ) );
	}
}
