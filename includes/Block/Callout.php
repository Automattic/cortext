<?php
/**
 * Server-side registration and rendering for the cortext/callout block.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Block;

defined( 'ABSPATH' ) || exit;

use Cortext\Editor\DocumentIconBlock;
use Cortext\PostType\DocumentIdentity;

final class Callout {

	public const BLOCK_NAME = 'cortext/callout';

	/**
	 * Text and background value per named color. Text colors are the option
	 * chip foregrounds (`--cortext-option-*-fg`); backgrounds are the icon
	 * palette hues at 16% opacity, so they tint whatever sits behind them.
	 */
	public const COLORS = array(
		'gray'   => array( '#5a5a5a', '#9ca3af29' ),
		'brown'  => array( '#774f3a', '#92400e29' ),
		'orange' => array( '#a8642a', '#f9731629' ),
		'yellow' => array( '#8a6018', '#eab30829' ),
		'green'  => array( '#2a6b5b', '#22c55e29' ),
		'blue'   => array( '#2a5a82', '#3b82f629' ),
		'purple' => array( '#5e4691', '#a855f729' ),
		'pink'   => array( '#94476c', '#ec489929' ),
		'red'    => array( '#98403d', '#ef444429' ),
	);

	public function register(): void {
		add_action( 'init', array( $this, 'register_block' ) );
		add_filter( 'wp_theme_json_data_default', array( $this, 'add_palette' ) );
	}

	/**
	 * Gives the callout its own palette through core's theme.json presets: a
	 * text color and a light background for each named color. Presets set
	 * this way sit under the theme's, so a theme can still restyle callouts.
	 * Text and background share one list; see
	 * tech-debt.md#td-color-palette-per-property.
	 *
	 * @param \WP_Theme_JSON_Data $theme_json Core default theme.json data.
	 */
	public function add_palette( $theme_json ) {
		$names = array(
			'gray'   => array( __( 'Gray', 'cortext' ), __( 'Gray background', 'cortext' ) ),
			'brown'  => array( __( 'Brown', 'cortext' ), __( 'Brown background', 'cortext' ) ),
			'orange' => array( __( 'Orange', 'cortext' ), __( 'Orange background', 'cortext' ) ),
			'yellow' => array( __( 'Yellow', 'cortext' ), __( 'Yellow background', 'cortext' ) ),
			'green'  => array( __( 'Green', 'cortext' ), __( 'Green background', 'cortext' ) ),
			'blue'   => array( __( 'Blue', 'cortext' ), __( 'Blue background', 'cortext' ) ),
			'purple' => array( __( 'Purple', 'cortext' ), __( 'Purple background', 'cortext' ) ),
			'pink'   => array( __( 'Pink', 'cortext' ), __( 'Pink background', 'cortext' ) ),
			'red'    => array( __( 'Red', 'cortext' ), __( 'Red background', 'cortext' ) ),
		);

		$palette = array();
		foreach ( self::COLORS as $slug => list( , $background ) ) {
			// The text color follows the Cortext theme, so it stays
			// readable in dark. COLORS keeps the light value for content
			// that writes the color out, like the Notion import.
			$palette[] = array(
				'slug'  => $slug,
				'name'  => $names[ $slug ][0],
				'color' => 'var(--cortext-option-' . $slug . '-fg)',
			);
			$palette[] = array(
				'slug'  => $slug . '-tint',
				'name'  => $names[ $slug ][1],
				'color' => $background,
			);
		}

		return $theme_json->update_with(
			array(
				'version'  => 3,
				'settings' => array(
					'blocks' => array(
						self::BLOCK_NAME => array(
							'color' => array(
								'palette'          => $palette,
								'custom'           => false,
								// Themes often hide core's default palette, which
								// is the origin this palette is registered in.
								'defaultPalette'   => true,
								'gradients'        => array(),
								'customGradient'   => false,
								'defaultGradients' => false,
							),
						),
					),
				),
			)
		);
	}

	public function register_block(): void {
		$block_path = CORTEXT_PATH . 'build/blocks/callout';
		if ( ! is_readable( $block_path . '/block.json' ) ) {
			$block_path = CORTEXT_PATH . 'src/blocks/callout';
		}

		register_block_type(
			$block_path,
			array(
				'render_callback' => array( $this, 'render' ),
			)
		);
	}

	/**
	 * Wraps the saved inner blocks with the tinted box and its icon. The
	 * editor builds the same structure in `src/blocks/callout/edit.js`.
	 *
	 * @param array  $attributes Block attributes.
	 * @param string $content    Rendered inner blocks.
	 */
	public function render( array $attributes, string $content ): string {
		$icon_markup = '';
		if ( is_array( $attributes['icon'] ?? null ) ) {
			// Reuse the document icon's validation: emoji, library icons and
			// images from the media library.
			$icon = json_decode( DocumentIdentity::sanitize( (string) wp_json_encode( $attributes['icon'], JSON_UNESCAPED_UNICODE ) ), true );
			if ( is_array( $icon ) ) {
				$icon_markup = DocumentIconBlock::icon_markup( $icon );
			}
		}

		$icon_html = '' === $icon_markup
			? ''
			: '<div class="wp-block-cortext-callout__icon" aria-hidden="true">' . $icon_markup . '</div>';

		return sprintf(
			'<div %1$s>%2$s<div class="wp-block-cortext-callout__content">%3$s</div></div>',
			get_block_wrapper_attributes(),
			$icon_html,
			$content
		);
	}
}
