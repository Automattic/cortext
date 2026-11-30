<?php
/**
 * Normalizes datetime property values.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\FieldValues;

defined( 'ABSPATH' ) || exit;

/**
 * A datetime without a UTC offset is a wall-clock time: the time someone
 * picked, shown the same to everyone. It keeps that form instead of being
 * read as UTC. A datetime with an offset is a moment in time and is stored
 * in UTC.
 */
final class DateTimeValue {

	/**
	 * Returns the stored form of a datetime value, or null when it can't be
	 * parsed.
	 *
	 * @param string $text Datetime text.
	 */
	public static function normalize( string $text ): ?string {
		$text = trim( $text );
		if ( '' === $text ) {
			return null;
		}

		$timestamp = strtotime( $text );
		if ( false === $timestamp ) {
			return null;
		}

		return 1 === preg_match( '/(?:z|[+-]\d{2}:?\d{2})$/i', $text )
			? gmdate( DATE_RFC3339, $timestamp )
			: gmdate( 'Y-m-d\TH:i:s', $timestamp );
	}
}
