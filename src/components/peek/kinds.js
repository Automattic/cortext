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

export const DOCUMENT_PEEK_KIND = {
	postType: 'crtxt_document',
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
// documents. detailData.js and editorKinds.js resolve through this, so all
// three agree on the kind.
export function getPeekKind( postType ) {
	return PEEK_KINDS[ postType ] ?? DOCUMENT_PEEK_KIND;
}
