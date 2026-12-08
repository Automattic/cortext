<?php
/**
 * Normalizes text-like property values.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\FieldValues;

defined( 'ABSPATH' ) || exit;

/**
 * Text the user typed is saved as typed: `<`, `%`, quotes, tags and `%XX`
 * sequences stay, unlike with `sanitize_text_field()`. React escapes these
 * values when it renders them, and server output must escape them too.
 * Select options and the row values compared with them use this same rule.
 */
final class TextValue {

	/**
	 * Removes invalid UTF-8 and null bytes, turns each run of line breaks,
	 * tabs and other control characters into one space, and trims the ends.
	 * Non-scalar values become ''.
	 *
	 * @param mixed $value Raw value.
	 */
	public static function normalize( mixed $value ): string {
		if ( ! is_scalar( $value ) ) {
			return '';
		}
		$value = wp_check_invalid_utf8( (string) $value );
		$value = str_replace( "\0", '', $value );
		$value = (string) preg_replace( '/\p{Cc}+/u', ' ', $value );
		return trim( $value );
	}

	/**
	 * Whether a value is an http or https URL with a host. Checks the syntax
	 * only, so reading a link never waits on the network.
	 *
	 * @param string $value Stored link value.
	 */
	public static function is_link( string $value ): bool {
		$parts = wp_parse_url( $value );
		return is_array( $parts )
			&& in_array( strtolower( $parts['scheme'] ?? '' ), array( 'http', 'https' ), true )
			&& '' !== ( $parts['host'] ?? '' );
	}
}
