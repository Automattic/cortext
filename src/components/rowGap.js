/**
 * Opens a gap in a list of rows for the ones being dragged: what comes after
 * their place closes over it, and what comes after the gap makes room.
 *
 * @param {Object[]}    rows      Rows top to bottom, as `{ rowId, rect }`.
 * @param {Set<number>} movingIds Rows being dragged, one after the other.
 * @param {?number}     beforeId  Row the gap opens above, or null for the end.
 * @param {number}      height    The gap's height.
 * @return {{offsets: Map<number, number>, top: number}} How far each row moves, for
 *         the ones that do, and where the gap starts.
 */
export function openGap( rows, movingIds, beforeId, height ) {
	const offsets = new Map();
	const moving = rows.filter( ( { rowId } ) => movingIds.has( rowId ) );
	const room = moving.reduce( ( total, { rect } ) => total + rect.height, 0 );
	let top = moving[ 0 ]?.rect.top ?? rows[ 0 ]?.rect.top ?? 0;
	let closed = 0;
	let opened = 0;
	for ( const { rowId, rect } of rows ) {
		if ( movingIds.has( rowId ) ) {
			closed = room;
			continue;
		}
		if ( rowId === beforeId ) {
			top = rect.top - closed;
			opened = height;
		}
		const offset = Math.round( opened - closed );
		if ( offset ) {
			offsets.set( rowId, offset );
		}
		if ( ! opened ) {
			// Until the gap's row shows up, it's the end.
			top = rect.top - closed + rect.height;
		}
	}
	return { offsets, top };
}
