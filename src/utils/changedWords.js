/**
 * What changed between two short texts: the words they share at each end, and
 * those that differ in between.
 *
 * @param {string} before The earlier text.
 * @param {string} after  The later one.
 * @return {{start: string, removed: string, added: string, end: string}} The parts.
 */
export function changedWords( before, after ) {
	const from = before.split( /(\s+)/ );
	const to = after.split( /(\s+)/ );
	const shortest = Math.min( from.length, to.length );
	let start = 0;
	while ( start < shortest && from[ start ] === to[ start ] ) {
		start++;
	}
	let end = 0;
	while (
		end < shortest - start &&
		from.at( -1 - end ) === to.at( -1 - end )
	) {
		end++;
	}
	return {
		start: to.slice( 0, start ).join( '' ),
		removed: from.slice( start, from.length - end ).join( '' ),
		added: to.slice( start, to.length - end ).join( '' ),
		end: to.slice( to.length - end ).join( '' ),
	};
}
