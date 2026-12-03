<?php
/**
 * A Notion export file someone uploaded to import.
 *
 * The file comes in chunks, since an export is often bigger than the site
 * takes in one upload, and is unpacked a few seconds at a time for the same
 * reason. It lives in its own folder under the uploads directory, named
 * with a random id and closed to browsing, until a day after it was last
 * used. Each unpacked file is stored under the hash of its path as plain
 * text, so nothing in an export can run or show as a page on the site,
 * whatever the web server does with the folder.
 *
 * Notion names each page's file after its title and id (`Title <id>.html`)
 * and puts what's in a page in a folder named after the page. A database
 * also comes as a CSV file of its rows. The index made after unpacking
 * reads those names, so the import can find any page by its id.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion\Export;

defined( 'ABSPATH' ) || exit;

use Cortext\Notion\BlockConverter;
use WP_Error;
use ZipArchive;

final class Export {

	/**
	 * Option holding an export's state, followed by its id.
	 */
	private const OPTION_PREFIX = 'cortext_notion_export_';

	/**
	 * Folder under the uploads directory that holds every export.
	 */
	private const DIRECTORY = 'cortext-imports';

	/**
	 * What a file of a page or database is named: its title, its id, and
	 * an extension. A database's CSV may end in `_all` too, for the file
	 * with every row rather than its view's.
	 */
	private const ITEM_FILE = '/^(.*) ([0-9a-f]{32})(_all)?\.(html|md|csv)$/i';

	/**
	 * Hook that deletes an export nobody used for a day.
	 */
	public const EXPIRE_HOOK = 'cortext_notion_export_expire';

	/**
	 * Seconds an export is kept after it was last used.
	 */
	private const LIFETIME = DAY_IN_SECONDS;

	/**
	 * Biggest export taken by default, in bytes.
	 */
	private const MAX_BYTES = 2 * GB_IN_BYTES;

	/**
	 * How many times its own size an export may take once unpacked. Pages
	 * shrink a lot in a ZIP file, images hardly at all.
	 */
	private const UNPACKED_RATIO = 3;

	/**
	 * The biggest export the site takes, in bytes.
	 */
	public static function max_bytes(): int {
		/**
		 * Filters the biggest Notion export file the site takes, in bytes.
		 * Unpacked, an export may take three times as much.
		 *
		 * @param int $bytes Size limit.
		 */
		return (int) apply_filters( 'cortext_notion_export_max_bytes', self::MAX_BYTES );
	}

	/**
	 * Export id, also the name of its folder.
	 *
	 * @var string
	 */
	private string $id;

	/**
	 * Upload and unpacking progress, saved in the export's option.
	 *
	 * @var array
	 */
	private array $state;

	private function __construct( string $id, array $state ) {
		$this->id    = $id;
		$this->state = $state;
	}

	/**
	 * Starts an upload for the current user.
	 *
	 * @param int $size Bytes the upload will send.
	 * @return Export|WP_Error
	 */
	public static function create( int $size ) {
		$id     = wp_generate_uuid4();
		$folder = self::root() . '/' . $id;
		if ( ! wp_mkdir_p( $folder . '/files' ) ) {
			return new WP_Error( 'cortext_notion_export_no_folder', __( 'Couldn\'t make a folder for the export.', 'cortext' ), array( 'status' => 500 ) );
		}
		self::close_to_browsing();

		$export = new self(
			$id,
			array(
				'owner'       => get_current_user_id(),
				'size'        => max( 0, $size ),
				'received'    => 0,
				'status'      => 'uploading',
				'queue'       => array( 'export.zip' ),
				'entry'       => 0,
				// Whether the file holds Notion's parts rather than pages,
				// once that's known.
				'parts'       => null,
				'unpacked'    => 0,
				'parts_bytes' => 0,
				'touched'     => time(),
			)
		);
		$export->save();
		wp_schedule_single_event( time() + self::LIFETIME, self::EXPIRE_HOOK, array( $id ) );

		return $export;
	}

	/**
	 * An export the current user uploaded, or null.
	 *
	 * @param string $id Export id.
	 */
	public static function load( string $id ): ?self {
		if ( ! wp_is_uuid( $id, 4 ) ) {
			return null;
		}
		$state = get_option( self::OPTION_PREFIX . $id );
		if ( ! is_array( $state ) || get_current_user_id() !== (int) $state['owner'] ) {
			return null;
		}
		return new self( $id, $state );
	}

	public function id(): string {
		return $this->id;
	}

	public function status(): string {
		return (string) $this->state['status'];
	}

	public function received(): int {
		return (int) $this->state['received'];
	}

	/**
	 * Adds the next chunk of the file.
	 *
	 * @param string $chunk  Path of the uploaded chunk.
	 * @param int    $offset Where the chunk starts in the file. A chunk sent
	 *                       again after a dropped connection starts before
	 *                       the end of what came in; it replaces what's
	 *                       there.
	 * @return true|WP_Error
	 */
	public function append( string $chunk, int $offset ) {
		$bytes = (int) filesize( $chunk );
		if ( 'unpacking' === $this->state['status'] && $offset + $bytes === $this->state['size'] ) {
			// The last chunk again, after its answer got lost.
			return true;
		}
		if ( 'uploading' !== $this->state['status'] ) {
			return new WP_Error( 'cortext_notion_export_uploaded', __( 'The export was uploaded already.', 'cortext' ), array( 'status' => 409 ) );
		}
		if ( $offset < 0 || $offset > $this->received() ) {
			return new WP_Error( 'cortext_notion_export_gap', __( 'A part of the export is missing. Upload it again.', 'cortext' ), array( 'status' => 409 ) );
		}
		if ( $offset + $bytes > $this->state['size'] ) {
			return new WP_Error( 'cortext_notion_export_too_long', __( 'The export is bigger than its upload said.', 'cortext' ), array( 'status' => 400 ) );
		}

		$archive = $this->folder() . '/export.zip';
		// phpcs:disable WordPress.WP.AlternativeFunctions -- Appending to a file has no WP_Filesystem equivalent.
		$out = fopen( $archive, file_exists( $archive ) ? 'r+b' : 'wb' );
		$in  = fopen( $chunk, 'rb' );
		if ( false === $out || false === $in ) {
			return new WP_Error( 'cortext_notion_export_unwritable', __( 'Couldn\'t save the export.', 'cortext' ), array( 'status' => 500 ) );
		}
		fseek( $out, $offset );
		$copied = stream_copy_to_stream( $in, $out );
		ftruncate( $out, $offset + (int) $copied );
		fclose( $in );
		fclose( $out );
		// phpcs:enable
		if ( $copied !== $bytes ) {
			return new WP_Error( 'cortext_notion_export_unwritable', __( 'Couldn\'t save the export. The site may be out of disk space.', 'cortext' ), array( 'status' => 507 ) );
		}

		$this->state['received'] = $offset + $bytes;
		if ( $this->state['received'] === $this->state['size'] ) {
			$this->state['status'] = 'unpacking';
		}
		$this->save();
		return true;
	}

	/**
	 * Unpacks the uploaded file until it's done or the time is up. Notion
	 * splits a big export into several files inside the one it sends;
	 * those are unpacked in turn. Entries that would lead outside the
	 * export are left out. Each file's path is noted, for the index. An
	 * export that would take more than its share of disk once unpacked
	 * stops there.
	 *
	 * @param float $deadline When to stop, as `microtime( true )`.
	 * @return bool|WP_Error True once everything is unpacked and indexed.
	 */
	public function unpack( float $deadline ) {
		if ( 'ready' === $this->state['status'] ) {
			return true;
		}
		if ( 'unpacking' !== $this->state['status'] ) {
			return new WP_Error( 'cortext_notion_export_incomplete', __( 'The export hasn\'t finished uploading.', 'cortext' ), array( 'status' => 409 ) );
		}
		if ( ! class_exists( ZipArchive::class ) ) {
			return new WP_Error( 'cortext_notion_export_no_zip', __( 'This site can\'t open ZIP files. Ask your host to turn on PHP\'s zip extension.', 'cortext' ), array( 'status' => 500 ) );
		}

		$folder = $this->folder();
		while ( array() !== $this->state['queue'] ) {
			$file = $folder . '/' . $this->state['queue'][0];
			$zip  = new ZipArchive();
			if ( true !== $zip->open( $file ) ) {
				return $this->fail( __( 'This file isn\'t a ZIP file. Export from Notion again and upload the file it gives you.', 'cortext' ) );
			}

			// Notion's parts sit alone at the top of the file it sends.
			$this->state['parts'] ??= self::only_parts( $zip );
			$parts                  = 'export.zip' === $this->state['queue'][0] && $this->state['parts'];

			$entries = $zip->count();
			for ( $i = (int) $this->state['entry']; $i < $entries; $i++ ) {
				if ( microtime( true ) >= $deadline && $i > (int) $this->state['entry'] ) {
					$this->state['entry'] = $i;
					$zip->close();
					$this->save();
					return false;
				}
				$name = (string) $zip->getNameIndex( $i );
				if ( $parts ) {
					// A part counts toward the cap before it's written, as
					// its pages do once unpacked.
					$this->state['parts_bytes'] += (int) ( $zip->statIndex( $i )['size'] ?? 0 );
					if ( $this->state['parts_bytes'] > self::UNPACKED_RATIO * self::max_bytes() ) {
						$zip->close();
						return $this->fail( __( 'This export is too big for the site once unpacked. Export fewer pages at a time.', 'cortext' ) );
					}
					$part = 'part-' . $i . '.zip';
					if ( ! self::extract( $zip, $i, $folder . '/' . $part ) ) {
						return $this->unpack_failed( $zip );
					}
					$this->state['queue'][] = $part;
					continue;
				}
				$path = self::safe_path( $name );
				if ( null === $path || str_ends_with( $name, '/' ) ) {
					continue;
				}
				// Only what lands in the export counts, not Notion's parts.
				$this->state['unpacked'] += (int) ( $zip->statIndex( $i )['size'] ?? 0 );
				if ( $this->state['unpacked'] > self::UNPACKED_RATIO * self::max_bytes() ) {
					$zip->close();
					return $this->fail( __( 'This export is too big for the site once unpacked. Export fewer pages at a time.', 'cortext' ) );
				}
				if ( ! self::extract( $zip, $i, $this->stored( $path ) ) ) {
					return $this->unpack_failed( $zip );
				}
				file_put_contents( $folder . '/entries.txt', $path . "\n", FILE_APPEND ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
			}
			$zip->close();

			wp_delete_file( $file );
			array_shift( $this->state['queue'] );
			$this->state['entry'] = 0;
			$this->save();
		}

		$index = $this->build_index();
		if ( is_wp_error( $index ) ) {
			return $this->fail( $index->get_error_message() );
		}
		$this->state['status'] = 'ready';
		$this->save();
		return true;
	}

	/**
	 * What was found in the export: its format, the pages and databases in
	 * it, and the ones at the top, which each import as one job.
	 *
	 * @return array{format:string,items:array,roots:string[]}
	 */
	public function index(): array {
		$index = json_decode( $this->read( 'index.json' ), true );
		return is_array( $index ) ? $index : array(
			'format' => '',
			'items'  => array(),
			'roots'  => array(),
		);
	}

	/**
	 * The full path of a file in the export, or null when the path leads
	 * outside it or there's no such file.
	 *
	 * @param string $relative Path within the export, with `/` between
	 *                         folders.
	 */
	public function path( string $relative ): ?string {
		$relative = self::safe_path( $relative );
		if ( null === $relative ) {
			return null;
		}
		$path = $this->stored( $relative );
		return is_file( $path ) ? $path : null;
	}

	/**
	 * Where a file of the export is stored: under the hash of its path, as
	 * plain text.
	 *
	 * @param string $relative Path within the export.
	 */
	private function stored( string $relative ): string {
		return $this->folder() . '/files/' . sha1( $relative ) . '.txt';
	}

	/**
	 * A file the import keeps next to the export's files, or an empty
	 * string when there's none.
	 *
	 * @param string $name File name, without folders.
	 */
	public function read( string $name ): string {
		$path = $this->folder() . '/' . wp_basename( $name );
		return is_file( $path ) ? (string) file_get_contents( $path ) : ''; // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents
	}

	/**
	 * Saves a file the import keeps next to the export's files.
	 *
	 * @param string $name     File name, without folders.
	 * @param string $contents What it holds.
	 */
	public function write( string $name, string $contents ): bool {
		return false !== file_put_contents( $this->folder() . '/' . wp_basename( $name ), $contents ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
	}

	/**
	 * Keeps the export another day, as long as an import uses it.
	 */
	public function touch(): void {
		if ( time() - (int) $this->state['touched'] > HOUR_IN_SECONDS ) {
			$this->state['touched'] = time();
			$this->save();
		}
	}

	/**
	 * Deletes the export and its files.
	 */
	public function delete(): void {
		self::remove( $this->id );
	}

	/**
	 * Deletes an export nobody used for a day, or checks again later when
	 * an import used it since.
	 *
	 * @param string $id Export id.
	 */
	public static function expire( string $id ): void {
		$state = get_option( self::OPTION_PREFIX . $id );
		if ( is_array( $state ) && time() - (int) $state['touched'] < self::LIFETIME ) {
			wp_schedule_single_event( (int) $state['touched'] + self::LIFETIME, self::EXPIRE_HOOK, array( $id ) );
			return;
		}
		self::remove( $id );
	}

	/**
	 * Whether a path is a file inside some export, so a file object can
	 * name it as what to copy into the media library.
	 *
	 * @param string $path Full path.
	 */
	public static function holds( string $path ): bool {
		$root = realpath( self::root() );
		$real = realpath( $path );
		return false !== $root && false !== $real && str_starts_with( $real, $root . DIRECTORY_SEPARATOR ) && is_file( $real );
	}

	private function folder(): string {
		return self::root() . '/' . $this->id;
	}

	private static function root(): string {
		return wp_upload_dir( null, false )['basedir'] . '/' . self::DIRECTORY;
	}

	private function save(): void {
		update_option( self::OPTION_PREFIX . $this->id, $this->state, false );
	}

	/**
	 * Turns the export down. Nothing can import from it, so its files go
	 * right away instead of taking room for a day.
	 *
	 * @param string $message Why, for the person who uploaded it.
	 */
	private function fail( string $message ): WP_Error {
		self::remove( $this->id );
		return new WP_Error( 'cortext_notion_export_unreadable', $message, array( 'status' => 400 ) );
	}

	/**
	 * Reads the unpacked files' paths into `index.json`: each page and
	 * database by id, with its title, file, kind and the page it's in.
	 *
	 * @return true|WP_Error
	 */
	private function build_index() {
		$files = array_values( array_unique( array_filter( explode( "\n", $this->read( 'entries.txt' ) ) ) ) );
		sort( $files );

		$html     = array();
		$markdown = array();
		$csv      = array();
		foreach ( $files as $file ) {
			if ( ! preg_match( self::ITEM_FILE, wp_basename( $file ), $matches ) ) {
				continue;
			}
			$id = (string) BlockConverter::normalize_id( $matches[2] );
			switch ( strtolower( $matches[4] ) ) {
				case 'html':
					$html[ $id ] = array( $file, $matches[1] );
					break;
				case 'md':
					$markdown[ $id ] = array( $file, $matches[1] );
					break;
				default:
					// The file with every row wins over its view's.
					if ( '' !== $matches[3] || ! isset( $csv[ $id ] ) ) {
						$csv[ $id ] = array( $file, $matches[1] );
					}
			}
		}

		if ( array() === $html && array() === $markdown ) {
			return new WP_Error( 'cortext_notion_export_empty', __( 'No Notion pages were found in this file. Export from Notion again and upload the file it gives you.', 'cortext' ) );
		}
		if ( array() === $html ) {
			return new WP_Error( 'cortext_notion_export_markdown', __( 'This is a Markdown export. Export from Notion again and pick HTML as the format.', 'cortext' ) );
		}

		// A page's folder holds what's in it, so each folder leads back to
		// the page or database it belongs to.
		$items   = array();
		$folders = array();
		foreach ( $html + $csv as $id => list( $file, $title ) ) {
			$database                                    = isset( $csv[ $id ] );
			$items[ $id ]                                = array(
				'title' => $title,
				'file'  => $html[ $id ][0] ?? '',
				'csv'   => $database ? $csv[ $id ][0] : '',
				'kind'  => $database ? 'database' : 'page',
				'in'    => '',
			);
			$folders[ self::folder_of( $file, $title ) ] = $id;
		}
		$roots = array();
		foreach ( $items as $id => &$item ) {
			$parent     = $folders[ dirname( '' === $item['file'] ? $item['csv'] : $item['file'] ) ] ?? '';
			$item['in'] = $parent;
			if ( '' !== $parent && 'database' === $items[ $parent ]['kind'] ) {
				$item['kind'] = 'row';
			}
			if ( '' === $parent ) {
				$roots[] = $id;
			}
		}
		unset( $item );

		$index = array(
			'format' => 'html',
			'items'  => $items,
			'roots'  => $roots,
		);
		if ( ! $this->write( 'index.json', (string) wp_json_encode( $index ) ) ) {
			return new WP_Error( 'cortext_notion_export_unwritable', __( 'Couldn\'t save the export.', 'cortext' ) );
		}
		return true;
	}

	/**
	 * The folder that holds what's in a page: next to its file, named after
	 * its title.
	 *
	 * @param string $file  The page's file.
	 * @param string $title Title in its file name.
	 */
	private static function folder_of( string $file, string $title ): string {
		$dir = dirname( $file );
		return '.' === $dir ? $title : $dir . '/' . $title;
	}

	/**
	 * Whether a file holds nothing but other ZIP files at its top: the
	 * parts Notion splits a big export into.
	 *
	 * @param ZipArchive $zip Open archive.
	 */
	private static function only_parts( ZipArchive $zip ): bool {
		$entries = $zip->count();
		for ( $i = 0; $i < $entries; $i++ ) {
			$name = (string) $zip->getNameIndex( $i );
			if ( str_contains( $name, '/' ) || ! str_ends_with( strtolower( $name ), '.zip' ) ) {
				return false;
			}
		}
		return $entries > 0;
	}

	/**
	 * Writes an entry of the archive to a file, whole.
	 *
	 * @param ZipArchive $zip    Open archive.
	 * @param int        $index  Entry.
	 * @param string     $target File to write.
	 * @return bool Whether every byte of the entry was written.
	 */
	private static function extract( ZipArchive $zip, int $index, string $target ): bool {
		$in   = $zip->getStream( (string) $zip->getNameIndex( $index ) );
		$size = (int) ( $zip->statIndex( $index )['size'] ?? 0 );
		// phpcs:disable WordPress.WP.AlternativeFunctions -- Streaming out of the archive has no WP_Filesystem equivalent.
		$out = fopen( $target, 'wb' );
		if ( false === $in || false === $out ) {
			return false;
		}
		$copied = stream_copy_to_stream( $in, $out );
		fclose( $in );
		fclose( $out );
		// phpcs:enable
		return $copied === $size;
	}

	/**
	 * Stops unpacking an entry that couldn't be written whole.
	 *
	 * @param ZipArchive $zip Archive being unpacked.
	 */
	private function unpack_failed( ZipArchive $zip ): WP_Error {
		$zip->close();
		return $this->fail( __( 'Couldn\'t unpack the export. The site may be out of disk space.', 'cortext' ) );
	}

	/**
	 * A path inside the export as written in the archive or a page, or null
	 * when it would lead outside it.
	 *
	 * @param string $path Path with `/` or `\` between folders.
	 */
	private static function safe_path( string $path ): ?string {
		$path = str_replace( '\\', '/', $path );
		if ( '' === $path || str_contains( $path, "\0" ) || str_starts_with( $path, '/' ) || preg_match( '#^[a-z]:#i', $path ) ) {
			return null;
		}
		$parts = array();
		foreach ( explode( '/', $path ) as $part ) {
			if ( '..' === $part ) {
				if ( array() === $parts ) {
					return null;
				}
				array_pop( $parts );
			} elseif ( '' !== $part && '.' !== $part ) {
				$parts[] = $part;
			}
		}
		return array() === $parts ? null : implode( '/', $parts );
	}

	/**
	 * Keeps browsers out of the exports: an empty index for directory
	 * listings, and a rule Apache follows for everything else.
	 */
	private static function close_to_browsing(): void {
		$root = self::root();
		// phpcs:disable WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
		if ( ! file_exists( $root . '/index.php' ) ) {
			file_put_contents( $root . '/index.php', "<?php\n// Silence is golden.\n" );
		}
		if ( ! file_exists( $root . '/.htaccess' ) ) {
			file_put_contents( $root . '/.htaccess', "Require all denied\n" );
		}
		// phpcs:enable
	}

	private static function remove( string $id ): void {
		delete_option( self::OPTION_PREFIX . $id );
		if ( ! wp_is_uuid( $id, 4 ) ) {
			return;
		}
		$folder = self::root() . '/' . $id;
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
				wp_delete_file( $file->getPathname() );
			}
		}
		rmdir( $folder ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir
	}
}
