<?php
/**
 * Says why a file can't be deleted from the media library.
 *
 * `FolderFiles::keep_used()` keeps a file while a document or template of
 * the folder uses it. WordPress only says that it couldn't be deleted. Here
 * each screen that can delete one says which document to look in. Only
 * documents the person can open count: when there are others, or none they
 * can, nothing says so.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\Template;
use WP_Error;
use WP_REST_Request;

final class KeptFiles {

	/**
	 * Why each file was kept in this request, by attachment ID.
	 *
	 * @var array<int,string>
	 */
	private static array $reasons = array();

	public static function register(): void {
		add_filter( 'rest_request_after_callbacks', array( self::class, 'explain_in_rest' ), 10, 3 );
		add_action( 'wp_enqueue_media', array( self::class, 'explain_in_media_window' ) );
	}

	/**
	 * Tells whoever is deleting a file why it stays. On WordPress's own
	 * screens, which have no place for a reason, the request ends here.
	 *
	 * @param int   $id    Attachment ID.
	 * @param int[] $users Documents and templates that use it.
	 */
	public static function explain( int $id, array $users ): void {
		$reason = self::reason( $id, $users );
		unset( self::$reasons[ $id ] );
		if ( '' === $reason ) {
			return;
		}
		self::$reasons[ $id ] = $reason;

		// phpcs:disable WordPress.Security.NonceVerification.Recommended -- WordPress checked it before deleting; this only picks how to answer.
		$action = isset( $_REQUEST['action'] ) ? sanitize_key( $_REQUEST['action'] ) : '';
		if ( wp_doing_ajax() ) {
			if ( 'delete-post' === $action && isset( $_REQUEST['id'] ) && (int) $_REQUEST['id'] === $id ) {
				wp_send_json_error(
					array(
						'message' => $reason,
						'file'    => self::name( $id ),
					)
				);
			}
			return;
		}
		if ( is_admin() && in_array( $GLOBALS['pagenow'] ?? '', array( 'upload.php', 'post.php' ), true ) ) {
			// In bulk, it's one of many.
			$is_one = ! isset( $_REQUEST['media'] ) || 1 === count( (array) $_REQUEST['media'] );
			wp_die(
				esc_html( $is_one ? $reason : self::name( $id ) . ': ' . $reason ),
				esc_html__( 'File in use', 'cortext' ),
				array(
					'response'  => 409,
					'back_link' => true,
				)
			);
		}
		// phpcs:enable WordPress.Security.NonceVerification.Recommended
	}

	/**
	 * Puts the reason in the error of a REST request to delete a file.
	 *
	 * @param mixed           $response Response, or an error.
	 * @param array           $handler  Route handler.
	 * @param WP_REST_Request $request  Request.
	 * @return mixed
	 */
	public static function explain_in_rest( $response, $handler, $request ) {
		$reason = $request instanceof WP_REST_Request ? self::$reasons[ (int) $request['id'] ] ?? '' : '';
		if ( '' === $reason || ! $response instanceof WP_Error || 'rest_cannot_delete' !== $response->get_error_code() || ! preg_match( '#^/wp/v2/media/\d+$#', $request->get_route() ) ) {
			return $response;
		}
		return new WP_Error( 'cortext_file_in_use', $reason, array( 'status' => 409 ) );
	}

	/**
	 * Has the media window show the reason. It has one text for every
	 * error, and none when several files are deleted at once.
	 */
	public static function explain_in_media_window(): void {
		wp_add_inline_script(
			'media-views',
			<<<'JS'
( function ( $, l10n ) {
	const usual = l10n.errorDeleting;
	let untold = [], reason = '', waiting = 0;
	$.ajaxPrefilter( ( options, original, request ) => {
		if ( original.data?.action !== 'delete-post' ) {
			return;
		}
		waiting++;
		// These run before the media window's own.
		request.done( ( response ) => {
			const data = response?.data;
			if ( response?.success !== false || ! data?.message ) {
				return;
			}
			reason = data.message;
			let isTold = false;
			Object.defineProperty( l10n, 'errorDeleting', {
				configurable: true,
				get() {
					isTold = true;
					return reason;
				},
			} );
			request.always( () => {
				Object.defineProperty( l10n, 'errorDeleting', { configurable: true, writable: true, enumerable: true, value: usual } );
				if ( ! isTold ) {
					untold.push( data );
				}
			} );
		} );
		request.always( () => setTimeout( () => {
			if ( --waiting || ! untold.length ) {
				return;
			}
			const all = untold;
			untold = [];
			window.alert( all.map( ( { file, message } ) => all.length > 1 ? file + ': ' + message : message ).join( '\n\n' ) );
		} ) );
	} );
} )( window.jQuery, window.wp.media.view.l10n );
JS
		);
	}

	/**
	 * Which document uses a file and what to do, or empty when it's none
	 * the current user can open.
	 *
	 * @param int   $id    Attachment ID.
	 * @param int[] $users Documents and templates that use it.
	 */
	private static function reason( int $id, array $users ): string {
		$users = array_values( array_filter( $users, array( self::class, 'can_open' ) ) );
		if ( array() === $users ) {
			return '';
		}
		$is_archived = static fn( int $user ): bool => Documents::STATUS_ARCHIVED === get_post_status( $user );
		usort( $users, static fn( int $a, int $b ): int => array( $is_archived( $a ), $a ) <=> array( $is_archived( $b ), $b ) );
		$title       = trim( wp_strip_all_tags( html_entity_decode( get_post( $users[0] )->post_title, ENT_QUOTES, 'UTF-8' ) ) );
		$title       = '' === $title ? __( 'Untitled', 'cortext' ) : $title;
		$first       = Template::POST_TYPE === get_post_type( $users[0] )
			/* translators: %s: template title. */
			? sprintf( __( 'The template “%s”', 'cortext' ), $title )
			/* translators: %s: document title. */
			: sprintf( __( '“%s”', 'cortext' ), $title );
		$more     = count( $users ) - 1;
		$is_image = wp_attachment_is_image( $id );
		if ( 0 === $more ) {
			$reason = $is_image
				/* translators: %s: title of a document, in quotes. */
				? sprintf( __( '%s uses this image. Remove it from there before deleting it.', 'cortext' ), $first )
				/* translators: %s: title of a document, in quotes. */
				: sprintf( __( '%s uses this file. Remove it from there before deleting it.', 'cortext' ), $first );
		} else {
			$reason = $is_image
				/* translators: 1: title of a document, in quotes. 2: how many other documents. */
				? sprintf( _n( '%1$s and %2$d more document use this image. Remove it from all of them before deleting it.', '%1$s and %2$d more documents use this image. Remove it from all of them before deleting it.', $more, 'cortext' ), $first, $more )
				/* translators: 1: title of a document, in quotes. 2: how many other documents. */
				: sprintf( _n( '%1$s and %2$d more document use this file. Remove it from all of them before deleting it.', '%1$s and %2$d more documents use this file. Remove it from all of them before deleting it.', $more, 'cortext' ), $first, $more );
		}
		$archived = count( array_filter( $users, $is_archived ) );
		if ( 0 === $archived ) {
			return $reason;
		}
		return $reason . ' ' . ( 0 === $more
			? __( 'It’s in the archive, so unarchive it first.', 'cortext' )
			: __( 'Look in the archive too.', 'cortext' ) );
	}

	private static function can_open( int $id ): bool {
		return current_user_can( 'read_post', $id ) && ( ! in_array( get_post_type( $id ), array( Document::POST_TYPE, Template::POST_TYPE ), true ) || current_user_can( Document::CAPABILITY ) );
	}

	private static function name( int $id ): string {
		return wp_basename( (string) get_attached_file( $id ) );
	}
}
