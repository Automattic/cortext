<?php
/**
 * What the folder's integration tests share: a real temporary folder, and
 * documents made through the routes the app uses.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Abilities\Abilities;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderSync;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use PHPUnit\Framework\TestCase;

abstract class Folder_Test_Case extends TestCase {

	protected string $root;

	protected function setUp(): void {
		parent::setUp();
		wp_set_current_user( 1 );
		$this->root = sys_get_temp_dir() . '/cortext-folder-' . wp_generate_password( 8, false );
		mkdir( $this->root );
		update_option( 'cortext_experiments', array( Folder::EXPERIMENT => true ) );
	}

	protected function tearDown(): void {
		Folder::paused(
			static function (): void {
				foreach ( array( Document::POST_TYPE, Field::POST_TYPE ) as $type ) {
					foreach ( get_posts(
						array(
							'post_type'   => $type,
							'post_status' => array( 'any', 'trash', 'auto-draft' ),
							'numberposts' => -1,
							'fields'      => 'ids',
						)
					) as $id ) {
						wp_delete_post( $id, true );
					}
				}
			}
		);
		Folder::stop();
		delete_option( 'cortext_experiments' );
		foreach ( array( $this->root, $this->root . '-away' ) as $dir ) {
			$this->remove( $dir );
		}
		parent::tearDown();
	}

	protected function collection( string $title ): int {
		$created = Abilities::dispatch(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'              => $title,
				'status'             => 'private',
				'cortext_collection' => true,
			)
		);
		$this->assertIsArray( $created );
		return (int) $created['id'];
	}

	protected function start(): void {
		Folder::choose( $this->root, 1 );
		( new FolderSync() )->start( true );
		Folder::flush();
	}

	protected function sync(): void {
		( new FolderSync() )->sync();
		Folder::flush();
	}

	protected function ingest( string ...$paths ): void {
		( new FolderSync() )->ingest( $paths );
		Folder::flush();
	}

	protected function page( string $title, string $text, int $parent_id = 0 ): int {
		$created = Abilities::dispatch(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'   => $title,
				'status'  => 'private',
				'parent'  => $parent_id,
				'content' => self::paragraph( $text ),
			)
		);
		$this->assertIsArray( $created );
		return (int) $created['id'];
	}

	protected function edit( int $id, string $text ): void {
		$saved = Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'content' => self::paragraph( $text ) ) );
		$this->assertIsArray( $saved );
		Folder::flush();
	}

	protected static function paragraph( string $text ): string {
		return '<!-- wp:paragraph --><p>' . $text . '</p><!-- /wp:paragraph -->';
	}

	protected function read( string $path ): string {
		return (string) file_get_contents( $this->root . '/' . $path );
	}

	protected function append( string $path, string $text ): void {
		file_put_contents( $this->root . '/' . $path, "\n" . $text . "\n", FILE_APPEND );
	}

	/**
	 * Every document that isn't in the trash.
	 *
	 * @return int[]
	 */
	protected function documents(): array {
		return get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'numberposts' => -1,
				'fields'      => 'ids',
				'orderby'     => 'ID',
				'order'       => 'ASC',
			)
		);
	}

	protected function remove( string $dir ): void {
		if ( ! is_dir( $dir ) ) {
			return;
		}
		foreach ( array_diff( scandir( $dir ), array( '.', '..' ) ) as $entry ) {
			$path = $dir . '/' . $entry;
			is_dir( $path ) ? $this->remove( $path ) : unlink( $path );
		}
		rmdir( $dir );
	}
}
