<?php
/**
 * Option lists for select-like fields.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Fields;

defined( 'ABSPATH' ) || exit;

use Cortext\FieldValues\TextValue;
use Cortext\MetaJson;
use Cortext\OptionPalette;

final class FieldOptions {

	/**
	 * Cleans option records and drops empty ones, keeping their order. Values
	 * and labels follow `TextValue::normalize()`, the rule for the row values
	 * they are compared with. A
	 * missing value or label falls back to the other one. Keeps an optional
	 * `color` when it names a palette entry, drops it otherwise, and passes a
	 * Status option's `group` and `icon` through for `OptionGroups::assign()`
	 * to check.
	 *
	 * @param array<int,mixed> $options Raw option records.
	 * @return array<int,array{value:string,label:string,color?:string,group?:string,icon?:string}>
	 */
	public static function normalize( array $options ): array {
		$normalized = array();
		foreach ( $options as $option ) {
			if ( ! is_array( $option ) ) {
				continue;
			}
			$value = TextValue::normalize( $option['value'] ?? '' );
			$label = TextValue::normalize( $option['label'] ?? '' );
			if ( '' === $value && '' === $label ) {
				continue;
			}
			$record = array(
				'value' => '' === $value ? $label : $value,
				'label' => '' === $label ? $value : $label,
			);
			if ( isset( $option['group'] ) && '' !== (string) $option['group'] ) {
				$record['group'] = (string) $option['group'];
			}
			if ( isset( $option['icon'] ) && '' !== (string) $option['icon'] ) {
				$record['icon'] = (string) $option['icon'];
			}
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
