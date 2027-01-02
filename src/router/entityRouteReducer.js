import {
	GRAPH_URI,
	IMPORT_URI,
	PUBLISHED_DOCUMENTS_URI,
	SETTINGS_AI_TOOLS_URI,
	SETTINGS_EXPERIMENTS_URI,
	SETTINGS_IMPORT_URI,
	SETTINGS_PUBLISHED_URI,
	SETTINGS_URI,
	SETTINGS_MAPS_URI,
	SETTINGS_USAGE_STATS_URI,
	TRAITS_URI,
	isArchivedUri,
	isTrashUri,
	parseIdFromUri,
	parseSplatUri,
} from './useResolveEntity';
import { TEMPLATE_POST_TYPE } from '../templates/constants';
import { parseTemplatesUri } from '../templates/uris';

// Panes that paint right away, with nothing to resolve first.
const STATIC_PANES = new Set( [
	'empty',
	'published',
	'traits',
	'graph',
	'ai-tools',
	'experiments',
	'maps',
	'usage-stats',
	'import',
	'templates',
	'trash',
	'archived',
] );

export function parseTarget( splat, options = {} ) {
	const { publicWebAffordances = true } = options;
	if ( splat === PUBLISHED_DOCUMENTS_URI ) {
		// Where publishing is off, `empty` leads to the home.
		return { kind: publicWebAffordances ? 'published' : 'empty', tail: '' };
	}
	if ( splat === IMPORT_URI ) {
		return { kind: 'redirect', to: SETTINGS_IMPORT_URI, tail: '' };
	}
	if ( splat === TRAITS_URI ) {
		return { kind: 'traits', tail: '' };
	}
	// `graph/<id>` opens the graph on that document.
	if ( splat === GRAPH_URI || splat.startsWith( `${ GRAPH_URI }/` ) ) {
		const focusId = Number( parseSplatUri( splat ).tail ) || null;
		return { kind: 'graph', tail: '', focusId };
	}
	if ( splat === SETTINGS_URI ) {
		return { kind: 'redirect', to: SETTINGS_IMPORT_URI, tail: '' };
	}
	if ( splat === SETTINGS_IMPORT_URI ) {
		return { kind: 'import', tail: '' };
	}
	if ( splat === SETTINGS_AI_TOOLS_URI ) {
		return { kind: 'ai-tools', tail: '' };
	}
	if ( splat === SETTINGS_EXPERIMENTS_URI ) {
		return { kind: 'experiments', tail: '' };
	}
	if ( splat === SETTINGS_MAPS_URI ) {
		return { kind: 'maps', tail: '' };
	}
	if ( splat === SETTINGS_USAGE_STATS_URI ) {
		return { kind: 'usage-stats', tail: '' };
	}
	if ( splat === SETTINGS_PUBLISHED_URI ) {
		return { kind: 'redirect', to: PUBLISHED_DOCUMENTS_URI, tail: '' };
	}
	const templates = parseTemplatesUri( splat );
	if ( templates?.list ) {
		return {
			kind: 'templates',
			collectionId: templates.collectionId,
			tail: '',
		};
	}
	if ( templates?.templateId ) {
		return {
			kind: 'document',
			id: templates.templateId,
			tail: '',
			postType: TEMPLATE_POST_TYPE,
		};
	}
	// `trash/<id>` and `archived/<id>` open that document in the canvas while
	// the sidebar lists its view. `trash` and `archived` alone are the panes
	// shown when nothing is selected.
	const lifecycle = lifecycleOfUri( splat );
	if ( lifecycle ) {
		const id = Number( parseSplatUri( splat ).tail ) || null;
		if ( id ) {
			return {
				kind: 'document',
				id,
				tail: `${ id }`,
				fromLifecycle: lifecycle,
			};
		}
		return { kind: lifecycle, tail: '' };
	}
	if ( ! splat ) {
		return { kind: 'empty', tail: '' };
	}
	return { kind: 'document', id: parseIdFromUri( splat ), tail: splat };
}

function lifecycleOfUri( splat ) {
	if ( isTrashUri( splat ) ) {
		return 'trash';
	}
	if ( isArchivedUri( splat ) ) {
		return 'archived';
	}
	return null;
}

function isContentPane( active ) {
	return active.kind === 'document';
}

// `target` follows the URL; `active` is what we're painting. They diverge
// during transitions: the old pane keeps painting until the new one is ready,
// then `active` flips.
export function reducer( state, action ) {
	switch ( action.type ) {
		case 'TARGET_CHANGED': {
			const { target } = action;
			let active = state.active;

			if ( STATIC_PANES.has( target.kind ) ) {
				active = { kind: target.kind };
			} else if ( target.kind === 'document' ) {
				if ( target.id === null ) {
					active = { kind: 'document-not-found' };
				} else if (
					state.mountedDocumentId === target.id &&
					state.displayedDocumentId === target.id
				) {
					active = { kind: 'document', id: target.id };
				} else if ( ! isContentPane( state.active ) ) {
					active = { kind: 'loading' };
				}
			}

			return { ...state, target, active };
		}

		case 'DOCUMENT_RESOLVED': {
			if (
				state.target.kind !== 'document' ||
				state.target.id !== action.id
			) {
				return state;
			}
			const next = {
				...state,
				mountedDocumentId: action.id,
				mountedPostType: action.postType ?? null,
			};
			if ( state.displayedDocumentId === action.id ) {
				next.active = { kind: 'document', id: action.id };
			}
			return next;
		}

		case 'DOCUMENT_NOT_FOUND': {
			if (
				state.target.kind !== 'document' ||
				state.target.id !== action.id
			) {
				return state;
			}
			// A document shown from memory can be refused before it's painted, and
			// painting it must not bring it back. That takes the canvas away, so
			// no document counts as painted either.
			const unmounted = state.mountedDocumentId === action.id && {
				mountedDocumentId: null,
				displayedDocumentId: null,
				displayedPostType: null,
			};
			return {
				...state,
				...unmounted,
				active: {
					kind: 'document-not-found',
					forbidden: Boolean( action.forbidden ),
				},
			};
		}

		case 'DOCUMENT_DISPLAYED': {
			const next = {
				...state,
				displayedDocumentId: action.id,
				displayedPostType: action.postType ?? null,
			};
			if (
				state.target.kind === 'document' &&
				state.target.id === action.id &&
				state.mountedDocumentId === action.id
			) {
				next.active = { kind: 'document', id: action.id };
			}
			return next;
		}

		default:
			return state;
	}
}

export function init( target ) {
	let active;
	if ( STATIC_PANES.has( target.kind ) ) {
		active = { kind: target.kind };
	} else if ( target.kind === 'redirect' ) {
		active = { kind: 'loading' };
	} else if ( target.kind === 'document' && target.id === null ) {
		active = { kind: 'document-not-found' };
	} else {
		active = { kind: 'loading' };
	}
	return {
		target,
		active,
		mountedDocumentId: null,
		mountedPostType: null,
		displayedDocumentId: null,
		displayedPostType: null,
	};
}
