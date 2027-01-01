<?php
/**
 * A ZIP file someone uploaded to import.
 *
 * The file comes in chunks, since an export is often bigger than the site
 * takes in one upload, and is unpacked a few seconds at a time for the same
 * reason. It lives in its own folder under the uploads directory, named
 * with a random id and closed to browsing, until a day after it was last
 * used. Each unpacked file is stored under the hash of its path as plain
 * text, so nothing in an export can run or show as a page on the site,
 * whatever the web server does with the folder.
 *
 * Symbolic links are never followed or made, and each entry is checked
 * against the size and checksum the archive gives for it. What to do about
 * one that fails is up to each importer.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Import;

defined( 'ABSPATH' ) || exit;

use WP_Error;
use ZipArchive;

abstract class Upload {

	/**
	 * Option holding an upload's state, followed by its id. Each importer
	 * has its own.
	 */
	protected const OPTION_PREFIX = '';

	/**
	 * Hook that deletes an upload nobody used for a day. Each importer has
	 * its own.
	 */
	public const EXPIRE_HOOK = '';

	/**
	 * Folder under the uploads directory that holds every upload.
	 */
	private const DIRECTORY = 'cortext-imports';

	/**
	 * Seconds an upload is kept after it was last used.
	 */
	private const LIFETIME = DAY_IN_SECONDS;

	/**
	 * Biggest file taken by default, in bytes.
	 */
	protected const MAX_BYTES = 2 * GB_IN_BYTES;

	/**
	 * How many times the biggest file's size one may take once unpacked.
	 * Text shrinks a lot in a ZIP file, images hardly at all.
	 */
	protected const UNPACKED_RATIO = 3;

	/** Most entries an archive can have. */
	protected const MAX_ENTRIES = 100000;

	/** Status of an upload once it's unpacked. */
	protected const UNPACKED = 'ready';

	/** Why an entry wasn't unpacked. */
	public const IS_LINK    = 'link';
	public const IS_LOCKED  = 'locked';
	public const IS_DAMAGED = 'damaged';
	private const NO_ROOM   = 'no_room';

	/**
	 * Upload id, also the name of its folder.
	 *
	 * @var string
	 */
	protected string $id;

	/**
	 * Upload and unpacking progress, saved in the upload's option.
	 *
	 * @var array
	 */
	protected array $state;

	final protected function __construct( string $id, array $state ) {
		$this->id    = $id;
		$this->state = $state;
	}

	/**
	 * The biggest file the site takes, in bytes.
	 */
	abstract public static function max_bytes(): int;

	/**
	 * What to say about a file that isn't a ZIP file.
	 */
	abstract protected static function not_a_zip(): string;

	/**
	 * What to say when a file takes too much room once unpacked.
	 */
	abstract protected static function too_big_unpacked(): string;

	/**
	 * Gets what was unpacked ready to import. An error turns the upload down.
	 *
	 * @return true|WP_Error
	 */
	abstract protected function unpacked();

	/**
	 * Whether an archive holds nothing but the parts of a bigger one.
	 *
	 * @param ZipArchive $zip Open archive.
	 */
	protected static function holds_parts( ZipArchive $zip ): bool { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.Found -- For importers that have them.
		return false;
	}

	/**
	 * Whether a file is worth unpacking.
	 *
	 * @param string $path Path in the archive.
	 */
	protected static function wants( string $path ): bool { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.Found -- For importers that leave some out.
		return true;
	}

	/**
	 * Where each entry of an archive goes: its path by its place in the list,
	 * or null for the ones to leave out. An upload that takes many requests
	 * asks again in each, and has to get the same answer.
	 *
	 * @param string[] $names Every name in the archive.
	 * @return array<int,?string>
	 */
	protected function paths( array $names ): array {
		$paths = array();
		foreach ( $names as $i => $name ) {
			$path        = str_ends_with( $name, '/' ) ? null : self::safe_path( $name );
			$paths[ $i ] = null !== $path && static::wants( $path ) ? $path : null;
		}
		return $paths;
	}

	/**
	 * Decides about an entry that couldn't be unpacked: an error stops the
	 * upload, null goes on without the entry.
	 *
	 * @param string $path Path in the archive.
	 * @param string $why  `link`, `locked` or `damaged`.
	 */
	protected function left_out( string $path, string $why ): ?WP_Error { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.Found -- For importers that say which.
		if ( self::IS_LINK === $why ) {
			return null;
		}
		return $this->fail(
			self::IS_LOCKED === $why
				? __( 'This file has a password. Upload one without it.', 'cortext' )
				: __( 'This file is damaged. Download it again and upload the new copy.', 'cortext' )
		);
	}

	/**
	 * Starts an upload for the current user.
	 *
	 * @param int $size Bytes the upload will send.
	 * @return static|WP_Error
	 */
	public static function create( int $size ) {
		$id     = wp_generate_uuid4();
		$folder = self::root() . '/' . $id;
		if ( ! wp_mkdir_p( $folder . '/files' ) ) {
			return new WP_Error( 'cortext_notion_export_no_folder', __( 'Couldn\'t make a folder for the export.', 'cortext' ), array( 'status' => 500 ) );
		}
		self::close_to_browsing();

		$export = new static(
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
		wp_schedule_single_event( time() + self::LIFETIME, static::EXPIRE_HOOK, array( $id ) );

		return $export;
	}

	/**
	 * An export the current user uploaded, or null.
	 *
	 * @param string $id Export id.
	 */
	public static function load( string $id ): ?static {
		if ( ! wp_is_uuid( $id, 4 ) ) {
			return null;
		}
		$state = get_option( static::OPTION_PREFIX . $id );
		if ( ! is_array( $state ) || get_current_user_id() !== (int) $state['owner'] ) {
			return null;
		}
		return new static( $id, $state );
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
	 * Unpacks the uploaded file until it's done or the time is up. A file
	 * that holds the parts of a bigger one has those unpacked in turn.
	 * Entries that would lead outside the export are left out. Each file's
	 * path is noted in `entries.txt`. An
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
		$saved  = microtime( true );
		while ( array() !== $this->state['queue'] ) {
			$file = $folder . '/' . $this->state['queue'][0];
			$zip  = new ZipArchive();
			if ( true !== $zip->open( $file ) ) {
				return $this->fail( static::not_a_zip() );
			}

			$this->state['parts'] ??= static::holds_parts( $zip );
			$parts                  = 'export.zip' === $this->state['queue'][0] && $this->state['parts'];

			$entries = $zip->count();
			if ( $entries > static::MAX_ENTRIES ) {
				$zip->close();
				return $this->fail(
					sprintf(
						/* translators: %s: number of files */
						__( 'This file has more files inside than the site takes (%s).', 'cortext' ),
						number_format_i18n( static::MAX_ENTRIES )
					)
				);
			}
			$names = array();
			for ( $i = 0; $i < $entries; $i++ ) {
				$names[] = (string) $zip->getNameIndex( $i );
			}
			$paths = $parts ? array() : $this->paths( $names );
			for ( $i = (int) $this->state['entry']; $i < $entries; $i++ ) {
				if ( microtime( true ) >= $deadline && $i > (int) $this->state['entry'] ) {
					$this->state['entry'] = $i;
					$zip->close();
					$this->save();
					return false;
				}
				if ( microtime( true ) - $saved >= 1 ) {
					// A host that ends requests early still gets further each time.
					$this->state['entry'] = $i;
					$this->save();
					$saved = microtime( true );
				}
				if ( $parts ) {
					// A part counts toward the cap before it's written, as
					// its pages do once unpacked.
					$this->state['parts_bytes'] += (int) ( $zip->statIndex( $i )['size'] ?? 0 );
					if ( $this->state['parts_bytes'] > self::UNPACKED_RATIO * static::max_bytes() ) {
						$zip->close();
						return $this->fail( static::too_big_unpacked() );
					}
					$part = 'part-' . $i . '.zip';
					if ( '' !== self::extract( $zip, $i, $folder . '/' . $part ) ) {
						$zip->close();
						return $this->unpack_failed();
					}
					$this->state['queue'][] = $part;
					continue;
				}
				$path = $paths[ $i ];
				if ( null === $path ) {
					continue;
				}
				// Only what lands in the folder counts, not the parts.
				$this->state['unpacked'] += (int) ( $zip->statIndex( $i )['size'] ?? 0 );
				if ( $this->state['unpacked'] > self::UNPACKED_RATIO * static::max_bytes() ) {
					$zip->close();
					return $this->fail( static::too_big_unpacked() );
				}
				$why = self::extract( $zip, $i, $this->stored( $path ) );
				if ( self::NO_ROOM === $why ) {
					$zip->close();
					return $this->unpack_failed();
				}
				if ( '' !== $why ) {
					wp_delete_file( $this->stored( $path ) );
					$stop = $this->left_out( $path, $why );
					if ( null !== $stop ) {
						$zip->close();
						return $stop;
					}
					continue;
				}
				file_put_contents( $folder . '/entries.txt', $path . "\n", FILE_APPEND ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents
			}
			$zip->close();

			wp_delete_file( $file );
			array_shift( $this->state['queue'] );
			$this->state['entry'] = 0;
			$this->save();
		}

		return $this->finish_unpacking();
	}

	/**
	 * Moves on once every file is in its place.
	 *
	 * @return true|WP_Error
	 */
	protected function finish_unpacking() {
		$ready = $this->unpacked();
		if ( is_wp_error( $ready ) ) {
			return $this->fail( $ready->get_error_message() );
		}
		$this->state['status'] = static::UNPACKED;
		$this->save();
		return true;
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
	protected function stored( string $relative ): string {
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
	 * Deletes an export nobody used for a day, or checks again later when
	 * an import used it since.
	 *
	 * @param string $id Export id.
	 */
	public static function expire( string $id ): void {
		$state = get_option( static::OPTION_PREFIX . $id );
		if ( is_array( $state ) && time() - (int) $state['touched'] < self::LIFETIME ) {
			wp_schedule_single_event( (int) $state['touched'] + self::LIFETIME, static::EXPIRE_HOOK, array( $id ) );
			return;
		}
		static::remove( $id );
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

	protected function folder(): string {
		return self::root() . '/' . $this->id;
	}

	private static function root(): string {
		return wp_upload_dir( null, false )['basedir'] . '/' . self::DIRECTORY;
	}

	protected function save(): void {
		update_option( static::OPTION_PREFIX . $this->id, $this->state, false );
	}

	/**
	 * Turns the export down. Nothing can import from it, so its files go
	 * right away instead of taking room for a day.
	 *
	 * @param string $message Why, for the person who uploaded it.
	 */
	protected function fail( string $message ): WP_Error {
		static::remove( $this->id );
		return new WP_Error( 'cortext_notion_export_unreadable', $message, array( 'status' => 400 ) );
	}

	/**
	 * Writes an entry of the archive to a file, whole. No more is written
	 * than the archive said the entry has, whatever it really holds.
	 *
	 * @param ZipArchive $zip    Open archive.
	 * @param int        $index  Entry.
	 * @param string     $target File to write.
	 * @return string Why it couldn't be, or empty when it was.
	 */
	private static function extract( ZipArchive $zip, int $index, string $target ): string {
		$entry  = (array) $zip->statIndex( $index );
		$system = 0;
		$mode   = 0;
		if ( $zip->getExternalAttributesIndex( $index, $system, $mode ) && ZipArchive::OPSYS_UNIX === $system && 0120000 === ( ( $mode >> 16 ) & 0170000 ) ) {
			return self::IS_LINK;
		}
		if ( 0 !== (int) ( $entry['encryption_method'] ?? 0 ) ) {
			return self::IS_LOCKED;
		}
		// Reading by number needs PHP 8.2. By name, the second of two entries
		// with one name can't be reached.
		$in = method_exists( $zip, 'getStreamIndex' ) ? $zip->getStreamIndex( $index ) : $zip->getStream( (string) $zip->getNameIndex( $index ) );
		if ( false === $in ) {
			return self::IS_DAMAGED;
		}
		$size = (int) ( $entry['size'] ?? 0 );
		$hash = hash_init( 'crc32b' );
		$read = 0;
		$why  = '';
		// phpcs:disable WordPress.WP.AlternativeFunctions, WordPress.PHP.NoSilencedErrors -- Streaming out of the archive has no WP_Filesystem equivalent, and a damaged entry warns.
		$out = fopen( $target, 'wb' );
		while ( false !== $out && ! feof( $in ) ) {
			$bytes = @fread( $in, MB_IN_BYTES );
			$read += strlen( (string) $bytes );
			if ( false === $bytes || $read > $size ) {
				$why = self::IS_DAMAGED;
				break;
			}
			if ( '' === $bytes ) {
				break;
			}
			if ( @fwrite( $out, $bytes ) !== strlen( $bytes ) ) {
				$why = self::NO_ROOM;
				break;
			}
			hash_update( $hash, $bytes );
		}
		fclose( $in );
		if ( false === $out || ! fclose( $out ) ) {
			return self::NO_ROOM;
		}
		// phpcs:enable
		if ( '' === $why && ( $read !== $size || hexdec( hash_final( $hash ) ) !== (int) ( $entry['crc'] ?? 0 ) ) ) {
			return self::IS_DAMAGED;
		}
		return $why;
	}

	/**
	 * Stops unpacking when an entry couldn't be written whole.
	 */
	protected function unpack_failed(): WP_Error {
		return $this->fail( __( 'Couldn\'t unpack the export. The site may be out of disk space.', 'cortext' ) );
	}

	/**
	 * A path inside the export as written in the archive or a page, or null
	 * when it would lead outside it.
	 *
	 * @param string $path Path with `/` or `\` between folders.
	 */
	public static function safe_path( string $path ): ?string {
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

	protected static function remove( string $id ): void {
		delete_option( static::OPTION_PREFIX . $id );
		self::remove_files( $id );
	}

	/**
	 * Deletes the files of an upload, and leaves what's known about it.
	 *
	 * @param string $id Upload id.
	 */
	protected static function remove_files( string $id ): void {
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
