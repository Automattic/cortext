<?php
/**
 * Keeps the workspace's documents as Markdown files in a folder.
 *
 * Behind the "Keep documents in a folder" experiment, and only on the
 * desktop app, where the folder is on the person's own disk. Once a folder
 * is chosen, every change made in Cortext is written to its file when the
 * request ends, and changes made to the files are read back by
 * `FolderSync`, which the desktop app calls when it sees them.
 *
 * The folder belongs to whoever chose it: it holds the documents they can
 * read, and changes made in it are applied as them (see `FolderSync`).
 *
 * Reads and writes the files themselves: paths are relative to the folder,
 * and writes go through a temporary file so a crash never leaves half a
 * file.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Runtime\Experiments;
use Cortext\Runtime\Features;

final class Folder {

	/** Experiment that turns folders on. */
	public const EXPERIMENT = 'markdown-folder';

	/** Option holding the folder's absolute path. */
	public const OPTION = 'cortext_markdown_folder';

	/**
	 * Option holding who chose the folder. The folder is theirs: it holds
	 * the documents they can read, and changes in it are theirs.
	 */
	public const OWNER_OPTION = 'cortext_markdown_folder_user';

	/** Option holding documents changed while the folder wasn't there. */
	public const PENDING_OPTION = 'cortext_markdown_folder_pending';

	/** Where trashed documents' files go, inside the folder. */
	public const TRASH = '.trash';

	/** Meta changes that say nothing about a document's file. */
	private const QUIET_META = '/^(?:_cortext_file|_edit_|_wp_|_cortext_archive_meta_|_crdt)/';

	/**
	 * Documents changed during this request, written when it ends.
	 *
	 * @var array<int,true>
	 */
	private static array $queue = array();

	/**
	 * While true, changes don't queue writes: the folder is the source.
	 *
	 * @var bool
	 */
	private static bool $paused = false;

	public function register(): void {
		add_filter( 'cortext_experiments', array( self::class, 'add_experiment' ) );
		// The experiment's label is translated, so it's read once `init` runs.
		add_action( 'init', array( $this, 'watch' ) );
	}

	/**
	 * Queues files to write for every change, when a folder is chosen.
	 */
	public function watch(): void {
		if ( ! self::enabled() ) {
			return;
		}

		add_action( 'save_post_' . Document::POST_TYPE, array( self::class, 'queue' ) );
		add_action( 'added_post_meta', array( self::class, 'queue_meta' ), 10, 3 );
		add_action( 'updated_post_meta', array( self::class, 'queue_meta' ), 10, 3 );
		add_action( 'deleted_post_meta', array( self::class, 'queue_meta' ), 10, 3 );
		add_action( 'set_object_terms', array( self::class, 'queue' ) );
		add_action( 'cortext_relation_rows_changed', array( self::class, 'queue_many' ) );
		add_action( 'save_post_' . Field::POST_TYPE, array( self::class, 'queue_field' ) );
		add_action( 'before_delete_post', array( self::class, 'forget' ) );
		add_action( 'shutdown', array( self::class, 'flush' ) );
	}

	/**
	 * Adds the experiment, on the desktop app only.
	 *
	 * @param array $experiments Registered experiments.
	 */
	public static function add_experiment( $experiments ): array {
		$experiments = is_array( $experiments ) ? $experiments : array();
		if ( ! self::available() ) {
			return $experiments;
		}
		$experiments[] = array(
			'id'          => self::EXPERIMENT,
			'label'       => __( 'Keep documents in a folder', 'cortext' ),
			'description' => __( 'Every document is also a Markdown file you can open, edit or back up anywhere. Changes go both ways.', 'cortext' ),
			'group'       => __( 'Documents', 'cortext' ),
		);
		return $experiments;
	}

	/**
	 * Whether folders can be used here: on the desktop app, where the
	 * folder is on the person's disk, or on a site that defines
	 * `CORTEXT_MARKDOWN_FOLDER` to try it.
	 */
	public static function available(): bool {
		return ( new Features() )->is_desktop() || ( defined( 'CORTEXT_MARKDOWN_FOLDER' ) && CORTEXT_MARKDOWN_FOLDER );
	}

	/** Whether a folder is chosen and the experiment is on. */
	public static function enabled(): bool {
		return self::available() && '' !== self::root() && ( new Experiments() )->is_enabled( self::EXPERIMENT );
	}

	/**
	 * Chooses the folder for a person.
	 *
	 * @param string $path    Absolute path.
	 * @param int    $user_id Who the folder belongs to.
	 */
	public static function choose( string $path, int $user_id ): void {
		update_option( self::OPTION, untrailingslashit( $path ), false );
		update_option( self::OWNER_OPTION, $user_id, false );
	}

	/**
	 * Documents changed while the folder wasn't there, to write once it is.
	 *
	 * @return int[]
	 */
	public static function pending(): array {
		return array_map( 'intval', (array) get_option( self::PENDING_OPTION, array() ) );
	}

	/** Who the folder belongs to, or 0. */
	public static function owner(): int {
		return (int) get_option( self::OWNER_OPTION, 0 );
	}

	/** The folder's absolute path, without a trailing slash, or empty. */
	public static function root(): string {
		return untrailingslashit( (string) get_option( self::OPTION, '' ) );
	}

	/**
	 * Runs a callback without queuing writes for what it changes.
	 *
	 * @template T
	 * @param callable():T $callback Callback.
	 * @return T
	 */
	public static function paused( callable $callback ) {
		$was          = self::$paused;
		self::$paused = true;
		try {
			return $callback();
		} finally {
			self::$paused = $was;
		}
	}

	/**
	 * Queues a document's file to be written when the request ends.
	 *
	 * @param int $post_id Post ID.
	 */
	public static function queue( $post_id ): void {
		$post_id = (int) $post_id;
		if ( ! self::$paused && $post_id > 0 && Document::POST_TYPE === get_post_type( $post_id ) ) {
			self::$queue[ $post_id ] = true;
		}
	}

	/**
	 * Queues several documents' files.
	 *
	 * @param int[] $ids Document IDs.
	 */
	public static function queue_many( $ids ): void {
		foreach ( (array) $ids as $id ) {
			self::queue( (int) $id );
		}
	}

	/**
	 * Queues the file of a document whose meta changed, or of the
	 * collections whose property changed.
	 *
	 * @param mixed  $meta_id   Meta ID, or IDs.
	 * @param int    $object_id Post ID.
	 * @param string $meta_key  Meta key.
	 */
	public static function queue_meta( $meta_id, $object_id, $meta_key ): void {
		unset( $meta_id );
		if ( preg_match( self::QUIET_META, (string) $meta_key ) ) {
			return;
		}
		if ( Field::POST_TYPE === get_post_type( (int) $object_id ) ) {
			self::queue_field( (int) $object_id );
			return;
		}
		self::queue( (int) $object_id );
	}

	/**
	 * Queues the files of the collections a property belongs to, and of
	 * their rows, whose front matter names it.
	 *
	 * @param int $field_id Field ID.
	 */
	public static function queue_field( $field_id ): void {
		if ( self::$paused ) {
			return;
		}
		foreach ( self::collections_with_field( (int) $field_id ) as $collection_id ) {
			self::queue( $collection_id );
			foreach ( self::rows( $collection_id ) as $row_id ) {
				self::queue( $row_id );
			}
		}
	}

	/**
	 * Takes documents off the queue: their files were just read, so they
	 * already say what the documents do.
	 *
	 * @param int[] $ids Document IDs.
	 */
	public static function unqueue( array $ids ): void {
		foreach ( $ids as $id ) {
			unset( self::$queue[ (int) $id ] );
		}
	}

	/**
	 * Writes the queued files.
	 */
	public static function flush(): void {
		if ( array() === self::$queue ) {
			return;
		}
		$ids         = array_keys( self::$queue );
		self::$queue = array();
		if ( ! is_dir( self::root() ) ) {
			// Moved or unmounted: never make the folder again from here, or the
			// next sync would read every other file as deleted. Remember what
			// changed for when it's back.
			update_option( self::PENDING_OPTION, array_values( array_unique( array_merge( self::pending(), $ids ) ) ), false );
			return;
		}
		$sync = new FolderSync();
		foreach ( $ids as $id ) {
			$sync->write( $id );
		}
		// Writing can queue more: documents that link to one that moved.
		self::flush();
	}

	/**
	 * Removes the file of a document deleted for good.
	 *
	 * @param int $post_id Post ID.
	 */
	public static function forget( $post_id ): void {
		// While paused the folder is the source: a rebuild deletes documents
		// to read them back from these very files.
		if ( self::$paused || Document::POST_TYPE !== get_post_type( (int) $post_id ) ) {
			return;
		}
		$path = ( new FolderPaths() )->stored( (int) $post_id );
		if ( '' !== $path ) {
			self::delete( $path );
		}
		unset( self::$queue[ (int) $post_id ] );
	}

	/**
	 * The collections that have a property.
	 *
	 * @param int $field_id Field ID.
	 * @return int[]
	 */
	public static function collections_with_field( int $field_id ): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Reverse lookup of the multi-row `cortext_fields` meta.
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = 'cortext_fields' AND meta_value = %s", (string) $field_id ) ) );
	}

	/**
	 * A collection's rows, in any status but trash.
	 *
	 * @param int $collection_id Collection ID.
	 * @return int[]
	 */
	public static function rows( int $collection_id ): array {
		$term_id = \Cortext\Relations::trait_term_id_for_collection( $collection_id );
		if ( $term_id <= 0 ) {
			return array();
		}
		return array_map(
			'intval',
			get_posts(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => 'any',
					'numberposts' => -1,
					'fields'      => 'ids',
					'tax_query'   => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
						array(
							'taxonomy' => \Cortext\Taxonomy\TraitTaxonomy::TAXONOMY,
							'field'    => 'term_id',
							'terms'    => $term_id,
						),
					),
				)
			)
		);
	}

	/**
	 * The absolute path of a file in the folder.
	 *
	 * @param string $path Path in the folder.
	 */
	public static function absolute( string $path ): string {
		return self::root() . '/' . ltrim( $path, '/' );
	}

	/**
	 * A file's contents, or null when there's no file.
	 *
	 * @param string $path Path in the folder.
	 */
	public static function read( string $path ): ?string {
		$file = self::absolute( $path );
		if ( ! is_file( $file ) ) {
			return null;
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local file in the person's folder.
		$contents = file_get_contents( $file );
		return false === $contents ? null : $contents;
	}

	/**
	 * Writes a file safely: the contents go to a temporary file next to it,
	 * flushed to disk, which then takes the file's place in one step, so a
	 * crash never leaves half a file. The file keeps its permissions.
	 *
	 * With `$expected`, the file must still be what the caller read (its
	 * fingerprint, or empty for no file) right before it's replaced; if it
	 * changed in the meantime, nothing is written.
	 *
	 * @param string      $path     Path in the folder.
	 * @param string      $contents Contents.
	 * @param string|null $expected Fingerprint of the file as read, empty
	 *                              when there was none, null not to check.
	 * @return string `written`, `changed` or `failed`.
	 */
	public static function write( string $path, string $contents, ?string $expected = null ): string {
		if ( ! is_dir( self::root() ) ) {
			return 'failed';
		}
		$file = self::absolute( $path );
		if ( ! wp_mkdir_p( dirname( $file ) ) ) {
			return 'failed';
		}
		$temp = dirname( $file ) . '/.' . basename( $file ) . '.' . wp_generate_password( 8, false ) . '.tmp';
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fopen -- Local file in the person's folder.
		$handle = fopen( $temp, 'xb' );
		if ( false === $handle ) {
			return 'failed';
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fwrite -- Local file in the person's folder.
		$ok = strlen( $contents ) === fwrite( $handle, $contents ) && fflush( $handle ) && fsync( $handle );
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose -- Local file in the person's folder.
		fclose( $handle );
		if ( $ok && is_file( $file ) ) {
			// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_chmod -- Keep the person's permissions.
			$ok = chmod( $temp, fileperms( $file ) & 0777 );
		}
		if ( $ok && null !== $expected && self::fingerprint( $path ) !== $expected ) {
			// Changed since the caller read it: theirs to look at first.
			wp_delete_file( $temp );
			return 'changed';
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.rename_rename -- Atomic replace.
		if ( ! $ok || ! rename( $temp, $file ) ) {
			wp_delete_file( $temp );
			return 'failed';
		}
		return 'written';
	}

	/**
	 * A file's fingerprint, or empty when there's no file.
	 *
	 * @param string $path Path in the folder.
	 */
	public static function fingerprint( string $path ): string {
		$contents = self::read( $path );
		return null === $contents ? '' : sha1( $contents );
	}


	/**
	 * Moves a file, or a folder, making the folders it goes into.
	 *
	 * @param string $from Path in the folder.
	 * @param string $to   Path in the folder.
	 */
	public static function move( string $from, string $to ): bool {
		$source = self::absolute( $from );
		if ( ! is_dir( self::root() ) ) {
			return false;
		}
		if ( ! file_exists( $source ) ) {
			return false;
		}
		$target = self::absolute( $to );
		if ( ! wp_mkdir_p( dirname( $target ) ) ) {
			return false;
		}
		// phpcs:ignore WordPress.WP.AlternativeFunctions.rename_rename -- Local file in the person's folder.
		$moved = rename( $source, $target );
		if ( $moved ) {
			self::remove_empty_dirs( dirname( $from ) );
		}
		return $moved;
	}

	/**
	 * Deletes a file, and the folders it leaves empty.
	 *
	 * @param string $path Path in the folder.
	 */
	public static function delete( string $path ): void {
		$file = self::absolute( $path );
		if ( is_file( $file ) ) {
			wp_delete_file( $file );
		}
		self::remove_empty_dirs( dirname( $path ) );
	}

	/**
	 * Every Markdown file in the folder, outside hidden folders, as paths
	 * in the folder.
	 *
	 * @return string[]
	 */
	public static function files(): array {
		$root = self::root();
		if ( '' === $root || ! is_dir( $root ) ) {
			return array();
		}
		$files    = array();
		$iterator = new \RecursiveIteratorIterator(
			new \RecursiveCallbackFilterIterator(
				new \RecursiveDirectoryIterator( $root, \FilesystemIterator::SKIP_DOTS ),
				static fn( \SplFileInfo $file ): bool => ! str_starts_with( $file->getFilename(), '.' )
			)
		);
		foreach ( $iterator as $file ) {
			if ( $file->isFile() && 'md' === strtolower( $file->getExtension() ) ) {
				$files[] = str_replace( '\\', '/', substr( $file->getPathname(), strlen( $root ) + 1 ) );
			}
		}
		sort( $files );
		return $files;
	}

	/**
	 * Removes empty folders from a path up to the root.
	 *
	 * @param string $dir Folder, relative to the root.
	 */
	private static function remove_empty_dirs( string $dir ): void {
		while ( '' !== $dir && '.' !== $dir ) {
			$absolute = self::absolute( $dir );
			$entries  = is_dir( $absolute ) ? scandir( $absolute ) : false;
			if ( false === $entries || array() !== array_diff( $entries, array( '.', '..' ) ) ) {
				return;
			}
			// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_rmdir -- Empty folder in the person's folder.
			rmdir( $absolute );
			$dir = dirname( $dir );
		}
	}
}
