<?php
/**
 * Whitelist of named colors usable on select/multiselect option chips.
 *
 * Stored on `crtxt_field` option records as a string name (e.g. `"blue"`)
 * and resolved to CSS custom properties on the JS side so chips re-skin
 * under the editor's light/dark theme. Anything outside this list is
 * dropped silently during normalization.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

final class OptionPalette {

	private const NAMES = array(
		'default',
		'gray',
		'brown',
		'orange',
		'yellow',
		'green',
		'blue',
		'purple',
		'pink',
		'red',
	);

	/**
	 * Returns every palette name. Order is intentional and surfaces in the UI.
	 *
	 * @return array<int,string>
	 */
	public static function names(): array {
		return self::NAMES;
	}

	public static function is_valid( string $name ): bool {
		return in_array( $name, self::NAMES, true );
	}

	/**
	 * The palette name a chip shows: the option's own color, or one picked
	 * from its label when it has none or a legacy raw color. Mirrors
	 * `resolveDisplayColor` in `src/components/fields/optionPalette.js`,
	 * including its hash over UTF-16 code units.
	 *
	 * @param string $color Stored option color.
	 * @param string $label Option label.
	 */
	public static function display_color( string $color, string $label ): string {
		if ( self::is_valid( $color ) ) {
			return $color;
		}
		$palette = array_values( array_diff( self::NAMES, array( 'default' ) ) );
		if ( '' === $label ) {
			return $palette[0];
		}
		// Without mbstring the hash runs over bytes, so a label with accents or
		// emoji may get a different color than the editor gives it. Plain
		// ASCII labels match either way.
		$units = function_exists( 'mb_convert_encoding' )
			? (array) unpack( 'n*', (string) mb_convert_encoding( $label, 'UTF-16BE', 'UTF-8' ) )
			: array_map( 'ord', str_split( $label ) );
		$hash  = 0;
		foreach ( $units as $unit ) {
			$hash = ( $hash * 31 + (int) $unit ) % 2147483647;
		}
		return $palette[ $hash % count( $palette ) ];
	}

	/**
	 * The palette name closest to a color, like a label's color in the
	 * service a synced collection syncs from.
	 *
	 * @param string $hex Six hex digits, with or without `#`.
	 */
	public static function nearest( string $hex ): string {
		$hex = ltrim( $hex, '#' );
		if ( ! preg_match( '/^[0-9a-f]{6}$/i', $hex ) ) {
			return 'default';
		}
		list( $r, $g, $b ) = array_map( static fn( string $pair ): float => hexdec( $pair ) / 255, str_split( $hex, 2 ) );
		$max               = max( $r, $g, $b );
		$min               = min( $r, $g, $b );
		$lightness         = ( $max + $min ) / 2;
		$delta             = $max - $min;
		if ( $delta < 0.12 ) {
			return $lightness > 0.85 ? 'default' : 'gray';
		}
		$hue = match ( $max ) {
			$r      => 60 * fmod( ( $g - $b ) / $delta + 6, 6 ),
			$g      => 60 * ( ( $b - $r ) / $delta + 2 ),
			default => 60 * ( ( $r - $g ) / $delta + 4 ),
		};
		return match ( true ) {
			$hue < 15 || $hue >= 345 => 'red',
			$hue < 45                => $lightness < 0.4 ? 'brown' : 'orange',
			$hue < 70                => 'yellow',
			$hue < 180               => 'green',
			$hue < 240               => 'blue',
			$hue < 290               => 'purple',
			default                  => 'pink',
		};
	}
}
