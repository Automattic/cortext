<?php
/**
 * REST endpoints for synced collections.
 *
 *   GET  /cortext/v1/sources                      Sources a collection can sync from.
 *   POST /cortext/v1/sources/collections          Creates a synced collection,
 *                                                 named after its source.
 *   POST /cortext/v1/collections/<id>/sync        Runs one tick of its sync.
 *
 * Creating a collection checks what to sync with the source, as the user
 * creating it, whose connection the collection then syncs with. The sync
 * endpoint answers `{ done, synced_at, counts }`; the browser calls it
 * again until `done`, and waits `retry_after` seconds on a 429.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Sources\Sources;
use Cortext\Sync\SyncRunner;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class SourcesController {

	private const NAMESPACE = 'cortext/v1';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/sources',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'list_sources' ),
				'permission_callback' => array( $this, 'can_create' ),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/sources/collections',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'create_collection' ),
				'permission_callback' => array( $this, 'can_create' ),
				'args'                => array(
					'type'   => array(
						'type'     => 'string',
						'required' => true,
					),
					'config' => array(
						'type'    => 'object',
						'default' => array(),
					),
				),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/sources/document',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'find_document' ),
				'permission_callback' => array( $this, 'can_create' ),
				'args'                => array(
					'url' => array(
						'type'     => 'string',
						'required' => true,
					),
				),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/collections/(?P<id>\d+)/sync',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'sync' ),
				'permission_callback' => array( $this, 'can_sync' ),
				'args'                => array(
					'full' => array(
						'type'    => 'boolean',
						'default' => false,
					),
				),
			)
		);
	}

	public function can_create(): bool|WP_Error {
		if ( ! Sources::enabled() ) {
			return self::disabled();
		}
		return current_user_can( 'edit_posts' );
	}

	public function can_sync( WP_REST_Request $request ): bool|WP_Error {
		if ( ! Sources::enabled() ) {
			return self::disabled();
		}
		return current_user_can( 'edit_post', (int) $request->get_param( 'id' ) );
	}

	public function list_sources(): WP_REST_Response {
		$sources = array();
		foreach ( Sources::all() as $type => $source ) {
			$sources[] = array(
				'type' => $type,
				'name' => $source->name(),
			);
		}
		return new WP_REST_Response( $sources, 200 );
	}

	public function create_collection( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$type   = (string) $request->get_param( 'type' );
		$source = Sources::get( $type );
		if ( null === $source ) {
			return new WP_Error( 'cortext_source_unknown', __( 'Couldn\'t find that source.', 'cortext' ), array( 'status' => 400 ) );
		}

		$user_id = get_current_user_id();
		$config  = $source->check( (array) $request->get_param( 'config' ), $user_id );
		if ( $config instanceof WP_Error ) {
			return $config;
		}

		$documents = new Documents();
		$id        = $documents->save(
			array(
				'title'  => wp_slash( $source->label( $config ) ),
				'status' => 'private',
			)
		);
		if ( $id instanceof WP_Error ) {
			return $id;
		}
		// Passing `fields`, even none, makes the document a collection.
		$designated = $documents->save(
			array(
				'id'     => (int) $id,
				'fields' => array(),
			)
		);
		if ( $designated instanceof WP_Error ) {
			wp_delete_post( (int) $id, true );
			return $designated;
		}
		Sources::attach( (int) $id, $type, $config, $user_id );
		$prepared = ( new SyncRunner() )->prepare( (int) $id );
		if ( $prepared instanceof WP_Error ) {
			wp_delete_post( (int) $id, true );
			return $prepared;
		}

		return new WP_REST_Response(
			array(
				'id'     => (int) $id,
				'source' => Sources::describe( (int) $id ),
			),
			201
		);
	}

	/**
	 * The synced document a web address opens in its source: `{ id }`, 0 when
	 * there's none the user can read.
	 *
	 * @param WP_REST_Request $request Request with `url`.
	 */
	public function find_document( WP_REST_Request $request ): WP_REST_Response {
		return new WP_REST_Response( array( 'id' => Sources::find_by_url( (string) $request->get_param( 'url' ) ) ), 200 );
	}

	public function sync( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$result = ( new SyncRunner() )->tick( (int) $request->get_param( 'id' ), (bool) $request->get_param( 'full' ) );
		if ( $result instanceof WP_Error ) {
			return $result;
		}
		return new WP_REST_Response( $result, 200 );
	}

	private static function disabled(): WP_Error {
		return new WP_Error( 'cortext_synced_collections_disabled', __( 'Couldn\'t use synced collections: the experiment is turned off.', 'cortext' ), array( 'status' => 404 ) );
	}
}
