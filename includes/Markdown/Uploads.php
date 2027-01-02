<?php
/**
 * Files of the media library, by their address in uploads.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

final class Uploads {

	/** An address, in block markup. */
	public const ADDRESS = '#https?://[^\s"\'()<>\\\\]+#';

	/**
	 * Files already looked up, by their file in uploads.
	 *
	 * @var array<string,int>
	 */
	private static array $found = array();

	/**
	 * The file of the library an address in uploads is of, or 0. The app's
	 * port can change, so on this computer any port will do.
	 *
	 * @param string $url Address, of the file or one of an image's sizes.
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
		$url  = '' === $file ? $url : str_replace( wp_basename( $url ), $file, $url );
		$name = self::upload( $url );
		if ( '' !== $name ) {
			// Whoever reads this address back won't need to look for it.
			self::$found[ $name ] = $id;
		}
		return $url;
	}
}
