<?php
/**
 * REST endpoint for the people a document can mention.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Mention\People;
use Cortext\PostType\Template;
use WP_Error;
use WP_Post;
use WP_REST_Request;
use WP_REST_Response;

/**
 * `/wp/v2/users` only lists users with published posts unless the caller can
 * list users. Cortext documents are private, so an Editor would find nobody
 * there, and it can't filter by who can read a document either.
 *
 * Two modes:
 * - `document` + `search`: members who can read that document, for `@`.
 * - `include`: members by id, so the editor can refresh renamed mentions.
 *   It isn't tied to a document: any member can see another member's name
 *   and avatar, which is all this endpoint returns.
 */
final class PeopleController {

	private const NAMESPACE = 'cortext/v1';

	private const MAX_PER_PAGE = 20;

	private const MAX_INCLUDE = 100;

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/people',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_people' ),
					'permission_callback' => array( $this, 'check_permission' ),
					'args'                => array(
						'search'   => array(
							'type'    => 'string',
							'default' => '',
						),
						'document' => array(
							'type'    => 'integer',
							'minimum' => 1,
						),
						'include'  => array(
							'type'     => 'array',
							'items'    => array(
								'type'    => 'integer',
								'minimum' => 1,
							),
							'maxItems' => self::MAX_INCLUDE,
						),
						'per_page' => array(
							'type'    => 'integer',
							'default' => 5,
							'minimum' => 1,
							'maximum' => self::MAX_PER_PAGE,
						),
					),
				),
			)
		);
	}

	/**
	 * Searching needs edit access to the document; looking people up by id
	 * needs access to the workspace.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return bool|WP_Error
	 */
	public function check_permission( WP_REST_Request $request ) {
		if ( $request->has_param( 'include' ) ) {
			return current_user_can( People::MEMBER_CAPABILITY );
		}

		$document_id = (int) $request->get_param( 'document' );
		if ( $document_id <= 0 ) {
			return new WP_Error(
				'rest_missing_callback_param',
				__( 'Pass a document to search people for.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$post = get_post( $document_id );
		if ( ! $post instanceof WP_Post || ( Template::POST_TYPE !== $post->post_type && ! post_type_supports( $post->post_type, 'cortext-document' ) ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return current_user_can( 'edit_post', $document_id );
	}

	public function get_people( WP_REST_Request $request ): WP_REST_Response {
		$people = new People();

		if ( $request->has_param( 'include' ) ) {
			$ids = array_values( array_unique( array_map( 'intval', (array) $request->get_param( 'include' ) ) ) );
			return new WP_REST_Response( $people->find( $ids ), 200 );
		}

		return new WP_REST_Response(
			$people->search(
				(string) $request->get_param( 'search' ),
				(int) $request->get_param( 'document' ),
				(int) $request->get_param( 'per_page' )
			),
			200
		);
	}
}
