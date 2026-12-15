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
		// Every heading takes the style's font; the first three its sizes.
		$heading = static fn ( string $size = '' ): array => array(
			'color'      => array( 'text' => 'var(--cortext-text-strong)' ),
			'typography' => array_filter(
				array(
					'fontFamily'    => 'var(--cortext-font-display)',
					'fontWeight'    => 'var(--cortext-heading-weight)',
					'fontSize'      => $size,
					'letterSpacing' => 'var(--cortext-heading-tracking)',
					'lineHeight'    => 'var(--cortext-heading-leading)',
				)
			),
		);

		// The document style's sizes and spacing. How it draws each block
		// (quotes, code, separators, tables…) comes with the theme CSS
		// (Themes::block_css()).
		return array(
			'color'      => array(
				'background' => 'var(--cortext-canvas-surface)',
				'text'       => 'var(--cortext-text)',
			),
			'typography' => array(
				'fontFamily' => 'var(--cortext-content-font-family)',
				'fontSize'   => 'var(--cortext-body-size)',
				'lineHeight' => 'var(--cortext-line-height)',
			),
			'spacing'    => array( 'blockGap' => 'var(--cortext-block-gap)' ),
			'elements'   => array(
				'link'    => array(
					'color' => array( 'text' => 'var(--cortext-link-color)' ),
				),
				'heading' => $heading(),
				'h1'      => $heading( 'var(--cortext-h1-size)' ),
				'h2'      => $heading( 'var(--cortext-h2-size)' ),
				'h3'      => $heading( 'var(--cortext-h3-size)' ),
				'button'  => array(
					'color' => array(
						'background' => 'var(--cortext-button-primary-surface)',
						'text'       => 'var(--cortext-button-primary-text)',
					),
				),
			),
		);
	}
}
