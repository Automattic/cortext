<?php
/**
 * Copies the images and files that imported documents use into the media
 * library, once for each content however many documents use it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Import\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Import\Report;
use WP_Error;

final class Attachments {

	/** Attachment meta with the hash of what the file held. */
	private const META_HASH = '_cortext_markdown_file';

	/**
	 * Files that can carry a script. They stay out even where a site takes
	 * them, since whoever made them isn't who's importing.
	 */
	private const REFUSED = '/\.(?:svgz?|x?html?|shtml|xht|js|mjs|xml|xsl|swf|php\d?|phtml|phar)$/i';

	/**
	 * The upload with a file's content, or 0.
	 *
	 * @param string $path Where the file is.
	 */
	public static function find( string $path ): int {
		$found = get_posts(
			array(
				'post_type'      => 'attachment',
				'post_status'    => 'inherit',
				'posts_per_page' => 1,
				'fields'         => 'ids',
				'no_found_rows'  => true,
				'meta_key'       => self::META_HASH, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
				'meta_value'     => (string) sha1_file( $path ), // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
			)
		);
		$id    = (int) ( $found[0] ?? 0 );
		return $id > 0 && current_user_can( 'read_post', $id ) ? $id : 0;
	}

	/**
	 * Copies a file, or finds the copy there is. An error's code is a cause
	 * for the import's report.
	 *
	 * @param string $path        Where the file is.
	 * @param string $name        What it's called.
	 * @param int    $document_id Document that uses it.
	 * @return int|WP_Error Attachment ID.
	 */
	public static function copy( string $path, string $name, int $document_id ) {
		if ( ! current_user_can( 'upload_files' ) ) {
			return new WP_Error( Report::CAUSE_FILE_FAILED, __( 'You are not allowed to upload files.', 'cortext' ) );
		}
		if ( preg_match( self::REFUSED, $name ) || ! wp_check_filetype( $name )['type'] ) {
			return new WP_Error( Report::CAUSE_FILE_TYPE_NOT_ALLOWED );
		}
		$existing = self::find( $path );
		if ( $existing > 0 && '' !== (string) get_post_meta( $existing, '_wp_attached_file', true ) ) {
			return $existing;
		}
		if ( $existing > 0 ) {
			// A request died while adding it, before saying where its file is.
			wp_delete_attachment( $existing, true );
		}

		require_once ABSPATH . 'wp-admin/includes/file.php';
		require_once ABSPATH . 'wp-admin/includes/media.php';
		require_once ABSPATH . 'wp-admin/includes/image.php';

		$temp = wp_tempnam( $name );
		if ( ! $temp || ! copy( $path, $temp ) ) { // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_copy
			return new WP_Error( Report::CAUSE_FILE_FAILED, __( 'Couldn\'t copy the file. The site may be out of disk space.', 'cortext' ) );
		}
		// Something that isn't what its name says, whoever is importing.
		if ( ! wp_check_filetype_and_ext( $temp, $name )['type'] ) {
			wp_delete_file( $temp );
			return new WP_Error( Report::CAUSE_FILE_DAMAGED );
		}

		try {
			$id = media_handle_sideload(
				array(
					'name'     => $name,
					'tmp_name' => $temp,
				),
				$document_id,
				null,
				// Marked as it's added: if the request dies while the sizes of
				// a big image are made, the next one finds this copy.
				array( 'meta_input' => array( self::META_HASH => (string) sha1_file( $path ) ) )
			);
		} finally {
			if ( file_exists( $temp ) ) {
				wp_delete_file( $temp );
			}
		}
		return is_wp_error( $id ) ? new WP_Error( Report::CAUSE_FILE_FAILED, $id->get_error_message() ) : (int) $id;
	}
}
