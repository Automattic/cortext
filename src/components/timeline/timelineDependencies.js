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
