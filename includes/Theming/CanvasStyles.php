<?php
/**
 * Global styles for surfaces Cortext paints with its own theme.
 *
 * The active theme keeps its settings (palette, font sizes, content and
 * wide widths), so preset classes and variables in the content resolve as
 * they do on the site. Its styles, and the ones a user layered on top in
 * the Site Editor, are left out, but for its root padding; the Cortext
 * theme's tokens style the text, links, headings and buttons instead. Core still prints its own defaults:
 * layout and alignment rules, block gaps and default block styles.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Theming;

defined( 'ABSPATH' ) || exit;

use WP_Theme_JSON_Data;

final class CanvasStyles {

	/**
	 * Runs the callback with the theme's and the user's styles left out of
	 * theme.json, and the Cortext theme's styles in their place.
	 *
	 * @template T
	 * @param callable(): T $callback Builds whatever reads global styles.
	 * @return T
	 */
	public static function apply( callable $callback ) {
		self::start();
		try {
			return $callback();
		} finally {
			self::stop();
		}
	}

	/**
	 * Leaves the theme's and the user's styles out from here on, for a whole
	 * request (a Cortext page that takes the Cortext theme).
	 */
	public static function start(): void {
		add_filter( 'wp_theme_json_data_theme', array( self::class, 'theme_origin' ), PHP_INT_MAX );
		add_filter( 'wp_theme_json_data_user', array( self::class, 'user_origin' ), PHP_INT_MAX );
		wp_clean_theme_json_cache();
	}

	private static function stop(): void {
		remove_filter( 'wp_theme_json_data_theme', array( self::class, 'theme_origin' ), PHP_INT_MAX );
		remove_filter( 'wp_theme_json_data_user', array( self::class, 'user_origin' ), PHP_INT_MAX );
		wp_clean_theme_json_cache();
	}

	/**
	 * Theme origin: the theme's settings, Cortext's styles.
	 *
	 * @param WP_Theme_JSON_Data $data Theme origin data.
	 */
	public static function theme_origin( $data ): WP_Theme_JSON_Data {
		$raw    = $data->get_data();
		$styles = self::styles();
		// The theme's root padding is layout, not looks: it keeps text off
		// the canvas's edges, and full-width blocks reach them, as on the
		// site.
		if ( isset( $raw['styles']['spacing']['padding'] ) ) {
			$styles['spacing']['padding'] = $raw['styles']['spacing']['padding'];
		}
		$raw['styles'] = $styles;
		return new WP_Theme_JSON_Data( $raw, 'theme' );
	}

	/**
	 * User origin: the user's settings, none of their styles.
	 *
	 * @param WP_Theme_JSON_Data $data User origin data.
	 */
	public static function user_origin( $data ): WP_Theme_JSON_Data {
		$raw = $data->get_data();
		unset( $raw['styles'] );
		return new WP_Theme_JSON_Data( $raw, 'custom' );
	}

	/**
	 * Theme.json styles that point at the Cortext theme's tokens, so they
	 * follow the theme and the color scheme without rebuilding anything.
	 *
	 * @return array<string, mixed>
	 */
	private static function styles(): array {
		$heading = array(
			'color'      => array( 'text' => 'var(--cortext-text-strong)' ),
			'typography' => array(
				'fontFamily' => 'var(--cortext-font-display)',
				'fontWeight' => 'var(--cortext-heading-weight)',
			),
		);

		return array(
			'color'      => array(
				'background' => 'var(--cortext-canvas-surface)',
				'text'       => 'var(--cortext-text)',
			),
			'typography' => array(
				'fontFamily' => 'var(--cortext-content-font-family)',
				'lineHeight' => '1.6',
			),
			'elements'   => array(
				'link'    => array(
					'color' => array( 'text' => 'var(--cortext-text-strong)' ),
				),
				'heading' => $heading,
				'button'  => array(
					'color' => array(
						'background' => 'var(--cortext-button-primary-surface)',
						'text'       => 'var(--cortext-button-primary-text)',
					),
				),
			),
			// Quotes and code read as what they are without the theme's
			// styles: a rule beside the quote, a tinted panel behind code.
			'blocks'     => array(
				'core/quote' => array(
					'border'  => array(
						'left' => array(
							'color' => 'var(--cortext-chrome-border)',
							'style' => 'solid',
							'width' => '3px',
						),
					),
					'spacing' => array(
						'padding' => array( 'left' => '1em' ),
					),
				),
				'core/code'  => array(
					'color'   => array( 'background' => 'var(--cortext-gray-100)' ),
					'border'  => array( 'radius' => '6px' ),
					'spacing' => array(
						'padding' => array(
							'top'    => '0.75em',
							'right'  => '1em',
							'bottom' => '0.75em',
							'left'   => '1em',
						),
					),
				),
			),
		);
	}
}
