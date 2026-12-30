const MORE_TO_MOVE = 'cortext_more_to_move';

// Calls `send`, a trash, restore or delete request, until everything has moved. The
// server moves what fits in a few seconds and asks for the rest, so a
// collection with thousands of rows never outlasts a request (see
// `CascadeBatch` in PHP). `onProgress` gets how many have moved so far.
// Resolves the last response; `earlier` has what the ones before it moved.
// `doneCode` is the error for something already done: after moving a part, it
// means someone else moved the last one, and the response is null.
export default async function moveInParts( send, onProgress, doneCode ) {
	const earlier = { moved: [], published: [] };
	for (;;) {
		try {
			return { response: await send(), earlier };
		} catch ( error ) {
			if (
				doneCode &&
				earlier.moved.length > 0 &&
				error?.code === doneCode
			) {
				return { response: null, earlier };
			}
			if ( error?.code !== MORE_TO_MOVE ) {
				throw error;
			}
			earlier.moved.push( ...( error.data?.moved ?? [] ) );
			earlier.published.push( ...( error.data?.published ?? [] ) );
			onProgress?.( earlier.moved.length );
		}
	}
}

// What the last response and the ones before it list, each document once: the
// last one can list again what already moved.
export function allParts( last, earlier ) {
	return [ ...new Set( [ ...( last ?? [] ), ...earlier ] ) ];
}
