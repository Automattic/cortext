// Where things sit on the timeline. Days run along one axis at a width that
// depends on the scale; a row's bar covers its days, and the header marks
// months and, below them, days or weeks.
//
// Everything is measured from the first day on screen, in pixels, so bars,
// the header and the line for today line up, and so can anything drawn
// between bars later, like dependency arrows.
import {
	addDays,
	addMonths,
	daysBetween,
	firstOfMonth,
	startOfWeek,
	weekday,
} from '../../utils/siteDay';

export const TIMELINE_DAY_WIDTH = { week: 48, month: 16, quarter: 6 };

// How far around today the timeline reaches when no row goes further.
const REACH_DAYS = { week: 14, month: 60, quarter: 180 };

// The days on screen: around today and every row, out to whole weeks on
// the week scale and whole months on the others. `dayWidth` is in pixels.
export function timelineSpan( entries, today, scale, weekStartsOn = 0 ) {
	const reach = REACH_DAYS[ scale ];
	let start = addDays( today, -reach );
	let end = addDays( today, reach );
	for ( const entry of entries ) {
		start = entry.start < start ? entry.start : start;
		end = entry.end > end ? entry.end : end;
	}
	if ( scale === 'week' ) {
		start = startOfWeek( start, weekStartsOn );
		end = addDays( startOfWeek( end, weekStartsOn ), 6 );
	} else {
		start = firstOfMonth( start );
		end = addDays( addMonths( end, 1 ), -1 );
	}
	return {
		start,
		end,
		days: daysBetween( start, end ) + 1,
		dayWidth: TIMELINE_DAY_WIDTH[ scale ],
	};
}

// The distance from the first day on screen to the start of `day`.
export function dayOffset( span, day ) {
	return daysBetween( span.start, day ) * span.dayWidth;
}

// The day at `offset` pixels from the first day on screen.
export function dayAtOffset( span, offset ) {
	return addDays(
		span.start,
		Math.min(
			span.days - 1,
			Math.max( 0, Math.floor( offset / span.dayWidth ) )
		)
	);
}

// Where a row's bar starts and how wide it is.
export function barGeometry( span, entry ) {
	return {
		offset: dayOffset( span, entry.start ),
		width: ( daysBetween( entry.start, entry.end ) + 1 ) * span.dayWidth,
	};
}

// The header: the months on screen, and below them the days (week scale)
// or weeks (month and quarter scales), each with its offset and width.
export function timelineHeader( span, scale, weekStartsOn = 0 ) {
	const piece = ( from, to ) => {
		const first = from < span.start ? span.start : from;
		const last = to > span.end ? span.end : to;
		return {
			day: from,
			offset: dayOffset( span, first ),
			width: ( daysBetween( first, last ) + 1 ) * span.dayWidth,
		};
	};
	const months = [];
	for (
		let month = firstOfMonth( span.start );
		month <= span.end;
		month = addMonths( month, 1 )
	) {
		months.push( piece( month, addDays( addMonths( month, 1 ), -1 ) ) );
	}
	const units = [];
	const step = scale === 'week' ? 1 : 7;
	for (
		let unit =
			scale === 'week'
				? span.start
				: startOfWeek( span.start, weekStartsOn );
		unit <= span.end;
		unit = addDays( unit, step )
	) {
		units.push( piece( unit, addDays( unit, step - 1 ) ) );
	}
	return { months, units };
}

// The weekends on screen, each Saturday and Sunday as one span with its
// offset and width, to shade behind the bars.
export function timelineWeekends( span ) {
	const weekends = [];
	for ( let day = span.start; day <= span.end; day = addDays( day, 1 ) ) {
		const isWeekend = [ 0, 6 ].includes( weekday( day ) );
		const last = weekends[ weekends.length - 1 ];
		if ( ! isWeekend ) {
			continue;
		}
		if ( last && last.end === addDays( day, -1 ) ) {
			last.end = day;
			last.width += span.dayWidth;
		} else {
			weekends.push( {
				day,
				end: day,
				offset: dayOffset( span, day ),
				width: span.dayWidth,
			} );
		}
	}
	return weekends;
}

// Rows in the groups of the view's group by, each `{ key, value, label,
// rows }`, in the order of the property's options, or the order the rows
// come in, which DataViews has already sorted by the property. A row whose
// value is empty goes in a group with no value, last. Without a property,
// every row is in one group with no label.
export function timelineGroups( rows, field, direction = 'asc' ) {
	if ( ! field ) {
		return [ { key: '', label: null, rows } ];
	}
	const labelOf = ( value ) =>
		field.elements?.find( ( element ) => element.value === value )?.label ??
		String( value );
	// A value among the options ranks by its option; any other value ranks
	// after them, in the order it comes in.
	const options = field.elements ?? [];
	const optionRank = ( value ) => {
		const index = options.findIndex(
			( element ) => element.value === value
		);
		return index < 0 ? options.length : index;
	};
	const groups = new Map();
	for ( const row of rows ) {
		const value = field.getValue?.( { item: row } );
		const values = ( Array.isArray( value ) ? value : [ value ] ).filter(
			( item ) => item !== null && item !== undefined && item !== ''
		);
		const key = values.map( String ).join( '\u0000' );
		if ( ! groups.has( key ) ) {
			groups.set( key, {
				key,
				// What a row created in the group takes.
				value: Array.isArray( value ) ? values : values[ 0 ] ?? null,
				label: values.length ? values.map( labelOf ).join( ', ' ) : '',
				rows: [],
				rank: values.length ? optionRank( values[ 0 ] ) : Infinity,
			} );
		}
		groups.get( key ).rows.push( row );
	}
	const sorted = [ ...groups.values() ].sort( ( first, second ) => {
		if ( first.rank === Infinity || second.rank === Infinity ) {
			return first.rank === second.rank ? 0 : first.rank - second.rank;
		}
		const order = first.rank - second.rank;
		return direction === 'desc' ? -order : order;
	} );
	return sorted.map( ( { rank, ...group } ) => group );
}
