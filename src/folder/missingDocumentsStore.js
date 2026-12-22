import { createReduxStore, register } from '@wordpress/data';

import { comparableTarget } from './wikiLinks';

const NONE = [];

// Wiki link targets that find no document, by the document they're in. The
// server decides: it's the one that knows the files.
const store = createReduxStore( 'cortext/missing-documents', {
	reducer( state = {}, action ) {
		if ( action.type !== 'SET_MISSING' ) {
			return state;
		}
		return {
			...state,
			[ action.documentId ]: action.targets.map( comparableTarget ),
		};
	},
	actions: {
		setMissing: ( documentId, targets ) => ( {
			type: 'SET_MISSING',
			documentId,
			targets,
		} ),
	},
	selectors: {
		getMissing: ( state, documentId ) => state[ documentId ] ?? NONE,
	},
} );

register( store );

export default store;
