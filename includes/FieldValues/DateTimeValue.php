<?php
/**
 * Normalizes datetime property values.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\FieldValues;

use DateTimeImmutable;
use DateTimeZone;

defined( 'ABSPATH' ) || exit;

/**
 * A datetime is a moment, stored in UTC and edited and shown in the site's
 * time zone, the way WordPress handles post dates. Text with an offset
 * (`Z` or `±hh:mm`) names its own moment. Text without one is a time on the
 * site's clock.
 */
final class DateTimeValue {

	/**
	 * Returns the moment in UTC, or null when the text can't be parsed.
	 *
	 * @param string $text Datetime text.
	 */
	public static function moment( string $text ): ?DateTimeImmutable {
		$text = trim( $text );
		if ( '' === $text ) {
			return null;
		}

		try {
			// The zone only applies to text without an offset.
			$moment = new DateTimeImmutable( $text, wp_timezone() );
		} catch ( \Exception ) {
			return null;
		}

		return $moment->setTimezone( new DateTimeZone( 'UTC' ) );
	}

	/**
	 * Returns the stored form of a datetime value (RFC 3339 in UTC), or null
	 * when it can't be parsed.
	 *
	 * @param string $text Datetime text.
	 */
	public static function normalize( string $text ): ?string {
		return self::moment( $text )?->format( DATE_RFC3339 );
	}

	/**
	 * Returns the first and last second of a range in UTC, both included, or
	 * null when either end can't be parsed. The ends can come in any order. An
	 * end without a time is that whole day on the site's clock.
	 *
	 * @param string $from One end, as datetime text.
	 * @param string $to   The other end.
	 * @return array{0:DateTimeImmutable,1:DateTimeImmutable}|null
	 */
	public static function range( string $from, string $to ): ?array {
		$start = self::moment( $from );
		$end   = self::last_second( $to );
		if ( null === $start || null === $end ) {
			return null;
		}
		return $start <= $end ? array( $start, $end ) : array( self::moment( $to ), self::last_second( $from ) );
	}

	private static function last_second( string $text ): ?DateTimeImmutable {
		if ( 1 !== preg_match( '/^\d{4}-\d{2}-\d{2}$/', trim( $text ) ) ) {
			return self::moment( $text );
		}
		$bounds = self::site_day_bounds( $text );
		return null === $bounds ? null : $bounds[1]->modify( '-1 second' );
	}

	/**
	 * Returns the UTC moments where the site's day of a datetime starts and
	 * the next day starts, or null when the text can't be parsed. A day can
	 * last 23 or 25 hours when the clocks change.
	 *
	 * @param string $text Datetime text.
	 * @return array{0:DateTimeImmutable,1:DateTimeImmutable}|null
	 */
	public static function site_day_bounds( string $text ): ?array {
		$moment = self::moment( $text );
		if ( null === $moment ) {
			return null;
		}

		$start = $moment->setTimezone( wp_timezone() )->setTime( 0, 0 );
		$utc   = new DateTimeZone( 'UTC' );
		return array(
			$start->setTimezone( $utc ),
			$start->modify( '+1 day' )->setTimezone( $utc ),
		);
	}

	/**
	 * Returns the site's day of a moment, as `Y-m-d`. With `$round_up`, the
	 * next day unless the moment is when the day starts, so a day starts at or
	 * after the moment exactly when it's this day or a later one.
	 *
	 * @param DateTimeImmutable $moment   Moment.
	 * @param bool              $round_up Whether part of a day counts as the next one.
	 */
	public static function site_day( DateTimeImmutable $moment, bool $round_up = false ): string {
		$local = $moment->setTimezone( wp_timezone() );
		$start = $local->setTime( 0, 0 );
		return ( $round_up && $start < $local ? $start->modify( '+1 day' ) : $start )->format( 'Y-m-d' );
	}
}
