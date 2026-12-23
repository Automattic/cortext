<?php
/**
 * Images and other files of the media library as files in the folder.
 *
 * A file used in a document has its original in the folder, one however
 * many documents show it: in `attachments/` when it was added in
 * Cortext, or wherever it already was when it was found in the folder.
 * Cortext shows its own copy in uploads, with its sizes, so documents look
 * right while the folder is out of reach and nothing in the folder is
 * served.
 *
 * Each image remembers the paths it has, and for each one the file's
 * fingerprint and whether Cortext put it there. Cortext only takes away a
 * file it put there, that's still as it left it and that nothing uses.
 *
 * What happens to a file outside is found by looking at them all: one with
 * another size or date was edited, and one that's gone was renamed when a
 * new file has the same contents. See `news()`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Template;

final class FolderFiles {

	/** Folder for files added in Cortext. */
	public const FOLDER = 'attachments';

	/** On an image: a path it has in the folder. One row for each. */
	public const PATH = '_cortext_folder_file';

	/**
	 * On an image: by path, the `hash`, `size` and `time` of the file there,
	 * whether it's `ours`, and whether it's `there`: not until it's been
	 * copied. One edited outside is `edited`, and until documents show it,
	 * `new`: `copied`, and then `sized`.
	 */
	public const STATE = '_cortext_folder_file_state';

	/** On an image: a path it had until it was renamed or moved outside. One row for each. */
	public const FORMER = '_cortext_folder_file_former';

	/** On a document or template: the addresses in its file that find no image yet. */
	public const WAITING = '_cortext_folder_file_waiting';

	/** An address in block markup. */
	public const ADDRESS = '#https?://[^\s"\'()<>\\\\]+#';

	/** WordPress's list of an image's other files, which go with it. */
	private const OLD_FILES = '_wp_attachment_backup_sizes';

	/** What the keys of its former looks start with there. */
	private const OLD_LOOK = 'cortext:';

	/** Largest file that's copied, either way. */
	public const LIMIT = 100 * MB_IN_BYTES;

	/** Kinds of files that are never copied: they could run in Cortext, or are documents. */
	private const NEVER = '#^(?:text/(?:html|css|javascript|xml|markdown)|image/svg|application/(?:xhtml|xml|java|x-java|x-ms|x-sh|x-php|x-httpd))#';

	/** Seconds a file that doesn't say where it ends has to be still. */
	private const STILL = 2;

	/**
	 * Files that may still be being written, found during this request.
	 *
	 * @var array<string,string>
	 */
	public static array $unsettled = array();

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
	 * The images in the folder, by name and by size. Null until they're
	 * needed.
	 *
	 * @var array{names:array<string,string[]>,sizes:array<int,string[]>}|null
	 */
	private static ?array $files = null;

	/** Forgets the images found in the folder: there may be others now. */
	public static function look_again(): void {
		self::$files = null;
		clearstatcache();
	}

	/**
	 * The kinds of files that are copied, by extension: the ones WordPress
	 * takes, without web pages and scripts.
	 *
	 * @return array<string,string> MIME types.
	 */
	private static function types(): array {
		$types = array();
		foreach ( get_allowed_mime_types() as $extensions => $type ) {
			if ( ! preg_match( self::NEVER, $type ) ) {
				$types += array_fill_keys( explode( '|', $extensions ), $type );
			}
		}
		return array_diff_key( $types, array_flip( array( 'md', 'js', 'html', 'htm', 'css', 'exe', 'svg' ) ) );
	}

	/**
	 * The extensions of the files that are copied.
	 *
	 * @return string[]
	 */
	public static function extensions(): array {
		return array_map( 'strval', array_keys( self::types() ) );
	}

	/**
	 * What a file is by its name: an `image`, `audio`, `video`, another
	 * `file`, or empty for one that's never copied.
	 *
	 * @param string $name Name or path.
	 */
	public static function kind( string $name ): string {
		$type = self::types()[ strtolower( pathinfo( $name, PATHINFO_EXTENSION ) ) ] ?? '';
		$kind = (string) strtok( $type, '/' );
		return '' === $type || in_array( $kind, array( 'image', 'audio', 'video' ), true ) ? $kind : 'file';
	}

	/**
	 * Whether a name is one of a file that's copied.
	 *
	 * @param string $name Name or path.
	 */
	public static function has_file_name( string $name ): bool {
		return '' !== self::kind( $name );
	}

	/**
	 * The images in the folder outside hidden folders, the ones nearest its
	 * root first.
	 *
	 * @return array{names:array<string,string[]>,sizes:array<int,string[]>}
	 */
	private static function files(): array {
		if ( null !== self::$files ) {
			return self::$files;
		}
		self::$files = array(
			'names' => array(),
			'sizes' => array(),
		);
		if ( ! Folder::is_there() ) {
			return self::$files;
		}
		$types    = array_flip( self::extensions() );
		$root     = Folder::root();
		$found    = array();
		$iterator = new \RecursiveIteratorIterator(
			new \RecursiveCallbackFilterIterator(
				new \RecursiveDirectoryIterator( $root, \FilesystemIterator::SKIP_DOTS ),
				static fn( \SplFileInfo $file ): bool => ! str_starts_with( $file->getFilename(), '.' )
			),
			\RecursiveIteratorIterator::LEAVES_ONLY,
			\RecursiveIteratorIterator::CATCH_GET_CHILD
		);
		foreach ( $iterator as $file ) {
			if ( isset( $types[ strtolower( $file->getExtension() ) ] ) && $file->isFile() ) {
				$found[ str_replace( '\\', '/', substr( $file->getPathname(), strlen( $root ) + 1 ) ) ] = (int) $file->getSize();
			}
		}
		$paths = array_map( 'strval', array_keys( $found ) );
		usort( $paths, static fn( string $a, string $b ): int => array( substr_count( $a, '/' ), $a ) <=> array( substr_count( $b, '/' ), $b ) );
		foreach ( $paths as $path ) {
			self::$files['names'][ mb_strtolower( basename( $path ) ) ][] = $path;
			self::$files['sizes'][ $found[ $path ] ][]                    = $path;
		}
		return self::$files;
	}

	/**
	 * The image in the folder with a name, or with a path that ends like
	 * that, or null. Letter case doesn't count.
	 *
	 * @param string $name Name, or the end of a path.
	 */
	public static function named( string $name ): ?string {
		$name = mb_strtolower( $name );
		foreach ( self::files()['names'][ basename( $name ) ] ?? array() as $path ) {
			if ( str_ends_with( '/' . mb_strtolower( $path ), '/' . $name ) ) {
				return $path;
			}
		}
		return null;
	}

	/**
	 * What happened to images in the folder that Cortext doesn't know yet,
	 * one entry for each: `gone:` with the path of one that may have been
	 * renamed, `edited:` with the path of one that may have changed, and
	 * `waiting:` with the ID of a document or template that may find an
	 * image now. See `FolderSync::attachment_changed()`.
	 *
	 * @return string[]
	 */
	public static function news(): array {
		global $wpdb;
		self::look_again();
		$gone    = array();
		$edited  = array();
		$waiting = array();
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Every image with a file.
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT post_id, meta_value FROM {$wpdb->postmeta} WHERE meta_key = %s ORDER BY meta_id", self::PATH ) );
		update_meta_cache( 'post', array_unique( array_map( static fn( object $row ): int => (int) $row->post_id, $rows ) ) );
		foreach ( $rows as $row ) {
			$path = (string) $row->meta_value;
			$file = self::state( (int) $row->post_id )[ $path ] ?? null;
			if ( null === $file || ! $file['there'] ) {
				continue;
			}
			if ( ! Folder::exists( $path ) ) {
				if ( isset( self::files()['sizes'][ $file['size'] ] ) ) {
					$gone[] = 'gone:' . $path;
				}
			} elseif ( isset( $file['new'] ) || filesize( Folder::absolute( $path ) ) !== $file['size'] || filemtime( Folder::absolute( $path ) ) !== ( $file['time'] ?? 0 ) ) {
				$edited[] = 'edited:' . $path;
			}
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Every document with a link that waits.
		foreach ( $wpdb->get_results( $wpdb->prepare( "SELECT m.post_id, m.meta_value, p.post_content LIKE %s OR p.post_content LIKE %s AS has_notice FROM {$wpdb->postmeta} m INNER JOIN {$wpdb->posts} p ON p.ID = m.post_id WHERE m.meta_key = %s ORDER BY m.meta_id", '%' . LargeFile::BLOCK_NAME . '%', '%"' . LargeFile::COVER . '"%', self::WAITING ) ) as $row ) {
			if ( $row->has_notice && self::has_old_notice( (int) $row->post_id ) ) {
				$waiting[] = 'waiting:' . $row->post_id;
				continue;
			}
			foreach ( (array) maybe_unserialize( $row->meta_value ) as $address ) {
				if ( isset( self::files()['names'][ mb_strtolower( rawurldecode( basename( (string) strtok( (string) $address, '#?' ) ) ) ) ] ) ) {
					$waiting[] = 'waiting:' . $row->post_id;
					break;
				}
			}
		}
		return array_merge( $gone, $edited, $waiting );
	}

	/**
	 * Whether a document says a file is too large, and it's gone or has
	 * another size.
	 *
	 * @param int $id Document or template ID.
	 */
	private static function has_old_notice( int $id ): bool {
		foreach ( LargeFile::in( (string) get_post_field( 'post_content', $id, 'raw' ) ) as $path => $size ) {
			if ( self::too_large( (string) $path ) !== $size ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Remembers which addresses of a file find no image, to look at it
	 * again when one turns up.
	 *
	 * @param int      $id        Document or template ID.
	 * @param string[] $addresses Addresses, as in the file.
	 */
	public static function wait( int $id, array $addresses ): void {
		if ( array() === $addresses ) {
			delete_post_meta( $id, self::WAITING );
		} else {
			update_post_meta( $id, self::WAITING, wp_slash( array_values( array_unique( $addresses ) ) ) );
		}
	}

	/**
	 * Follows an image that isn't where it was to where the same contents
	 * are now, if they are somewhere. Its former path still finds it.
	 *
	 * @param string $path Path in the folder it had.
	 * @return string|null Its path now.
	 */
	public static function follow( string $path ): ?string {
		$id   = self::at( $path );
		$file = self::state( $id )[ $path ] ?? null;
		$to   = null === $file || ! $file['there'] || Folder::exists( $path ) ? null : self::same_file_as( $path, $file );
		if ( null === $to ) {
			return null;
		}
		Folder::whole(
			static function () use ( $id, $path, $file, $to ): void {
				$state = self::state( $id );
				unset( $state[ $path ] );
				update_post_meta( $id, self::STATE, wp_slash( array( $to => $file ) + $state ) );
				update_post_meta( $id, self::PATH, wp_slash( $to ), $path );
				delete_post_meta( $id, self::FORMER, $to );
				add_post_meta( $id, self::FORMER, wp_slash( $path ) );
				self::mark_users( $id );
			}
		);
		return $to;
	}

	/**
	 * A file of the folder no image has yet with the contents of one that's
	 * gone, or null. One with the same name goes first.
	 *
	 * @param string              $path Path it had.
	 * @param array<string,mixed> $file What's known of it (see `STATE`).
	 */
	private static function same_file_as( string $path, array $file ): ?string {
		$paths = self::files()['sizes'][ $file['size'] ] ?? array();
		usort( $paths, static fn( string $a, string $b ): int => ( basename( $b ) === basename( $path ) ) <=> ( basename( $a ) === basename( $path ) ) );
		foreach ( $paths as $other ) {
			if ( 0 === self::at( $other ) && self::is_inside( $other ) && self::hash( $other ) === $file['hash'] ) {
				return $other;
			}
		}
		return null;
	}

	/**
	 * Marks the documents and templates that use an image, to have its path
	 * written again. One with a link to it waits for the next sync:
	 * Obsidian changes those links itself, and would mangle a file changed
	 * at the same time. It doesn't touch the cover or the icon.
	 *
	 * @param int  $id     Attachment ID.
	 * @param bool $at_once Whether to mark them all now.
	 */
	private static function mark_users( int $id, bool $at_once = false ): void {
		foreach ( self::used_by( $id ) as $user ) {
			if ( 'trash' === get_post_status( $user ) || ! Folder::can_read( $user ) ) {
				continue;
			}
			if ( Document::POST_TYPE !== get_post_type( $user ) ) {
				Folder::queue_template( $user );
			} elseif ( ! $at_once && in_array( $id, self::linked_in( $user ), true ) ) {
				Folder::leave( array( $user ) );
			} else {
				Folder::mark( array( $user ) );
			}
		}
	}

	/**
	 * Takes in an image edited outside. When it's a copy, and another one is
	 * still as it was, it's an image of its own from now on.
	 *
	 * @param string             $path  Path in the folder.
	 * @param callable(int):void $apart Has the documents that show an image
	 *                                 read again, given its ID.
	 * @return int The image whose new look documents are to show, or 0.
	 */
	public static function take( string $path, callable $apart ): int {
		$id   = self::at( $path );
		$file = self::state( $id )[ $path ] ?? null;
		if ( null === $file || isset( $file['new'] ) ) {
			return null === $file ? 0 : $id;
		}
		if ( ! self::can_take( $path ) ) {
			// Half a save, or no image: Cortext keeps showing its copy.
			return 0;
		}
		$now = self::seen( $path, self::hash( $path ), $file['ours'], ! empty( $file['edited'] ) );
		if ( $now['hash'] === $file['hash'] ) {
			self::remember( $id, $path, $now );
			return 0;
		}
		if ( ! self::can_have( $id ) || ! current_user_can( 'edit_post', $id ) || ! current_user_can( 'upload_files' ) ) {
			return 0;
		}
		$now['edited'] = true;
		$others        = array_diff( self::paths( $id ), array( $path ) );
		if ( array() !== array_filter( $others, array( Folder::class, 'exists' ) ) ) {
			self::add(
				$path,
				$now,
				(int) wp_get_post_parent_id( $id ),
				static function () use ( $id, $path, $apart ): void {
					$state = self::state( $id );
					unset( $state[ $path ] );
					update_post_meta( $id, self::STATE, wp_slash( $state ) );
					delete_post_meta( $id, self::PATH, $path );
					$apart( $id );
				}
			);
			return 0;
		}
		return self::replace( $id, $path, $now ) ? $id : 0;
	}

	/**
	 * Gives an image new contents, under a new name so nothing shows the old
	 * ones from memory. The former files stay until no document has their
	 * address.
	 *
	 * @param int                 $id   Attachment ID.
	 * @param string              $path Path in the folder.
	 * @param array<string,mixed> $file What's known of the file there.
	 */
	private static function replace( int $id, string $path, array $file ): bool {
		$old    = (string) get_attached_file( $id );
		$meta   = (array) wp_get_attachment_metadata( $id );
		$looks  = array_filter( (array) get_post_meta( $id, self::OLD_FILES, true ), 'is_array' );
		$info   = pathinfo( self::name( $id ) );
		$stem   = $info['filename'] . '-' . substr( $file['hash'], 0, 8 );
		$name   = $stem . '.' . $info['extension'];
		$target = dirname( $old ) . '/' . $name;
		// One this left there when it was cut short, or a former look, will do.
		if ( ! is_file( $target ) || sha1_file( $target ) !== $file['hash'] ) {
			$target = dirname( $old ) . '/' . wp_unique_filename( dirname( $old ), $name );
			if ( ! self::copy( Folder::absolute( $path ), $target, $file['hash'] ) ) {
				return false;
			}
		}
		$was = array( 'full' => array( 'file' => basename( $old ) ) ) + (array) ( $meta['sizes'] ?? array() );
		if ( isset( $meta['original_image'] ) ) {
			$was['original'] = array( 'file' => $meta['original_image'] );
		}
		foreach ( $was as $size => $one ) {
			$looks[ self::OLD_LOOK . $size . ':' . $one['file'] ] = $one;
		}
		$looks = array_filter( $looks, static fn( array $one ): bool => ! preg_match( '/^' . preg_quote( $stem, '/' ) . '[.-]/', (string) ( $one['file'] ?? '' ) ) );
		$size  = wp_getimagesize( $target );
		Folder::whole(
			static function () use ( $id, $path, $file, $target, $looks, $size ): void {
				update_post_meta( $id, self::OLD_FILES, wp_slash( $looks ) );
				update_attached_file( $id, $target );
				wp_update_attachment_metadata(
					$id,
					array(
						'width'  => (int) ( $size[0] ?? 0 ),
						'height' => (int) ( $size[1] ?? 0 ),
						'file'   => _wp_relative_upload_path( $target ),
						'sizes'  => array(),
					)
				);
				self::remember( $id, $path, array( 'new' => 'copied' ) + $file );
			}
		);
		return true;
	}

	/**
	 * An image's file name before it got any other look.
	 *
	 * @param int $id Attachment ID.
	 */
	private static function name( int $id ): string {
		$keys = preg_grep( '/^' . self::OLD_LOOK . 'full:/', array_keys( (array) get_post_meta( $id, self::OLD_FILES, true ) ) );
		return array() === $keys ? basename( self::original( $id ) ) : (string) preg_replace( '/-scaled(?=\.\w+$)/', '', substr( (string) current( $keys ), strlen( self::OLD_LOOK . 'full:' ) ) );
	}

	/**
	 * Makes the smaller sizes of an image that has new contents. Cut short,
	 * it's tried once more and no further: they can take too much memory.
	 *
	 * @param int $id Attachment ID.
	 */
	public static function make_sizes( int $id ): void {
		foreach ( self::state( $id ) as $path => $file ) {
			$new = $file['new'] ?? '';
			if ( ! in_array( $new, array( 'copied', 'again' ), true ) ) {
				continue;
			}
			self::remember( $id, (string) $path, array( 'new' => 'copied' === $new ? 'again' : 'sized' ) + $file );
			self::generate( $id, (string) get_attached_file( $id ) );
			$meta = (array) wp_get_attachment_metadata( $id );
			if ( ! isset( $meta['file'] ) ) {
				// Only images have it, and WordPress deletes former looks by it.
				wp_update_attachment_metadata( $id, array( 'file' => _wp_relative_upload_path( (string) get_attached_file( $id ) ) ) + $meta );
			}
			self::remember( $id, (string) $path, array( 'new' => 'sized' ) + $file );
		}
	}

	/**
	 * Notes that every document shows an image's new contents.
	 *
	 * @param int $id Attachment ID.
	 */
	public static function is_shown( int $id ): void {
		foreach ( self::state( $id ) as $path => $file ) {
			if ( isset( $file['new'] ) ) {
				unset( $file['new'] );
				self::remember( $id, (string) $path, $file );
			}
		}
	}

	/**
	 * Block markup with the addresses of images' former looks as the ones
	 * they have now.
	 *
	 * @param string $content Block markup.
	 */
	public static function current( string $content ): string {
		return (string) preg_replace_callback(
			self::ADDRESS,
			static function ( array $address ): string {
				$id   = self::of_url( $address[0] );
				$size = $id > 0 ? self::size_of( $id, $address[0] ) : null;
				$url  = null === $size ? $address[0] : self::url( $id, $size );
				return basename( self::upload( $address[0] ) ) === basename( self::upload( $url ) ) ? $address[0] : $url;
			},
			$content
		);
	}

	/**
	 * Keeps an editor that was open while an image changed from saving its
	 * former look.
	 *
	 * @param array<string,mixed> $data Post columns, slashed.
	 * @return array<string,mixed>
	 */
	public static function keep_current( $data ) {
		if ( ! in_array( $data['post_type'] ?? '', array( Document::POST_TYPE, Template::POST_TYPE ), true ) || ! str_contains( (string) $data['post_content'], '://' ) ) {
			return $data;
		}
		$content = wp_unslash( (string) $data['post_content'] );
		$current = self::current( $content );
		return $current === $content ? $data : array( 'post_content' => wp_slash( $current ) ) + $data;
	}

	/**
	 * Deletes the files of former looks no document has the address of, its
	 * versions included.
	 */
	private static function clean_looks(): void {
		global $wpdb;
		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- No index says which documents have an address.
		foreach ( $wpdb->get_col( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value LIKE %s", self::OLD_FILES, '%"' . $wpdb->esc_like( self::OLD_LOOK ) . '%' ) ) as $id ) {
			$looks = (array) get_post_meta( (int) $id, self::OLD_FILES, true );
			$left  = $looks;
			foreach ( $looks as $key => $one ) {
				if ( str_starts_with( (string) $key, self::OLD_LOOK ) && null === $wpdb->get_var( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_content LIKE %s OR ID IN ( SELECT post_id FROM {$wpdb->postmeta} WHERE ( meta_key LIKE %s OR meta_key = %s ) AND meta_value LIKE %s ) LIMIT 1", '%/' . $wpdb->esc_like( $one['file'] ) . '%', $wpdb->esc_like( 'field-' ) . '%', Template::META_FIELD_VALUES, '%/' . $wpdb->esc_like( $one['file'] ) . '%' ) ) ) {
					wp_delete_file( dirname( (string) get_attached_file( (int) $id ) ) . '/' . $one['file'] );
					unset( $left[ $key ] );
				}
			}
			if ( array() === $left ) {
				delete_post_meta( (int) $id, self::OLD_FILES );
			} elseif ( $left !== $looks ) {
				update_post_meta( (int) $id, self::OLD_FILES, wp_slash( $left ) );
			}
		}
		// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
	}

	/**
	 * Keeps an image in the media library while a document or template of
	 * the folder shows it: without it their links would lead nowhere.
	 *
	 * @param \WP_Post|false|null $delete Whether to go on; null to.
	 * @param \WP_Post            $image  Attachment.
	 * @return \WP_Post|false|null
	 */
	public static function keep_used( $delete, $image ) {
		if ( null !== $delete || ! Folder::is_ready() || array() === array_filter( self::paths( $image->ID ), array( Folder::class, 'exists' ) ) ) {
			return $delete;
		}
		$users = array_filter( self::used_by( $image->ID ), static fn( int $id ): bool => 'trash' !== get_post_status( $id ) && Folder::can_read( $id ) );
		if ( array() === $users ) {
			return $delete;
		}
		KeptFiles::explain( $image->ID, $users );
		return false;
	}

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

		foreach ( $paths as $path ) {
			// Renamed outside, and nobody said so yet.
			$to = self::follow( $path );
			if ( null !== $to ) {
				return $to;
			}
		}

		$original = self::original( $id );
		if ( ! is_file( $original ) || ! is_readable( $original ) || filesize( $original ) > self::LIMIT ) {
			return null;
		}
		$hash = (string) sha1_file( $original );
		// One deleted outside comes back where it was.
		$again = array_values( array_filter( $paths, static fn( string $path ): bool => ! file_exists( Folder::absolute( $path ) ) ) );
		$path  = $again[0] ?? self::free_path( self::name( $id ), $hash );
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
		self::remember( $id, $path, array( 'time' => (int) filemtime( Folder::absolute( $path ) ) ) + $file );
		return $path;
	}

	/**
	 * Copies the files a document shows to the folder until there's no more
	 * time: a large one takes a while.
	 *
	 * @param int             $document_id Document ID.
	 * @param callable():bool $more        Whether there's time for more.
	 * @return bool Whether none is left to copy.
	 */
	public static function put( int $document_id, callable $more ): bool {
		foreach ( self::used_in( $document_id ) as $id ) {
			$is_there = static fn(): bool => array() !== array_filter( self::paths( $id ), array( Folder::class, 'exists' ) );
			if ( $is_there() ) {
				continue;
			}
			self::path( $id );
			if ( $is_there() && ! $more() ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * What's known of a file (see `STATE`). One saved just now could change
	 * again within the same second, so its date isn't taken for good.
	 *
	 * @param string $path      Path in the folder.
	 * @param string $hash      Its fingerprint.
	 * @param bool   $is_ours   Whether Cortext put it there.
	 * @param bool   $is_edited Whether someone edited it since.
	 * @return array<string,mixed>
	 */
	private static function seen( string $path, string $hash, bool $is_ours, bool $is_edited = false ): array {
		$time = (int) filemtime( Folder::absolute( $path ) );
		return array(
			'hash'  => $hash,
			'size'  => (int) filesize( Folder::absolute( $path ) ),
			'time'  => $time < time() - 1 ? $time : 0,
			'ours'  => $is_ours,
			'there' => true,
		) + ( $is_edited ? array( 'edited' => true ) : array() );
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
	 * Removes what copies cut short left in `attachments/` and in uploads.
	 */
	public static function clean(): void {
		$uploads = wp_get_upload_dir()['basedir'];
		$dirs    = array_merge( array( $uploads ), (array) glob( $uploads . '/[0-9]*/[0-9]*', GLOB_ONLYDIR ) );
		if ( Folder::is_there() && self::is_inside( self::FOLDER ) ) {
			$dirs[] = Folder::absolute( self::FOLDER );
		}
		foreach ( array_filter( $dirs, 'is_dir' ) as $dir ) {
			foreach ( (array) scandir( $dir ) as $name ) {
				if ( preg_match( '/^\..+\.[A-Za-z0-9]{8}\.tmp$/', (string) $name ) && filemtime( $dir . '/' . $name ) < time() - MINUTE_IN_SECONDS ) {
					wp_delete_file( $dir . '/' . $name );
				}
			}
		}
		self::clean_looks();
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
		return 'attachment' === get_post_type( $id ) && ( wp_attachment_is_image( $id ) || self::has_file_name( (string) get_attached_file( $id ) ) )
			&& ( $owner <= 0 || user_can( $owner, 'read_post', $id ) )
			&& ( $parent <= 0 || Document::POST_TYPE !== get_post_type( $parent ) || Folder::can_read( $parent ) );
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
	 * @param string $path      Path in the folder.
	 * @param string $key       `FORMER` for the one that was there before.
	 * @param bool   $is_ending Whether it can be only the end of its path.
	 */
	public static function at( string $path, string $key = self::PATH, bool $is_ending = false ): int {
		global $wpdb;
		// Without wildcards, `LIKE` is an equality that ignores letter case.
		$like = ( $is_ending ? '%/' : '' ) . $wpdb->esc_like( $path );
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by a protected meta value, kept current by every write.
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT m.post_id FROM {$wpdb->postmeta} m INNER JOIN {$wpdb->posts} p ON p.ID = m.post_id WHERE m.meta_key = %s AND LOWER( m.meta_value ) LIKE LOWER( %s ) ORDER BY m.post_id LIMIT 1", $key, $like ) );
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
			$found = $found > 0 ? $found : self::with_old_look( $file );
			if ( 0 === $found ) {
				return 0;
			}
			self::$found[ $file ] = $found;
		}
		return self::$found[ $file ];
	}

	/**
	 * The image a file in uploads is a former look of, or 0.
	 *
	 * @param string $file File in uploads.
	 */
	private static function with_old_look( string $file ): int {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Lookup by name.
		foreach ( $wpdb->get_col( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value LIKE %s ORDER BY post_id", self::OLD_FILES, '%' . $wpdb->esc_like( ':' . basename( $file ) . '"' ) . '%' ) ) as $id ) {
			if ( dirname( (string) get_post_meta( (int) $id, '_wp_attached_file', true ) ) === dirname( $file ) ) {
				return (int) $id;
			}
		}
		return 0;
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
		foreach ( array_keys( (array) get_post_meta( $id, self::OLD_FILES, true ) ) as $key ) {
			if ( str_starts_with( (string) $key, self::OLD_LOOK ) && str_ends_with( (string) $key, ':' . $name ) ) {
				$size = explode( ':', (string) $key )[1];
				return 'original' === $size ? 'full' : $size;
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
	 * The size of the file at a path when it's one of the folder that would
	 * be copied if it weren't too large, or null.
	 *
	 * @param string $path Path in the folder.
	 */
	public static function too_large( string $path ): ?int {
		$file = Folder::absolute( $path );
		$size = self::has_file_name( $path ) && is_file( $file ) && is_readable( $file ) && self::is_inside( $path ) ? (int) filesize( $file ) : 0;
		return $size > self::LIMIT ? $size : null;
	}

	/**
	 * Whether there's a file at a path Cortext can show: one of the
	 * folder, whole and not too large, that is what its name says and
	 * WordPress takes.
	 *
	 * @param string $path Path in the folder.
	 */
	public static function can_take( string $path ): bool {
		$file = Folder::absolute( $path );
		if ( ! self::has_file_name( $path ) || ! is_file( $file ) || ! is_readable( $file ) || ! self::is_inside( $path ) || filesize( $file ) > self::LIMIT ) {
			return false;
		}
		if ( 'image' !== self::kind( $path ) ) {
			require_once ABSPATH . 'wp-admin/includes/file.php';
			return filesize( $file ) > 0 && self::is_whole( $file, $path ) && false !== wp_check_filetype_and_ext( $file, basename( $path ) )['type'];
		}
		$type  = (string) wp_get_image_mime( $file );
		$named = (string) wp_check_filetype( $path )['type'];
		// HEIC and HEIF are the same kind of file, and either name is right.
		$is_named = $named === $type || array() === array_diff( array( $named, $type ), array( 'image/heic', 'image/heif' ) );
		return str_starts_with( $type, 'image/' ) && $is_named && self::is_complete( $file, $type );
	}

	/**
	 * Whether a file that isn't an image has its end. Music and plain text,
	 * for instance, don't say where that is: those have to be still for a
	 * moment.
	 *
	 * @param string $file Absolute path.
	 * @param string $path Path in the folder.
	 */
	private static function is_whole( string $file, string $path ): bool {
		// phpcs:disable WordPress.WP.AlternativeFunctions -- A few bytes here and there of a local file.
		$handle = fopen( $file, 'rb' );
		$size   = (int) filesize( $file );
		if ( false === $handle ) {
			return false;
		}
		$tail = static function ( int $length ) use ( $handle, $size ): string {
			fseek( $handle, max( 0, $size - $length ) );
			return (string) stream_get_contents( $handle );
		};
		try {
			$head = str_pad( (string) fread( $handle, 12 ), 12, "\0" );
			if ( str_starts_with( $head, '%PDF-' ) ) {
				return str_contains( $tail( 2 * KB_IN_BYTES ), '%%EOF' );
			}
			if ( str_starts_with( $head, "PK\3\4" ) ) {
				// Office and OpenDocument files too.
				$end = $tail( 66 * KB_IN_BYTES );
				$at  = strrpos( $end, "PK\5\6" );
				return false !== $at && strlen( $end ) >= $at + 22 && strlen( $end ) >= $at + 22 + unpack( 'v', substr( $end, $at + 20, 2 ) )[1];
			}
			if ( 'ftyp' === substr( $head, 4, 4 ) ) {
				return self::has_boxes( $handle, $size, 'moov' );
			}
			$length = 'RIFF' === substr( $head, 0, 4 ) ? unpack( 'V', substr( $head, 4, 4 ) )[1] : 0;
			if ( $length > 0 && 0xFFFFFFFF !== $length ) {
				return $length + 8 <= $size;
			}
		} finally {
			fclose( $handle );
		}
		// phpcs:enable WordPress.WP.AlternativeFunctions
		$is_still = filemtime( $file ) < time() - self::STILL;
		if ( ! $is_still ) {
			self::$unsettled[ $path ] = $path;
		}
		return $is_still;
	}

	/**
	 * Whether a file made of boxes, like an MP4 or an AVIF, has the one with
	 * its index, and the last one ends where the file does.
	 *
	 * @param resource $handle File.
	 * @param int      $size   Its size.
	 * @param string   $index  Name of that box.
	 */
	private static function has_boxes( $handle, int $size, string $index ): bool {
		$has_index = false;
		$at        = 0;
		while ( $at + 8 <= $size ) {
			fseek( $handle, $at );
			// phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fread -- A few bytes here and there of a local file.
			$box       = unpack( 'Nlength/a4name/Jlong', str_pad( (string) fread( $handle, 16 ), 16, "\0" ) );
			$has_index = $has_index || $index === $box['name'];
			$length    = 1 === $box['length'] ? $box['long'] : ( 0 === $box['length'] ? $size - $at : $box['length'] );
			$at       += max( 8, $length );
		}
		return $has_index && $at === $size;
	}

	/**
	 * Whether an image's file has its end, as far as its kind says. Another
	 * app may be halfway through saving it.
	 *
	 * @param string $file Absolute path.
	 * @param string $type MIME type.
	 */
	private static function is_complete( string $file, string $type ): bool {
		// phpcs:disable WordPress.WP.AlternativeFunctions -- A few bytes here and there of a local file.
		$handle = fopen( $file, 'rb' );
		$size   = (int) filesize( $file );
		if ( false === $handle ) {
			return false;
		}
		try {
			if ( 'image/png' === $type ) {
				fseek( $handle, 8 );
				do {
					$chunk = unpack( 'Nlength/a4name', str_pad( (string) fread( $handle, 8 ), 8, "\0" ) );
					fseek( $handle, $chunk['length'] + 4, SEEK_CUR );
				} while ( 'IEND' !== $chunk['name'] && ctype_alpha( $chunk['name'] ) && ftell( $handle ) < $size );
				return 'IEND' === $chunk['name'] && ftell( $handle ) <= $size;
			}
			if ( 'image/jpeg' === $type ) {
				// Past its headers, which can hold a small image with an end of its own.
				fseek( $handle, 2 );
				do {
					$part = unpack( 'Cstart/Ccode/nlength', str_pad( (string) fread( $handle, 4 ), 4, "\0" ) );
					fseek( $handle, max( 0, $part['length'] - 2 ), SEEK_CUR );
				} while ( 0xFF === $part['start'] && 0xDA !== $part['code'] && ftell( $handle ) < $size );
				$last = '';
				while ( 0xDA === $part['code'] && ! feof( $handle ) ) {
					$read = $last . fread( $handle, MB_IN_BYTES );
					if ( str_contains( $read, "\xFF\xD9" ) ) {
						return true;
					}
					$last = substr( $read, -1 );
				}
				return false;
			}
			if ( 'image/gif' === $type ) {
				fseek( $handle, max( 0, $size - KB_IN_BYTES ) );
				return str_ends_with( rtrim( (string) fread( $handle, KB_IN_BYTES ), "\0\r\n " ), ';' );
			}
			if ( in_array( $type, array( 'image/avif', 'image/heic', 'image/heif' ), true ) ) {
				return self::has_boxes( $handle, $size, 'meta' );
			}
			if ( 'image/webp' === $type ) {
				fseek( $handle, 4 );
				return unpack( 'V', str_pad( (string) fread( $handle, 4 ), 4, "\0" ) )[1] + 8 <= $size;
			}
			return true;
		} finally {
			fclose( $handle );
		}
		// phpcs:enable WordPress.WP.AlternativeFunctions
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
		if ( $known > 0 || ! self::can_take( $path ) ) {
			return $known;
		}
		$file  = self::seen( $path, self::hash( $path ), false );
		$known = self::same_as( basename( $path ), $file );
		foreach ( $known > 0 ? self::paths( $known ) : array() as $was ) {
			// Under a new name: it's still Cortext's if it was.
			if ( self::follow( $was ) === $path ) {
				return $known;
			}
		}
		if ( $known > 0 ) {
			self::remember( $known, $path, $file );
			return $known;
		}
		return current_user_can( 'upload_files' ) ? self::add( $path, $file, $document_id ) : 0;
	}

	/**
	 * Makes an image of the media library from a file of the folder.
	 *
	 * @param string              $path      Path in the folder.
	 * @param array<string,mixed> $file      What's known of it (see `STATE`).
	 * @param int                 $parent_id Document that shows it.
	 * @param callable|null       $also      What else goes in along with it.
	 * @return int Attachment ID, or 0.
	 */
	private static function add( string $path, array $file, int $parent_id, ?callable $also = null ): int {
		$uploads = wp_upload_dir();
		$name    = sanitize_file_name( basename( $path ) );
		$target  = $uploads['path'] . '/' . $name;
		if ( ! empty( $uploads['error'] ) ) {
			return 0;
		}
		// One this left there when it was cut short will do.
		if ( ! is_file( $target ) || sha1_file( $target ) !== $file['hash'] || self::of_url( $uploads['url'] . '/' . $name ) > 0 ) {
			$target = $uploads['path'] . '/' . wp_unique_filename( $uploads['path'], $name );
			if ( ! self::copy( Folder::absolute( $path ), $target, $file['hash'] ) ) {
				return 0;
			}
		}
		$id = Folder::whole(
			static function () use ( $path, $file, $target, $parent_id, $also ): int {
				$id = wp_insert_attachment(
					array(
						'post_mime_type' => (string) wp_check_filetype( $target )['type'],
						'post_title'     => pathinfo( $path, PATHINFO_FILENAME ),
						'post_author'    => get_current_user_id(),
					),
					$target,
					$parent_id
				);
				if ( $id > 0 ) {
					self::remember( $id, $path, $file );
					null === $also || $also();
				}
				return $id;
			}
		);
		if ( $id > 0 ) {
			self::generate( $id, $target );
		}
		return $id;
	}

	/**
	 * Whether there's memory to make smaller sizes of an image: all of it is
	 * in there at once, pixel by pixel and twice as its file has it, along
	 * with one of its sizes.
	 *
	 * @param int $pixels Pixels it has.
	 * @param int $bytes  Bytes its file has.
	 */
	private static function fits_in_memory( int $pixels, int $bytes ): bool {
		wp_raise_memory_limit( 'image' );
		$limit = wp_convert_hr_to_bytes( (string) ini_get( 'memory_limit' ) );
		return $pixels <= self::MAX_PIXELS && ( $limit <= 0 || 4 * ( $pixels + 2560 * 2560 ) + 2 * $bytes < $limit - memory_get_usage() );
	}

	/**
	 * Makes the smaller sizes of an image, or notes how long audio or video
	 * is.
	 *
	 * @param int    $id   Attachment ID.
	 * @param string $file Absolute path of its file in uploads.
	 */
	private static function generate( int $id, string $file ): void {
		require_once ABSPATH . 'wp-admin/includes/image.php';
		require_once ABSPATH . 'wp-admin/includes/media.php';
		$size = wp_getimagesize( $file );
		if ( is_array( $size ) && ! self::fits_in_memory( $size[0] * $size[1], (int) filesize( $file ) ) ) {
			// Shown whole: making sizes of it could run out of memory.
			add_filter( 'intermediate_image_sizes_advanced', '__return_empty_array', 99 );
			add_filter( 'big_image_size_threshold', '__return_false', 99 );
		}
		wp_update_attachment_metadata( $id, wp_generate_attachment_metadata( $id, $file ) );
		remove_filter( 'intermediate_image_sizes_advanced', '__return_empty_array', 99 );
		remove_filter( 'big_image_size_threshold', '__return_false', 99 );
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
		$file  = (string) get_post_meta( $id, '_wp_attached_file', true );
		$names = '' === $file ? array() : array( $file );
		foreach ( (array) get_post_meta( $id, self::OLD_FILES, true ) as $key => $one ) {
			if ( str_starts_with( (string) $key, self::OLD_LOOK . 'full:' ) ) {
				$names[] = dirname( $file ) . '/' . $one['file'];
			}
		}
		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- No index says which documents use an image.
		$in_text = array();
		foreach ( $names as $name ) {
			$in_text = array_merge( $in_text, $wpdb->get_col( $wpdb->prepare( "SELECT post_id FROM {$wpdb->postmeta} WHERE ( meta_key LIKE %s OR meta_key = %s ) AND meta_value LIKE %s", $wpdb->esc_like( 'field-' ) . '%', Template::META_FIELD_VALUES, '%/' . $wpdb->esc_like( (string) preg_replace( '/(?:-scaled)?\.\w+$/', '', $name ) ) . '%' ) ) );
			$in_text = array_merge( $in_text, $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type NOT IN ( 'revision', 'attachment' ) AND ( post_content LIKE %s OR post_content LIKE %s )", '%/' . $wpdb->esc_like( (string) preg_replace( '/(?:-scaled)?\.\w+$/', '', $name ) ) . '%', '%wp-image-' . $id . '"%' ) ) );
		}
		$in_meta = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT m.post_id FROM {$wpdb->postmeta} m INNER JOIN {$wpdb->posts} p ON p.ID = m.post_id WHERE p.post_type <> 'revision' AND ( ( m.meta_key = '_thumbnail_id' AND m.meta_value = %s ) OR ( m.meta_key = %s AND m.meta_value LIKE %s ) OR ( ( m.meta_key LIKE %s OR m.meta_key = %s ) AND ( m.meta_value = %s OR m.meta_value LIKE %s OR m.meta_value LIKE %s ) ) )",
				(string) $id,
				DocumentIdentity::META_KEY,
				'%"id":' . $id . '}%',
				$wpdb->esc_like( 'field-' ) . '%',
				Template::META_FIELD_VALUES,
				(string) $id,
				'%i:' . $id . ';%',
				'%"' . $id . '"%'
			)
		);
		// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		return array_values( array_unique( array_map( 'intval', array_merge( $in_text, $in_meta ) ) ) );
	}

	/**
	 * What people wrote in a document's or a template's properties, where
	 * there can be the address of a file.
	 *
	 * @param int $id Document or template ID.
	 * @return array<string,string> By `field-<id>`.
	 */
	private static function texts( int $id ): array {
		$values = Template::POST_TYPE === get_post_type( $id )
			? (array) get_post_meta( $id, Template::META_FIELD_VALUES, true )
			: array_map( static fn( $all ) => $all[0] ?? '', (array) get_post_meta( $id ) );
		$is     = static fn( $value, $key ): bool => is_string( $value ) && str_contains( $value, '://' ) && 1 === preg_match( '/^field-(\d+)$/', (string) $key, $field ) && in_array( get_post_meta( (int) $field[1], 'type', true ), array( 'text', 'url' ), true );
		return array_filter( $values, $is, ARRAY_FILTER_USE_BOTH );
	}

	/**
	 * Gives a document's or a template's properties the addresses images
	 * have now.
	 *
	 * @param int $id Document or template ID.
	 * @return bool Whether any changed.
	 */
	public static function refresh_texts( int $id ): bool {
		$texts   = self::texts( $id );
		$changed = array_diff_assoc( array_map( array( self::class, 'current' ), $texts ), $texts );
		if ( array() === $changed ) {
			return false;
		}
		if ( Template::POST_TYPE === get_post_type( $id ) ) {
			update_post_meta( $id, Template::META_FIELD_VALUES, wp_slash( $changed + (array) get_post_meta( $id, Template::META_FIELD_VALUES, true ) ) );
		} else {
			foreach ( $changed as $key => $value ) {
				update_post_meta( $id, $key, wp_slash( $value ) );
			}
		}
		return true;
	}

	/**
	 * The files a document has links to: in its text and its properties.
	 *
	 * @param int $document_id Document ID.
	 * @return int[]
	 */
	private static function linked_in( int $document_id ): array {
		preg_match_all( self::ADDRESS, implode( ' ', array( (string) get_post_field( 'post_content', $document_id ), ...array_values( self::texts( $document_id ) ) ) ), $urls );
		$ids = array_map( static fn( string $url ): int => self::of_url( (string) preg_replace( '/[.,;:!?\]]+$/', '', $url ) ), $urls[0] );
		foreach ( (array) get_post_meta( $document_id ) as $key => $values ) {
			if ( preg_match( '/^field-(\d+)$/', (string) $key, $field ) && 'files' === get_post_meta( (int) $field[1], 'type', true ) ) {
				array_push( $ids, ...array_map( 'intval', $values ) );
			}
		}
		return $ids;
	}

	/**
	 * The files a document shows: in its text, properties, cover and icon.
	 *
	 * @param int $document_id Document ID.
	 * @return int[]
	 */
	private static function used_in( int $document_id ): array {
		$icon = json_decode( (string) get_post_meta( $document_id, DocumentIdentity::META_KEY, true ), true );
		$ids  = array_merge( self::linked_in( $document_id ), array( (int) get_post_thumbnail_id( $document_id ), (int) ( $icon['id'] ?? 0 ) ) );
		return array_values( array_unique( array_filter( $ids ) ) );
	}

	/**
	 * Takes out of the folder what a document that leaves it showed, unless
	 * another document in it does too, and what was uploaded to it.
	 *
	 * @param int $document_id Document ID.
	 */
	public static function release( int $document_id ): void {
		foreach ( array_unique( array_merge( self::used_in( $document_id ), array_keys( get_attached_media( '', $document_id ) ) ) ) as $id ) {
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
			if ( $file['ours'] && $file['there'] && ! Folder::exists( $path ) ) {
				// It may have another name by now.
				$path = self::same_file_as( $path, $file ) ?? $path;
			}
			if ( $file['ours'] && $file['there'] && Folder::exists( $path ) ) {
				if ( empty( $file['edited'] ) && self::hash( $path ) === $file['hash'] ) {
					Folder::delete( $path );
				} else {
					self::to_trash( $path );
				}
			}
		}
		foreach ( array( self::PATH, self::STATE, self::FORMER ) as $key ) {
			delete_post_meta( $id, $key );
		}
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
		foreach ( $gone as $id ) {
			self::mark_users( $id, true );
		}
	}

	/**
	 * Every document with a file, for a folder from before they were in it.
	 *
	 * @return int[]
	 */
	public static function documents(): array {
		global $wpdb;
		$like = '%' . $wpdb->esc_like( (string) wp_parse_url( wp_get_upload_dir()['baseurl'], PHP_URL_PATH ) ) . '/%';
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Once for each folder.
		return array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE post_type = %s AND post_status <> 'trash' AND ( post_content LIKE %s OR ID IN ( SELECT post_id FROM {$wpdb->postmeta} WHERE meta_key = '_thumbnail_id' OR ( meta_key = %s AND meta_value LIKE %s ) OR meta_key IN ( SELECT CONCAT( 'field-', post_id ) FROM {$wpdb->postmeta} WHERE meta_key = 'type' AND meta_value = 'files' ) OR ( meta_key LIKE %s AND meta_value LIKE %s ) ) )", Document::POST_TYPE, $like, DocumentIdentity::META_KEY, '%"image"%', $wpdb->esc_like( 'field-' ) . '%', $like ) ) );
	}
}
