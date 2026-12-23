// Where rows sit on the hours of a day, for the calendar's week and day
// scales when it shows a Date and time property. Times are minutes from
// midnight on the site's clock.

export const HOUR_HEIGHT = 48;
export const SNAP_MINUTES = 15;
const DAY_MINUTES = 24 * 60;
// A row with a start time and no end takes an hour.
const DEFAULT_MINUTES = 60;

const pad2 = ( number ) => String( number ).padStart( 2, '0' );

export function minutesOf( time ) {
	const [ hours, minutes ] = String( time ).split( ':' ).map( Number );
	return hours * 60 + minutes;
}

export function timeOf( minutes ) {
	const clamped = Math.min( DAY_MINUTES - 1, Math.max( 0, minutes ) );
	return `${ pad2( Math.floor( clamped / 60 ) ) }:${ pad2( clamped % 60 ) }`;
}

export function snap( minutes ) {
	return Math.round( minutes / SNAP_MINUTES ) * SNAP_MINUTES;
}

// Whether a row of a Date and time property goes on the hours: one with a
// time, within one day. The rest, days and ranges over several days, go in
// the all-day row.
export function isTimed( entry ) {
	return Boolean( entry.time ) && entry.start === entry.end;
}

// The timed rows of `day`, each `{ entry, start, end }` in minutes.
export function dayEvents( entries, day ) {
	return entries
		.filter( ( entry ) => entry.start === day )
		.map( ( entry ) => {
			const start = minutesOf( entry.time );
			const end = entry.endTime
				? Math.max( minutesOf( entry.endTime ), start + SNAP_MINUTES )
				: start + DEFAULT_MINUTES;
			return { entry, start, end: Math.min( end, DAY_MINUTES ) };
		} )
		.sort( ( a, b ) => a.start - b.start || b.end - a.end );
}

// Rows that overlap share the day's width: each gets a `column` out of the
// `columns` its group of overlapping rows needs.
export function layoutDayEvents( events ) {
	const placed = [];
	let group = [];
	let groupEnd = -1;
	const closeGroup = () => {
		const columns =
			Math.max( 0, ...group.map( ( item ) => item.column ) ) + 1;
		group.forEach( ( item ) => ( item.columns = columns ) );
		group = [];
	};
	for ( const event of events ) {
		if ( group.length && event.start >= groupEnd ) {
			closeGroup();
			groupEnd = -1;
		}
		const taken = new Set(
			group
				.filter( ( item ) => item.end > event.start )
				.map( ( item ) => item.column )
		);
		let column = 0;
		while ( taken.has( column ) ) {
			column += 1;
		}
		const item = { ...event, column, columns: 1 };
		group.push( item );
		placed.push( item );
		groupEnd = Math.max( groupEnd, event.end );
	}
	if ( group.length ) {
		closeGroup();
	}
	return placed;
}
