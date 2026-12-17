/**
 * Grouping a data view by buckets of values: dates by day, week, month or year,
 * numbers by range. DataViews groups rows by what the grouped field's
 * `getValue` returns, one group per value, so a bucketed grouping gives
 * DataViews a field of its own whose value is the bucket's label. See
 * tech-debt.md#td-dataviews-group-by-buckets.
 *
 * A saved view keeps `groupBy: { field, direction, granularity }` for dates
 * and `groupBy: { field, direction, range: { start, end, size } }` for
 * numbers; only the view handed to DataViews points at the bucket field.
 */
import { __, sprintf } from '@wordpress/i18n';
import { getDate, getSettings } from '@wordpress/date';

import { dateRangeStart } from './dateRange';
import { formatInSiteTimeZone, siteLocale } from './siteDate';

export const GROUP_BUCKET_PREFIX = 'group-bucket:';
export const DATE_GRANULARITIES = [ 'day', 'week', 'month', 'year' ];

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const DATE_TYPES = [ 'date', 'datetime' ];

function isRange( range ) {
	return (
		Boolean( range ) &&
		Number.isFinite( range.start ) &&
		Number.isFinite( range.end ) &&
		Number.isFinite( range.size ) &&
		range.size > 0 &&
		range.end > range.start
	);
}

/**
 * Whether a saved `groupBy` gathers values in buckets.
 *
 * @param {Object} groupBy Saved `groupBy`.
 * @return {boolean} Whether it does.
 */
export function isBucketGroupBy( groupBy ) {
	return (
		Boolean( groupBy?.field ) &&
		( DATE_GRANULARITIES.includes( groupBy.granularity ) ||
			isRange( groupBy.range ) )
	);
}

/**
 * Id of the field DataViews groups a bucketed `groupBy` by, or null.
 *
 * @param {Object} groupBy Saved `groupBy`.
 * @return {?string} Field id.
 */
export function groupBucketFieldId( groupBy ) {
	return isBucketGroupBy( groupBy )
		? `${ GROUP_BUCKET_PREFIX }${ groupBy.field }`
		: null;
}

/**
 * The view DataViews gets: a bucketed `groupBy` points at its bucket field.
 *
 * @param {Object} view View as DataViews takes it otherwise.
 * @return {Object} View.
 */
export function viewWithGroupBucket( view ) {
	const id = groupBucketFieldId( view?.groupBy );
	if ( ! id ) {
		return view;
	}
	return {
		...view,
		groupBy: { field: id, direction: view.groupBy.direction ?? 'asc' },
	};
}

/**
 * The saved `groupBy` after DataViews hands back a view: a change that
 * still points at the bucket field keeps the bucket, with the direction
 * DataViews gave it.
 *
 * @param {Object} previous Saved `groupBy`.
 * @param {Object} next     `groupBy` from DataViews.
 * @return {Object} `groupBy` to save.
 */
export function restoreGroupBucket( previous, next ) {
	const id = groupBucketFieldId( previous );
	if ( ! id || next?.field !== id ) {
		return next;
	}
	const direction = next.direction ?? previous.direction;
	return direction === previous.direction
		? previous
		: { ...previous, direction };
}

// The calendar day a date or date and time falls on, on the site's clock,
// as UTC midnight.
function calendarDay( value, type ) {
	const start = dateRangeStart( value );
	if ( typeof start !== 'string' || start === '' ) {
		return null;
	}
	const moment = type === 'datetime' ? getDate( start ) : null;
	if ( moment && Number.isNaN( moment.getTime() ) ) {
		return null;
	}
	const day = moment
		? formatInSiteTimeZone(
				moment,
				{ year: 'numeric', month: '2-digit', day: '2-digit' },
				'en-CA'
		  )
		: start.slice( 0, 10 );
	const time = Date.parse( `${ day }T00:00:00Z` );
	return Number.isNaN( time ) ? null : new Date( time );
}

function formatDay( day, options ) {
	return new Intl.DateTimeFormat( siteLocale(), {
		...options,
		timeZone: 'UTC',
	} ).format( day );
}

// A date's bucket: its order, the time its bucket starts, and its label.
function dateBucket( value, type, granularity ) {
	const day = calendarDay( value, type );
	if ( ! day ) {
		return null;
	}
	if ( granularity === 'day' ) {
		return {
			order: day.getTime(),
			label: formatDay( day, {
				month: 'short',
				day: 'numeric',
				year: 'numeric',
			} ),
		};
	}
	const year = day.getUTCFullYear();
	if ( granularity === 'year' ) {
		return { order: Date.UTC( year, 0, 1 ), label: String( year ) };
	}
	if ( granularity === 'month' ) {
		const start = new Date( Date.UTC( year, day.getUTCMonth(), 1 ) );
		return {
			order: start.getTime(),
			label: formatDay( start, { month: 'long', year: 'numeric' } ),
		};
	}
	const startOfWeek = Number( getSettings()?.l10n?.startOfWeek ) || 0;
	const back = ( day.getUTCDay() - startOfWeek + 7 ) % 7;
	const start = new Date( day.getTime() - back * DAY_IN_MS );
	return {
		order: start.getTime(),
		label: sprintf(
			/* translators: %s: the date a week starts on, like "Dec 14, 2026" */
			__( 'Week of %s', 'cortext' ),
			formatDay( start, {
				month: 'short',
				day: 'numeric',
				year: 'numeric',
			} )
		),
	};
}

// A range's ends as the property's own cells show numbers, so a Year reads
// 2010 and not 2,010; plain, without grouping, when the field doesn't say.
function numberFormatter( base ) {
	if ( typeof base.getValueFormatted === 'function' ) {
		return ( number ) =>
			base.getValueFormatted( {
				item: null,
				field: { getValue: () => number },
			} );
	}
	const format = new Intl.NumberFormat( siteLocale(), {
		useGrouping: false,
	} );
	return ( number ) => format.format( number );
}

// A number's bucket within `range`, with one for what's below its start and
// one for what's at or past its end.
function numberBucket( value, range, formatNumber ) {
	if ( value === null || value === undefined || value === '' ) {
		return null;
	}
	const number = Number( value );
	if ( ! Number.isFinite( number ) ) {
		return null;
	}
	if ( number < range.start ) {
		return {
			order: -Infinity,
			label: sprintf(
				/* translators: %s: where the first range starts */
				__( 'Under %s', 'cortext' ),
				formatNumber( range.start )
			),
		};
	}
	if ( number >= range.end ) {
		return {
			order: Infinity,
			label: sprintf(
				/* translators: %s: where the last range ends */
				__( '%s and up', 'cortext' ),
				formatNumber( range.end )
			),
		};
	}
	const index = Math.floor( ( number - range.start ) / range.size );
	const from = range.start + index * range.size;
	const to = Math.min( from + range.size, range.end );
	return {
		order: from,
		label: sprintf(
			/* translators: 1: where a range of numbers starts, 2: where it ends */
			__( '%1$s to %2$s', 'cortext' ),
			formatNumber( from ),
			formatNumber( to )
		),
	};
}

/**
 * The field DataViews groups a bucketed `groupBy` by, built on the field it
 * buckets, or null when there's no such field. A field that no longer fits
 * the bucket, like one whose type changed, groups by each value. It stays
 * sortable, so rows sorted on the client keep its groups in order; DataViews
 * would also list it as a sort, so the copy DataViews gets can't sort.
 *
 * @param {Object} base    The grouped field, as DataViews takes it.
 * @param {Object} groupBy Saved `groupBy`.
 * @return {?Object} Field.
 */
export function groupBucketField( base, groupBy ) {
	const id = groupBucketFieldId( groupBy );
	if ( ! id || ! base ) {
		return null;
	}
	const isDate = DATE_TYPES.includes( base.type );
	const fits = isDate
		? DATE_GRANULARITIES.includes( groupBy.granularity )
		: base.type === 'number' && isRange( groupBy.range );
	if ( ! fits ) {
		// Only what grouping reads, so it isn't taken for a property.
		return {
			id,
			label: base.label,
			type: base.type,
			elements: base.elements,
			getValue: base.getValue,
			sort: base.sort,
			enableHiding: false,
			filterBy: false,
		};
	}
	// Sorting asks for each row's group again and again, so each value's
	// bucket is worked out once.
	const buckets = new Map();
	const formatNumber = isDate ? null : numberFormatter( base );
	const bucketOf = ( value ) => {
		if ( ! buckets.has( value ) ) {
			buckets.set(
				value,
				isDate
					? dateBucket( value, base.type, groupBy.granularity )
					: numberBucket( value, groupBy.range, formatNumber )
			);
		}
		return buckets.get( value );
	};
	// Groups get the bucket's label, and are sorted by where it starts.
	const orders = new Map();
	return {
		id,
		label: base.label,
		type: 'text',
		enableHiding: false,
		filterBy: false,
		getValue: ( { item } ) => {
			const bucket = bucketOf( base.getValue( { item } ) );
			if ( ! bucket ) {
				return '';
			}
			orders.set( bucket.label, bucket.order );
			return bucket.label;
		},
		sort: ( a, b, direction ) => {
			// Rows without a value go last either way.
			if ( a === b ) {
				return 0;
			}
			if ( a === '' ) {
				return 1;
			}
			if ( b === '' ) {
				return -1;
			}
			const difference = orders.get( a ) - orders.get( b );
			const order = Number.isNaN( difference )
				? 0
				: Math.sign( difference );
			return direction === 'desc' ? -order : order;
		},
	};
}

/**
 * Fields with the bucket field of a view's `groupBy` added, when it has one.
 *
 * @param {Object[]} fields  Fields as DataViews takes them.
 * @param {Object}   groupBy Saved `groupBy`.
 * @return {Object[]} Fields.
 */
export function withGroupBucketField( fields, groupBy ) {
	if ( ! isBucketGroupBy( groupBy ) ) {
		return fields;
	}
	const bucket = groupBucketField(
		fields.find( ( field ) => field.id === groupBy.field ),
		groupBy
	);
	return bucket ? [ ...fields, bucket ] : fields;
}
