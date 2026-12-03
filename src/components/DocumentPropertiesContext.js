import { createContext, useContext, useMemo } from '@wordpress/element';

// Passes row fields and the fallback record to the document-properties block
// without threading those props through every editor layer.
//
// Canvas sets this up for full-page rows; RowEditor sets it up for detail
// panes. Pages and rows without fields have no provider, so consumers get null.
// `traits` fixes the collections the properties block shows, for documents
// that aren't stored ones, like a template.
const DocumentPropertiesContext = createContext( null );

export function DocumentPropertiesProvider( {
	collectionId,
	rowId,
	fields,
	allFields,
	detailLayoutEntries,
	fallbackRecord,
	isResolving = false,
	isSchemaResolving = isResolving,
	isVisible = true,
	isLayoutEditing = false,
	layoutEditRequest = 0,
	onLayoutEditingChange,
	onRequestLayoutEdit,
	onToggleVisible,
	traits,
	children,
} ) {
	const value = useMemo(
		() => ( {
			collectionId,
			rowId,
			fields,
			allFields,
			detailLayoutEntries,
			fallbackRecord,
			isResolving,
			isSchemaResolving,
			isVisible,
			isLayoutEditing,
			layoutEditRequest,
			onLayoutEditingChange,
			onRequestLayoutEdit,
			onToggleVisible,
			traits,
		} ),
		[
			collectionId,
			rowId,
			fields,
			allFields,
			detailLayoutEntries,
			fallbackRecord,
			isResolving,
			isSchemaResolving,
			isVisible,
			isLayoutEditing,
			layoutEditRequest,
			onLayoutEditingChange,
			onRequestLayoutEdit,
			onToggleVisible,
			traits,
		]
	);
	return (
		<DocumentPropertiesContext.Provider value={ value }>
			{ children }
		</DocumentPropertiesContext.Provider>
	);
}

// Returns null outside row-property surfaces. The block can be asked to render
// in any editor, including pages.
export function useDocumentPropertiesContext() {
	return useContext( DocumentPropertiesContext );
}
