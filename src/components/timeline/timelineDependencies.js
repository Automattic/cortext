import { addDays, daysBetween } from '../../utils/siteDay';

// Which documents wait on which, for the arrows between bars. A collection
// names the relation property that lists what each document waits on,
// "Blocked by"; a document should start after the ones it waits on end.

// The collection's dependencies property among the view's fields, or null
// when it has none or it no longer relates the collection to itself.
// `setting` is the collection's `cortext_dependencies` meta.
export function resolveDependencyField( fields, setting, collectionId ) {
	const id = setting?.field ? `field-${ setting.field }` : null;
	return (
		fields.find(
			( field ) =>
				field.id === id &&
				field.cortextType === 'relation' &&
				Number( field.relatedCollectionId ) === Number( collectionId )
		) ?? null
	);
}

// The documents a row waits on, each `{ id, title }` as the relation
// holds them.
export function blockersOf( row, field ) {
	const value = field?.getValue?.( { item: row } );
	return Array.isArray( value )
		? value.filter( ( ref ) => ref?.id && ref.id !== row.id )
		: [];
}

// Whether a document starts before the one it waits on ends. On the same
// day, the times decide when both are known: the blocked one's start, and
// the end of a blocker that ends on the day it starts (or is a moment).
// Otherwise sharing the day counts as too soon.
export function startsTooSoon( blocker, blocked ) {
	if ( blocked.start !== blocker.end ) {
		return blocked.start < blocker.end;
	}
	const blockerEnd =
		blocker.endTime ?? ( blocker.hasEnd === false ? blocker.time : null );
	return ! blockerEnd || ! blocked.time || blocked.time < blockerEnd;
}

// The arrows to draw, `{ from, to, late }`: from each document on the
// timeline to each one on it that waits on it. `entries` maps row IDs to
// their days; rows without dates, or filtered out, have no arrows.
export function dependencyLinks( rows, entries, field ) {
	if ( ! field ) {
		return [];
	}
	const links = [];
	for ( const row of rows ) {
		const blocked = entries.get( row.id );
		if ( ! blocked ) {
			continue;
		}
		for ( const ref of blockersOf( row, field ) ) {
			const blocker = entries.get( ref.id );
			if ( blocker ) {
				links.push( {
					from: ref.id,
					to: row.id,
					late: startsTooSoon( blocker, blocked ),
				} );
			}
		}
	}
	return links;
}

// How the documents that wait on one move with it, from the collection's
// setting: `overlap` pushes them only as far as they need to start after it
// ends, when its end moves later; `keep_gap` moves them by as much as its
// end moved, either way; `none` leaves them.
export const SHIFT_MODES = [ 'overlap', 'keep_gap', 'none' ];

export function shiftMode( setting ) {
	return SHIFT_MODES.includes( setting?.shift ) ? setting.shift : 'overlap';
}

// The documents that move because `movedId` moved to `moved`, each `{ id,
// days }`: how many days it moves. A document moves once, after everything
// it waits on in the cascade has, as far as the furthest of them asks, and
// the ones waiting on it follow. `canMove( row )` says which can; the others
// stay, and so do the ones waiting on them. A loop, which a relation
// adopted as dependencies can hold, doesn't carry the move around it: each
// document moves once at most.
export function blockedMoves( {
	rows,
	entries,
	field,
	movedId,
	moved,
	mode,
	canMove,
} ) {
	const before = entries.get( movedId );
	// Pushing only follows an end that moved later: one moved earlier
	// leaves what waits on it, even what already started too soon.
	if (
		! field ||
		mode === 'none' ||
		! before ||
		( mode === 'overlap' && moved.end <= before.end )
	) {
		return [];
	}
	const waiting = new Map();
	for ( const row of rows ) {
		for ( const ref of blockersOf( row, field ) ) {
			if ( ! waiting.has( ref.id ) ) {
				waiting.set( ref.id, [] );
			}
			waiting.get( ref.id ).push( row );
		}
	}
	const waitersOf = ( id ) =>
		( waiting.get( id ) ?? [] ).filter(
			( row ) =>
				row.id !== movedId && entries.has( row.id ) && canMove( row )
		);

	// The documents the move can reach, and how many of the ones each waits
	// on are in the cascade too.
	const pending = new Map();
	const reach = [ movedId ];
	while ( reach.length ) {
		for ( const row of waitersOf( reach.shift() ) ) {
			if ( ! pending.has( row.id ) ) {
				pending.set( row.id, 0 );
				reach.push( row.id );
			}
			pending.set( row.id, pending.get( row.id ) + 1 );
		}
	}

	const gap = daysBetween( before.end, moved.end );
	const placed = new Map( [ [ movedId, moved ] ] );
	const queue = [ movedId ];
	// Documents whose place is settled, and whose waiters it was passed on
	// to.
	const settled = new Set();
	while ( queue.length ) {
		const blockerId = queue.shift();
		settled.add( blockerId );
		const blocker = placed.get( blockerId ) ?? entries.get( blockerId );
		for ( const row of waitersOf( blockerId ) ) {
			if ( settled.has( row.id ) ) {
				continue;
			}
			const current = placed.get( row.id ) ?? entries.get( row.id );
			let days = 0;
			if ( mode === 'keep_gap' ) {
				days = placed.has( row.id ) ? 0 : gap;
			} else if ( startsTooSoon( blocker, current ) ) {
				days = daysBetween( current.start, addDays( blocker.end, 1 ) );
			}
			if ( days ) {
				placed.set( row.id, {
					...current,
					start: addDays( current.start, days ),
					end: addDays( current.end, days ),
				} );
			}
			pending.set( row.id, pending.get( row.id ) - 1 );
			if ( pending.get( row.id ) === 0 ) {
				queue.push( row.id );
			}
		}
		// Only a loop leaves documents waiting on each other with nothing
		// left to place: go on from one of them, so the ones after the loop
		// still follow.
		if ( ! queue.length ) {
			const stuck = [ ...pending ].find( ( [ , count ] ) => count > 0 );
			if ( stuck ) {
				pending.set( stuck[ 0 ], 0 );
				queue.push( stuck[ 0 ] );
			}
		}
	}
	placed.delete( movedId );
	return [ ...placed ].map( ( [ id, entry ] ) => ( {
		id,
		days: daysBetween( entries.get( id ).start, entry.start ),
	} ) );
}
