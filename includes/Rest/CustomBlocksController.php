<?php
/**
 * REST endpoints for custom blocks.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\CustomBlocks\BlockData;
use Cortext\CustomBlocks\Library;
use Cortext\PostType\Document;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

final class CustomBlocksController {

	private const NAMESPACE = 'cortext/v1';

	private const NAME_PATTERN = '(?P<name>[a-z][a-z0-9-]*)';

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		$url = array(
			'type'     => 'string',
			'format'   => 'uri',
			'required' => true,
		);

		register_rest_route(
			self::NAMESPACE,
			'/custom-blocks',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => static fn(): array => Library::all(),
					'permission_callback' => array( $this, 'can_read' ),
				),
				array(
					'methods'             => 'POST',
					'callback'            => static fn( WP_REST_Request $request ) => Library::install( $request['url'], $request['hash'] ),
					'permission_callback' => array( $this, 'can_manage' ),
					'args'                => array(
						'url'  => $url,
						// From `/custom-blocks/check`: installs what the person saw.
						'hash' => array(
							'type'     => 'string',
							'required' => true,
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/custom-blocks/check',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'check' ),
				'permission_callback' => array( $this, 'can_manage' ),
				'args'                => array( 'url' => $url ),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/custom-blocks/' . self::NAME_PATTERN,
			array(
				array(
					'methods'             => 'GET',
					'callback'            => static fn( WP_REST_Request $request ) => Library::get( $request['name'] ) ?? Library::not_found(),
					'permission_callback' => array( $this, 'can_read' ),
				),
				array(
					'methods'             => 'DELETE',
					'callback'            => static fn( WP_REST_Request $request ) => Library::remove( $request['name'] ),
					'permission_callback' => array( $this, 'can_manage' ),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/custom-blocks/' . self::NAME_PATTERN . '/previous',
			array(
				'methods'             => 'POST',
				'callback'            => static fn( WP_REST_Request $request ) => Library::restore_previous( $request['name'] ),
				'permission_callback' => array( $this, 'can_manage' ),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/custom-blocks/' . self::NAME_PATTERN . '/data',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'data' ),
				// The rows endpoint checks access to the collection.
				'permission_callback' => array( $this, 'can_read' ),
				'args'                => array(
					'collection' => array(
						'type'     => 'integer',
						'required' => true,
					),
					'matches'    => array(
						'type'                 => 'object',
						'default'              => array(),
						'additionalProperties' => array( 'type' => 'integer' ),
					),
				),
			)
		);
	}

	public function can_read(): bool {
		return current_user_can( Document::CAPABILITY );
	}

	public function can_manage(): bool {
		return current_user_can( 'manage_options' );
	}

	/**
	 * Reads a block from its address, with the installed version beside it so
	 * the person sees what an update changes.
	 *
	 * @param WP_REST_Request $request Request with the block's `url`.
	 */
	public function check( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$block = Library::fetch( $request['url'] );
		if ( is_wp_error( $block ) ) {
			return $block;
		}
		$installed = Library::get( $block['name'] );
		return new WP_REST_Response(
			array(
				'block'     => array_diff_key( $block, array( 'code' => true ) ),
				'installed' => $installed ? array_diff_key( $installed, array( 'code' => true ) ) : null,
			)
		);
	}

	public function data( WP_REST_Request $request ): array|WP_Error {
		$block = Library::get( $request['name'] );
		return $block
			? BlockData::read( $block, $request['collection'], $request['matches'], 'edit' )
			: Library::not_found();
	}
}
