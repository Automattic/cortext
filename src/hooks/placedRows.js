/**
 * The parts of a board or a calendar that are loaded, as the rows endpoint
 * sends them (see `RowsColumns.php` and `RowsDays.php`). The app and the
 * published pages both keep them this way.
 *
 * Rows come once each, however many columns they show in, and each has its
 * `position` in the whole view. What isn't here yet is kept as a count, so a
 * card that moves changes the totals by itself:
 *
 * - `columns`, by key: `total`, how many rows it had when it was read; `rest`, how many rows of the column aren't loaded;
 *   `until`, the position its loaded part reaches; and `loaded`, how many
 *   rows that part has.
 * - `days`: `from` and `to`, the days they are; `undatedRest`, `more` (rows left out of a full day, by day), and
 *   `elsewhere`, where the rows are when the days on screen have none.
 */

// Cards each column starts with, and how many more each time.
export const COLUMN_SIZE = 25;
export const MORE_OF_COLUMN_SIZE = 50;
// A column that is whole asks for a few more than it has, so a new card
// doesn't leave it partly loaded.
const SPARE_CARDS = 10;
// Matches RowsDays::PER_DAY.
const DAY_SIZE = 50;

export const UNDATED = 'none';

function columnPart( { key, total, ids, tail }, positions, from = 0 ) {
	const loaded = from + ids.length;
	const rest = Math.max( 0, total - loaded - tail.length );
	return [
		key,
		{
			total,
			loaded,
			rest,
			until: rest > 0 ? positions.get( ids[ ids.length - 1 ] ) : Infinity,
		},
	];
}

function positionsOf( rows ) {
	return new Map( rows.map( ( row ) => [ row.id, row.position ] ) );
}

/**
 * What a whole read of the view says beyond its rows.
 *
 * @param {Object} body    Rows endpoint answer.
 * @param {Object} [asked] The `days` argument it answers.
 * @return {{columns: ?Object, days: ?Object}} The loaded parts.
 */
export function placedFromBody( body, asked = {} ) {
	const { from, to, undated = 0 } = asked;
	const positions = positionsOf( body.rows ?? [] );
	const undatedLoaded = Math.min( undated, body.days?.undated ?? 0 );
	return {
		columns: body.columns
			? Object.fromEntries(
					body.columns.map( ( column ) =>
						columnPart( column, positions )
					)
			  )
			: null,
		days: body.days
			? {
					from,
					to,
					undatedLoaded,
					undatedRest: body.days.undated - undatedLoaded,
					more: body.days.more ?? {},
					listed: {},
					elsewhere: body.days.elsewhere ?? null,
			  }
			: null,
	};
}

/**
 * The request for the next part: of a column, of a day's list, or of the rows
 * without a date.
 *
 * @param {Object}   placed           The loaded parts.
 * @param {string}   key              Column key, day, or `UNDATED`.
 * @param {number[]} [kept]           Rows to bring wherever they are.
 * @param {Object}   [placedBy]
 * @param {Object}   placedBy.columns What the board splits its rows by.
 * @param {Object}   placedBy.days    What the calendar shows.
 * @return {?Object} The `columns` or `days` argument, or null when nothing is left.
 */
export function nextPartArgs(
	placed,
	key,
	kept = [],
	{ columns = {}, days = {} } = {}
) {
	if ( placed.columns ) {
		const column = placed.columns[ key ];
		return column?.rest > 0
			? {
					columns: {
						...columns,
						only: key,
						from: column.loaded,
						size: MORE_OF_COLUMN_SIZE,
						...( kept.length > 0 ? { keep: kept } : {} ),
					},
			  }
			: null;
	}
	const { field } = days;
	const { undatedLoaded, undatedRest, more, listed } = placed.days ?? {};
	const left = key === UNDATED ? undatedRest : more?.[ key ];
	return left > 0
		? {
				days: {
					...( field ? { field } : {} ),
					list: key,
					offset:
						key === UNDATED
							? undatedLoaded
							: listed[ key ] ?? DAY_SIZE,
				},
		  }
		: null;
}

/**
 * Adds a part to what's loaded.
 *
 * @param {Object} state Has `data`, `columns` and `days`.
 * @param {Object} body  Answer to nextPartArgs().
 * @param {Object} part  What it answers: the value of nextPartArgs().
 * @param {string} key   Column key, day, or `UNDATED`.
 * @return {{data: Object[], columns: ?Object, days: ?Object}} The new state.
 */
export function withPart( state, body, part, key ) {
	const { data, columns, days } = state;
	const loadedIds = new Set( data.map( ( row ) => row.id ) );
	const added = ( body.rows ?? [] ).filter(
		( row ) => ! loadedIds.has( row.id )
	);
	const next = {
		data: [ ...data, ...added ].sort(
			( first, second ) => first.position - second.position
		),
		columns,
		days,
	};
	if ( columns ) {
		const column = body.columns?.find( ( entry ) => entry.key === key );
		next.columns = {
			...columns,
			...Object.fromEntries( [
				columnPart(
					column ?? { key, total: 0, ids: [], tail: [] },
					positionsOf( body.rows ?? [] ),
					column ? part.columns.from : 0
				),
			] ),
		};
	} else if ( key === UNDATED ) {
		const undatedLoaded = Math.min(
			body.days.undated,
			part.days.offset + DAY_SIZE
		);
		next.days = {
			...days,
			undatedLoaded,
			undatedRest: body.days.undated - undatedLoaded,
		};
	} else {
		// Some of a day's rows may already be here for another day. When the
		// list ends, nothing is left whatever the count said.
		const isWhole = ( body.rows?.length ?? 0 ) < DAY_SIZE;
		next.days = {
			...days,
			listed: { ...days.listed, [ key ]: part.days.offset + DAY_SIZE },
			more: {
				...days.more,
				[ key ]: isWhole
					? 0
					: Math.max( 0, days.more[ key ] - added.length ),
			},
		};
	}
	return next;
}

/**
 * Whether a part counts other documents than the rest of the view did when it
 * was read.
 *
 * @param {Object} state Has `paginationInfo` and `columns`.
 * @param {Object} body  Answer to nextPartArgs().
 * @param {string} key   Column key, day, or `UNDATED`.
 * @return {boolean} Whether the view has to be read again.
 */
export function hasOtherTotals( state, body, key ) {
	const { paginationInfo, columns } = state;
	const column = body.columns?.find( ( entry ) => entry.key === key );
	return (
		body.total !== paginationInfo.totalItems ||
		( Boolean( columns?.[ key ] ) &&
			( column?.total ?? 0 ) !== columns[ key ].total )
	);
}

/**
 * What to add to a request that reads the view again, so everything that was
 * loaded still is.
 *
 * @param {Object}   placed The loaded parts.
 * @param {number[]} kept   Rows to bring wherever they are.
 * @return {{columns: Object, days: Object}} Additions to each argument.
 */
export function sameParts( placed, kept = [] ) {
	const sizes = Object.entries( placed.columns ?? {} )
		.map( ( [ key, { loaded, rest } ] ) => ( {
			key,
			size: Math.min( 2000, rest > 0 ? loaded : loaded + SPARE_CARDS ),
		} ) )
		.filter( ( { size } ) => size > COLUMN_SIZE );
	const undated = placed.days?.undatedLoaded ?? 0;
	return {
		columns: {
			...( sizes.length > 0 ? { sizes } : {} ),
			...( kept.length > 0 ? { keep: kept } : {} ),
		},
		days: undated > 0 ? { undated: Math.min( 2000, undated ) } : {},
	};
}
