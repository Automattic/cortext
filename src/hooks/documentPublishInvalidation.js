import { useEffect } from '@wordpress/element';

export const DOCUMENT_PUBLISH_CHANGED_EVENT =
	'cortext:document-publish-changed';

export function notifyDocumentPublishChanged() {
	if ( typeof window === 'undefined' ) {
		return;
	}
	window.dispatchEvent( new CustomEvent( DOCUMENT_PUBLISH_CHANGED_EVENT ) );
}

export function useDocumentPublishInvalidation( onInvalidate ) {
	useEffect( () => {
		if ( typeof window === 'undefined' ) {
			return undefined;
		}
		const listener = () => {
			onInvalidate?.();
		};
		window.addEventListener( DOCUMENT_PUBLISH_CHANGED_EVENT, listener );
		return () => {
			window.removeEventListener(
				DOCUMENT_PUBLISH_CHANGED_EVENT,
				listener
			);
		};
	}, [ onInvalidate ] );
}
