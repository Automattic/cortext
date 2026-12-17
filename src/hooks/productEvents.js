// Window events for things people do in the app. Nothing refetches data on
// them; they exist for features that react to an action, such as the tour.
export const DOCUMENT_CREATED_EVENT = 'cortext:document-created';
export const COMMAND_PALETTE_OPENED_EVENT = 'cortext:command-palette-opened';
// A document opened from a collection view or a backlink, in any open mode.
export const DOCUMENT_OPENED_EVENT = 'cortext:document-opened';
// An empty workspace picked how to start: demo content, an import or a blank
// document.
export const WORKSPACE_STARTED_EVENT = 'cortext:workspace-started';

export function notifyProductEvent( name ) {
	if ( typeof window === 'undefined' ) {
		return;
	}
	window.dispatchEvent( new CustomEvent( name ) );
}
