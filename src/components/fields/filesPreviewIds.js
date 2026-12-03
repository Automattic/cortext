const PREVIEW_FIELD_PREFIX = 'preview-';

// Card preview fields reuse the files property's id, so a saved
// `view.mediaField` keeps pointing at the same property.
export function filesPreviewFieldId( fieldId ) {
	return `${ PREVIEW_FIELD_PREFIX }${ fieldId }`;
}

// The files property behind a card preview field, or null for any other id.
export function filesFieldIdFromPreview( previewFieldId ) {
	return typeof previewFieldId === 'string' &&
		previewFieldId.startsWith( PREVIEW_FIELD_PREFIX )
		? previewFieldId.slice( PREVIEW_FIELD_PREFIX.length )
		: null;
}
