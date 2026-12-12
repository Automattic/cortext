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
}
