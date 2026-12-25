<?php
/**
 * Works out which group each row of a grouped view goes in.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\DateValue;
use Cortext\Fields\OptionGroups;
use Cortext\FieldValues\PersonGuests;
use Cortext\Relations;
use Cortext\Taxonomy\TraitTaxonomy;
use DateTimeImmutable;
use DateTimeZone;

/**
 * A grouping by the exact value of a property only orders the rows, and the
 * database does that. This class takes the ones where a group holds several
 * values (dates by month, text by first letter, a Status by its groups), or
 * a row goes in several groups: one for each option, person or related
 * document it has.
 *
 * A saved view keeps `groupBy: { field, direction }`, with `granularity` for
 * how dates, text and a Status gather, and `range: { start, end, size }` for
 * numbers.
 */
final class RowsGroups {

	private const DATE_WAYS = array( 'relative', 'day', 'week', 'month', 'year' );

	/**
	 * What `granularity` can be for each property type.
	 */
	private const WAYS = array(
		'date'     => self::DATE_WAYS,
		'datetime' => self::DATE_WAYS,
		'text'     => array( 'letter' ),
		'title'    => array( 'letter' ),
		'email'    => array( 'letter' ),
		'url'      => array( 'letter' ),
		'select'   => array( 'group' ),
	);

	/**
	 * Types that hold several values, with a group for each.
	 */
	private const SEVERAL = array(
		'multiselect' => 'option',
		'person'      => 'person',
		'relation'    => 'document',
	);

	/**
	 * Types a rollup can group by, each value a group unless it gathers them.
	 */
	private const ROLLED_UP = array( 'number', 'date', 'datetime' );

	/**
	 * Groups found so far, by key.
	 *
	 * @var array<string,array{field:string,by:string,value:mixed,order:mixed,label?:string}>
	 */
	private array $groups = array();

	/**
	 * Today on the site's clock, as days since 1970.
	 *
	 * @var int
	 */
	private readonly int $today;

	/**
	 * Set up.
	 *
	 * @param array $group         Group from from_view(), for which gathers() is true.
	 * @param array $field         The grouped field's entry in RowsFilterQuery::field_schema_for().
	 * @param int   $collection_id Collection post ID.
	 * @param bool  $public_view   Whether it's for a public read.
	 */
	public function __construct(
		private readonly array $group,
		private readonly array $field,
		private readonly int $collection_id,
		private readonly bool $public_view
	) {
		$this->today = self::day_number( current_datetime()->format( 'Y-m-d' ) );
	}

	/**
	 * A view's grouping as the rows endpoint runs it, or null when the
	 * property can't group rows. A way to gather that the property doesn't
	 * have, like one from before its type changed, is left out.
	 *
	 * @param mixed $group  `groupBy` of a view, or the group of a request.
	 * @param array $schema Field schema from RowsFilterQuery::field_schema_for().
	 * @return array{field:string,direction:string,granularity?:string,range?:array{start:float,end:float,size:float}}|null
	 */
	public static function from_view( mixed $group, array $schema ): ?array {
		$first = RowsFilterQuery::sort_list( $group )[0] ?? null;
		$field = null === $first ? null : $schema[ $first['field'] ] ?? null;
		if ( null === $field || 'manual' === $first['field'] || ! self::can_group( $field ) ) {
			return null;
		}

		$type = self::type( $field );
		$way  = $group['granularity'] ?? '';
		if ( in_array( $way, self::WAYS[ $type ] ?? array(), true ) && ( 'group' !== $way || OptionGroups::is_status( (int) $field['id'] ) ) ) {
			$first['granularity'] = $way;
		}
		$range = $group['range'] ?? null;
		if ( 'number' === $type && is_array( $range )
			&& is_numeric( $range['start'] ?? null ) && is_numeric( $range['end'] ?? null ) && is_numeric( $range['size'] ?? null )
			&& $range['size'] > 0 && $range['end'] > $range['start'] ) {
			$first['range'] = array(
				'start' => (float) $range['start'],
				'end'   => (float) $range['end'],
				'size'  => (float) $range['size'],
			);
		}
		return $first;
	}

	/**
	 * Whether a grouping gathers values, or puts a row in several groups, so
	 * the order of the database isn't enough.
	 *
	 * @param array|null $group  Group from from_view().
	 * @param array      $schema Field schema from RowsFilterQuery::field_schema_for().
	 */
	public static function gathers( ?array $group, array $schema ): bool {
		return null !== $group
			&& ( isset( $group['granularity'] ) || isset( $group['range'] ) || self::holds_several( $schema[ $group['field'] ] ) || self::is_rolled_up( $schema[ $group['field'] ] ) );
	}

	/**
	 * Whether rows can go in groups by a property. One that sorts can, except
	 * for files and rollups of anything but numbers and dates.
	 *
	 * @param array $field Entry in the field schema.
	 */
	private static function can_group( array $field ): bool {
		return match ( $field['type'] ) {
			'files' => false,
			'rollup' => self::is_rolled_up( $field ),
			default => ! empty( $field['sortable'] ) || self::holds_several( $field ),
		};
	}

	/**
	 * Whether a property holds several values. Who made or last edited a
	 * document is one person, kept with it.
	 *
	 * @param array $field Entry in the field schema.
	 */
	private static function holds_several( array $field ): bool {
		return isset( self::SEVERAL[ $field['type'] ] ) && $field['id'] > 0;
	}

	private static function is_rolled_up( array $field ): bool {
		return 'rollup' === $field['type'] && in_array( self::type( $field ), self::ROLLED_UP, true );
	}

	/**
	 * The type of a property's values, for a rollup the one it works out.
	 *
	 * @param array $field Entry in the field schema.
	 */
	private static function type( array $field ): string {
		return $field['filter_type'] ?? $field['type'];
	}

	/**
	 * Whether a grouping changes as days go by.
	 *
	 * @param array|null $group Group from from_view().
	 */
	public static function moves_with_today( ?array $group ): bool {
		return 'relative' === ( $group['granularity'] ?? '' );
	}

	/**
	 * Every place a row shows at, group by group, with rows in the order
	 * given inside each. Rows without a value come last, in a group of their
	 * own.
	 *
	 * @param int[]      $ids        Row IDs in the view's order.
	 * @param array|null $calculated Values by row ID, for a property that isn't stored.
	 * @return array{0:int,1:array}[] Row ID and its group: `field`, `by`, `value`, `order`, its `label` when only the server knows
	 *                                it, and `repeat` when the row already shows further up.
	 */
	public function places( array $ids, ?array $calculated = null ): array {
		$keys_of = $this->keys_by_row( $calculated );
		$rows_of = array();
		foreach ( $ids as $id ) {
			foreach ( $keys_of[ $id ] ?? array( '' ) as $key ) {
				$rows_of[ $key ][] = $id;
			}
		}

		$empty = $rows_of[''] ?? null;
		unset( $rows_of[''] );
		$sign = 'desc' === $this->group['direction'] ? -1 : 1;
		uksort(
			$rows_of,
			function ( int|string $a, int|string $b ) use ( $sign ): int {
				$first   = $this->groups[ $a ]['order'];
				$second  = $this->groups[ $b ]['order'];
				$compare = is_string( $first ) ? strnatcasecmp( $first, $second ) : $first <=> $second;
				return $sign * ( 0 !== $compare ? $compare : strcmp( (string) $a, (string) $b ) );
			}
		);

		$places = array();
		$shown  = array();
		$labels = array();
		$order  = 0;
		foreach ( $rows_of as $key => $rows ) {
			$group = $this->groups[ $key ];
			// Two people or documents with one name are still two groups.
			if ( isset( $group['label'] ) ) {
				$labels[ $group['label'] ] = ( $labels[ $group['label'] ] ?? 0 ) + 1;
				if ( $labels[ $group['label'] ] > 1 ) {
					$group['label'] .= " ({$labels[ $group['label'] ]})";
				}
			}
			$group['order'] = $order++;
			foreach ( $rows as $id ) {
				$places[]     = array( $id, isset( $shown[ $id ] ) ? $group + array( 'repeat' => $shown[ $id ] ) : $group );
				$shown[ $id ] = ( $shown[ $id ] ?? 0 ) + 1;
			}
		}
		foreach ( $empty ?? array() as $id ) {
			$places[] = array(
				$id,
				array(
					'field' => $this->group['field'],
					'by'    => $this->way(),
					'value' => null,
					'order' => $order,
				),
			);
		}
		return $places;
	}

	private function way(): string {
		return self::SEVERAL[ $this->field['type'] ] ?? $this->group['granularity'] ?? ( isset( $this->group['range'] ) ? 'range' : 'value' );
	}

	/**
	 * The keys of each row's groups. Rows without a value are left out.
	 *
	 * @param array|null $calculated Values by row ID, when they aren't stored.
	 * @return array<int,string[]>
	 */
	private function keys_by_row( ?array $calculated ): array {
		$way = $this->way();
		if ( 'person' === $way ) {
			return $this->person_keys();
		}
		if ( 'document' === $way ) {
			return $this->document_keys();
		}

		$options = 'option' === $way || 'group' === $way ? self::options( (int) $this->field['id'] ) : array();
		$found   = array();
		$keys    = array();
		foreach ( null === $calculated ? self::stored_values( $this->group['field'], $this->collection_id ) : $calculated as $id => $values ) {
			foreach ( (array) $values as $value ) {
				$value = (string) $value;
				if ( '' === $value ) {
					continue;
				}
				// Many rows share a value, so each one is placed once.
				$found[ $value ] ??= match ( $way ) {
					'letter' => $this->letter_key( $value ),
					'range' => $this->range_key( $value ),
					'option' => $this->option_key( $value, $options ),
					'group' => $this->status_key( $value, $options ),
					'value' => $this->add( $value, $value, is_numeric( $value ) ? (float) $value : $value ),
					default => $this->date_key( $value, $way ),
				};
				if ( '' !== $found[ $value ] ) {
					$keys[ $id ][ $found[ $value ] ] = $found[ $value ];
				}
			}
		}
		return $keys;
	}

	/**
	 * Notes a group and returns its key.
	 *
	 * @param string      $key   Key, unique in this grouping.
	 * @param mixed       $value What the app names the group by.
	 * @param mixed       $order Where it goes: numbers, or text for alphabetical order.
	 * @param string|null $label Its name, when only the server knows it.
	 */
	private function add( string $key, mixed $value, mixed $order, ?string $label = null ): string {
		$this->groups[ $key ] ??= array(
			'field' => $this->group['field'],
			'by'    => $this->way(),
			'value' => $value,
			'order' => $order,
		) + ( null === $label ? array() : array( 'label' => $label ) );
		return $key;
	}

	/**
	 * Every stored value of a property, by row.
	 *
	 * @param string $field_key     Field key.
	 * @param int    $collection_id Collection post ID.
	 * @return array<int,string[]>
	 */
	public static function stored_values( string $field_key, int $collection_id ): array {
		global $wpdb;

		$column = 'title' === $field_key ? 'post_title' : RowsSystemFields::DATE_COLUMNS[ $field_key ] ?? null;
		if ( null === $column ) {
			return self::meta_values( $field_key );
		}

		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- One read for the whole collection; $column is one of a fixed list.
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT p.ID AS id, p.{$column} AS value FROM {$wpdb->posts} AS p INNER JOIN {$wpdb->term_relationships} AS tr ON tr.object_id = p.ID WHERE tr.term_taxonomy_id = %d",
				(int) TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id )
			)
		);
		// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		return self::by_row( $rows );
	}

	/**
	 * Every value of a meta key, by row. A property belongs to one
	 * collection, so its key finds its rows.
	 *
	 * @param string $meta_key Meta key.
	 * @return array<int,string[]>
	 */
	public static function meta_values( string $meta_key ): array {
		global $wpdb;

		return self::by_row(
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- One read for the whole collection.
			$wpdb->get_results(
				$wpdb->prepare( "SELECT post_id AS id, meta_value AS value FROM {$wpdb->postmeta} WHERE meta_key = %s ORDER BY meta_id ASC", $meta_key )
			)
		);
	}

	/**
	 * Gathers a query's values by row.
	 *
	 * @param array|null $rows Objects with `id` and `value`.
	 * @return array<int,string[]>
	 */
	private static function by_row( ?array $rows ): array {
		$values = array();
		foreach ( $rows ?? array() as $row ) {
			$values[ (int) $row->id ][] = (string) $row->value;
		}
		return $values;
	}

	/**
	 * A property's options, by value, each with its position.
	 *
	 * @param int $field_id Field post ID.
	 * @return array<string,array{position:int,group:string}>
	 */
	public static function options( int $field_id ): array {
		$decoded = json_decode( (string) get_post_meta( $field_id, 'options', true ), true );
		$options = array();
		foreach ( is_array( $decoded ) ? array_values( $decoded ) : array() as $position => $option ) {
			$options[ (string) ( $option['value'] ?? '' ) ] = array(
				'position' => $position,
				'group'    => (string) ( $option['group'] ?? '' ),
			);
		}
		return $options;
	}

	private function option_key( string $value, array $options ): string {
		return $this->add( $value, $value, $options[ $value ]['position'] ?? count( $options ) );
	}

	/**
	 * The Status group of a value. One that's no longer an option counts as
	 * to do, as on boards.
	 *
	 * @param string $value   Stored value.
	 * @param array  $options From options().
	 */
	private function status_key( string $value, array $options ): string {
		$position = (int) array_search( $options[ $value ]['group'] ?? '', OptionGroups::IDS, true );
		return $this->add( OptionGroups::IDS[ $position ], OptionGroups::IDS[ $position ], $position );
	}

	/**
	 * The first letter of a text, without its accent. What starts with
	 * anything else goes together under `#`.
	 *
	 * @param string $value Text.
	 */
	private function letter_key( string $value ): string {
		$first = mb_strtoupper( mb_substr( remove_accents( mb_substr( trim( $value ), 0, 1 ) ), 0, 1 ) );
		if ( '' === $first ) {
			return '';
		}
		$is_letter = 1 === preg_match( '/^\p{L}$/u', $first );
		$letter    = $is_letter ? $first : '#';
		return $this->add( $letter, $letter, $is_letter ? $first : '', $letter );
	}

	/**
	 * The range a number is in, with one for what's below the first and one
	 * for what's at or past the end of the last. An open end is null.
	 *
	 * @param string $value Stored number.
	 */
	private function range_key( string $value ): string {
		if ( ! is_numeric( $value ) ) {
			return '';
		}
		$number = (float) $value;
		$range  = $this->group['range'];
		if ( $number < $range['start'] ) {
			return $this->add( 'under', array( null, $range['start'] ), -INF );
		}
		if ( $number >= $range['end'] ) {
			return $this->add( 'over', array( $range['end'], null ), INF );
		}
		$index = (int) floor( ( $number - $range['start'] ) / $range['size'] );
		$from  = $range['start'] + $index * $range['size'];
		return $this->add( "range {$index}", array( $from, min( $from + $range['size'], $range['end'] ) ), $index );
	}

	/**
	 * The group of a date, or of where a range of dates starts, on the site's
	 * clock.
	 *
	 * @param string $value Stored date, or date and time.
	 * @param string $way   One of DATE_WAYS.
	 */
	private function date_key( string $value, string $way ): string {
		$date = $this->calendar_day( $value );
		if ( null === $date ) {
			return '';
		}
		$day = self::day_number( $date );
		if ( 'relative' === $way ) {
			return $this->relative_key( $date, $day - $this->today );
		}
		$start = match ( $way ) {
			'year' => substr( $date, 0, 4 ) . '-01-01',
			'month' => substr( $date, 0, 7 ) . '-01',
			// Day 0, January 1, 1970, was a Thursday.
			'week' => gmdate( 'Y-m-d', DAY_IN_SECONDS * ( $day - ( ( $day + 4 - (int) get_option( 'start_of_week', 0 ) ) % 7 + 7 ) % 7 ) ),
			default => $date,
		};
		return $this->add( $start, $start, self::day_number( $start ) );
	}

	/**
	 * Where a date falls seen from today: a day next to it, the next or last
	 * 7 or 30 days, and by month past those.
	 *
	 * @param string $date  Date as `Y-m-d`.
	 * @param int    $apart Days from today, negative for the past.
	 */
	private function relative_key( string $date, int $apart ): string {
		foreach (
			array(
				'past_30_days' => array( -30, -8 ),
				'past_7_days'  => array( -7, -2 ),
				'yesterday'    => array( -1, -1 ),
				'today'        => array( 0, 0 ),
				'tomorrow'     => array( 1, 1 ),
				'next_7_days'  => array( 2, 7 ),
				'next_30_days' => array( 8, 30 ),
			) as $name => list( $from, $to )
		) {
			if ( $apart >= $from && $apart <= $to ) {
				return $this->add( $name, $name, $from );
			}
		}
		$month = substr( $date, 0, 7 ) . '-01';
		$start = self::day_number( $month ) - $this->today;
		return $this->add( $month, $month, $apart > 0 ? max( 31, $start ) : $start );
	}

	/**
	 * The day a stored date starts on, on the site's clock.
	 *
	 * @param string $value Stored value.
	 */
	private function calendar_day( string $value ): ?string {
		// A document's own dates are columns, in UTC like the rest.
		if ( isset( RowsSystemFields::DATE_COLUMNS[ $this->group['field'] ] ) ) {
			return str_starts_with( $value, '0000' ) ? null : get_date_from_gmt( $value, 'Y-m-d' );
		}
		$start = DateValue::start( $value, self::type( $this->field ) );
		if ( '' === $start ) {
			return null;
		}
		return 'datetime' === self::type( $this->field )
			? ( new DateTimeImmutable( $start, new DateTimeZone( 'UTC' ) ) )->setTimezone( wp_timezone() )->format( 'Y-m-d' )
			: $start;
	}

	private static function day_number( string $date ): int {
		return intdiv( (int) strtotime( "{$date} 00:00:00 UTC" ), DAY_IN_SECONDS );
	}

	/**
	 * The people of each row, guests included.
	 *
	 * @return array<int,string[]>
	 */
	private function person_keys(): array {
		$users = self::meta_values( $this->group['field'] );
		if ( count( $users ) > 0 ) {
			cache_users( array_map( 'intval', array_unique( array_merge( ...array_values( $users ) ) ) ) );
		}

		$keys = array();
		foreach ( $users as $id => $user_ids ) {
			foreach ( $user_ids as $user_id ) {
				$user = get_userdata( (int) $user_id );
				if ( false !== $user ) {
					$key                 = $this->add( "user {$user->ID}", (int) $user->ID, $user->display_name, $user->display_name );
					$keys[ $id ][ $key ] = $key;
				}
			}
		}
		foreach ( self::meta_values( PersonGuests::key( (int) $this->field['id'] ) ) as $id => $stored ) {
			foreach ( PersonGuests::parse( $stored[0] ) as $guest ) {
				$key                 = $this->add( 'guest ' . mb_strtolower( $guest['name'] ), $guest['name'], $guest['name'], $guest['name'] );
				$keys[ $id ][ $key ] = $key;
			}
		}
		return $keys;
	}

	/**
	 * The related documents of each row that this reader sees, as its chips
	 * show them.
	 *
	 * @return array<int,string[]>
	 */
	private function document_keys(): array {
		global $wpdb;

		if ( Relations::targets_hidden_collection( (int) $this->field['id'] ) ) {
			return array();
		}
		$hidden       = Relations::hidden_target_statuses( $this->public_view );
		$placeholders = implode( ', ', array_fill( 0, count( $hidden ), '%s' ) );
		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare,WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber
		$titles = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT p.ID AS id, p.post_title AS title FROM {$wpdb->posts} AS p WHERE p.ID IN (SELECT CAST( m.meta_value AS UNSIGNED ) FROM {$wpdb->postmeta} AS m WHERE m.meta_key = %s) AND p.post_status NOT IN ({$placeholders})",
				$this->group['field'],
				...$hidden
			),
			OBJECT_K
		);
		// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery,WordPress.DB.DirectDatabaseQuery.NoCaching,WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare,WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber

		$keys = array();
		foreach ( self::meta_values( $this->group['field'] ) as $id => $target_ids ) {
			foreach ( $target_ids as $target_id ) {
				if ( ! isset( $titles[ $target_id ] ) ) {
					continue;
				}
				// Untitled documents read as their chips do.
				$title               = '' === $titles[ $target_id ]->title ? "#{$target_id}" : $titles[ $target_id ]->title;
				$key                 = $this->add( "document {$target_id}", (int) $target_id, $title, $title );
				$keys[ $id ][ $key ] = $key;
			}
		}
		return $keys;
	}
}
