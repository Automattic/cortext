import { useMemo } from '@wordpress/element';
import { addQueryArgs } from '@wordpress/url';

import { preloadAnswer, useKeptAnswer } from './useKeptAnswer';

export {
	FETCH_DELAY_MS,
	forgetAnswers as forgetPreviewRows,
} from './useKeptAnswer';

const ROWS_PATH = '/cortext/v1/rows';

function rowsPath( args ) {
	return addQueryArgs( ROWS_PATH, { context: 'edit', ...args } );
}

/**
 * A few rows of a collection for a command palette preview, from the rows
 * endpoint. Answers are kept for the session, so coming back to a result
 * paints at once.
 *
 * @param {?Object} args Rows endpoint arguments; null asks for nothing.
 * @return {{body: ?Object, error: ?unknown}} The endpoint's answer.
 */
export default function usePreviewRows( args ) {
	const path = useMemo( () => ( args ? rowsPath( args ) : null ), [ args ] );
	return useKeptAnswer( path );
}

/**
 * Asks for rows a preview is likely to show next, so they are kept by the
 * time it does. Rows kept and still fresh aren't asked for again.
 *
 * @param {Object} args Rows endpoint arguments.
 */
export function preloadPreviewRows( args ) {
	preloadAnswer( rowsPath( args ) );
}
