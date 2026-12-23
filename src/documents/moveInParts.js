import apiFetch from '@wordpress/api-fetch';

const MORE_TO_MOVE = 'cortext_more_to_move';

// Sends a trash, restore or delete request until everything has moved. The
// server moves what fits in a few seconds and asks for the rest, so a
// collection with thousands of rows never outlasts a request (see
// `CascadeBatch` in PHP). `onProgress` gets how many have moved so far.
// Resolves the last response; `earlier` has what the ones before it moved.
export default async function moveInParts( request, onProgress ) {
	const earlier = { moved: [], published: [] };
	for (;;) {
		try {
			return { response: await apiFetch( request ), earlier };
		} catch ( error ) {
			if ( error?.code !== MORE_TO_MOVE ) {
				throw error;
			}
			earlier.moved.push( ...( error.data?.moved ?? [] ) );
			earlier.published.push( ...( error.data?.published ?? [] ) );
			onProgress?.( earlier.moved.length );
		}
	}
}
