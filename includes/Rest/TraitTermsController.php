<?php
/**
 * Core terms controller for the `crtxt_trait` taxonomy, readable only from
 * inside Cortext.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use WP_Error;
use WP_REST_Request;
use WP_REST_Terms_Controller;

/**
 * Same routes as `WP_REST_Terms_Controller`. Each term's slug is a collection
 * ID, so reading terms needs `Document::CAPABILITY`, in view or edit context:
 * the editor reads terms in edit context, and core would ask for
 * `edit_terms` there. Writes are refused by the taxonomy's capabilities; the
 * plugin manages terms itself.
 */
final class TraitTermsController extends WP_REST_Terms_Controller {

	/**
	 * Checks if a request has access to list terms.
	 *
	 * @param WP_REST_Request $request Full details about the request.
	 * @return true|WP_Error
	 */
	public function get_items_permissions_check( $request ) {
		return $this->require_cortext_access() ?? parent::get_items_permissions_check( $this->as_view( $request ) );
	}

	/**
	 * Checks if a request has access to read a term.
	 *
	 * @param WP_REST_Request $request Full details about the request.
	 * @return bool|WP_Error
	 */
	public function get_item_permissions_check( $request ) {
		return $this->require_cortext_access() ?? parent::get_item_permissions_check( $this->as_view( $request ) );
	}

	/**
	 * The request with view context, for core's read checks.
	 *
	 * @param WP_REST_Request $request Full details about the request.
	 */
	private function as_view( WP_REST_Request $request ): WP_REST_Request {
		$view = clone $request;
		$view->set_param( 'context', 'view' );
		return $view;
	}

	private function require_cortext_access(): ?WP_Error {
		if ( current_user_can( Document::CAPABILITY ) ) {
			return null;
		}
		return new WP_Error(
			'rest_forbidden',
			__( 'Sorry, you are not allowed to read collections.', 'cortext' ),
			array( 'status' => rest_authorization_required_code() )
		);
	}
}
