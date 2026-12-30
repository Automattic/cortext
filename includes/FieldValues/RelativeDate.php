<?php
/**
 * Dates that move with today, such as "this week" or "the next 7 days".
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\FieldValues;

use DateTimeImmutable;

defined( 'ABSPATH' ) || exit;

/**
 * A filter keeps one as text, like `relative:this_week`, and every read works
 * out which days it means then, on the site's clock. `src/utils/relativeDates.js`
 * reads the same text in the browser.
 *
 * - `today`, `yesterday`, `tomorrow`
 * - `this_week`, `this_month`, `this_year`, first day to last
 * - `past_7_days`, `next_2_weeks`: that far from today, today included
 * - `3_days_ago`, `1_months_from_now`: that one day
 */
final class RelativeDate {

	public const PREFIX = 'relative:';

	/**
	 * Whether a filter's value moves with today.
	 *
	 * @param mixed $value Filter value.
	 */
	public static function is_relative( mixed $value ): bool {
		return is_string( $value ) && str_starts_with( $value, self::PREFIX );
	}

	/**
	 * Whether any filter in a list, or in its groups, moves with today.
	 *
	 * @param mixed $filters Filters as views save them.
	 */
	public static function in_filters( mixed $filters ): bool {
		foreach ( is_array( $filters ) ? $filters : array() as $filter ) {
			if ( is_array( $filter ) && ( self::is_relative( $filter['value'] ?? null ) || self::in_filters( $filter['filters'] ?? null ) ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * The first and last day a relative date means, or null for text that
	 * isn't one.
	 *
	 * @param string                 $value Text like `relative:today`.
	 * @param DateTimeImmutable|null $today A moment of today, on the site's clock. Now by default.
	 * @return array{0:string,1:string}|null Days as `Y-m-d`.
	 */
	public static function days( string $value, ?DateTimeImmutable $today = null ): ?array {
		if ( ! self::is_relative( $value ) ) {
			return null;
		}
		$today = ( $today ?? current_datetime() )->setTime( 12, 0 );
		$name  = substr( $value, strlen( self::PREFIX ) );
		$range = match ( $name ) {
			'today' => array( $today, $today ),
			'yesterday' => array_fill( 0, 2, $today->modify( '-1 day' ) ),
			'tomorrow' => array_fill( 0, 2, $today->modify( '+1 day' ) ),
			'this_week' => self::week( $today ),
			'this_month' => array( $today->modify( 'first day of this month' ), $today->modify( 'last day of this month' ) ),
			'this_year' => array( $today->modify( 'first day of january' ), $today->modify( 'last day of december' ) ),
			default => null,
		};
		if ( null === $range && preg_match( '/^(past|next)_(\d{1,4})_(days|weeks|months|years)$/', $name, $parts ) ) {
			$range = 'past' === $parts[1]
				? array( self::moved( $today, - (int) $parts[2], $parts[3] ), $today )
				: array( $today, self::moved( $today, (int) $parts[2], $parts[3] ) );
		}
		if ( null === $range && preg_match( '/^(\d{1,4})_(days|weeks|months|years)_(ago|from_now)$/', $name, $parts ) ) {
			$range = array_fill( 0, 2, self::moved( $today, 'ago' === $parts[3] ? - (int) $parts[1] : (int) $parts[1], $parts[2] ) );
		}
		return null === $range ? null : array( $range[0]->format( 'Y-m-d' ), $range[1]->format( 'Y-m-d' ) );
	}

	/**
	 * Seconds until the site's next day, when these dates mean other days.
	 */
	public static function seconds_left_today(): int {
		$now = current_datetime();
		return max( 1, $now->modify( 'tomorrow' )->getTimestamp() - $now->getTimestamp() );
	}

	/**
	 * The first and last day of the week, which starts on the day the site says.
	 *
	 * @param DateTimeImmutable $today Today.
	 * @return DateTimeImmutable[]
	 */
	private static function week( DateTimeImmutable $today ): array {
		$back  = ( (int) $today->format( 'w' ) - (int) get_option( 'start_of_week', 0 ) + 7 ) % 7;
		$first = $today->modify( "-{$back} days" );
		return array( $first, $first->modify( '+6 days' ) );
	}

	/**
	 * A day some time before or after another. A month from January 31 is the
	 * last day of February.
	 *
	 * @param DateTimeImmutable $day   Day to start from.
	 * @param int               $count How many units, negative for before.
	 * @param string            $unit  `days`, `weeks`, `months` or `years`.
	 */
	private static function moved( DateTimeImmutable $day, int $count, string $unit ): DateTimeImmutable {
		if ( 'days' === $unit || 'weeks' === $unit ) {
			return $day->modify( sprintf( '%+d %s', $count, $unit ) );
		}
		$month = $day->modify( 'first day of this month' )->modify( sprintf( '%+d %s', $count, $unit ) );
		return $month->setDate(
			(int) $month->format( 'Y' ),
			(int) $month->format( 'n' ),
			min( (int) $day->format( 'j' ), (int) $month->format( 't' ) )
		);
	}
}
