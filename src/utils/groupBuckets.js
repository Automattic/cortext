/**
 * Grouping a data view. The rows endpoint works out the groups that gather
 * several values (dates by month, text by first letter, a Status by its
 * groups) or put a row in several (options, people, related documents), and
 * each row says which one it's in. DataViews groups rows by what the grouped
 * field's `getValue` returns, one group per value, so a grouped view gives
 * DataViews a field of its own whose value is the group's name. See
 * tech-debt.md#td-dataviews-group-by-buckets.
 *
 * A saved view keeps `groupBy: { field, direction }`, with `granularity` for
 * how dates, text and a Status gather and `range: { start, end, size }` for
 * numbers; only the view handed to DataViews points at the group field.
 */
import { __, sprintf } from '@wordpress/i18n';

import { isStatusField } from '../components/board/boardColumns';
import { STATUS_GROUPS } from '../hooks/statusGroups';
import { dateRangeStart } from './dateRange';
import { siteLocale } from './siteDate';

export const GROUP_BUCKET_PREFIX = 'group-bucket:';
export const DATE_GRANULARITIES = [
	'relative',
	'day',
	'week',
	'month',
	'year',
];

const TEXT_TYPES = [ 'title', 'text', 'email', 'url' ];
// Properties that hold several values, with a group for each.
const SEVERAL = {
	multiselect: 'option',
	person: 'person',
	relation: 'document',
};

function fieldTypeOf( field ) {
	if ( [ 'formula', 'rollup' ].includes( field?.cortextFieldType ) ) {
		return field.type;
	}
	return field?.id === 'title'
		? 'title'
		: field?.cortextFieldType ?? field?.type;
}

/**
 * The ways a property's values can gather in groups, besides a group for
 * each value.
 *
 * @param {Object} field Field as DataViews takes it.
 * @return {string[]} `granularity` values, or `range` for numbers.
 */
export function groupingWays( field ) {
	if ( field?.type === 'date' || field?.type === 'datetime' ) {
		return DATE_GRANULARITIES;
	}
	const type = fieldTypeOf( field );
	if ( type === 'number' ) {
		return [ 'range' ];
	}
	if ( isStatusField( field ) ) {
		return [ 'group' ];
	}
	return TEXT_TYPES.includes( type ) ? [ 'letter' ] : [];
}

/**
 * Whether a property holds several values, so a document can show in several
 * groups.
 *
 * @param {Object} field Field as DataViews takes it.
 * @return {boolean} Whether it does.
 */
export function holdsSeveral( field ) {
	return field?.id?.startsWith( 'field-' ) && fieldTypeOf( field ) in SEVERAL;
}

/**
 * Whether the rows endpoint can group rows by a property.
 *
 * @param {Object} field Field as DataViews takes it.
 * @return {boolean} Whether it can.
 */
export function isGroupableField( field ) {
	if (
		! field ||
		field.id.startsWith( GROUP_BUCKET_PREFIX ) ||
		fieldTypeOf( field ) === 'files'
	) {
		return false;
	}
	if ( field.cortextFieldType === 'rollup' ) {
		return [ 'number', 'date', 'datetime' ].includes( field.type );
	}
	return field.sortable === true || holdsSeveral( field );
}

// How the endpoint gathers the rows of this grouping, as the `by` of each
// row's group. Null when each value is a group, which the row itself tells.
function wayOf( field, groupBy ) {
	if ( holdsSeveral( field ) ) {
		return SEVERAL[ fieldTypeOf( field ) ];
	}
	const ways = groupingWays( field );
	if ( ways.includes( groupBy?.granularity ) ) {
		return groupBy.granularity;
	}
	if ( ways.includes( 'range' ) && groupBy?.range ) {
		return 'range';
	}
	return field?.cortextFieldType === 'rollup' ? 'value' : null;
}

/**
 * Id of the field DataViews groups a `groupBy` by, or null.
 *
 * @param {Object} groupBy Saved `groupBy`.
 * @return {?string} Field id.
 */
export function groupBucketFieldId( groupBy ) {
	return groupBy?.field ? `${ GROUP_BUCKET_PREFIX }${ groupBy.field }` : null;
}

/**
 * The view DataViews gets: `groupBy` points at its group field.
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
 * still points at the group field keeps how it gathers, with the direction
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

function formatDay( day, options ) {
	return new Intl.DateTimeFormat( siteLocale(), {
		...options,
		timeZone: 'UTC',
	} ).format( day );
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

// Each kind of group's name, from the `value` the endpoint gives it.
const RELATIVE_LABELS = {
	past_30_days: __( 'Past 30 days', 'cortext' ),
	past_7_days: __( 'Past 7 days', 'cortext' ),
	yesterday: __( 'Yesterday', 'cortext' ),
	today: __( 'Today', 'cortext' ),
	tomorrow: __( 'Tomorrow', 'cortext' ),
	next_7_days: __( 'Next 7 days', 'cortext' ),
	next_30_days: __( 'Next 30 days', 'cortext' ),
};

function dateLabel( value, by ) {
	const date = new Date( `${ value }T00:00:00Z` );
	if ( by === 'year' ) {
		return value.slice( 0, 4 );
	}
	if ( by === 'month' || by === 'relative' ) {
		return formatDay( date, { month: 'long', year: 'numeric' } );
	}
	const day = formatDay( date, {
		month: 'short',
		day: 'numeric',
		year: 'numeric',
	} );
	return by === 'week'
		? sprintf(
				/* translators: %s: the date a week starts on, like "Dec 14, 2026" */
				__( 'Week of %s', 'cortext' ),
				day
		  )
		: day;
}

// An open end of a range is null.
function rangeLabel( [ from, to ], formatNumber ) {
	if ( from === null ) {
		return sprintf(
			/* translators: %s: where the first range starts */
			__( 'Under %s', 'cortext' ),
			formatNumber( to )
		);
	}
	if ( to === null ) {
		return sprintf(
			/* translators: %s: where the last range ends */
			__( '%s and up', 'cortext' ),
			formatNumber( from )
		);
	}
	return sprintf(
		/* translators: 1: where a range of numbers starts, 2: where it ends */
		__( '%1$s to %2$s', 'cortext' ),
		formatNumber( from ),
		formatNumber( to )
	);
}

// The name of a group that's one value of the property.
function valueLabel( base, value ) {
	if ( base.type === 'boolean' ) {
		return value
			? __( 'Checked', 'cortext' )
			: __( 'Unchecked', 'cortext' );
	}
	const option = base.elements?.find(
		( element ) => element.value === value
	);
	if ( option ) {
		return option.label;
	}
	if ( base.type === 'number' ) {
		return numberFormatter( base )( Number( value ) );
	}
	const text = String( value );
	if ( base.type === 'date' && /^\d{4}-\d{2}-\d{2}/.test( text ) ) {
		return dateLabel( dateRangeStart( text ).slice( 0, 10 ), 'day' );
	}
	return text;
}

function groupLabel( base, group ) {
	const { by, value, label } = group;
	if ( label !== undefined ) {
		return label;
	}
	switch ( by ) {
		case 'range':
			return rangeLabel( value, numberFormatter( base ) );
		case 'group':
			return STATUS_GROUPS.find( ( { id } ) => id === value )?.label;
		case 'option':
		case 'value':
			return valueLabel( base, value );
	}
	return RELATIVE_LABELS[ value ] ?? dateLabel( value, by );
}

/**
 * The field DataViews groups a view by, built on the property it's grouped
 * by, or null when there's no such property. It stays sortable, so rows
 * sorted on the client keep its groups in order; DataViews would also list
 * it as a sort, so the copy DataViews gets can't sort.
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
	const by = wayOf( base, groupBy );
	const empty = __( 'Empty', 'cortext' );
	// What each group's name stands for, to sort them.
	const values = new Map();
	return {
		id,
		label: base.label,
		type: 'text',
		enableHiding: false,
		filterBy: false,
		getValue: ( { item } ) => {
			if ( by === null ) {
				const value = base.getValue( { item } ) ?? '';
				const name = value === '' ? empty : valueLabel( base, value );
				values.set( name, value );
				return name;
			}
			const { group } = item;
			if ( group?.field !== base.id || group.by !== by ) {
				// The rows of the view before this one, until its own load.
				return '…';
			}
			const name =
				group.value === null ? empty : groupLabel( base, group );
			values.set( name, group.order );
			return name;
		},
		sort: ( a, b, direction ) => {
			const [ first, second ] = [ values.get( a ), values.get( b ) ];
			if ( by !== null ) {
				// Already in the view's direction, with the empty group last.
				return first - second;
			}
			// Rows without a value go last either way.
			if ( first === '' || second === '' ) {
				return Number( first === '' ) - Number( second === '' );
			}
			return typeof base.sort === 'function'
				? base.sort( first, second, direction )
				: String( first ).localeCompare( String( second ) ) *
						( direction === 'desc' ? -1 : 1 );
		},
	};
}

/**
 * Fields with the group field of a view's `groupBy` added, when it has one.
 *
 * @param {Object[]} fields  Fields as DataViews takes them.
 * @param {Object}   groupBy Saved `groupBy`.
 * @return {Object[]} Fields.
 */
export function withGroupBucketField( fields, groupBy ) {
	const bucket = groupBucketField(
		fields.find( ( field ) => field.id === groupBy?.field ),
		groupBy
	);
	return bucket ? [ ...fields, bucket ] : fields;
}

/**
 * A row's id in a grouped view: a row that shows in several groups needs one
 * for each place.
 *
 * @param {Object} item Row.
 * @return {string} Id.
 */
export function placeId( item ) {
	const repeat = item.group?.repeat;
	return repeat ? `${ item.id }:${ repeat }` : String( item.id );
}

/**
 * The document ids selected, after a change to the places of a grouped view.
 * Clearing one place of a document clears the document.
 *
 * @param {string[]} next     Places selected now.
 * @param {string[]} previous Places selected before.
 * @return {string[]} Document ids.
 */
export function selectedDocuments( next, previous ) {
	const documentId = ( place ) => place.split( ':' )[ 0 ];
	const cleared = previous.filter( ( place ) => ! next.includes( place ) );
	const isOneCleared =
		cleared.length === 1 && next.length === previous.length - 1;
	return [ ...new Set( next.map( documentId ) ) ].filter(
		( id ) => ! isOneCleared || id !== documentId( cleared[ 0 ] )
	);
}
