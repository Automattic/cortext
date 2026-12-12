const PAGE_FETCH_CONCURRENCY = 4;

// Loads pages 2 to `totalPages` of a rows query, a few at a time, and
// returns their rows in page order. `isCurrent` stops a load that a newer
// one replaced.
export async function fetchRemainingRows(
	fetchPage,
	totalPages,
	isCurrent = () => true
) {
	const pages = Array.from(
		{ length: Math.max( 0, totalPages - 1 ) },
		( _, index ) => index + 2
	);
	const bodies = [];
	let nextIndex = 0;

	async function fetchNextPages() {
		while ( nextIndex < pages.length && isCurrent() ) {
			const index = nextIndex++;
			bodies[ index ] = await fetchPage( pages[ index ] );
		}
	}

	await Promise.all(
		Array.from(
			{ length: Math.min( PAGE_FETCH_CONCURRENCY, pages.length ) },
			fetchNextPages
		)
	);

	return bodies.flatMap( ( body ) =>
		Array.isArray( body?.rows ) ? body.rows : []
	);
}
