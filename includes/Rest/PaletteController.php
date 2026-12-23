<?php
/**
 * REST endpoints for palettes:
 *
 * - `GET cortext/v1/palette-css` returns the CSS for palettes the page
 *   didn't print, which the Appearance view asks for when it shows them.
 * - `POST cortext/v1/palette-preview` turns a palette from the editor into
 *   CSS, tells whether it's light or dark and how its text and accent
 *   contrast with the background, so the editor can preview and warn live
 *   without the color math living in JS too.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\Theming\Color;
use Cortext\Theming\Preferences;
use Cortext\Theming\Themes;
use WP_REST_Request;
use WP_REST_Response;

final class PaletteController {

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			'cortext/v1',
			'/palette-css',
			array(
				'methods'             => 'GET',
				'callback'            => array( $this, 'css' ),
				'permission_callback' => static fn () => current_user_can( Document::CAPABILITY ),
				'args'                => array(
					'ids' => array(
						'type'     => 'array',
						'required' => true,
						'items'    => array(
							'type'    => 'string',
							'pattern' => '^[a-z0-9-]+$',
						),
						'maxItems' => 100,
					),
				),
			)
		);

		register_rest_route(
			'cortext/v1',
			'/palette-preview',
			array(
				'methods'             => 'POST',
				'callback'            => array( $this, 'preview' ),
				'permission_callback' => static fn () => current_user_can( Document::CAPABILITY ),
				'args'                => array(
					'palette' => Preferences::palette_schema() + array( 'required' => true ),
				),
			)
		);
	}

	/**
	 * CSS for the palettes asked for, keyed by id: built-in ones and the
	 * user's own. Ids that don't exist are left out.
	 *
	 * @param WP_REST_Request $request Request with the `ids`.
	 */
	public function css( WP_REST_Request $request ): WP_REST_Response {
		return new WP_REST_Response(
			array( 'css' => (object) Themes::palettes_css( (array) $request->get_param( 'ids' ), get_current_user_id() ) ),
			200
		);
	}

	public function preview( WP_REST_Request $request ): WP_REST_Response {
		// The schema already checked the shape and every color.
		$clean   = (array) Themes::sanitize_palette( $request->get_param( 'palette' ) );
		$palette = Themes::custom_palette( $clean );
		return new WP_REST_Response(
			array(
				'css'      => Themes::palette_css( $clean['id'], $palette ),
				'scheme'   => $palette['scheme'],
				// Whether the background suits that mode, for the editor's
				// warning when it doesn't.
				'fits'     => Themes::scheme_of( $clean['surface'] ) === $palette['scheme'],
				// Contrast against the background, for the editor's warnings.
				'contrast' => array(
					'text'   => round( Color::contrast( $clean['text'], $clean['surface'] ), 1 ),
					'accent' => round( Color::contrast( $clean['accent'], $clean['surface'] ), 1 ),
				),
			),
			200
		);
	}
}
