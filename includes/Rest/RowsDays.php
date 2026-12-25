<?php
/**
 * Finds the rows on the days a calendar shows.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\DateValue;
use DateTimeImmutable;
use WP_Error;

/**
 * A calendar asks for the days on screen, and learns how many rows have no
 * date. Those, and the rest of a day with very many, come as lists, a part at
 * a time, when someone opens them.
 *
 * Mirrors `rowDays`, `calendarEntries` and `matchesElsewhere` in
 * `src/components/calendar/calendarGrid.js`.
 */
final class RowsDays {

	/**
	 * Rows a day brings along with the rest of the screen, and rows in each
	 * part of a list.
	 */
	public const PER_DAY = 50;

	private const MAX_DAYS = 62;

	private const TYPES = array( 'date', 'datetime' );

	/**
	 * Set up.
	 *
	 * @param array $field Entry in RowsFilterQuery::field_schema_for().
	 * @param array $asked The request's `days`.
	 */
	private function __construct(
		public readonly array $field,
		private readonly array $asked
	) {}

	/**
	 * The request arg.
	 */
	public static function arg(): array {
		$day = array(
			'type'    => 'string',
			'pattern' => '^\d{4}-\d{2}-\d{2}$',
		);
		return array(
			'type'                 => 'object',
			'default'              => null,
			'additionalProperties' => false,
			'properties'           => array(
				// The date that places the rows. A published view brings its own.
				'field'   => array( 'type' => 'string' ),
				// The first and last day on screen, on the site's clock.
				'from'    => $day,
				'to'      => $day,
				// How many of the rows without a date to bring along.
				'undated' => array(
					'type'    => 'integer',
					'minimum' => 0,
					'maximum' => 2000,
				),
				// The rows of one day, or the ones without a date (`none`),
				// from number `offset` on.
				'list'    => array(
					'type'    => 'string',
					'pattern' => '^(none|\d{4}-\d{2}-\d{2})$',
				),
				'offset'  => array(
					'type'    => 'integer',
					'minimum' => 0,
				),
			),
		);
	}

	/**
	 * The days a request asks for, or null when it asks for none or the
	 * property isn't a date.
	 *
	 * @param mixed $asked  The request's `days`.
	 * @param array $schema Field schema from RowsFilterQuery::field_schema_for().
	 */
	public static function from_request( mixed $asked, array $schema ): self|WP_Error|null {
		$field = is_array( $asked ) ? $schema[ $asked['field'] ?? '' ] ?? null : null;
		if ( null === $field || ! in_array( self::type( $field ), self::TYPES, true ) ) {
			return null;
		}
		if ( ! isset( $asked['list'] ) ) {
			$days = isset( $asked['from'], $asked['to'] ) ? self::days_between( $asked['from'], $asked['to'] ) : -1;
			if ( $days < 0 || $days > self::MAX_DAYS ) {
				return new WP_Error(
					'rest_invalid_param',
					/* translators: %d: maximum number of days. days is a REST parameter and must remain unchanged. */
					sprintf( __( 'days must cover between 1 and %d days.', 'cortext' ), self::MAX_DAYS ),
					array( 'status' => 400 )
				);
			}
		}
		return new self( $field, $asked );
	}

	/**
	 * The type of a property's values, for a formula or a rollup the one it
	 * works out.
	 *
	 * @param array $field Entry in the field schema.
	 */
	private static function type( array $field ): string {
		return $field['filter_type'] ?? $field['type'];
	}

	/**
	 * The rows on those days, or in that list.
	 *
	 * @param int[]               $ids        Every row of the view, in its order.
	 * @param array<int,string[]> $values     Values of the date property, by row.
	 * @param array<int,array>    $sorts      The view's sorts, from RowsFilterQuery::sort_list().
	 * @param bool                $finds_rows Whether to say where the rows are when those days have none.
	 * @return array{ids:int[],days:array} Rows in the view's order, and what the calendar can't tell from them: how many rows
	 *         have no date (`undated`), how many of each day didn't come (`more`), and where the rows are (`elsewhere`).
	 */
	public function part( array $ids, array $values, array $sorts, bool $finds_rows ): array {
		$entries = array();
		$undated = array();
		foreach ( $ids as $index => $id ) {
			$days = $this->days_of( $values[ $id ][0] ?? '' );
			if ( null === $days ) {
				$undated[] = $id;
			} else {
				$entries[] = $days + array(
					'id'    => $id,
					'index' => $index,
				);
			}
		}

		$list   = $this->asked['list'] ?? null;
		$offset = $this->asked['offset'] ?? 0;
		if ( 'none' === $list ) {
			return array(
				'ids'  => array_slice( $undated, $offset, self::PER_DAY ),
				'days' => array( 'undated' => count( $undated ) ),
			);
		}

		$first     = $list ?? $this->asked['from'];
		$last      = $list ?? $this->asked['to'];
		$on_screen = array_values( array_filter( $entries, static fn( array $entry ): bool => $entry['start'] <= $last && $entry['end'] >= $first ) );
		usort( $on_screen, self::stacking_order( $this->field['key'], $sorts ) );
		$shown = null === $list ? array() : array_column( array_slice( $on_screen, $offset, self::PER_DAY ), 'id', 'id' );
		$more  = array();
		if ( null === $list ) {
			$on_day = array();
			foreach ( $on_screen as $entry ) {
				for ( $day = max( $entry['start'], $first ), $end = min( $entry['end'], $last ); $day <= $end; $day = self::next_day( $day ) ) {
					$on_day[ $day ][] = $entry['id'];
				}
			}
			foreach ( $on_day as $day_ids ) {
				$shown += array_fill_keys( array_slice( $day_ids, 0, self::PER_DAY ), true );
			}
			foreach ( $on_day as $day => $day_ids ) {
				$left = count( array_filter( $day_ids, static fn( int $id ): bool => ! isset( $shown[ $id ] ) ) );
				if ( $left > 0 ) {
					$more[ $day ] = $left;
				}
			}
		}

		$shown += array_fill_keys( array_slice( $undated, 0, $this->asked['undated'] ?? 0 ), true );
		return array(
			'ids'  => array_values( array_filter( $ids, static fn( int $id ): bool => isset( $shown[ $id ] ) ) ),
			'days' => array(
				'undated' => count( $undated ),
				'more'    => (object) $more,
			) + ( $finds_rows && null === $list && count( $on_screen ) === 0 ? array( 'elsewhere' => self::elsewhere( $entries, $first, $last ) ) : array() ),
		);
	}

	/**
	 * The days a value covers on the site's clock, or null without one.
	 *
	 * @param string $value Stored value.
	 * @return array{start:string,end:string,time:string}|null
	 */
	private function days_of( string $value ): ?array {
		$type = self::type( $this->field );
		if ( isset( RowsSystemFields::DATE_COLUMNS[ $this->field['key'] ] ) ) {
			if ( '' === $value || str_starts_with( $value, '0000' ) ) {
				return null;
			}
			$value .= '+00:00';
		}
		$range = '' === $value ? null : DateValue::parse( $value, $type );
		if ( null === $range ) {
			return null;
		}

		list( $start, $time ) = self::site_day( $range['start'], $type );
		$end                  = $start;
		if ( null !== $range['end'] ) {
			list( $end, $end_time ) = self::site_day( $range['end'], $type );
			// A range that ends at midnight ends on the day before.
			if ( '00:00' === $end_time && $end > $start ) {
				$end = gmdate( 'Y-m-d', (int) strtotime( "{$end} 00:00:00 UTC" ) - DAY_IN_SECONDS );
			}
		}
		return array(
			'start' => $start,
			'end'   => max( $start, $end ),
			'time'  => $time,
		);
	}

	/**
	 * Splits a date, or a moment on the site's clock, in its day and its time.
	 *
	 * @param string $value Date, or RFC 3339 moment.
	 * @param string $type  `date` or `datetime`.
	 * @return string[] Day and time, empty for a date.
	 */
	private static function site_day( string $value, string $type ): array {
		return 'date' === $type
			? array( $value, '' )
			: explode( ' ', ( new DateTimeImmutable( $value ) )->setTimezone( wp_timezone() )->format( 'Y-m-d H:i' ) );
	}

	/**
	 * How rows stack on a day: the ones that cover several days first, the
	 * longest first, then the rest by time, or by the view's sort when it has
	 * one by something else.
	 *
	 * @param string $field_key Key of the date property.
	 * @param array  $sorts     The view's sorts.
	 * @return callable(array,array):int
	 */
	private static function stacking_order( string $field_key, array $sorts ): callable {
		$sort    = $sorts[0] ?? null;
		$by_time = null === $sort || $field_key === $sort['field'];
		$sign    = 'desc' === ( $sort['direction'] ?? '' ) ? -1 : 1;
		return static function ( array $a, array $b ) use ( $by_time, $sign ): int {
			$a_long  = $a['end'] > $a['start'];
			$b_long  = $b['end'] > $b['start'];
			$compare = $b_long <=> $a_long;
			if ( 0 === $compare && $a_long ) {
				$compare = array( $a['start'], $b['end'] ) <=> array( $b['start'], $a['end'] );
			} elseif ( 0 === $compare && $by_time ) {
				$compare = $sign * strcmp( $a['time'], $b['time'] );
			}
			return 0 !== $compare ? $compare : $a['index'] <=> $b['index'];
		};
	}

	/**
	 * Where the rows are when the days on screen have none: how many there
	 * are, the day of the nearest, the later one when two are as near, and
	 * whether they are all in its month.
	 *
	 * @param array[] $entries Every row with a date.
	 * @param string  $first   First day on screen.
	 * @param string  $last    Last day on screen.
	 * @return array{total:int,day:string|null,is_one_month:bool}
	 */
	private static function elsewhere( array $entries, string $first, string $last ): array {
		$day     = null;
		$nearest = null;
		foreach ( $entries as $entry ) {
			$is_later = $entry['start'] > $last;
			$distance = $is_later ? self::days_between( $last, $entry['start'] ) : self::days_between( $entry['end'], $first );
			if ( null === $nearest || $distance < $nearest || ( $distance === $nearest && $is_later ) ) {
				$nearest = $distance;
				$day     = $is_later ? $entry['start'] : $entry['end'];
			}
		}
		$month = substr( (string) $day, 0, 7 );
		return array(
			'total'        => count( $entries ),
			'day'          => $day,
			'is_one_month' => array() === array_filter(
				$entries,
				static fn( array $entry ): bool => substr( $entry['start'], 0, 7 ) !== $month && substr( $entry['end'], 0, 7 ) !== $month
			),
		);
	}

	private static function next_day( string $day ): string {
		return gmdate( 'Y-m-d', (int) strtotime( "{$day} 00:00:00 UTC" ) + DAY_IN_SECONDS );
	}

	private static function days_between( string $from, string $to ): int {
		return intdiv( (int) strtotime( "{$to} 00:00:00 UTC" ) - (int) strtotime( "{$from} 00:00:00 UTC" ), DAY_IN_SECONDS );
	}
}
