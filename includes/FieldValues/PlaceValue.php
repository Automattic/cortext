<?php
/**
 * Address and coordinates of place property values.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\FieldValues;

defined( 'ABSPATH' ) || exit;

/**
 * A place property stores its text (the place's name) in `field-<id>`, like
 * a text property, so search, filters, sorting and formulas read it as text.
 * Its coordinates live next to it in `place-coords-<id>` as `"lat,lon"`, and
 * its address in `place-address-<id>`. Those keys have no `field-` prefix on
 * purpose: everything that walks `field-*` keys treats them as property
 * values.
 */
final class PlaceValue {

	public const TYPE = 'place';

	/**
	 * Field meta that marks a property that stopped being a place. Its
	 * documents keep their details, hidden, for when it becomes one again.
	 */
	public const KEPT_META = 'place_details_kept';

	private const COORDS_PREFIX = 'place-coords-';

	private const ADDRESS_PREFIX = 'place-address-';

	/**
	 * Decimal places kept for each coordinate, about 1 cm.
	 */
	private const PRECISION = 7;

	public function register(): void {
		add_action( 'added_post_meta', array( $this, 'delete_stale' ), 10, 3 );
		add_action( 'updated_post_meta', array( $this, 'delete_stale' ), 10, 3 );
		add_action( 'deleted_post_meta', array( $this, 'delete_stale' ), 10, 3 );
	}

	/**
	 * Deletes a document's kept details once its text changes, so another
	 * place never gets them. While the property is a place, the request that
	 * writes the text decides about its details.
	 *
	 * @param int|string[] $meta_id  Meta row ID, or IDs for a deletion.
	 * @param int          $post_id  Post the meta belongs to.
	 * @param string       $meta_key Meta key.
	 */
	public function delete_stale( $meta_id, $post_id, $meta_key ): void {
		unset( $meta_id );
		if (
			1 !== preg_match( '/^field-([1-9]\d*)$/', (string) $meta_key, $matches )
			|| ! get_post_meta( (int) $matches[1], self::KEPT_META, true )
		) {
			return;
		}
		foreach ( self::detail_keys( (int) $matches[1] ) as $key ) {
			// Not `delete_post_meta()`: for a revision it deletes from its document.
			delete_metadata( 'post', (int) $post_id, $key );
		}
	}

	/**
	 * Meta key holding a place field's coordinates.
	 *
	 * @param int $field_id Field post ID.
	 */
	public static function coords_key( int $field_id ): string {
		return self::COORDS_PREFIX . $field_id;
	}

	/**
	 * Meta key holding a place field's address.
	 *
	 * @param int $field_id Field post ID.
	 */
	public static function address_key( int $field_id ): string {
		return self::ADDRESS_PREFIX . $field_id;
	}

	/**
	 * Meta keys that live next to a place's text and belong to it.
	 *
	 * @param int $field_id Field post ID.
	 * @return string[]
	 */
	public static function detail_keys( int $field_id ): array {
		return array( self::coords_key( $field_id ), self::address_key( $field_id ) );
	}

	/**
	 * Field ID a coordinates or address meta key belongs to, or 0 for any
	 * other key.
	 *
	 * @param string $key Meta key.
	 */
	public static function field_id_for_key( string $key ): int {
		return 1 === preg_match( '/^place-(?:coords|address)-([1-9][0-9]*)$/', $key, $matches )
			? (int) $matches[1]
			: 0;
	}

	/**
	 * Sanitizes the value of a coordinates or address meta key.
	 *
	 * @param mixed  $value Raw value.
	 * @param string $key   Meta key.
	 */
	public static function normalize( mixed $value, string $key ): string {
		return str_starts_with( $key, self::COORDS_PREFIX ) ? self::normalize_coords( $value ) : TextValue::normalize( $value );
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
