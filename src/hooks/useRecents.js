import apiFetch from '@wordpress/api-fetch';
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';

import { useDocumentRecordInvalidation } from './documentRecordInvalidation';
import { useDocumentArchiveInvalidation } from './documentArchiveInvalidation';

const RecentsContext = createContext( null );

function recentFingerprint( recent ) {
	return JSON.stringify( [
		recent?.id,
		recent?.title,
		recent?.path,
		recent?.icon,
		recent?.parent_title,
		recent?.collection?.id,
		recent?.collection?.title,
		recent?.collection?.path,
		recent?.tables,
	] );
}

function areEquivalentRecents( current, next ) {
	if ( current.length !== next.length ) {
		return false;
	}
	return current.every(
		( recent, index ) =>
			recentFingerprint( recent ) === recentFingerprint( next[ index ] )
	);
}

function applyRecents( setRecents, nextRecents ) {
	setRecents( ( current ) =>
		areEquivalentRecents( current, nextRecents ) ? current : nextRecents
	);
}

function recentsFromResponse( response ) {
	return Array.isArray( response?.recents ) ? response.recents : [];
}

export function RecentsProvider( { children } ) {
	const [ recents, setRecents ] = useState( [] );
	const [ isResolving, setIsResolving ] = useState( true );
	const [ isUpdating, setIsUpdating ] = useState( false );
	const [ error, setError ] = useState( null );
	const latestTouchRequest = useRef( 0 );
	const latestReadRequest = useRef( 0 );
	const pendingTouchCount = useRef( 0 );
	const touchQueue = useRef( Promise.resolve() );

	useEffect( () => {
		let cancelled = false;
		const readRequest = latestReadRequest.current + 1;
		latestReadRequest.current = readRequest;
		setIsResolving( true );
		setError( null );

		apiFetch( { path: '/cortext/v1/recents' } )
			.then( ( response ) => {
				if ( cancelled || readRequest !== latestReadRequest.current ) {
					return;
				}
				if ( latestTouchRequest.current > 0 ) {
					setIsResolving( false );
					return;
				}
				applyRecents( setRecents, recentsFromResponse( response ) );
				setIsResolving( false );
			} )
			.catch( ( nextError ) => {
				if ( cancelled || readRequest !== latestReadRequest.current ) {
					return;
				}
				if ( latestTouchRequest.current > 0 ) {
					setIsResolving( false );
					return;
				}
				setRecents( [] );
				setError( nextError );
				setIsResolving( false );
			} );

		return () => {
			cancelled = true;
		};
	}, [] );

	const touchRecent = useCallback( async ( target ) => {
		if ( ! target?.id ) {
			return null;
		}
		const requestId = latestTouchRequest.current + 1;
		latestTouchRequest.current = requestId;
		pendingTouchCount.current += 1;
		setIsUpdating( true );
		setError( null );

		const runTouch = async () => {
			try {
				const response = await apiFetch( {
					path: '/cortext/v1/recents',
					method: 'POST',
					data: target,
				} );
				const nextRecents = recentsFromResponse( response );
				if ( requestId === latestTouchRequest.current ) {
					applyRecents( setRecents, nextRecents );
					setIsResolving( false );
				}
				return nextRecents;
			} catch ( nextError ) {
				if ( requestId === latestTouchRequest.current ) {
					setError( nextError );
					setIsResolving( false );
				}
				return null;
			} finally {
				pendingTouchCount.current = Math.max(
					0,
					pendingTouchCount.current - 1
				);
				if ( pendingTouchCount.current === 0 ) {
					setIsUpdating( false );
				}
			}
		};

		// Keep server-side user meta in the same order as local touch calls.
		const queuedTouch = touchQueue.current.then( runTouch, runTouch );
		touchQueue.current = queuedTouch.catch( () => null );
		return queuedTouch;
	}, [] );
	const refreshRestoredRecent = useCallback(
		( detail ) => {
			if ( detail?.reason === 'revision-restore' && detail?.id ) {
				void touchRecent( { id: detail.id } );
			}
		},
		[ touchRecent ]
	);
	useDocumentRecordInvalidation( refreshRestoredRecent );

	const refreshRecents = useCallback( () => {
		const refresh = async () => {
			const readRequest = latestReadRequest.current + 1;
			latestReadRequest.current = readRequest;
			setError( null );
			try {
				const response = await apiFetch( {
					path: '/cortext/v1/recents',
				} );
				if ( readRequest === latestReadRequest.current ) {
					applyRecents( setRecents, recentsFromResponse( response ) );
					setIsResolving( false );
				}
				return response;
			} catch ( nextError ) {
				if ( readRequest === latestReadRequest.current ) {
					setError( nextError );
					setIsResolving( false );
				}
				return null;
			}
		};

		const queuedRefresh = touchQueue.current.then( refresh, refresh );
		touchQueue.current = queuedRefresh.catch( () => null );
	}, [] );
	useDocumentArchiveInvalidation( refreshRecents );

	const value = useMemo(
		() => ( { recents, isResolving, isUpdating, error, touchRecent } ),
		[ recents, isResolving, isUpdating, error, touchRecent ]
	);

	return (
		<RecentsContext.Provider value={ value }>
			{ children }
		</RecentsContext.Provider>
	);
}

export function useRecents() {
	const value = useContext( RecentsContext );
	if ( ! value ) {
		throw new Error( 'useRecents must be used inside RecentsProvider' );
	}
	return value;
}
