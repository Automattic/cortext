<?php
/**
 * Keeps two sessions from overwriting each other's changes to the properties
 * a collection's documents show.
 *
 * The layout is saved whole, so a save says which one it started from. When
 * that is no longer the saved one, the save is refused with the current
 * layout, for the change to be made again on top of it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use Cortext\MetaSwap;
use stdClass;
use WP_Error;
use WP_REST_Request;

final class DetailLayoutGuard {

	private const META_KEY = 'cortext_detail_layout';

	/** Request key with the layout a save started from. */
	private const FROM_PARAM = 'cortext_detail_layout_from';

	public function register(): void {
		// Last: it writes the layout, so nothing can refuse the save after it.
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $this, 'save_layout' ), 110, 2 );
	}

	/**
	 * Saves the layout of a request that says which one it started from. Any
	 * other request is left for core to save.
	 *
	 * @param stdClass|WP_Error $prepared_post Post about to be saved.
	 * @param WP_REST_Request   $request       The save request.
	 * @return stdClass|WP_Error
	 */
	public function save_layout( $prepared_post, WP_REST_Request $request ) {
		$from = $request->get_param( self::FROM_PARAM );
		$meta = $request->get_param( 'meta' );
		if ( is_wp_error( $prepared_post ) || empty( $prepared_post->ID ) || ! is_array( $from ) || ! isset( $meta[ self::META_KEY ] ) ) {
			return $prepared_post;
		}

		$post_id = (int) $prepared_post->ID;
		$stored  = get_post_meta( $post_id, self::META_KEY, true );
		if (
			Document::sanitize_detail_layout( $stored ) !== Document::sanitize_detail_layout( $from ) ||
			! MetaSwap::replace( $post_id, self::META_KEY, $stored, Document::sanitize_detail_layout( $meta[ self::META_KEY ] ) )
		) {
			wp_cache_delete( $post_id, 'post_meta' );
			return new WP_Error(
				'cortext_detail_layout_changed',
				__( "Couldn't save the properties because they changed somewhere else. Try again.", 'cortext' ),
				array(
					'status' => 409,
					'layout' => Document::sanitize_detail_layout( get_post_meta( $post_id, self::META_KEY, true ) ),
				)
			);
		}

		unset( $meta[ self::META_KEY ] );
		$request->set_param( 'meta', $meta );
		return $prepared_post;
	}
}
