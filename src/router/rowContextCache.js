export function makeRowDocumentContext( {
	documentId,
	collectionId,
	openedFromCollectionId = null,
	fields,
	allFields,
	detailLayoutEntries,
	row,
	isResolving = false,
} ) {
	if ( ! documentId || ! collectionId ) {
		return null;
	}
	return {
		documentId: Number( documentId ),
		collectionId,
		openedFromCollectionId,
		fields,
		allFields,
		detailLayoutEntries,
		row,
		isResolving,
	};
}

export function rememberRowDocumentContext( cache, context ) {
	if ( ! cache || ! context?.documentId ) {
		return;
	}
	cache.set( Number( context.documentId ), context );
}

// The context for the document the editor shows. While the editor still shows
// a document the route has moved past, its last context is reused. Once
// `currentDocumentId` says the current context belongs to this document, an
// empty one means it has no collection left, so the old one is not reused.
export function rowDocumentContextForEditorPost(
	cache,
	editorPostId,
	currentContext,
	currentDocumentId = null
) {
	if ( ! editorPostId ) {
		return null;
	}
	const documentId = Number( editorPostId );
	if ( currentContext?.documentId === documentId ) {
		return currentContext;
	}
	if ( currentDocumentId && Number( currentDocumentId ) === documentId ) {
		return null;
	}
	return cache?.get( documentId ) ?? null;
}
