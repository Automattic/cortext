export const INSPECTOR_SCOPE = 'cortext';
export const NARROW_INSPECTOR_SCOPE = 'cortext-narrow';
export const PREVIEW_INSPECTOR_SCOPE = 'cortext-preview';
export const DOCUMENT_INSPECTOR = 'cortext/document-inspector';
export const BLOCK_INSPECTOR = 'cortext/block-inspector';
export const REVISION_HISTORY_PANEL = 'cortext/revision-history';

export function isInspectorArea( area ) {
	return area === DOCUMENT_INSPECTOR || area === BLOCK_INSPECTOR;
}
