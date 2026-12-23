<?php
/**
 * Why a file a document uses can't be deleted, on each screen that can.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

require_once __DIR__ . '/folder-test-case.php';

use Cortext\Abilities\Abilities;
use Cortext\Markdown\Folder;
use Cortext\Templates;
use RuntimeException;

final class Test_Folder_Kept_Files extends Folder_Test_Case {

	private int $editor = 0;

	protected function tearDown(): void {
		remove_all_filters( 'wp_doing_ajax' );
		remove_all_filters( 'wp_die_handler' );
		remove_all_filters( 'wp_die_ajax_handler' );
		$_REQUEST = array();
		set_current_screen( 'front' );
		wp_set_current_user( 1 );
		if ( $this->editor > 0 ) {
			require_once ABSPATH . 'wp-admin/includes/user.php';
			wp_delete_user( $this->editor );
		}
		parent::tearDown();
	}

	/** Privacy: what someone can't open isn't named, counted or hinted at. */
	public function test_a_document_someone_cannot_open_is_never_mentioned(): void {
		$image = $this->image( 'tram.png' );
		$this->with( 'Secret plan', self::block(), $image );
		$open = $this->with( 'Open', self::block(), $image );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $open, array( 'status' => 'publish' ) );
		$this->start();
		$this->as_editor();
		$this->assertFalse( current_user_can( 'read_post', $this->id( 'Secret plan' ) ) );

		$this->assertSame( '“Open” uses this image. Remove it from there before deleting it.', $this->refusal( $image )->get_error_message() );

		wp_set_current_user( 1 );
		$this->edit( $open, 'No image.' );
		wp_set_current_user( $this->editor );
		$error = $this->refusal( $image );
		$this->assertSame( array( 'rest_cannot_delete', 'The post cannot be deleted.', array( 'status' => 500 ) ), array( $error->get_error_code(), $error->get_error_message(), $error->get_error_data() ), 'As WordPress says it.' );
		$this->assertSame( '0', $this->in_ajax( $image ) );
		$this->assertSame( '', $this->on_screen( $image ) );
	}

	public function test_it_names_a_document_and_counts_the_rest(): void {
		$image = $this->image( 'tram.png' );
		$this->with( 'Trip to <em>Lisbon</em> &amp; back', self::block(), $image );
		$this->start();
		$error = $this->refusal( $image );
		$this->assertSame( array( 'status' => 409 ), $error->get_error_data() );
		$this->assertSame( '“Trip to Lisbon & back” uses this image. Remove it from there before deleting it.', $error->get_error_message() );

		$this->with( 'Second', self::block(), $image );
		$this->assertStringContainsString( '& back” and 1 more document use this image.', $this->refusal( $image )->get_error_message() );
		$this->with( 'Third', self::block(), $image );
		$this->assertStringContainsString( '& back” and 2 more documents use this image. Remove it from all of them before deleting it.', $this->refusal( $image )->get_error_message() );
	}

	public function test_other_files_and_templates(): void {
		$plan  = $this->upload( 'plan.pdf' );
		$books = $this->collection( 'Books' );
		( new Templates() )->create(
			array(
				'kind'          => Templates::KIND_ROW,
				'collection_id' => $books,
				'title'         => 'Novel',
				'content'       => '<!-- wp:paragraph --><p><a href="' . wp_get_attachment_url( $plan ) . '">it</a></p><!-- /wp:paragraph -->',
			)
		);
		$this->start();
		$this->assertSame( 'The template “Novel” uses this file. Remove it from there before deleting it.', $this->refusal( $plan )->get_error_message() );
	}

	/** The rule itself is as it was: the trash doesn't keep a file. */
	public function test_it_says_when_to_look_in_the_archive_and_the_trash_keeps_nothing(): void {
		$image = $this->image( 'tram.png' );
		$old   = $this->with( 'Old', self::block(), $image );
		$new   = $this->with( 'New', self::block(), $image );
		$this->start();
		Abilities::dispatch( 'POST', '/cortext/v1/documents/' . $old . '/archive' );
		$this->assertSame( 'crtxt_archived', get_post_status( $old ) );
		$this->assertSame( '“New” and 1 more document use this image. Remove it from all of them before deleting it. Look in the archive too.', $this->refusal( $image )->get_error_message() );
		wp_trash_post( $new );
		$this->assertSame( '“Old” uses this image. Remove it from there before deleting it. It’s in the archive, so unarchive it first.', $this->refusal( $image )->get_error_message() );
		Abilities::dispatch( 'POST', '/cortext/v1/documents/' . $old . '/unarchive' );
		wp_trash_post( $old );
		$this->assertNotInstanceOf( \WP_Error::class, Abilities::dispatch( 'DELETE', '/wp/v2/media/' . $image, array( 'force' => true ) ) );
	}

	/** Someone can choose the folder and then delete without a reload. */
	public function test_the_media_window_is_ready_before_there_is_a_folder(): void {
		$ready = array( \Cortext\Markdown\KeptFiles::class, 'explain_in_media_window' );
		remove_action( 'wp_enqueue_media', $ready );
		$this->assertSame( '', Folder::root() );
		( new Folder() )->watch();
		$this->assertSame( 10, has_action( 'wp_enqueue_media', $ready ) );
	}

	public function test_the_media_window_and_the_media_screen_say_it_too(): void {
		$image = $this->image( 'tram.png' );
		$this->with( 'Trip <b>one</b> & two', self::block(), $image );
		$this->start();
		$says = '“Trip one & two” uses this image. Remove it from there before deleting it.';
		$this->assertSame(
			array(
				'success' => false,
				'data'    => array(
					'message' => $says,
					'file'    => 'tram.png',
				),
			),
			json_decode( $this->in_ajax( $image ), true )
		);
		$this->assertSame( esc_html( $says ), $this->on_screen( $image ) );
		$this->assertSame( esc_html( 'tram.png: ' . $says ), $this->on_screen( $image, array( $image, 1 ) ) );
		$this->assertFileExists( (string) get_attached_file( $image ) );
	}

	private function as_editor(): void {
		$this->editor = (int) wp_insert_user(
			array(
				'user_login' => 'editor-' . wp_generate_password( 6, false ),
				'user_pass'  => wp_generate_password(),
				'role'       => 'editor',
			)
		);
		// Someone who can delete media and not read others' private documents.
		$user = get_user_by( 'id', $this->editor );
		foreach ( array( 'read_private_posts', 'read_private_pages' ) as $capability ) {
			$user->add_cap( $capability, false );
		}
		wp_set_current_user( $this->editor );
	}

	private function id( string $title ): int {
		return (int) current( array_filter( $this->documents(), static fn( int $id ): bool => get_post( $id )->post_title === $title ) );
	}

	private function refusal( int $id ): \WP_Error {
		$error = Abilities::dispatch( 'DELETE', '/wp/v2/media/' . $id, array( 'force' => true ) );
		$this->assertInstanceOf( \WP_Error::class, $error );
		return $error;
	}

	/**
	 * What the media window gets.
	 *
	 * @param int $id Attachment ID.
	 */
	private function in_ajax( int $id ): string {
		$_REQUEST = array(
			'action' => 'delete-post',
			'id'     => (string) $id,
		);
		add_filter( 'wp_doing_ajax', '__return_true' );
		$stop = static function (): void {
			throw new RuntimeException( 'done' );
		};
		add_filter( 'wp_die_ajax_handler', static fn() => $stop );
		ob_start();
		try {
			echo wp_delete_post( $id ) ? '1' : '0';
		} catch ( RuntimeException $e ) {
			$this->assertSame( 'done', $e->getMessage() );
		}
		remove_all_filters( 'wp_doing_ajax' );
		$_REQUEST = array();
		return (string) ob_get_clean();
	}

	/**
	 * What WordPress's Media screen says, or empty for its own text.
	 *
	 * @param int   $id    Attachment ID.
	 * @param int[] $media Files deleted at once.
	 */
	private function on_screen( int $id, array $media = array() ): string {
		set_current_screen( 'upload' );
		$GLOBALS['pagenow'] = 'upload.php'; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- As on that screen.
		$_REQUEST           = array( 'action' => 'delete' ) + ( array() === $media ? array() : array( 'media' => $media ) );
		$say                = static function ( $message ): void {
			throw new RuntimeException( $message ); // phpcs:ignore WordPress.Security.EscapeOutput.ExceptionNotEscaped -- Compared, not shown.
		};
		add_filter( 'wp_die_handler', static fn() => $say );
		try {
			$this->assertFalse( wp_delete_attachment( $id ) );
			return '';
		} catch ( RuntimeException $e ) {
			return $e->getMessage();
		} finally {
			$_REQUEST           = array();
			$GLOBALS['pagenow'] = 'index.php'; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- Back to how it was.
			set_current_screen( 'front' );
		}
	}
}
