<?php
/**
 * Option lists for select-like fields.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Fields;

defined( 'ABSPATH' ) || exit;

use Cortext\MetaJson;
use Cortext\OptionPalette;

final class FieldOptions {

	/**
	 * Cleans an option value or label.
	 *
	 * Option names are plain text the user typed, so quotes, `<`, and `%XX`
	 * sequences stay as written. Removes invalid UTF-8 and control
	 * characters, turns line breaks and tabs into spaces, and trims the ends.
	 * A row's value is compared with its option's value, so this has to
	 * match the rule for row values.
	 *
	 * @param mixed $text Raw value or label.
	 */
	public static function sanitize_text( mixed $text ): string {
		$text = wp_check_invalid_utf8( (string) $text );
		$text = (string) preg_replace( '/\r\n|[\r\n\t]/', ' ', $text );
		$text = (string) preg_replace( '/\p{Cc}/u', '', $text );
		return trim( $text );
	}

	/**
	 * Cleans option records and drops empty ones, keeping their order. A
	 * missing value or label falls back to the other one. Keeps an optional
	 * `color` when it names a palette entry, drops it otherwise.
	 *
	 * @param array<int,mixed> $options Raw option records.
	 * @return array<int,array{value:string,label:string,color?:string}>
	 */
	public static function normalize( array $options ): array {
		$normalized = array();
		foreach ( $options as $option ) {
			if ( ! is_array( $option ) ) {
				continue;
			}
			$value = self::sanitize_text( $option['value'] ?? '' );
			$label = self::sanitize_text( $option['label'] ?? '' );
			if ( '' === $value && '' === $label ) {
				continue;
			}
			$record = array(
				'value' => '' === $value ? $label : $value,
				'label' => '' === $label ? $value : $label,
			);
			if ( isset( $option['color'] ) ) {
				$color = trim( (string) $option['color'] );
				if ( '' !== $color && OptionPalette::is_valid( $color ) ) {
					$record['color'] = $color;
				}
			}
			$normalized[] = $record;
		}
		return $normalized;
	}

	/**
	 * Sanitizes the stored JSON option list.
	 *
	 * Core unslashes the value before this runs and stores the result as is,
	 * so the output is not slashed again.
	 *
	 * @param mixed $value Option list JSON.
	 */
	public static function sanitize_meta( mixed $value ): string {
		$decoded = is_string( $value ) ? json_decode( $value, true ) : null;
		if ( ! is_array( $decoded ) ) {
			return '';
		}
		return MetaJson::encode( self::normalize( $decoded ) );
	}
}
