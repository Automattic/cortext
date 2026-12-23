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
 * The editor asks for every link on screen that has no title in one request,
 * and asks again for the ones the time limit left out. Reading rows never
 * reads another site, so visitors don't trigger any of this.
 */
final class UrlTitlesController {

	private const NAMESPACE = 'cortext/v1';

	private const MAX_ITEMS = 100;

	/**
	 * Seconds after which a request stops opening pages. Each one can take up
	 * to core's own timeout, and a request always answers at least one item.
	 */
	private const TIME_LIMIT = 4;

	/**
	 * How long to leave alone a page that gave no title. Core keeps the pages
	 * it could read for as long.
	 */
	private const MISS_LIFETIME = HOUR_IN_SECONDS;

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
					'callback'            => array( $this, 'read_titles' ),
					'permission_callback' => static fn(): bool => current_user_can( 'edit_posts' ),
					'args'                => array(
						'items'   => array(
							'description' => __( 'URL properties to read the titles of.', 'cortext' ),
							'type'        => 'array',
							'required'    => true,
							'maxItems'    => self::MAX_ITEMS,
							'items'       => array(
								'type'                 => 'object',
								'properties'           => array(
									'row'   => array(
										'type'     => 'integer',
										'required' => true,
									),
									'field' => array(
										'type'     => 'integer',
										'required' => true,
									),
								),
								'additionalProperties' => false,
							),
						),
						'refresh' => array(
							'description' => __( 'Whether to read the pages again, even with a title stored.', 'cortext' ),
							'type'        => 'boolean',
							'default'     => false,
						),
					),
				),
			)
		);
	}

	/**
	 * Answers items in order until the time limit. An answered item without a
	 * title has an empty one: its page gave none, or the user can't edit that
	 * property.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public function read_titles( WP_REST_Request $request ): WP_REST_Response {
		$refresh  = (bool) $request->get_param( 'refresh' );
		$started  = microtime( true );
		$titles   = array();
		$editable = array();
		foreach ( $request->get_param( 'items' ) as $item ) {
			if ( count( $titles ) > 0 && microtime( true ) - $started > self::TIME_LIMIT ) {
				break;
			}
			$row_id              = (int) $item['row'];
			$field_id            = (int) $item['field'];
			$editable[ $row_id ] = $editable[ $row_id ] ?? self::editable_field_ids( $row_id );
			$url                 = isset( $editable[ $row_id ][ $field_id ] ) ? self::address( $row_id, $field_id ) : '';
			$stored              = '' === $url ? null : UrlTitle::for_row( $row_id, $field_id );
			$loaded              = false;
			if ( '' !== $url && ( $refresh || null === $stored ) ) {
				$loaded = self::load( $row_id, $field_id, $url, $refresh );
				$stored = UrlTitle::for_row( $row_id, $field_id );
			}
			$titles[] = array(
				'row'    => $row_id,
				'field'  => $field_id,
				'url'    => $url,
				'title'  => $stored['title'] ?? '',
				'icon'   => $stored['icon'] ?? '',
				// Tells a page that was read again from a title kept because
				// it couldn't be.
				'loaded' => $loaded,
			);
		}

		return new WP_REST_Response( array( 'titles' => $titles ) );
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
	 * Reads a page the way core's `url-details` endpoint does, with its limits
	 * and its cache, and stores the title when there is one.
	 *
	 * @param int    $row_id   Row post ID.
	 * @param int    $field_id URL field post ID.
	 * @param string $url      Address.
	 * @param bool   $refresh  Whether to skip what earlier reads left cached.
	 * @return bool Whether the page gave a title.
	 */
	private static function load( int $row_id, int $field_id, string $url, bool $refresh ): bool {
		$miss_key = 'cortext_url_title_miss_' . md5( $url );
		if ( $refresh ) {
			// Core's cache key, from `build_cache_key_for_url()`.
			delete_site_transient( 'g_url_details_response_' . md5( untrailingslashit( $url ) ) );
		} elseif ( false !== get_transient( $miss_key ) ) {
			return false;
		}

		$request = new WP_REST_Request( 'GET', '/wp-block-editor/v1/url-details' );
		$request->set_param( 'url', $url );
		$response = ( new WP_REST_URL_Details_Controller() )->parse_url_details( $request );
		$details  = $response instanceof WP_REST_Response ? $response->get_data() : array();
		$title    = UrlTitle::normalize( (string) ( $details['title'] ?? '' ), $url );
		if ( '' === $title ) {
			set_transient( $miss_key, 1, self::MISS_LIFETIME );
			return false;
		}
		delete_transient( $miss_key );
		UrlTitle::store( $row_id, $field_id, $url, $title, (string) ( $details['icon'] ?? '' ) );
		return true;
	}
}
