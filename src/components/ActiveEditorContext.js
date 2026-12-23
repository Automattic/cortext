import { resolveSelect } from '@wordpress/data';
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';

import { waitForPendingWrites } from '../utils/pendingWrites';

const NO_ACTIVE_EDITOR = {
	registerActiveEditor: () => {},
	registerPeekEditor: () => {},
	registerPendingSaves: () => () => {},
	flushActiveEditor: async () => true,
	lockEditors: () => () => {},
	waitForOpenDocuments: async () => {},
};

const ActiveEditorContext = createContext( NO_ACTIVE_EDITOR );

// Kept apart from the API context so locking re-renders only the editors.
const EditorsLockedContext = createContext( false );

// Runs registered save flushers in turn; false as soon as one fails.
async function flushEach( flushers ) {
	for ( const flush of [ ...flushers ] ) {
		if ( ( await flush() ) === false ) {
			return false;
		}
	}
	return true;
}

export function ActiveEditorProvider( { children } ) {
	const activeEditorApiRef = useRef( null );
	const peekEditorApiRef = useRef( null );
	// Saves that live outside the block editor, such as row properties, so a
	// lifecycle action can wait for them before changing the document.
	const pendingSaveFlushersRef = useRef( new Set() );
	// Lifecycle requests that hold the open editors read-only. A count, so
	// overlapping requests keep the editors locked until the last one ends.
	const [ lockCount, setLockCount ] = useState( 0 );

	const registerActiveEditor = useCallback( ( api ) => {
		activeEditorApiRef.current = api;
	}, [] );

	const registerPeekEditor = useCallback( ( api ) => {
		peekEditorApiRef.current = api;
	}, [] );

	const registerPendingSaves = useCallback( ( flush ) => {
		pendingSaveFlushersRef.current.add( flush );
		return () => pendingSaveFlushersRef.current.delete( flush );
	}, [] );

	const flushActiveEditor = useCallback( async () => {
		for ( const api of [
			activeEditorApiRef.current,
			peekEditorApiRef.current,
		] ) {
			if ( api?.flush && ( await api.flush() ) === false ) {
				return false;
			}
		}
		return flushEach( pendingSaveFlushersRef.current );
	}, [] );

	// The desktop app calls this before it stops the server on quit. One failed
	// save doesn't hold back the others: there is no later try.
	useEffect( () => {
		window.cortextSaveBeforeQuit = async () => {
			// A name or value still being typed saves when its input loses focus.
			// eslint-disable-next-line @wordpress/no-global-active-element
			document.activeElement?.blur();
			for ( const flush of [
				activeEditorApiRef.current?.flush,
				peekEditorApiRef.current?.flush,
				...pendingSaveFlushersRef.current,
			] ) {
				try {
					await flush?.();
				} catch {}
			}
			// Saves can take a few promises to reach the network.
			await new Promise( ( resolve ) => setTimeout( resolve ) );
			await waitForPendingWrites();
		};
		return () => {
			delete window.cortextSaveBeforeQuit;
		};
	}, [] );

	const lockEditors = useCallback( () => {
		setLockCount( ( count ) => count + 1 );
		let isReleased = false;
		return () => {
			if ( isReleased ) {
				return;
			}
			isReleased = true;
			setLockCount( ( count ) => count - 1 );
		};
	}, [] );

	// Resolves once every open editor showing one of `ids` has reloaded its
	// document, so it picks up a status changed on the server by a cascade.
	const waitForOpenDocuments = useCallback( async ( ids ) => {
		const documentIds = new Set( [ ...ids ].map( Number ) );
		const reloads = [ activeEditorApiRef.current, peekEditorApiRef.current ]
			.filter(
				( api ) =>
					api?.postType && documentIds.has( Number( api.postId ) )
			)
			.map( ( api ) =>
				resolveSelect( 'core' ).getEntityRecord(
					'postType',
					api.postType,
					api.postId
				)
			);
		await Promise.allSettled( reloads );
	}, [] );

	const value = useMemo(
		() => ( {
			registerActiveEditor,
			registerPeekEditor,
			registerPendingSaves,
			flushActiveEditor,
			lockEditors,
			waitForOpenDocuments,
		} ),
		[
			registerActiveEditor,
			registerPeekEditor,
			registerPendingSaves,
			flushActiveEditor,
			lockEditors,
			waitForOpenDocuments,
		]
	);

	return (
		<ActiveEditorContext.Provider value={ value }>
			<EditorsLockedContext.Provider value={ lockCount > 0 }>
				{ children }
			</EditorsLockedContext.Provider>
		</ActiveEditorContext.Provider>
	);
}

export function useActiveEditor() {
	return useContext( ActiveEditorContext );
}

// True while an archive or trash request holds the open editors read-only.
export function useEditorsLocked() {
	return useContext( EditorsLockedContext );
}

const PendingSavesScopeContext = createContext( null );

/**
 * Keeps the pending saves registered below it to itself, so a peek can wait
 * for them from its own flush without the app-level flush, which already
 * calls the peek's, calling back into it. Everything else, such as locking
 * the editors, still comes from the provider above.
 *
 * @param {Object} props
 * @param {*}      props.children Content.
 */
export function PendingSavesScope( { children } ) {
	const parent = useContext( ActiveEditorContext );
	const flushersRef = useRef( new Set() );
	const registerPendingSaves = useCallback( ( flush ) => {
		flushersRef.current.add( flush );
		return () => flushersRef.current.delete( flush );
	}, [] );
	const flushPendingSaves = useCallback(
		() => flushEach( flushersRef.current ),
		[]
	);
	const value = useMemo(
		() => ( { ...parent, registerPendingSaves } ),
		[ parent, registerPendingSaves ]
	);

	return (
		<ActiveEditorContext.Provider value={ value }>
			<PendingSavesScopeContext.Provider value={ flushPendingSaves }>
				{ children }
			</PendingSavesScopeContext.Provider>
		</ActiveEditorContext.Provider>
	);
}

// Flushes the saves of the nearest PendingSavesScope.
export function useScopedPendingSaves() {
	return useContext( PendingSavesScopeContext );
}
