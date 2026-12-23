import { parseTarget } from '../../router/entityRouteReducer';
import { rowSourceCollectionSearch } from '../../router/rowSourceCollection';
import { rowRoute } from '../relations/relationUtils';
import { DEFAULT_ROW_DETAIL_MODE, ROW_DETAIL_MODES } from '../rowDetailUtils';
import { TEMPLATE_POST_TYPE } from '../../templates/constants';
import { templateUri } from '../../templates/uris';

// A peek kind describes how the peek opens one kind of content: where full
// screen goes and which modes and toolbar items it offers. The rest of a kind
// lives where it's used, so this module stays light for the peek provider
// and every chip and cell that imports it:
// - detailData.js: where the peek's properties come from (DocumentPeekHost).
// - editorKinds.js: how the editor saves, locks and discards (lazy editor
//   chunk).
// - restoreKinds.js: how a peek in the address finds its content again after
//   a reload or from a link.

export const DOCUMENT_PEEK_KIND = {
	postType: 'crtxt_document',
	// The route target (see parseTarget) whose URIs open in this kind.
	targetKind: 'document',
	// A row rebuilt from the address takes its collection's table as its
	// source again: previous and next, refreshes and the saved mode.
	usesSource: true,
	// The mode a peek opens in when the caller doesn't ask for one.
	defaultMode: DEFAULT_ROW_DETAIL_MODE,
	modes: ROW_DETAIL_MODES,
	// The full-screen address, or null when there is none to go to.
	getFullScreenLocation( { id, slug, collectionId } ) {
		const uri = rowRoute( { id, slug } );
		if ( ! uri ) {
			return null;
		}
		return { uri, search: rowSourceCollectionSearch( id, collectionId ) };
	},
	toolbar: {
		customizeProperties: true,
		adjacent: true,
		pin: true,
		comments: true,
		backlinks: true,
		visibility: true,
		editedInfo: true,
		frozen: true,
	},
};

// A collection's template: its properties are the defaults new documents
// start from, and it has none of a document's links, history or lock.
export const TEMPLATE_PEEK_KIND = {
	postType: TEMPLATE_POST_TYPE,
	targetKind: 'document',
	usesSource: false,
	// Centered, where the templates list sits, so opening one from it keeps
	// the window in place instead of jumping to the side.
	defaultMode: 'modal',
	modes: ROW_DETAIL_MODES,
	getFullScreenLocation( { id } ) {
		return {
			uri: templateUri( id ),
			search: rowSourceCollectionSearch( null, null ),
		};
	},
	toolbar: {
		customizeProperties: false,
		adjacent: false,
		pin: false,
		comments: false,
		backlinks: false,
		editedInfo: false,
		frozen: false,
	},
};

export const PEEK_KINDS = {
	[ DOCUMENT_PEEK_KIND.postType ]: DOCUMENT_PEEK_KIND,
	[ TEMPLATE_PEEK_KIND.postType ]: TEMPLATE_PEEK_KIND,
};

// Rows of custom collections and callers that don't name a post type open as
// documents. detailData.js, editorKinds.js and restoreKinds.js resolve
// through this, so they all agree on the kind.
export function getPeekKind( postType ) {
	return PEEK_KINDS[ postType ] ?? DOCUMENT_PEEK_KIND;
}

// The address of a peek: its full-screen URI, or null when it has none.
export function getPeekAddress( { docId, slug, postType, collectionId } ) {
	return (
		getPeekKind( postType ).getFullScreenLocation( {
			id: docId,
			slug,
			collectionId,
		} )?.uri ?? null
	);
}

// The kind a peek address opens in, resolved the way the route resolves its
// target. Addresses that aren't a single piece of content, like a list or a
// settings screen, have no kind.
export function getPeekKindForUri( uri ) {
	const target = parseTarget( uri );
	if ( target.kind === 'document' && target.id === null ) {
		return null;
	}
	const postType = target.postType ?? DOCUMENT_PEEK_KIND.postType;
	return (
		Object.values( PEEK_KINDS ).find(
			( kind ) =>
				kind.targetKind === target.kind && kind.postType === postType
		) ?? null
	);
}
