<?php
/**
 * REST endpoint that reads the titles of the pages URL properties link to.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\FieldValues\TextValue;
use Cortext\FieldValues\UrlTitle;
use Cortext\PostType\Document;
use WP_Post;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_URL_Details_Controller;

/**
 * The app calls this after someone adds or changes a link, and when they ask
 * for its title again. Nothing else reads another site: links that arrive any
 * other way keep the title they carry, or show their address.
 */
final class UrlTitlesController {

	private const NAMESPACE = 'cortext/v1';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/url-titles',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'read_title' ),
					'permission_callback' => static fn(): bool => current_user_can( 'edit_posts' ),
					'args'                => array(
						'row'   => array(
							'description' => __( 'Document that has the link.', 'cortext' ),
							'type'        => 'integer',
							'required'    => true,
						),
						'field' => array(
							'description' => __( 'URL property that holds it.', 'cortext' ),
							'type'        => 'integer',
							'required'    => true,
						),
					),
				),
			)
		);
	}

	/**
	 * Reads the title of the page a saved link leads to. The answer is empty
	 * when the user can't edit that property or it shows no title.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public function read_title( WP_REST_Request $request ): WP_REST_Response {
		$row_id   = (int) $request->get_param( 'row' );
		$field_id = (int) $request->get_param( 'field' );
		$url      = isset( self::editable_field_ids( $row_id )[ $field_id ] ) ? self::address( $row_id, $field_id ) : '';
		$loaded   = '' !== $url && self::load( $row_id, $field_id, $url );
		$stored   = '' === $url ? null : UrlTitle::for_row( $row_id, $field_id );

		return new WP_REST_Response(
			array(
				'url'    => $url,
				'title'  => $stored['title'] ?? '',
				'icon'   => $stored['icon'] ?? '',
				// Tells a page that was read from a title kept because it
				// couldn't be.
				'loaded' => $loaded,
			)
		);
	}

	/**
	 * Properties of a row the current user can edit.
	 *
	 * @param int $row_id Row post ID.
	 * @return array<int,true>
	 */
	private static function editable_field_ids( int $row_id ): array {
		$row = get_post( $row_id );
		return $row instanceof WP_Post && Document::POST_TYPE === $row->post_type && current_user_can( 'edit_post', $row_id )
			? Document::editable_field_ids( ( new Documents() )->find_visible_traits_for_document( $row ) )
			: array();
	}

	/**
	 * The address a property holds, or '' when it isn't one that shows a title.
	 *
	 * @param int $row_id   Row post ID.
	 * @param int $field_id Field post ID.
	 */
	private static function address( int $row_id, int $field_id ): string {
		if ( UrlTitle::TYPE !== get_post_meta( $field_id, 'type', true ) || ! UrlTitle::is_shown( $field_id ) ) {
			return '';
		}
		$url = trim( (string) get_post_meta( $row_id, "field-{$field_id}", true ) );
		return TextValue::is_link( $url ) ? $url : '';
	}

	/**
	 * Reads a page the way core's `url-details` endpoint does, with its
	 * limits, and stores the title when there is one.
	 *
	 * @param int    $row_id   Row post ID.
	 * @param int    $field_id URL field post ID.
	 * @param string $url      Address.
	 * @return bool Whether the page gave a title.
	 */
	private static function load( int $row_id, int $field_id, string $url ): bool {
		// Core keeps pages for an hour, under the key from its
		// `build_cache_key_for_url()`. Someone asking wants the current title.
		delete_site_transient( 'g_url_details_response_' . md5( untrailingslashit( $url ) ) );

		$request = new WP_REST_Request( 'GET', '/wp-block-editor/v1/url-details' );
		$request->set_param( 'url', $url );
		$response = ( new WP_REST_URL_Details_Controller() )->parse_url_details( $request );
		$details  = $response instanceof WP_REST_Response ? $response->get_data() : array();
		$title    = UrlTitle::normalize( (string) ( $details['title'] ?? '' ), $url );
		if ( '' === $title ) {
			return false;
		}
		UrlTitle::store( $row_id, $field_id, $url, $title, (string) ( $details['icon'] ?? '' ) );
		return true;
	}
}
