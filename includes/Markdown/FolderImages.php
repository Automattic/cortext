<?php
/**
 * Images of the media library as files in the folder.
 *
 * An image used in a document has its original in the folder, one file
 * however many documents show it: in `attachments/` when it was added in
 * Cortext, or wherever it already was when it was found in the folder.
 * Cortext shows its own copy in uploads, with its sizes, so documents look
 * right while the folder is out of reach and nothing in the folder is
 * served.
 *
 * Each image remembers the paths it has, and for each one the file's
 * fingerprint and whether Cortext put it there. Cortext only takes away a
 * file it put there, that's still as it left it and that nothing uses.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;

final class FolderImages {

	/** Folder for images added in Cortext. */
	public const FOLDER = 'attachments';

	/** On an image: a path it has in the folder. One row for each. */
	public const PATH = '_cortext_file_image';

	/**
	 * On an image: by path, the `hash` and `size` of the file there, whether
	 * it's `ours`, and whether it's `there`: not until it's been copied.
	 */
	public const STATE = '_cortext_file_image_state';

	/** Largest file that's copied, either way. */
	public const LIMIT = 100 * MB_IN_BYTES;

	/** Pixels a server with the usual memory can make smaller sizes of. */
	private const MAX_PIXELS = 40000000;

	/**
	 * Images that should have a file and couldn't get one, so the document
	 * that shows them waits instead of losing its link.
	 *
	 * @var int
	 */
	public static int $failed = 0;

	/**
	 * What addresses in uploads were found to be, during this request.
	 *
	 * @var array<string,int>
	 */
	private static array $found = array();

	/**
	 * An image's path in the folder, once its file is there. Null when it
	 * isn't to have one: it's too large, or the folder's owner can't open it.
	 *
	 * @param int $id Attachment ID.
	 */
	public static function path( int $id ): ?string {
		$paths = self::paths( $id );
		if ( ! self::can_have( $id ) ) {
			if ( array() !== $paths ) {
				self::take_away( $id );
			}
			return null;
		}
		$state = self::state( $id );
		foreach ( $paths as $path ) {
			if ( Folder::exists( $path ) && ( ! empty( $state[ $path ]['there'] ) || self::hash( $path ) === ( $state[ $path ]['hash'] ?? '' ) ) ) {
				if ( empty( $state[ $path ]['there'] ) ) {
					self::remember( $id, $path, array( 'there' => true ) + $state[ $path ] );
				}
				return $path;
			}
		}

		$original = self::original( $id );
		if ( ! is_file( $original ) || ! is_readable( $original ) || filesize( $original ) > self::LIMIT ) {
			return null;
		}
		$hash = (string) sha1_file( $original );
		// One deleted outside comes back where it was.
		$again = array_values( array_filter( $paths, static fn( string $path ): bool => ! file_exists( Folder::absolute( $path ) ) ) );
		$path  = $again[0] ?? self::free_path( basename( $original ), $hash );
		$file  = array(
			'hash'  => $hash,
			'size'  => (int) filesize( $original ),
			'ours'  => $state[ $path ]['ours'] ?? true,
			'there' => true,
		);
		if ( Folder::exists( $path ) ) {
			// The same file was there already.
			self::remember( $id, $path, array( 'ours' => false ) + $file );
			return $path;
		}
		// Noted before it's copied, so one cut short right after is still
		// known to be Cortext's.
		self::remember( $id, $path, array( 'there' => false ) + $file );
		if ( ! self::is_inside( FolderPaths::dir( $path ) ) || ! self::copy( $original, Folder::absolute( $path ), $hash ) ) {
			++self::$failed;
			return $path;
		}
		self::remember( $id, $path, $file );
		return $path;
	}

	/**
	 * A path in `attachments/` that's free, or that has this very file.
	 *
	 * @param string $name File name.
	 * @param string $hash Its fingerprint.
	 */
	private static function free_path( string $name, string $hash ): string {
		$info = pathinfo( $name );
		for ( $n = 1; ; $n++ ) {
			$path = self::FOLDER . '/' . $info['filename'] . ( 1 === $n ? '' : '-' . $n ) . ( isset( $info['extension'] ) ? '.' . $info['extension'] : '' );
			if ( file_exists( Folder::absolute( $path ) ) ? self::hash( $path ) === $hash : 0 === self::at( $path ) ) {
				return $path;
			}
		}
	}

	/**
	 * Copies a file a bit at a time to a temporary one next to where it
	 * goes, which then takes its place in one step.
	 *
	 * @param string $from Absolute path.
	 * @param string $to   Absolute path, with nothing there.
	 * @param string $hash The file's fingerprint.
	 */
	private static function copy( string $from, string $to, string $hash ): bool {
		if ( ! Folder::is_there() || ! wp_mkdir_p( dirname( $to ) ) ) {
			return false;
		}
		$temp = dirname( $to ) . '/.' . basename( $to ) . '.' . wp_generate_password( 8, false ) . '.tmp';
		// phpcs:disable WordPress.WP.AlternativeFunctions -- Local files, too large for memory.
		$source = fopen( $from, 'rb' );
		$target = fopen( $temp, 'xb' );
		$copied = false !== $source && false !== $target && false !== stream_copy_to_stream( $source, $target ) && fflush( $target ) && fsync( $target );
		foreach ( array_filter( array( $source, $target ) ) as $handle ) {
			fclose( $handle );
		}
		if ( ! $copied || sha1_file( $temp ) !== $hash || file_exists( $to ) || ! rename( $temp, $to ) ) {
			wp_delete_file( $temp );
			return false;
		}
		// phpcs:enable WordPress.WP.AlternativeFunctions
		return true;
	}

	/**
	 * Removes what copies cut short left in `attachments/`.
	 */
	public static function clean(): void {
		$dir     = Folder::absolute( self::FOLDER );
		$entries = Folder::is_there() && self::is_inside( self::FOLDER ) && is_dir( $dir ) ? scandir( $dir ) : false;
		foreach ( false === $entries ? array() : $entries as $name ) {
			if ( preg_match( '/^\..+\.[A-Za-z0-9]{8}\.tmp$/', $name ) && filemtime( $dir . '/' . $name ) < time() - MINUTE_IN_SECONDS ) {
				wp_delete_file( $dir . '/' . $name );
			}
		}
	}

	/**
	 * Whether an image may be in the folder: its owner can open it, and the
	 * document it was uploaded to.
	 *
	 * @param int $id Attachment ID.
	 */
	private static function can_have( int $id ): bool {
		$owner  = Folder::owner();
		$parent = (int) wp_get_post_parent_id( $id );
		return wp_attachment_is_image( $id )
			&& ( $owner <= 0 || user_can( $owner, 'read_post', $id ) )
			&& ( Document::POST_TYPE !== get_post_type( $parent ) || Folder::can_read( $parent ) );
	}

	/**
	 * An image's original file, not the smaller one WordPress makes of a
	 * very large one.
	 *
	 * @param int $id Attachment ID.
	 */
	private static function original( int $id ): string {
		$original = wp_get_original_image_path( $id );
		return is_string( $original ) && is_file( $original ) ? $original : (string) get_attached_file( $id );
	}

	/**
	 * The image at a path in the folder, or 0. Letter case doesn't count.
	 *
	 * @param string $path Path in the folder.
	 */
	public static function at( string $path ): int {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by a protected meta value, kept current by every write.
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT m.post_id FROM {$wpdb->postmeta} m INNER JOIN {$wpdb->posts} p ON p.ID = m.post_id WHERE m.meta_key = %s AND LOWER( m.meta_value ) = LOWER( %s ) ORDER BY m.post_id LIMIT 1", self::PATH, $path ) );
	}

	/**
	 * The image an address in uploads is of, or 0. The app's port can
	 * change, so on this computer any port will do.
	 *
	 * @param string $url Address, of the image or one of its sizes.
	 */
	public static function of_url( string $url ): int {
		$file = self::upload( $url );
		if ( '' === $file ) {
			return 0;
		}
		if ( ! isset( self::$found[ $file ] ) || 'attachment' !== get_post_type( self::$found[ $file ] ) ) {
			$bare  = (string) preg_replace( '/-\d+x\d+(?=\.\w+$)/', '', $file );
			$names = array_unique( array( $file, $bare, (string) preg_replace( '/(?=\.\w+$)/', '-scaled', $bare, 1 ) ) );
			$found = 0;
			foreach ( $names as $name ) {
				global $wpdb;
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Same lookup as `attachment_url_to_postid()`.
				$found = (int) $wpdb->get_var( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = '_wp_attached_file' AND meta_value = %s ORDER BY post_id LIMIT 1", $name ) );
				if ( $found > 0 ) {
					break;
				}
			}
			if ( 0 === $found ) {
				return 0;
			}
			self::$found[ $file ] = $found;
		}
		return self::$found[ $file ];
	}

	/**
	 * An address as a file in uploads, or empty when it isn't one.
	 *
	 * @param string $url Address.
	 */
	public static function upload( string $url ): string {
		$base  = wp_get_upload_dir()['baseurl'];
		$local = '#^https?://(?:127\.0\.0\.1|localhost)(?::\d+)?(?=/)#';
		$path  = preg_match( $local, $base ) ? (string) preg_replace( $local, '', $url ) : (string) preg_replace( '#^https?:#', '', $url );
		$base  = (string) preg_replace( array( $local, '#^https?:#' ), '', $base );
		return str_starts_with( $path, $base . '/' ) ? rawurldecode( (string) strtok( substr( $path, strlen( $base ) + 1 ), '?#' ) ) : '';
	}

	/**
	 * The size of an image an address is, by name, or null for a file that
	 * isn't one of them.
	 *
	 * @param int    $id  Attachment ID.
	 * @param string $url Address.
	 */
	public static function size_of( int $id, string $url ): ?string {
		$name = basename( self::upload( $url ) );
		if ( basename( (string) get_attached_file( $id ) ) === $name ) {
			return 'full';
		}
		$sizes = (array) ( wp_get_attachment_metadata( $id )['sizes'] ?? array() );
		foreach ( $sizes as $size => $file ) {
			if ( ( $file['file'] ?? '' ) === $name ) {
				return (string) $size;
			}
		}
		return null;
	}

	/**
	 * The size the editor gives an image just added.
	 *
	 * @param int $id Attachment ID.
	 */
	public static function default_size( int $id ): string {
		$size = (string) get_option( 'image_default_size', '' );
		$size = '' === $size ? 'large' : $size;
		return isset( wp_get_attachment_metadata( $id )['sizes'][ $size ] ) ? $size : 'full';
	}

	/**
	 * The address of one of an image's sizes, or of the whole image when it
	 * doesn't have that one.
	 *
	 * @param int    $id   Attachment ID.
	 * @param string $size Size name.
	 */
	public static function url( int $id, string $size = 'full' ): string {
		$url  = (string) wp_get_attachment_url( $id );
		$file = wp_get_attachment_metadata( $id )['sizes'][ $size ]['file'] ?? '';
		return '' === $file ? $url : str_replace( wp_basename( $url ), $file, $url );
	}

	/**
	 * An image's paths in the folder.
	 *
	 * @param int $id Attachment ID.
	 * @return string[]
	 */
	private static function paths( int $id ): array {
		return array_map( 'strval', (array) get_post_meta( $id, self::PATH, false ) );
	}

	/**
	 * What's known of an image's files, by path.
	 *
	 * @param int $id Attachment ID.
	 * @return array<string,array{hash:string,size:int,ours:bool,there:bool}>
	 */
	private static function state( int $id ): array {
		return array_filter( (array) get_post_meta( $id, self::STATE, true ), 'is_array' );
	}

	/**
	 * Remembers a file of an image.
	 *
	 * @param int                 $id   Attachment ID.
	 * @param string              $path Path in the folder.
	 * @param array<string,mixed> $file What's known of it (see `STATE`).
	 */
	private static function remember( int $id, string $path, array $file ): void {
		ksort( $file );
		update_post_meta( $id, self::STATE, wp_slash( array( $path => $file ) + self::state( $id ) ) );
		if ( ! in_array( $path, self::paths( $id ), true ) ) {
			add_post_meta( $id, self::PATH, wp_slash( $path ) );
		}
	}

	/**
	 * A file's fingerprint, or empty.
	 *
	 * @param string $path Path in the folder.
	 */
	private static function hash( string $path ): string {
		return Folder::exists( $path ) && is_readable( Folder::absolute( $path ) ) ? (string) sha1_file( Folder::absolute( $path ) ) : '';
	}

	/**
	 * Whether a path, once links are followed, is in the folder and not in
	 * a hidden part of it. One that isn't there yet is as good as the
	 * folder it would go in.
	 *
	 * @param string $path Path in the folder.
	 */
	private static function is_inside( string $path ): bool {
		$root = realpath( Folder::root() );
		$real = realpath( Folder::absolute( $path ) );
		if ( false === $real && ! is_link( Folder::absolute( $path ) ) && '' !== $path ) {
			return self::is_inside( FolderPaths::dir( $path ) );
		}
		return false !== $root && false !== $real && ( $real === $root || str_starts_with( $real, $root . DIRECTORY_SEPARATOR ) )
			&& ! preg_match( '#(?:^|[/\\\\])\.#', substr( $real, strlen( $root ) ) . '/' . $path );
	}

	/**
	 * Whether there's an image at a path Cortext can show: a file of the
	 * folder, not too large, that is the kind of image its name says and
	 * WordPress takes.
	 *
	 * @param string $path Path in the folder.
	 */
	public static function is_image( string $path ): bool {
		$file = Folder::absolute( $path );
		if ( ! wp_check_filetype( $path )['type'] || ! is_file( $file ) || ! is_readable( $file ) || ! self::is_inside( $path ) || filesize( $file ) > self::LIMIT ) {
			return false;
		}
		$type = (string) wp_get_image_mime( $file );
		return str_starts_with( $type, 'image/' ) && wp_check_filetype( $path )['type'] === $type;
	}

	/**
	 * Brings an image of the folder into the media library, unless it's
	 * already there under another name.
	 *
	 * @param string $path        Path in the folder.
	 * @param int    $document_id Document that shows it.
	 * @return int Attachment ID, or 0.
	 */
	public static function import( string $path, int $document_id ): int {
		$known = self::at( $path );
		if ( $known > 0 || ! self::is_image( $path ) ) {
			return $known;
		}
		$source = Folder::absolute( $path );
		$hash   = (string) sha1_file( $source );
		$file   = array(
			'hash'  => $hash,
			'size'  => (int) filesize( $source ),
			'ours'  => false,
			'there' => true,
		);
		$known  = self::same_as( basename( $path ), $file );
		if ( $known > 0 ) {
			// Cortext's own under a new name is still Cortext's.
			$file['ours'] = array() !== array_filter( self::state( $known ), static fn( array $other, string $was ): bool => $other['ours'] && $other['hash'] === $hash && ! Folder::exists( $was ), ARRAY_FILTER_USE_BOTH );
			self::remember( $known, $path, $file );
			return $known;
		}
		if ( ! current_user_can( 'upload_files' ) ) {
			return 0;
		}

		$uploads = wp_upload_dir();
		$name    = sanitize_file_name( basename( $path ) );
		$target  = $uploads['path'] . '/' . $name;
		if ( ! empty( $uploads['error'] ) ) {
			return 0;
		}
		// One this left there when it was cut short will do.
		if ( ! is_file( $target ) || sha1_file( $target ) !== $hash || self::of_url( $uploads['url'] . '/' . $name ) > 0 ) {
			$target = $uploads['path'] . '/' . wp_unique_filename( $uploads['path'], $name );
			if ( ! self::copy( $source, $target, $hash ) ) {
				return 0;
			}
		}
		$id = Folder::whole(
			static function () use ( $path, $file, $target, $document_id ): int {
				$id = wp_insert_attachment(
					array(
						'post_mime_type' => (string) wp_get_image_mime( $target ),
						'post_title'     => pathinfo( $path, PATHINFO_FILENAME ),
						'post_author'    => get_current_user_id(),
					),
					$target,
					$document_id
				);
				if ( $id > 0 ) {
					self::remember( $id, $path, $file );
				}
				return $id;
			}
		);
		if ( $id > 0 ) {
			require_once ABSPATH . 'wp-admin/includes/image.php';
			$size = wp_getimagesize( $target );
			if ( is_array( $size ) && $size[0] * $size[1] > self::MAX_PIXELS ) {
				// Shown whole: making sizes of it could run out of memory.
				add_filter( 'intermediate_image_sizes_advanced', '__return_empty_array', 99 );
				add_filter( 'big_image_size_threshold', '__return_false', 99 );
			}
			wp_update_attachment_metadata( $id, wp_generate_attachment_metadata( $id, $target ) );
			remove_filter( 'intermediate_image_sizes_advanced', '__return_empty_array', 99 );
			remove_filter( 'big_image_size_threshold', '__return_false', 99 );
		}
		return $id;
	}

	/**
	 * An image of the media library with the same contents as a file, that
	 * the folder's owner can open, or 0.
	 *
	 * @param string              $name File name.
	 * @param array<string,mixed> $file Its `hash` and `size`.
	 */
	private static function same_as( string $name, array $file ): int {
		global $wpdb;
		$stem = pathinfo( sanitize_file_name( $name ), PATHINFO_FILENAME );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- By what's known of files, or by name.
		$ids = $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT post_id FROM {$wpdb->postmeta} WHERE ( meta_key = %s AND meta_value LIKE %s ) OR ( meta_key = '_wp_attached_file' AND meta_value LIKE %s ) ORDER BY post_id", self::STATE, '%' . $wpdb->esc_like( $file['hash'] ) . '%', '%' . $wpdb->esc_like( $stem ) . '%' ) );
		foreach ( array_map( 'intval', $ids ) as $id ) {
			$original = self::can_have( $id ) ? self::original( $id ) : '';
			if ( is_file( $original ) && filesize( $original ) === $file['size'] && sha1_file( $original ) === $file['hash'] ) {
				return $id;
			}
		}
		return 0;
	}

	/**
	 * The posts that use an image: documents and templates in any status,
	 * the trash too. It would rather say one too many.
	 *
	 * @param int $id Attachment ID.
	 * @return int[]
	 */
	public static function used_by( int $id ): array {
		global $wpdb;
		$file = (string) get_post_meta( $id, '_wp_attached_file', true );
		$stem = (string) preg_replace( '/(?:-scaled)?\.\w+$/', '', $file );
		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- No index says which documents use an image.
		$in_text = '' === $stem ? array() : $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type NOT IN ( 'revision', 'attachment' ) AND ( post_content LIKE %s OR post_content LIKE %s )", '%/' . $wpdb->esc_like( $stem ) . '%', '%wp-image-' . $id . '"%' ) );
		$in_meta = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT m.post_id FROM {$wpdb->postmeta} m INNER JOIN {$wpdb->posts} p ON p.ID = m.post_id WHERE p.post_type <> 'revision' AND ( ( m.meta_key = '_thumbnail_id' AND m.meta_value = %s ) OR ( m.meta_key = %s AND m.meta_value LIKE %s ) OR ( m.meta_key LIKE %s AND ( m.meta_value = %s OR m.meta_value LIKE %s OR m.meta_value LIKE %s ) ) )",
				(string) $id,
				DocumentIdentity::META_KEY,
				'%"id":' . $id . '}%',
				$wpdb->esc_like( 'field-' ) . '%',
				(string) $id,
				'%i:' . $id . ';%',
				'%"' . $id . '"%'
			)
		);
		// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		return array_values( array_unique( array_map( 'intval', array_merge( $in_text, $in_meta ) ) ) );
	}

	/**
	 * The images a document shows: in its text, its cover and its icon.
	 *
	 * @param int $document_id Document ID.
	 * @return int[]
	 */
	private static function used_in( int $document_id ): array {
		preg_match_all( '#https?://[^\s"\'()<>\\\\]+#', (string) get_post_field( 'post_content', $document_id ), $urls );
		$icon = json_decode( (string) get_post_meta( $document_id, DocumentIdentity::META_KEY, true ), true );
		$ids  = array_merge( array_map( array( self::class, 'of_url' ), $urls[0] ), array( (int) get_post_thumbnail_id( $document_id ), (int) ( $icon['id'] ?? 0 ) ) );
		return array_values( array_unique( array_filter( $ids ) ) );
	}

	/**
	 * Takes out of the folder what a document that leaves it showed, unless
	 * another document in it does too, and what was uploaded to it.
	 *
	 * @param int $document_id Document ID.
	 */
	public static function release( int $document_id ): void {
		foreach ( array_unique( array_merge( self::used_in( $document_id ), array_keys( get_attached_media( 'image', $document_id ) ) ) ) as $id ) {
			if ( array() === self::paths( $id ) ) {
				continue;
			}
			$others = array_filter( self::used_by( $id ), static fn( int $other ): bool => $other !== $document_id && Folder::can_read( $other ) );
			if ( array() === $others || ! self::can_have( $id ) ) {
				self::take_away( $id );
				Folder::mark( $others );
			}
		}
	}

	/**
	 * Takes away the files of an image that isn't the folder owner's to
	 * have. One edited since goes to the folder's trash: that's nowhere
	 * else. One Cortext didn't put there stays.
	 *
	 * @param int $id Attachment ID.
	 */
	private static function take_away( int $id ): void {
		foreach ( self::state( $id ) as $path => $file ) {
			if ( $file['ours'] && $file['there'] && Folder::exists( $path ) ) {
				if ( self::hash( $path ) === $file['hash'] ) {
					Folder::delete( $path );
				} else {
					self::to_trash( $path );
				}
			}
		}
		delete_post_meta( $id, self::PATH );
		delete_post_meta( $id, self::STATE );
	}

	/**
	 * Moves the file of an image deleted from the media library to the
	 * folder's trash, unless something still uses it.
	 *
	 * @param int $id Attachment ID.
	 */
	public static function forget( $id ): void {
		$id    = (int) $id;
		$state = self::state( $id );
		if ( array() === $state || ! Folder::is_ready() || array() !== self::used_by( $id ) ) {
			return;
		}
		foreach ( $state as $path => $file ) {
			if ( $file['ours'] && $file['there'] && self::hash( $path ) === $file['hash'] ) {
				self::to_trash( $path );
			}
		}
	}

	/**
	 * Moves a file to the folder's trash.
	 *
	 * @param string $path Path in the folder.
	 */
	private static function to_trash( string $path ): void {
		$info = pathinfo( $path );
		$to   = Folder::TRASH . '/' . $path;
		$n    = 2;
		while ( file_exists( Folder::absolute( $to ) ) ) {
			$to = Folder::TRASH . '/' . $info['dirname'] . '/' . $info['filename'] . '-' . $n . '.' . ( $info['extension'] ?? '' );
			++$n;
		}
		Folder::move( $path, $to );
	}

	/**
	 * Marks the documents and templates that use an image whose file is
	 * gone: it's written again with them.
	 */
	public static function bring_back(): void {
		global $wpdb;
		$there = array();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Every image with a file.
		foreach ( $wpdb->get_results( $wpdb->prepare( "SELECT post_id, meta_value FROM {$wpdb->postmeta} WHERE meta_key = %s", self::PATH ) ) as $row ) {
			$there[ (int) $row->post_id ] = ( $there[ (int) $row->post_id ] ?? false ) || Folder::exists( (string) $row->meta_value );
		}
		$gone = array_keys( array_filter( $there, static fn( bool $is_there ): bool => ! $is_there ) );
		foreach ( array_unique( array_merge( ...array_map( array( self::class, 'used_by' ), $gone ) ) ) as $id ) {
			if ( 'trash' === get_post_status( $id ) || ! Folder::can_read( $id ) ) {
				continue;
			}
			if ( Document::POST_TYPE === get_post_type( $id ) ) {
				Folder::mark( array( $id ) );
			}
			Folder::queue_template( $id );
		}
	}

	/**
	 * Every document with an image, for a folder from before they were in it.
	 *
	 * @return int[]
	 */
	public static function documents(): array {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Once for each folder.
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type = %s AND post_status <> 'trash' AND ( post_content LIKE %s OR ID IN ( SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = '_thumbnail_id' OR ( meta_key = %s AND meta_value LIKE %s ) ) )", Document::POST_TYPE, '%<img%', DocumentIdentity::META_KEY, '%"image"%' ) ) );
	}
}
