<?php
/**
 * Coordinates of place property values.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\FieldValues;

defined( 'ABSPATH' ) || exit;

/**
 * A place property stores its text (the place name or address) in
 * `field-<id>`, like a text property, so search, filters, sorting and
 * formulas read it as text. Its coordinates live next to it in
 * `place-coords-<id>` as `"lat,lon"`. The key has no `field-` prefix on
 * purpose: everything that walks `field-*` keys treats them as property
 * values.
 */
final class PlaceValue {

	public const TYPE = 'place';

	private const COORDS_PREFIX = 'place-coords-';

	/**
	 * Decimal places kept for each coordinate, about 1 cm.
	 */
	private const PRECISION = 7;

	/**
	 * Meta key holding a place field's coordinates.
	 *
	 * @param int $field_id Field post ID.
	 */
	public static function coords_key( int $field_id ): string {
		return self::COORDS_PREFIX . $field_id;
	}

	/**
	 * Field ID a coordinates meta key belongs to, or 0 for any other key.
	 *
	 * @param string $key Meta key.
	 */
	public static function field_id_for_coords_key( string $key ): int {
		return 1 === preg_match( '/^' . self::COORDS_PREFIX . '([1-9][0-9]*)$/', $key, $matches )
			? (int) $matches[1]
			: 0;
	}

	/**
	 * Formats a latitude and longitude as the stored `"lat,lon"` value, or ''
	 * when either is missing or out of range.
	 *
	 * @param mixed $lat Latitude, -90 to 90.
	 * @param mixed $lon Longitude, -180 to 180.
	 */
	public static function format_coords( mixed $lat, mixed $lon ): string {
		if ( ! is_numeric( $lat ) || ! is_numeric( $lon ) ) {
			return '';
		}
		$lat = (float) $lat;
		$lon = (float) $lon;
		if ( $lat < -90 || $lat > 90 || $lon < -180 || $lon > 180 ) {
			return '';
		}
		return self::trim_number( $lat ) . ',' . self::trim_number( $lon );
	}

	/**
	 * Sanitizes a raw `"lat,lon"` value. Anything else becomes ''.
	 *
	 * @param mixed $value Raw value.
	 */
	public static function normalize_coords( mixed $value ): string {
		if ( ! is_string( $value ) ) {
			return '';
		}
		$parts = explode( ',', $value );
		return 2 === count( $parts ) ? self::format_coords( trim( $parts[0] ), trim( $parts[1] ) ) : '';
	}

	private static function trim_number( float $value ): string {
		$text = rtrim( rtrim( number_format( $value, self::PRECISION, '.', '' ), '0' ), '.' );
		return '-0' === $text ? '0' : $text;
	}
}
