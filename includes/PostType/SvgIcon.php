<?php
/**
 * The `svg` document icon: a drawing kept as its shapes, never as markup.
 *
 * Stored as `{"type":"svg","viewBox":"0 0 20 20","paths":[{"d":"…"}],"color":"blue"}`.
 * Only an outer `<svg>` with a `viewBox` and the `d` of the `<path>`
 * elements right inside it can be told in that shape, so nothing that runs
 * code or loads anything fits in it. The paths are drawn in the text color,
 * or in `color`, a name from the same palette as library glyphs, so the icon
 * follows the theme. `clean()` is the one check, run when the icon is saved
 * and again when it's printed.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use WP_HTML_Processor;

final class SvgIcon {

	/**
	 * Most paths one icon may have.
	 */
	private const MAX_PATHS = 32;

	/**
	 * Longest `d` one path may have.
	 */
	private const MAX_PATH_LENGTH = 10000;

	/**
	 * Path data: commands, numbers and their separators, nothing else.
	 */
	private const PATH_PATTERN = '/^[MmZzLlHhVvCcSsQqTtAa0-9eE.,+\-\s]+$/';

	/**
	 * A plain number, as written in a `viewBox`.
	 */
	private const NUMBER_PATTERN = '/^-?(?:\d+\.?\d*|\.\d+)$/';

	/**
	 * The icon a downloaded SVG draws, or null when it has nothing that fits.
	 * The markup is read the way a browser reads an SVG inside a page, so a
	 * path tucked into a `<foreignObject>` or a group is left out with
	 * everything else that isn't a path right inside the outer `<svg>`.
	 *
	 * @param string $markup SVG markup.
	 * @return array|null Icon in its stored shape.
	 */
	public static function from_markup( string $markup ): ?array {
		$processor = WP_HTML_Processor::create_fragment( $markup );
		if ( null === $processor ) {
			return null;
		}

		$icon      = null;
		$svg_depth = 0;
		while ( $processor->next_tag( array( 'tag_closers' => 'visit' ) ) ) {
			$in_svg = 'svg' === $processor->get_namespace();
			if ( null === $icon ) {
				if ( $in_svg && 'SVG' === $processor->get_tag() && ! $processor->is_tag_closer() ) {
					$icon      = array(
						'type'    => 'svg',
						'viewBox' => (string) $processor->get_attribute( 'viewBox' ),
						'paths'   => array(),
					);
					$svg_depth = $processor->get_current_depth();
				}
				continue;
			}
			if ( $processor->get_current_depth() < $svg_depth ) {
				break;
			}
			if ( $in_svg && 'PATH' === $processor->get_tag() && ! $processor->is_tag_closer() && $processor->get_current_depth() === $svg_depth + 1 ) {
				$icon['paths'][] = array( 'd' => (string) $processor->get_attribute( 'd' ) );
			}
		}

		return null === $icon ? null : self::clean( $icon );
	}

	/**
	 * The icon in its canonical shape, or null when it isn't a valid one.
	 * Paths whose data has anything but path commands and numbers are
	 * dropped, and so is a color that isn't in the palette, leaving the
	 * icon in the color of the text around it.
	 *
	 * @param array $icon Decoded icon value.
	 * @return array|null
	 */
	public static function clean( array $icon ): ?array {
		if ( 'svg' !== ( $icon['type'] ?? '' ) || ! is_string( $icon['viewBox'] ?? null ) || ! is_array( $icon['paths'] ?? null ) ) {
			return null;
		}

		$box = preg_split( '/[\s,]+/', trim( $icon['viewBox'] ) );
		if ( 4 !== count( $box ) ) {
			return null;
		}
		foreach ( $box as $number ) {
			if ( ! preg_match( self::NUMBER_PATTERN, $number ) ) {
				return null;
			}
		}
		if ( (float) $box[2] <= 0 || (float) $box[3] <= 0 ) {
			return null;
		}

		$paths = array();
		foreach ( $icon['paths'] as $path ) {
			$d = is_array( $path ) && is_string( $path['d'] ?? null ) ? trim( $path['d'] ) : '';
			if ( '' !== $d && strlen( $d ) <= self::MAX_PATH_LENGTH && preg_match( self::PATH_PATTERN, $d ) ) {
				$paths[] = array( 'd' => $d );
			}
		}
		if ( array() === $paths || count( $paths ) > self::MAX_PATHS ) {
			return null;
		}

		$clean = array(
			'type'    => 'svg',
			'viewBox' => implode( ' ', $box ),
			'paths'   => $paths,
		);
		if ( is_string( $icon['color'] ?? null ) && isset( DocumentIdentity::ICON_COLORS[ $icon['color'] ] ) ) {
			$clean['color'] = $icon['color'];
		}
		return $clean;
	}

	/**
	 * SVG markup for an icon's drawing, in the text color, or an empty
	 * string when it isn't a valid icon. Built from `clean()`'s output only.
	 *
	 * @param array $icon Decoded icon value.
	 */
	public static function markup( array $icon ): string {
		$icon = self::clean( $icon );
		if ( null === $icon ) {
			return '';
		}

		$paths = '';
		foreach ( $icon['paths'] as $path ) {
			$paths .= '<path d="' . esc_attr( $path['d'] ) . '"/>';
		}

		return sprintf(
			'<svg xmlns="http://www.w3.org/2000/svg" viewBox="%s" fill="currentColor" aria-hidden="true" focusable="false">%s</svg>',
			esc_attr( $icon['viewBox'] ),
			$paths
		);
	}
}
