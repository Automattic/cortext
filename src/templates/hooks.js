import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { useDispatch } from '@wordpress/data';

import { fetchTemplates, instantiateTemplate } from './actions';
import {
	afterDocumentTrash,
	applyInvalidationPack,
} from '../documents/invalidation';

const TEMPLATES_CHANGED_EVENT = 'cortext:templates-changed';

export function notifyTemplatesChanged( detail = {} ) {
	if ( typeof window === 'undefined' ) {
		return;
	}
	window.dispatchEvent(
		new window.CustomEvent( TEMPLATES_CHANGED_EVENT, { detail } )
	);
}

function matchesTemplateChange( detail, kind, collectionId ) {
	if ( detail?.kind && detail.kind !== kind ) {
		return false;
	}
	// A list without a collection holds every collection's templates.
	if (
		detail?.collectionId &&
		collectionId &&
		Number( detail.collectionId ) !== Number( collectionId )
	) {
		return false;
	}
	return true;
}

// `enabled: false` holds off loading and refreshing, for screens kept
// mounted while hidden.
export function useTemplates( { kind, collectionId, enabled = true } = {} ) {
	const [ templates, setTemplates ] = useState( [] );
	const [ isResolving, setIsResolving ] = useState( true );
	const [ error, setError ] = useState( null );

	// Only the latest request may update state, so a slow response for a
	// previous kind or collection cannot replace the current list.
	const latestRequestRef = useRef( 0 );

	const refresh = useCallback( async () => {
		latestRequestRef.current += 1;
		const request = latestRequestRef.current;
		setIsResolving( true );
		setError( null );
		let next = [];
		let nextError = null;
		try {
			next = await fetchTemplates( { kind, collectionId } );
		} catch ( caught ) {
			nextError = caught;
		}
		if ( request === latestRequestRef.current ) {
			setTemplates( next );
			setError( nextError );
			setIsResolving( false );
		}
		return next;
	}, [ kind, collectionId ] );

	useEffect( () => {
		if ( ! enabled ) {
			return undefined;
		}
		refresh();
		return () => {
			latestRequestRef.current += 1;
		};
	}, [ enabled, refresh ] );

	useEffect( () => {
		if ( ! enabled || typeof window === 'undefined' ) {
			return undefined;
		}
		const onTemplatesChanged = ( event ) => {
			if ( matchesTemplateChange( event.detail, kind, collectionId ) ) {
				refresh();
			}
		};
		window.addEventListener( TEMPLATES_CHANGED_EVENT, onTemplatesChanged );
		return () =>
			window.removeEventListener(
				TEMPLATES_CHANGED_EVENT,
				onTemplatesChanged
			);
	}, [ collectionId, enabled, kind, refresh ] );

	return useMemo(
		() => ( { templates, isResolving, error, refresh } ),
		[ templates, isResolving, error, refresh ]
	);
}

export function useInstantiateTemplate() {
	const { invalidateResolution } = useDispatch( 'core' );
	return useCallback(
		async ( id, data = {} ) => {
			const created = await instantiateTemplate( id, data );
			if ( created?.id ) {
				applyInvalidationPack(
					invalidateResolution,
					afterDocumentTrash
				);
			}
			return created;
		},
		[ invalidateResolution ]
	);
}
