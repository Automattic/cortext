/**
 * Pure helpers for the tree in "Move to…". Branches arrive a stretch at a
 * time, from any place in them, so a branch keeps its documents by their
 * index and knows how many it holds in all.
 */

/**
 * Adds stretches of branches to the loaded ones. A branch that holds a
 * different number of documents than before has changed since, and its old
 * indexes with it, so it starts over.
 *
 * @param {Map}   branches  Loaded branches by parent id: `{ total, items }`.
 * @param {Array} stretches `{ parent, total, offset, documents }` each. A
 *                          document the user can't see comes as null.
 * @return {Map} The branches with the stretches in them.
 */
export function addStretches( branches, stretches ) {
	const next = new Map( branches );
	stretches.forEach( ( { parent, total, offset, documents } ) => {
		const current = next.get( parent );
		const items = new Map(
			current?.total === total ? current.items : undefined
		);
		documents.forEach( ( record, i ) => items.set( offset + i, record ) );
		next.set( parent, { total, items } );
	} );
	return next;
}

/**
 * The rows on screen, top to bottom: each document, what's inside the open
 * ones, a row for each stretch that hasn't loaded, and one for each open
 * branch that's still loading.
 *
 * @param {Map}         branches    Loaded branches by parent id.
 * @param {Set<number>} expandedIds Open documents.
 * @param {number}      movingId    Document that moves. Nothing inside it is
 *                                  a place for it, so it never opens.
 * @return {Array<Object>} Rows with `type`, `key` and `depth`; documents also
 *                         carry `record`, `canExpand` and `isExpanded`, and
 *                         stretches `parentId`, `offset` and `count`.
 */
export function treeRows( branches, expandedIds, movingId ) {
	const rows = [];
	const walk = ( parentId, depth ) => {
		const branch = branches.get( parentId );
		if ( ! branch ) {
			rows.push( {
				type: 'loading',
				key: `loading-${ parentId }`,
				depth,
			} );
			return;
		}
		let gap = null;
		for ( let index = 0; index < branch.total; index++ ) {
			if ( ! branch.items.has( index ) ) {
				if ( gap ) {
					gap.count++;
				} else {
					gap = {
						type: 'more',
						key: `more-${ parentId }-${ index }`,
						depth,
						parentId,
						offset: index,
						count: 1,
					};
					rows.push( gap );
				}
				continue;
			}
			gap = null;
			const record = branch.items.get( index );
			if ( ! record ) {
				continue;
			}
			const canExpand = record.has_children && record.id !== movingId;
			const isExpanded = canExpand && expandedIds.has( record.id );
			rows.push( {
				type: 'document',
				key: record.id,
				record,
				depth,
				canExpand,
				isExpanded,
			} );
			if ( isExpanded ) {
				walk( record.id, depth + 1 );
			}
		}
	};
	walk( 0, 0 );
	return rows;
}

/**
 * The rows of a search: each match under the documents above it, which are
 * there only to tell where it is.
 *
 * @param {Object}   results           Answer to a search.
 * @param {number[]} results.matches   Ids of the places found.
 * @param {Array}    results.documents The places and the documents above them.
 * @param {number}   movingId          Document that moves.
 * @return {Array<Object>} Rows like the tree's, with `isContext` on the
 *                         documents that aren't matches and `isInsideMoving`
 *                         on those that go along with the one that moves.
 */
export function searchRows( { matches, documents }, movingId ) {
	const matching = new Set( matches );
	const children = new Map();
	documents.filter( Boolean ).forEach( ( record ) => {
		children.set( record.parent, [
			...( children.get( record.parent ) ?? [] ),
			record,
		] );
	} );
	const rows = [];
	const walk = ( parentId, depth, isInsideMoving ) =>
		children.get( parentId )?.forEach( ( record ) => {
			const isExpanded = children.has( record.id );
			rows.push( {
				type: 'document',
				key: record.id,
				record,
				depth,
				canExpand: isExpanded,
				isExpanded,
				isContext: ! matching.has( record.id ),
				isInsideMoving,
			} );
			walk(
				record.id,
				depth + 1,
				isInsideMoving || record.id === movingId
			);
		} );
	walk( 0, 0, false );
	return rows;
}
