import { parseTarget } from '../../router/entityRouteReducer';
import { rowSourceCollectionSearch } from '../../router/rowSourceCollection';
import { rowRoute } from '../relations/relationUtils';
import { ROW_DETAIL_MODES } from '../rowDetailUtils';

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
		backlinks: true,
		visibility: true,
		editedInfo: true,
		frozen: true,
	},
};

export const PEEK_KINDS = {
	[ DOCUMENT_PEEK_KIND.postType ]: DOCUMENT_PEEK_KIND,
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
	return (
		Object.values( PEEK_KINDS ).find(
			( kind ) => kind.targetKind === target.kind
		) ?? null
	);
}
