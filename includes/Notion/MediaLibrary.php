<?php
/**
 * Copies files from Notion into the media library.
 *
 * Notion serves uploaded files from addresses that stop working about an
 * hour after the API hands them out, so imported content points at a copy
 * in the media library instead. Icons and covers hosted elsewhere are
 * copied too, since a cover is a featured image. Each copy remembers which
 * file it came from, and a file that was copied before is reused.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion;

defined( 'ABSPATH' ) || exit;

use Cortext\Import\Report;
use Cortext\Media\Uploads;
use Cortext\Notion\Export\Export;
use Cortext\Notion\Export\ExportFiles;
use WP_Error;

final class MediaLibrary {

	/**
	 * Attachment meta holding the Notion file a copy came from.
	 */
	public const META_FILE = 'cortext_notion_file';

	/**
	 * Seconds one download may take. A tick already spends a few seconds
	 * fetching, and PHP often stops a request at 30.
	 */
	private const TIMEOUT_SECS = 15;

	/**
	 * Seconds the import waits for one file from Notion, a copy or one of
	 * Notion's own icons, before counting it as not brought in.
	 */
	public static function timeout(): int {
		/**
		 * Filters how many seconds the import waits for one Notion file
		 * to download before counting it as not copied.
		 *
		 * @param int $seconds Time allowed per file.
		 */
		return (int) apply_filters( 'cortext_notion_media_timeout_seconds', self::TIMEOUT_SECS );
	}

	/**
	 * Whether a Notion file object is a file Notion hosts, as opposed to
	 * an external link, an emoji or anything else.
	 *
	 * @param mixed $file Notion file object.
	 */
	public static function is_hosted( $file ): bool {
		return is_array( $file )
			&& 'file' === ( $file['type'] ?? '' )
			&& '' !== (string) ( $file['file']['url'] ?? '' );
	}

	/**
	 * The address of a Notion file object, uploaded or external, or of a
	 * workspace's custom emoji, which is an image too. Other kinds, such as
	 * emoji or Notion's own icons, have none.
	 *
	 * @param array $file Notion file object.
	 */
	public static function file_url( array $file ): string {
		$type = (string) ( $file['type'] ?? '' );
		if ( ! in_array( $type, array( 'file', 'external', 'custom_emoji' ), true ) ) {
			return '';
		}
		return (string) ( $file[ $type ]['url'] ?? '' );
	}

	/**
	 * What identifies a file between imports. For a file Notion hosts,
	 * its address without the signature, which is the only part that
	 * changes between fetches. For any other, the whole address, since its
	 * query can tell one image from another.
	 *
	 * @param array $file Notion file object.
	 */
	public static function file_key( array $file ): string {
		$url = self::file_url( $file );
		return self::is_hosted( $file ) ? (string) strtok( $url, '?#' ) : $url;
	}

	/**
	 * Where a file from an uploaded Notion export sits on disk, or an empty
	 * string for any other file. The path only counts when it leads to a
	 * file inside an export.
	 *
	 * @param array $file Notion file object.
	 */
	private static function local_path( array $file ): string {
		$path = (string) ( $file['file']['path'] ?? '' );
		return self::is_hosted( $file )
			&& str_starts_with( self::file_url( $file ), ExportFiles::FILE_SCHEME )
			&& '' !== $path
			&& Export::holds( $path ) ? $path : '';
	}

	/**
	 * The attachment a file was copied to before, or 0.
	 *
	 * @param array $file Notion file object.
	 */
	public function find( array $file ): int {
		$ids = get_posts(
			array(
				'post_type'      => 'attachment',
				'post_status'    => 'inherit',
				'meta_key'       => self::META_FILE, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
				'meta_value'     => self::file_key( $file ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
				'fields'         => 'ids',
				'posts_per_page' => 1,
				'no_found_rows'  => true,
			)
		);

		return array() === $ids ? 0 : (int) $ids[0];
	}

	/**
	 * The error for a file Notion no longer has, or that isn't what its
	 * name says.
	 */
	private static function damaged(): WP_Error {
		return new WP_Error( 'cortext_notion_media_damaged', __( 'Notion no longer has the file, or it is damaged there.', 'cortext' ) );
	}

	/**
	 * Why a file wasn't copied, as a `Report` cause and its detail.
	 *
	 * @param WP_Error $error Error from `copy()`.
	 * @return array{0:string,1:string} Cause and detail.
	 */
	public static function cause_of( WP_Error $error ): array {
		switch ( $error->get_error_code() ) {
			case 'cortext_notion_media_expired':
				return array( Report::CAUSE_FILE_EXPIRED, '' );
			case 'cortext_notion_media_too_large':
				return array( Report::CAUSE_FILE_TOO_LARGE, (string) size_format( wp_max_upload_size() ) );
			case 'cortext_notion_media_unknown_type':
				return array( Report::CAUSE_FILE_TYPE_NOT_ALLOWED, '' );
			case 'cortext_notion_media_not_in_export':
				return array( Report::CAUSE_FILE_NOT_IN_EXPORT, '' );
			case 'cortext_notion_media_damaged':
				return array( Report::CAUSE_FILE_DAMAGED, '' );
		}
		return array( Report::CAUSE_FILE_FAILED, $error->get_error_message() );
	}

	/**
	 * Copies a file into the media library, attached to the document that
	 * uses it, or returns the copy made earlier. Only users who can upload
	 * files get new copies.
	 *
	 * @param array $file        Notion file object.
	 * @param int   $document_id Document the file belongs to.
	 * @return int|WP_Error Attachment ID, or why the file wasn't copied.
	 */
	public function copy( array $file, int $document_id ) {
		$url = self::file_url( $file );
		if ( '' === $url ) {
			return new WP_Error( 'cortext_notion_media_no_file', __( 'There is no file to copy.', 'cortext' ) );
		}

		$existing = $this->find( $file );
		if ( $existing > 0 ) {
			return $existing;
		}

		// Notion's export leaves out some files, like those in Files
		// properties, and the address of one it left out leads nowhere.
		if ( str_starts_with( $url, ExportFiles::FILE_SCHEME ) && '' === self::local_path( $file ) ) {
			return new WP_Error( 'cortext_notion_media_not_in_export', __( 'The export doesn\'t include this file.', 'cortext' ) );
		}

		// An import mustn't add files for someone who can add none by
		// hand.
		if ( ! Uploads::can_upload() ) {
			return new WP_Error( 'cortext_notion_media_not_allowed', __( 'You are not allowed to upload files.', 'cortext' ) );
		}

		require_once ABSPATH . 'wp-admin/includes/file.php';
		require_once ABSPATH . 'wp-admin/includes/media.php';
		require_once ABSPATH . 'wp-admin/includes/image.php';

		// A file can name itself when its address doesn't, as with Notion's
		// address for a pasted image.
		$name = (string) ( $file['file']['name'] ?? '' );
		if ( '' === $name ) {
			$name = rawurldecode( wp_basename( (string) wp_parse_url( $url, PHP_URL_PATH ) ) );
		}
		$temp = wp_tempnam( $name );
		if ( ! $temp ) {
			return new WP_Error( 'cortext_notion_media_no_temp_file', __( 'Could not create a temporary file.', 'cortext' ) );
		}

		$max_bytes = wp_max_upload_size();

		$error = null;
		$local = self::local_path( $file );
		if ( '' !== $local ) {
			if ( ! copy( $local, $temp ) ) { // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_copy
				$error = new WP_Error( 'cortext_notion_media_unavailable', __( 'Couldn\'t copy the file.', 'cortext' ) );
			}
		} else {
			$response = wp_safe_remote_get(
				$url,
				array(
					'timeout'             => self::timeout(),
					'stream'              => true,
					'filename'            => $temp,
					// One byte over the limit tells a file that fits exactly
					// from one that was cut short.
					'limit_response_size' => $max_bytes + 1,
				)
			);
			if ( is_wp_error( $response ) ) {
				$error = $response;
			} elseif ( 200 !== (int) wp_remote_retrieve_response_code( $response ) ) {
				// Notion's links to the files it keeps run out after an hour,
				// and the file host then turns them down. A file it lost
				// answers as not found however fresh the link.
				$code = (int) wp_remote_retrieve_response_code( $response );
				if ( self::is_hosted( $file ) && in_array( $code, array( 400, 403 ), true ) ) {
					$error = new WP_Error( 'cortext_notion_media_expired', __( 'Notion\'s link to the file ran out.', 'cortext' ) );
				} elseif ( self::is_hosted( $file ) && 404 === $code ) {
					$error = self::damaged();
				} else {
					$error = new WP_Error( 'cortext_notion_media_unavailable', __( 'The file could not be downloaded.', 'cortext' ) );
				}
			}
		}

		// A file from an export is on the site already, so the upload limit
		// doesn't apply to it.
		if ( null === $error && '' === $local && (int) filesize( $temp ) > $max_bytes ) {
			$error = new WP_Error( 'cortext_notion_media_too_large', __( 'The file is larger than this site accepts.', 'cortext' ) );
		}

		if ( null === $error && ! wp_check_filetype( $name )['ext'] ) {
			// Images from image services often have no extension in their
			// address; name the file after what was downloaded.
			$mime      = wp_get_image_mime( $temp );
			$extension = false === $mime ? false : wp_get_default_extension_for_mime_type( $mime );
			if ( false === $extension ) {
				$error = new WP_Error( 'cortext_notion_media_unknown_type', __( 'The file type could not be told.', 'cortext' ) );
			} else {
				$name = ( '' === $name ? 'notion-image' : $name ) . '.' . $extension;
			}
		}

		// A name the site accepts on something that isn't what the name
		// says, like the error page an export holds for a file Notion lost.
		// The upload would turn it down with a message about file types.
		if ( null === $error && ! current_user_can( 'unfiltered_upload' ) && ! wp_check_filetype_and_ext( $temp, $name )['type'] ) {
			$error = self::damaged();
		}

		if ( null === $error ) {
			$attachment_id = media_handle_sideload(
				array(
					'name'     => $name,
					'tmp_name' => $temp,
				),
				$document_id
			);
			if ( ! is_wp_error( $attachment_id ) ) {
				update_post_meta( (int) $attachment_id, self::META_FILE, self::file_key( $file ) );
				return (int) $attachment_id;
			}
			$error = $attachment_id;
		}

		// A sideload that worked moved the file away; anything else leaves
		// it behind.
		if ( file_exists( $temp ) ) {
			wp_delete_file( $temp );
		}

		return $error;
	}
}
