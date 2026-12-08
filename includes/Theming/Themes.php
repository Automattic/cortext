<?php
/**
 * Registry of Cortext themes and the CSS they paint with.
 *
 * A theme is a set of color tokens with a light and a dark variant. The
 * color scheme (light, dark or match system) is a separate choice, so any
 * theme follows it. A dark variant only lists what differs from light.
 *
 * Tokens become `--cortext-<name>` custom properties keyed off two
 * attributes on `<html>`: `data-cortext-theme` (theme id) and
 * `data-cortext-scheme` (`light` or `dark`, already resolved). Without
 * attributes, the default theme's light variant applies, so documents that
 * never get stamped still resolve every token.
 *
 * Tokens derived from these (button surfaces, control surfaces) and layout
 * values stay in `src/styles/_tokens.scss`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Theming;

defined( 'ABSPATH' ) || exit;

final class Themes {

	public const DEFAULT_THEME = 'cortext';

	public const COLOR_SCHEMES = array( 'auto', 'light', 'dark' );

	/**
	 * Every registered theme, keyed by id.
	 *
	 * @return array<string, array{label: string, variants: array{light: array<string, string>, dark: array<string, string>}}>
	 */
	public static function all(): array {
		return array(
			self::DEFAULT_THEME => array(
				'label'    => __( 'Cortext', 'cortext' ),
				'variants' => array(
					'light' => array(
						// Product accent. WordPress blue stays available
						// through the WP component variables.
						'accent'                   => '#0a1530',
						'accent-contrast'          => '#5ad9ff',
						'danger'                   => '#cc1818',
						'danger-strong'            => '#b32d2e',
						'shell-surface'            => '#fff',
						'sidebar-surface'          => '#f7f6f3',
						'canvas-surface'           => '#fff',
						'canvas-border'            => '#e0e0e0',
						'canvas-frame-surface'     => '#fff',
						'chrome-border'            => '#e0e0e0',
						'text'                     => '#1e1e1e',
						'text-muted'               => '#757575',
						'text-strong'              => '#1e1e1e',
						'button-text'              => '#757575',
						'shadow-color'             => 'rgba(0, 0, 0, 0.12)',
						// Overlays on top of any surface. Light alphas run a
						// touch higher than dark ones: black on near-white
						// reads more subtly than white on dark.
						'state-hover'              => 'rgba(0, 0, 0, 0.07)',
						'state-hover-strong'       => 'rgba(0, 0, 0, 0.09)',
						'state-selected'           => 'rgba(0, 0, 0, 0.09)',
						'state-selected-hover'     => 'rgba(0, 0, 0, 0.14)',
						'state-selected-highlight' => 'rgba(255, 255, 255, 0.6)',
						'scrollbar-thumb'          => 'rgba(0, 0, 0, 0.12)',
						'scrollbar-thumb-hover'    => 'rgba(0, 0, 0, 0.28)',
						// Option chips. Names mirror OptionPalette::names()
						// and the JS `OPTION_COLOR_NAMES`; `default` has no
						// color and renders as the neutral chip.
						'option-gray-bg'           => '#ebeced',
						'option-gray-fg'           => '#5a5a5a',
						'option-brown-bg'          => '#f4eee5',
						'option-brown-fg'          => '#774f3a',
						'option-orange-bg'         => '#fbecdd',
						'option-orange-fg'         => '#a8642a',
						'option-yellow-bg'         => '#fbf3db',
						'option-yellow-fg'         => '#8a6018',
						'option-green-bg'          => '#ddedea',
						'option-green-fg'          => '#2a6b5b',
						'option-blue-bg'           => '#ddebf1',
						'option-blue-fg'           => '#2a5a82',
						'option-purple-bg'         => '#eae4f2',
						'option-purple-fg'         => '#5e4691',
						'option-pink-bg'           => '#f4dfeb',
						'option-pink-fg'           => '#94476c',
						'option-red-bg'            => '#fbe4e4',
						'option-red-fg'            => '#98403d',
					),
					'dark'  => array(
						// Option chips keep their light values: the canvas
						// and collection views are still light.
						'shell-surface'            => '#2a2a2a',
						'sidebar-surface'          => '#2a2a2a',
						'canvas-frame-surface'     => '#2a2a2a',
						'chrome-border'            => '#3e3e3e',
						'text'                     => 'rgba(255, 255, 255, 0.78)',
						'text-muted'               => 'rgba(255, 255, 255, 0.5)',
						'text-strong'              => '#fff',
						// A tier below body text so hover and pressed (white)
						// visibly respond on small icons.
						'button-text'              => 'rgba(255, 255, 255, 0.6)',
						'shadow-color'             => 'rgba(0, 0, 0, 0.4)',
						'state-hover'              => 'rgba(255, 255, 255, 0.05)',
						'state-hover-strong'       => 'rgba(255, 255, 255, 0.075)',
						'state-selected'           => 'rgba(255, 255, 255, 0.09)',
						'state-selected-hover'     => 'rgba(255, 255, 255, 0.14)',
						'state-selected-highlight' => 'rgba(255, 255, 255, 0.06)',
						'scrollbar-thumb'          => 'rgba(255, 255, 255, 0.16)',
						'scrollbar-thumb-hover'    => 'rgba(255, 255, 255, 0.32)',
					),
				),
			),
		);
	}

	/**
	 * CSS for every theme and scheme.
	 */
	public static function css(): string {
		$css = '';
		foreach ( self::all() as $id => $theme ) {
			$theme_selector = ':root[data-cortext-theme="' . $id . '"]';
			$light_selector = self::DEFAULT_THEME === $id ? ':root,' . $theme_selector : $theme_selector;
			$css           .= $light_selector . '{' . self::declarations( $theme['variants']['light'] ) . '}';
			$css           .= $theme_selector . '[data-cortext-scheme="dark"] .cortext-root{' . self::declarations( $theme['variants']['dark'] ) . '}';
		}
		return $css;
	}

	/**
	 * The stored appearance for a user, with defaults filled in.
	 *
	 * @param int $user_id User to read.
	 * @return array{theme: string, colorScheme: string, stored: bool}
	 */
	public static function user_appearance( int $user_id ): array {
		$stored = get_user_meta( $user_id, Preferences::META_KEY, true );
		$stored = is_array( $stored ) ? $stored : array();

		$theme  = $stored['theme'] ?? '';
		$scheme = $stored['colorScheme'] ?? '';

		return array(
			'theme'       => isset( self::all()[ $theme ] ) ? $theme : self::DEFAULT_THEME,
			'colorScheme' => in_array( $scheme, self::COLOR_SCHEMES, true ) ? $scheme : 'auto',
			'stored'      => array() !== $stored,
		);
	}

	/**
	 * Custom property declarations for a token map.
	 *
	 * @param array<string, string> $tokens Token values keyed by name.
	 */
	private static function declarations( array $tokens ): string {
		$css = '';
		foreach ( $tokens as $name => $value ) {
			$css .= '--cortext-' . $name . ':' . $value . ';';
		}
		return $css;
	}
}
