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
use Cortext\Markdown\DocumentMarkdown;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderOrder;
use Cortext\Markdown\FolderPaths;
use Cortext\Markdown\FolderSync;
use Cortext\Markdown\FolderTemplates;
use Cortext\Markdown\Links;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\PostType\Template;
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
				foreach ( array( Document::POST_TYPE, Field::POST_TYPE, Template::POST_TYPE, 'attachment' ) as $type ) {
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

	/**
	 * Leaves the folder and what's known about it as the version without
	 * orders, views, colors, numbers and templates did.
	 *
	 * @param array<string,string> $also Lines another app had put in files.
	 */
	protected function age( array $also = array() ): void {
		foreach ( $this->files() as $path => $text ) {
			if ( str_contains( '/' . $path, '/.templates/' ) || str_ends_with( $path, '.order' ) ) {
				unlink( $this->root . '/' . $path );
			} elseif ( str_starts_with( $path, 'Books' ) ) {
				$this->put( $path, (string) preg_replace( '/^(color|views|view_defaults|ID):.*\n(?:  - .*\n)*/m', '', $text ) );
			}
		}
		@rmdir( $this->root . '/.templates' ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- May not be there.
		@rmdir( $this->root . '/Books/.templates' ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- May not be there.
		foreach ( $also as $path => $line ) {
			$this->put( $path, (string) preg_replace( '/\n---\n/', "\n$line\n---\n", $this->read( $path ), 1 ) );
		}
		delete_option( 'cortext_markdown_folder_format' );
		FolderOrder::forget();
		delete_post_meta_by_key( FolderTemplates::META );
		foreach ( $this->documents() as $id ) {
			$path = ( new FolderPaths() )->stored( $id );
			update_post_meta( $id, FolderSync::FILE_HASH, sha1( $this->read( $path ) ) );
			update_post_meta( $id, FolderSync::DB_HASH, ( new DocumentMarkdown( new Links( new FolderPaths(), $path ) ) )->fingerprint( get_post( $id ), true ) );
		}
		wp_cache_flush();
	}

	/**
	 * Every file of the folder, hidden ones too.
	 *
	 * @return array<string,string>
	 */
	protected function files(): array {
		$files = array();
		foreach ( new \RecursiveIteratorIterator( new \RecursiveDirectoryIterator( $this->root, \FilesystemIterator::SKIP_DOTS ) ) as $file ) {
			$files[ substr( $file->getPathname(), strlen( $this->root ) + 1 ) ] = (string) file_get_contents( $file->getPathname() );
		}
		ksort( $files );
		return $files;
	}

	protected function put( string $path, string $contents ): void {
		if ( ! is_dir( dirname( $this->root . '/' . $path ) ) ) {
			mkdir( dirname( $this->root . '/' . $path ), 0777, true );
		}
		file_put_contents( $this->root . '/' . $path, $contents );
	}

	/**
	 * An image in the media library, with its sizes.
	 *
	 * @param string $name      File name.
	 * @param int    $width     Width.
	 * @param int    $height    Height.
	 * @param int    $parent_id Document it was uploaded to.
	 */
	protected function image( string $name, int $width = 40, int $height = 30, int $parent_id = 0 ): int {
		$file  = wp_upload_bits( $name, null, self::png( $width, $height ) );
		$image = (int) wp_insert_attachment(
			array(
				'post_mime_type' => 'image/png',
				'post_title'     => $name,
			),
			$file['file'],
			$parent_id
		);
		require_once ABSPATH . 'wp-admin/includes/image.php';
		wp_update_attachment_metadata( $image, wp_generate_attachment_metadata( $image, $file['file'] ) );
		return $image;
	}

	/**
	 * A PNG image, different for each size.
	 *
	 * @param int $width  Width.
	 * @param int $height Height.
	 * @param int $color  Color.
	 */
	protected static function png( int $width, int $height, int $color = 0 ): string {
		$image = imagecreatetruecolor( $width, $height );
		imagefill( $image, 0, 0, $color );
		ob_start();
		imagepng( $image );
		return (string) ob_get_clean();
	}

	/**
	 * What's in the folder's `attachments`, hidden files too.
	 *
	 * @return string[]
	 */
	protected function attachments(): array {
		return array_values( array_filter( array_keys( $this->files() ), static fn( string $path ): bool => str_starts_with( $path, 'attachments/' ) ) );
	}

	/**
	 * Turns an order file upside down.
	 *
	 * @param string $path Path in the folder.
	 */
	protected function reverse( string $path ): void {
		$this->put( $path, implode( "\n", array_reverse( explode( "\n", trim( $this->read( $path ) ) ) ) ) . "\n" );
	}

	protected static function block( string|int $id = '{id}' ): string {
		$url = is_int( $id ) ? wp_get_attachment_url( $id ) : '{url}';
		return '<!-- wp:image {"id":' . $id . ',"sizeSlug":"full","linkDestination":"none"} --><figure class="wp-block-image size-full"><img src="' . $url . '" alt="Tram" class="wp-image-' . $id . '"/></figure><!-- /wp:image -->';
	}

	/**
	 * A document with some markup, where an image's ID and addresses go.
	 *
	 * @param string $title     Title.
	 * @param string $content   Block markup.
	 * @param int    $image     Image ID.
	 * @param int    $parent_id Page it's in.
	 */
	protected function with( string $title, string $content, int $image, int $parent_id = 0 ): int {
		$swap = array(
			'{id}'     => (string) $image,
			'{url}'    => (string) wp_get_attachment_url( $image ),
			'{large}'  => (string) wp_get_attachment_image_url( $image, 'large' ),
			'{medium}' => (string) wp_get_attachment_image_url( $image, 'medium' ),
		);
		$id   = $this->page( $title, 'Text.', $parent_id );
		$this->set_content( $id, strtr( $content, $swap ) );
		return $id;
	}

	protected function set_content( int $id, string $content ): void {
		$this->assertIsArray( Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'content' => $content ) ) );
		Folder::flush();
	}

	protected function count_images(): int {
		return count(
			get_posts(
				array(
					'post_type'   => 'attachment',
					'post_status' => 'any',
					'numberposts' => -1,
					'fields'      => 'ids',
				)
			)
		);
	}

	/**
	 * A small file of the kind its name says.
	 *
	 * @param string $name Name.
	 * @param int    $seed Changes what's in it, and its length.
	 */
	protected static function contents( string $name, int $seed = 0 ): string {
		$noise = str_repeat( chr( 65 + $seed ), 400 + $seed );
		$atom  = static fn( string $kind, string $data ): string => pack( 'N', 8 + strlen( $data ) ) . $kind . $data;
		switch ( pathinfo( $name, PATHINFO_EXTENSION ) ) {
			case 'pdf':
				return "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% $noise\ntrailer << /Root 1 0 R >>\n%%EOF\n";
			case 'zip':
				$file = pack( 'VvvvvvVVVvv', 0x04034b50, 20, 0, 0, 0, 0, crc32( $noise ), strlen( $noise ), strlen( $noise ), 5, 0 ) . 'a.txt' . $noise;
				$list = pack( 'VvvvvvvVVVvvvvvVV', 0x02014b50, 20, 20, 0, 0, 0, 0, crc32( $noise ), strlen( $noise ), strlen( $noise ), 5, 0, 0, 0, 0, 0, 0 ) . 'a.txt';
				return $file . $list . pack( 'VvvvvVVv', 0x06054b50, 0, 0, 1, 1, strlen( $list ), strlen( $file ), 0 );
			case 'mp4':
				return $atom( 'ftyp', "isom\0\0\2\0isomiso2avc1mp41" ) . $atom( 'moov', $atom( 'mvhd', str_repeat( "\0", 100 ) ) ) . $atom( 'mdat', $noise );
			case 'wav':
				return 'RIFF' . pack( 'V', 36 + 2 * strlen( $noise ) ) . 'WAVEfmt ' . pack( 'VvvVVvv', 16, 1, 1, 8000, 16000, 2, 16 ) . 'data' . pack( 'V', 2 * strlen( $noise ) ) . $noise . $noise;
			case 'mp3':
				return "ID3\3\0\0\0\0\0\0" . str_repeat( "\xFF\xFB\x90\x64" . str_repeat( "\0", 413 ), 6 + $seed );
		}
		return $noise;
	}

	/**
	 * Puts a file there that was saved a while ago.
	 *
	 * @param string $path Path in the folder.
	 * @param string $like Name of the kind of file, when it isn't the path's.
	 * @param string $also More to put in a PDF.
	 * @param int    $seed Changes what's in it.
	 */
	protected function bring( string $path, string $like = '', string $also = '', int $seed = 0 ): void {
		$contents = str_contains( $path, '.png' ) ? self::png( 80, 60 ) : self::contents( '' === $like ? $path : $like, $seed );
		$this->put( $path, '' === $also ? $contents : str_replace( '%%EOF', $also . "\n%%EOF", $contents ) );
		touch( $this->root . '/' . $path, time() - 60 );
	}

	/**
	 * Adds a file to the media library.
	 *
	 * @param string $name      Name.
	 * @param int    $parent_id Document it's uploaded to.
	 */
	protected function upload( string $name, int $parent_id = 0 ): int {
		require_once ABSPATH . 'wp-admin/includes/image.php';
		require_once ABSPATH . 'wp-admin/includes/media.php';
		if ( str_ends_with( $name, '.png' ) ) {
			return $this->image( $name, 80, 60, $parent_id );
		}
		$file = wp_upload_bits( $name, null, self::contents( $name ) );
		$id   = wp_insert_attachment(
			array(
				'post_mime_type' => $file['type'],
				'post_title'     => pathinfo( $name, PATHINFO_FILENAME ),
				'post_status'    => 'inherit',
			),
			$file['file'],
			$parent_id
		);
		wp_update_attachment_metadata( $id, wp_generate_attachment_metadata( $id, $file['file'] ) );
		return $id;
	}

	protected function files_field( int $collection ): int {
		$field = Abilities::dispatch(
			'POST',
			'/cortext/v1/collections/' . $collection . '/fields',
			array(
				'title' => 'Tickets',
				'type'  => 'files',
			)
		);
		( new Document() )->register_field_meta();
		return (int) $field['id'];
	}
}
