import { useEffect } from '@wordpress/element';

export const DOCUMENT_TRAITS_CHANGED_EVENT = 'cortext:document-traits-changed';

// Trait writes go through a custom endpoint whose response already holds the
// new memberships, so every reader of the document's traits takes them from
// the event instead of asking again.
export function notifyDocumentTraitsChanged( documentId, collections ) {
	if ( typeof window === 'undefined' ) {
		return;
	}
	window.dispatchEvent(
		new CustomEvent( DOCUMENT_TRAITS_CHANGED_EVENT, {
			detail: { documentId: Number( documentId ), collections },
		} )
	);
}

export function useDocumentTraitsInvalidation( documentId, onChange ) {
	useEffect( () => {
		if ( typeof window === 'undefined' || ! documentId ) {
			return undefined;
		}
		const onTraitsChanged = ( event ) => {
			if ( event?.detail?.documentId === Number( documentId ) ) {
				onChange( event.detail.collections );
			}
		};
		window.addEventListener(
			DOCUMENT_TRAITS_CHANGED_EVENT,
			onTraitsChanged
		);
		return () =>
			window.removeEventListener(
				DOCUMENT_TRAITS_CHANGED_EVENT,
				onTraitsChanged
			);
	}, [ documentId, onChange ] );
}
