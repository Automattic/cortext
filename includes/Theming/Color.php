<?php
/**
 * Color math for palettes: mixing, overlays, contrast and lightness.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Theming;

defined( 'ABSPATH' ) || exit;

final class Color {

	/**
	 * Mixes a share of one hex color into another, as a hex color.
	 *
	 * @param string $color   Hex color mixed in.
	 * @param string $base    Hex color mixed into.
	 * @param int    $percent Share of $color, 0 to 100.
	 */
	public static function mix( string $color, string $base, int $percent ): string {
		$from = self::rgb( $color );
		$to   = self::rgb( $base );
		$out  = '#';
		foreach ( array( 0, 1, 2 ) as $channel ) {
			$value = (int) round( $to[ $channel ] + ( $from[ $channel ] - $to[ $channel ] ) * $percent / 100 );
			$out  .= str_pad( dechex( $value ), 2, '0', STR_PAD_LEFT );
		}
		return $out;
	}

	/**
	 * A hex color's red, green and blue channels.
	 *
	 * @param string $hex `#rgb` or `#rrggbb`.
	 * @return array{0: int, 1: int, 2: int}
	 */
	public static function rgb( string $hex ): array {
		$hex = ltrim( $hex, '#' );
		if ( 3 === strlen( $hex ) ) {
			$hex = $hex[0] . $hex[0] . $hex[1] . $hex[1] . $hex[2] . $hex[2];
		}
		return array( (int) hexdec( substr( $hex, 0, 2 ) ), (int) hexdec( substr( $hex, 2, 2 ) ), (int) hexdec( substr( $hex, 4, 2 ) ) );
	}

	/**
	 * A hex color written out as `#rrggbb`, the form palettes of your own
	 * store.
	 *
	 * @param string $hex `#rgb` or `#rrggbb`.
	 */
	public static function long_hex( string $hex ): string {
		return vsprintf( '#%02x%02x%02x', self::rgb( $hex ) );
	}

	/**
	 * A hex color as an `rgba()` overlay.
	 *
	 * @param string $hex   Hex color.
	 * @param float  $alpha Opacity, 0 to 1.
	 */
	public static function rgba( string $hex, float $alpha ): string {
		list( $red, $green, $blue ) = self::rgb( $hex );
		return 'rgba(' . $red . ', ' . $green . ', ' . $blue . ', ' . $alpha . ')';
	}

	/**
	 * An `rgba()` overlay with its alpha scaled, for the stronger hover and
	 * selected states.
	 *
	 * @param string $rgba   `rgba(r, g, b, a)`.
	 * @param float  $factor Alpha multiplier.
	 */
	public static function scale_alpha( string $rgba, float $factor ): string {
		return (string) preg_replace_callback(
			'/,\s*([\d.]+)\)$/',
			static fn ( array $found ): string => ', ' . round( (float) $found[1] * $factor, 3 ) . ')',
			$rgba
		);
	}

	/**
	 * WCAG contrast ratio between two colors. The first may be an `rgba()`
	 * overlay, measured as it shows on the second.
	 *
	 * @param string $first  Hex or `rgba()` color.
	 * @param string $second Hex color.
	 */
	public static function contrast( string $first, string $second ): float {
		$first = self::over( $first, $second );
		$light = max( self::luminance( $first ), self::luminance( $second ) );
		$dark  = min( self::luminance( $first ), self::luminance( $second ) );
		return ( $light + 0.05 ) / ( $dark + 0.05 );
	}

	/**
	 * A color as it shows on a hex background: an `rgba()` overlay blended
	 * into it, a hex color as it is.
	 *
	 * @param string $color Hex or `rgba(r, g, b, a)` color.
	 * @param string $base  Hex background.
	 */
	public static function over( string $color, string $base ): string {
		if ( ! preg_match( '/^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/', $color, $found ) ) {
			return $color;
		}
		$under = self::rgb( $base );
		$alpha = (float) $found[4];
		$out   = '#';
		foreach ( array( 0, 1, 2 ) as $channel ) {
			$value = (int) round( (int) $found[ $channel + 1 ] * $alpha + $under[ $channel ] * ( 1 - $alpha ) );
			$out  .= str_pad( dechex( $value ), 2, '0', STR_PAD_LEFT );
		}
		return $out;
	}

	/**
	 * Whichever of near-white and near-black reads better on a color.
	 *
	 * @param string $hex Background color.
	 */
	public static function readable_on( string $hex ): string {
		return self::contrast( '#ffffff', $hex ) >= self::contrast( '#111111', $hex ) ? '#ffffff' : '#111111';
	}

	/**
	 * Whether a surface reads as light: OKLCH lightness of at least 0.6.
	 *
	 * @param string $hex Surface color.
	 */
	public static function is_light( string $hex ): bool {
		list( $red, $green, $blue ) = array_map(
			static function ( int $channel ): float {
				$value = $channel / 255;
				return $value <= 0.04045 ? $value / 12.92 : ( ( $value + 0.055 ) / 1.055 ) ** 2.4;
			},
			self::rgb( $hex )
		);
		$long                       = 0.4122214708 * $red + 0.5363325363 * $green + 0.0514459929 * $blue;
		$medium                     = 0.2119034982 * $red + 0.6806995451 * $green + 0.1073969566 * $blue;
		$short                      = 0.0883024619 * $red + 0.2817188376 * $green + 0.6299787005 * $blue;

		$lightness = 0.2104542553 * ( $long ** ( 1 / 3 ) ) + 0.7936177850 * ( $medium ** ( 1 / 3 ) ) - 0.0040720468 * ( $short ** ( 1 / 3 ) );
		return $lightness >= 0.6;
	}

	/**
	 * Relative luminance of a hex color.
	 *
	 * @param string $hex Hex color.
	 */
	private static function luminance( string $hex ): float {
		$channels = array_map(
			static function ( int $channel ): float {
				$value = $channel / 255;
				return $value <= 0.03928 ? $value / 12.92 : ( ( $value + 0.055 ) / 1.055 ) ** 2.4;
			},
			self::rgb( $hex )
		);
		return 0.2126 * $channels[0] + 0.7152 * $channels[1] + 0.0722 * $channels[2];
	}
}
