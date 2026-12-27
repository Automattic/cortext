<?php
/**
 * REST endpoints for collection-level settings.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

use Cortext\Collections\ViewConfig;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentWriteGuard;
use WP_Error;
use WP_Post;
use WP_REST_Request;
use WP_REST_Response;

final class CollectionsController {

	private const NAMESPACE = 'cortext/v1';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/collections/(?P<collection_id>\d+)/views',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_views' ),
					'permission_callback' => array( $this, 'can_edit_collection' ),
					'args'                => array(
						'collection_id' => array(
							'type'     => 'integer',
							'required' => true,
						),
					),
				),
				array(
					'methods'             => 'PUT',
					'callback'            => array( $this, 'update_views' ),
					'permission_callback' => array( $this, 'can_edit_collection' ),
					'args'                => array(
						'collection_id' => array(
							'type'     => 'integer',
							'required' => true,
						),
					),
				),
			)
		);
	}

	public function can_edit_collection( WP_REST_Request $request ): bool|WP_Error {
		$collection_id = (int) $request->get_param( 'collection_id' );
		$collection    = $this->require_collection( $collection_id );
		if ( is_wp_error( $collection ) ) {
			return $collection;
		}

		return current_user_can( 'edit_post', $collection_id );
	}

	public function get_views( WP_REST_Request $request ): WP_REST_Response {
		// `can_edit_collection()` already answered 404 for a missing collection.
		return new WP_REST_Response( $this->views_with_version( (int) $request->get_param( 'collection_id' ) ), 200 );
	}

	public function update_views( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$collection_id = (int) $request->get_param( 'collection_id' );
		$collection    = $this->require_collection( $collection_id );
		if ( is_wp_error( $collection ) ) {
			return $collection;
		}

		$read_only = DocumentWriteGuard::read_only_error( $collection );
		if ( $read_only ) {
			return $read_only;
		}

		$payload     = $request->get_json_params();
		$payload     = is_array( $payload ) ? $payload : array();
		$view_config = ViewConfig::normalize( $payload, true );
		if ( is_wp_error( $view_config ) ) {
			return $view_config;
		}

		$version = $payload['version'] ?? null;
		$saved   = ViewConfig::save( $collection_id, $view_config, is_string( $version ) ? $version : null );
		if ( is_wp_error( $saved ) ) {
			if ( 'cortext_collection_views_changed' === $saved->get_error_code() ) {
				// The saved views come along, to redo the change on top of them.
				wp_cache_delete( $collection_id, 'post_meta' );
				$saved->add_data(
					array(
						'status' => 409,
						'views'  => $this->views_with_version( $collection_id ),
					)
				);
			}
			return $saved;
		}

		return new WP_REST_Response( $this->views_with_version( $collection_id ), 200 );
	}

	/**
	 * A collection's views, with the version a later save starts from.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array
	 */
	private function views_with_version( int $collection_id ): array {
		return ViewConfig::for_collection( $collection_id ) + array( 'version' => ViewConfig::version( $collection_id ) );
	}

	private function require_collection( int $collection_id ): WP_Post|WP_Error {
		$collection = get_post( $collection_id );
		if ( ! $collection instanceof WP_Post || ! Document::is_collection_post( $collection ) ) {
			return new WP_Error(
				'cortext_collection_not_found',
				__( 'Collection not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return $collection;
	}
}
