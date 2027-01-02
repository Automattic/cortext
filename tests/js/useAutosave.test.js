/**
 * Tests for `src/hooks/useAutosave.js`: debounce + throttle cadence, the
 * idle/saving/saved/error state machine, and flush triggers (window blur,
 * visibilitychange, beforeunload, unmount). `@wordpress/data` and the editor
 * store are mocked so each test controls what the hook reads from the store.
 */

import { act, renderHook } from '@testing-library/react';

jest.mock( '@wordpress/data', () => ( {
	useSelect: jest.fn(),
	useDispatch: jest.fn(),
	useRegistry: jest.fn(),
} ) );

jest.mock( '@wordpress/editor', () => ( {
	store: { name: 'core/editor' },
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	store: { name: 'core' },
} ) );

jest.mock( '@wordpress/notices', () => ( {
	store: { name: 'core/notices' },
} ) );

// Needs the real stores: `undo-during-save.spec.js` covers it.
jest.mock( '../../src/hooks/keepEditsDuringSave', () => () => () => {} );

const mockTouchRecent = jest.fn();
jest.mock( '../../src/hooks/useRecents', () => ( {
	useRecents: () => ( { touchRecent: mockTouchRecent } ),
} ) );

import { useSelect, useDispatch, useRegistry } from '@wordpress/data';
import useAutosave from '../../src/hooks/useAutosave';

const DEFAULT_STATE = {
	isDirty: false,
	isSaveable: true,
	isSaving: false,
	didSucceed: false,
	didFail: false,
	isPostLocked: false,
	postStatus: 'private',
	postTitle: '',
	currentPostId: 1,
	editedContent: '',
};

let editsReference = {};
let storeState = DEFAULT_STATE;

const getEditedPostContent = jest.fn( () => storeState.editedContent );
const editorSelectors = {
	isEditedPostDirty: () => storeState.isDirty,
	isEditedPostSaveable: () => storeState.isSaveable,
	isSavingPost: () => storeState.isSaving,
	didPostSaveRequestSucceed: () => storeState.didSucceed,
	didPostSaveRequestFail: () => storeState.didFail,
	isPostLocked: () => storeState.isPostLocked,
	getEditedPostContent,
	getCurrentPostId: () => storeState.currentPostId,
	getCurrentPostType: () => 'crtxt_document',
	getEditedPostAttribute: ( name ) => {
		if ( name === 'status' ) {
			return storeState.postStatus;
		}
		if ( name === 'title' ) {
			return storeState.postTitle;
		}
		return undefined;
	},
	getCurrentPostAttribute: ( name ) => {
		if ( name === 'status' ) {
			return storeState.postStatus;
		}
		if ( name === 'cortext_frozen' ) {
			return storeState.frozen ?? null;
		}
		return undefined;
	},
};
const coreDataSelectors = {
	getReferenceByDistinctEdits: () => editsReference,
	getLastEntitySaveError: () => storeState.saveError,
};

function selectStore( storeName ) {
	if ( storeName.name === 'core/editor' ) {
		return editorSelectors;
	}
	if ( storeName.name === 'core' ) {
		return coreDataSelectors;
	}
	return {};
}

function setStoreState( state ) {
	storeState = { ...DEFAULT_STATE, ...state };
	useSelect.mockImplementation( ( mapSelect ) => mapSelect( selectStore ) );
}

function simulateEdit() {
	editsReference = {};
}

function simulateFailedEditorSave( rerender, state = {} ) {
	act( () => {
		setStoreState( { ...state, isSaving: true, didFail: false } );
		rerender();
	} );
	act( () => {
		setStoreState( { ...state, isSaving: false, didFail: true } );
		rerender();
	} );
}

beforeEach( () => {
	jest.useFakeTimers();
	editsReference = {};
	setStoreState( {} );
	useRegistry.mockReturnValue( { select: selectStore } );
	useDispatch.mockReturnValue( {
		savePost: jest.fn(),
		editPost: jest.fn(),
		createErrorNotice: jest.fn(),
		createSuccessNotice: jest.fn(),
	} );
	mockTouchRecent.mockReset();
} );

afterEach( () => {
	jest.clearAllTimers();
	jest.useRealTimers();
	jest.clearAllMocks();
} );

describe( 'useAutosave: debounce', () => {
	it( 'does not save until DEBOUNCE_MS has elapsed after dirty', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true } );

		renderHook( () => useAutosave() );

		act( () => {
			jest.advanceTimersByTime( 799 );
		} );
		expect( savePost ).not.toHaveBeenCalled();

		act( () => {
			jest.advanceTimersByTime( 1 );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'resets the debounce timer on every edit during continuous typing', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true } );

		const { rerender } = renderHook( () => useAutosave() );

		// Simulate continuous typing: every 200ms a new edit lands,
		// each should reset the 800ms debounce timer.
		for ( let i = 0; i < 10; i++ ) {
			act( () => {
				jest.advanceTimersByTime( 200 );
			} );
			simulateEdit();
			setStoreState( { isDirty: true } );
			rerender();
		}

		// 2000ms of typing elapsed, but no save should have fired.
		expect( savePost ).not.toHaveBeenCalled();

		// Now stop typing. After 800ms the debounce fires.
		act( () => {
			jest.advanceTimersByTime( 800 );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'does not serialize post content while edits are selected', () => {
		setStoreState( { isDirty: true } );

		const { rerender } = renderHook( () => useAutosave() );

		for ( let i = 0; i < 5; i++ ) {
			simulateEdit();
			setStoreState( { isDirty: true } );
			rerender();
		}

		expect( getEditedPostContent ).not.toHaveBeenCalled();
	} );

	it( 'queues content changed during a save through the normal throttle', async () => {
		let resolveFirstSave;
		const savePost = jest
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						resolveFirstSave = resolve;
					} )
			)
			.mockResolvedValueOnce();
		const editPost = jest.fn( () => {
			storeState = { ...storeState, isDirty: true };
			simulateEdit();
		} );
		useDispatch.mockReturnValue( { savePost, editPost } );
		setStoreState( { isDirty: true, editedContent: 'compact' } );

		const { rerender } = renderHook( () =>
			useAutosave( { debounceMs: 0, minSaveIntervalMs: 2000 } )
		);

		act( () => {
			jest.advanceTimersByTime( 0 );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		act( () => {
			simulateEdit();
			setStoreState( {
				isDirty: true,
				isSaving: true,
				editedContent: 'comfortable',
			} );
			rerender();
		} );
		setStoreState( {
			isDirty: false,
			isSaving: false,
			editedContent: 'comfortable',
		} );
		await act( async () => {
			resolveFirstSave();
			await Promise.resolve();
			await Promise.resolve();
		} );

		expect( editPost ).toHaveBeenCalledWith(
			{ content: 'comfortable' },
			{ undoIgnore: true }
		);
		expect( getEditedPostContent ).toHaveBeenCalledTimes( 1 );
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		setStoreState( {
			isDirty: true,
			editedContent: 'comfortable',
		} );
		rerender();
		act( () => {
			jest.advanceTimersByTime( 1999 );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		act( () => {
			jest.advanceTimersByTime( 1 );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'does not retry content normalized by the server', async () => {
		let resolveSave;
		const savePost = jest.fn(
			() =>
				new Promise( ( resolve ) => {
					resolveSave = resolve;
				} )
		);
		const editPost = jest.fn();
		useDispatch.mockReturnValue( { savePost, editPost } );
		setStoreState( { isDirty: true, editedContent: 'before filter' } );

		const { rerender } = renderHook( () =>
			useAutosave( { debounceMs: 0, minSaveIntervalMs: 0 } )
		);
		act( () => {
			jest.advanceTimersByTime( 0 );
		} );

		setStoreState( {
			isDirty: false,
			isSaving: false,
			editedContent: 'after filter',
		} );
		rerender();
		await act( async () => {
			resolveSave();
			await Promise.resolve();
			await Promise.resolve();
		} );

		expect( savePost ).toHaveBeenCalledTimes( 1 );
		expect( editPost ).not.toHaveBeenCalled();
		expect( getEditedPostContent ).not.toHaveBeenCalled();
	} );

	it.each( [
		[ 'locked', { isPostLocked: true } ],
		[ 'trashed', { postStatus: 'trash' } ],
		[ 'not saveable', { isSaveable: false } ],
	] )(
		'does not retry in-flight edits after the post becomes %s',
		async ( _label, guardState ) => {
			let resolveSave;
			const savePost = jest.fn(
				() =>
					new Promise( ( resolve ) => {
						resolveSave = resolve;
					} )
			);
			const editPost = jest.fn();
			useDispatch.mockReturnValue( { savePost, editPost } );
			setStoreState( { isDirty: true, editedContent: 'first' } );

			const { rerender } = renderHook( () =>
				useAutosave( { debounceMs: 0, minSaveIntervalMs: 0 } )
			);
			act( () => {
				jest.advanceTimersByTime( 0 );
			} );

			simulateEdit();
			setStoreState( {
				isDirty: true,
				isSaving: false,
				editedContent: 'second',
				...guardState,
			} );
			rerender();
			await act( async () => {
				resolveSave();
				await Promise.resolve();
				await Promise.resolve();
			} );

			expect( savePost ).toHaveBeenCalledTimes( 1 );
			expect( editPost ).not.toHaveBeenCalled();
			expect( getEditedPostContent ).not.toHaveBeenCalled();
		}
	);

	it( 'skips save when not dirty', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: false } );

		renderHook( () => useAutosave() );

		act( () => {
			jest.advanceTimersByTime( 5000 );
		} );
		expect( savePost ).not.toHaveBeenCalled();
	} );

	it( 'skips save when not saveable', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true, isSaveable: false } );

		renderHook( () => useAutosave() );

		act( () => {
			jest.advanceTimersByTime( 5000 );
		} );
		expect( savePost ).not.toHaveBeenCalled();
	} );

	it( 'skips save while a save is already in flight', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true, isSaving: true } );

		renderHook( () => useAutosave() );

		act( () => {
			jest.advanceTimersByTime( 5000 );
		} );
		expect( savePost ).not.toHaveBeenCalled();
	} );

	it( 'skips save while the post is locked', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true, isPostLocked: true } );

		renderHook( () => useAutosave() );

		act( () => {
			jest.advanceTimersByTime( 5000 );
		} );
		expect( savePost ).not.toHaveBeenCalled();
	} );

	it( 'saves nothing while paused, even when flushed, and asks before leaving', async () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true } );

		const { result } = renderHook( () =>
			useAutosave( { isPaused: true } )
		);
		await act( async () => {
			jest.advanceTimersByTime( 5000 );
			await result.current.flushNow();
		} );
		const leave = new Event( 'beforeunload', { cancelable: true } );
		act( () => {
			window.dispatchEvent( leave );
		} );

		expect( savePost ).not.toHaveBeenCalled();
		expect( leave.defaultPrevented ).toBe( true );
	} );

	it( 'tries a failed save again once it is no longer paused', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( {
			savePost,
			createErrorNotice: jest.fn(),
		} );
		setStoreState( { isDirty: true } );
		const { rerender } = renderHook(
			( { isPaused } ) => useAutosave( { isPaused } ),
			{ initialProps: { isPaused: false } }
		);
		simulateFailedEditorSave( () => rerender( { isPaused: false } ), {
			isDirty: true,
		} );
		savePost.mockClear();

		rerender( { isPaused: true } );
		rerender( { isPaused: false } );
		act( () => {
			jest.advanceTimersByTime( 5000 );
		} );

		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'does not autosave a locked document', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( {
			isDirty: true,
			frozen: { frozen_at: '2026-11-19T10:00:00+00:00' },
		} );

		renderHook( () => useAutosave() );

		act( () => {
			jest.advanceTimersByTime( 5000 );
		} );
		expect( savePost ).not.toHaveBeenCalled();
	} );

	it( 'does not autosave an archived document', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( {
			isDirty: true,
			postStatus: 'crtxt_archived',
		} );

		renderHook( () => useAutosave() );

		act( () => {
			jest.advanceTimersByTime( 5000 );
		} );
		expect( savePost ).not.toHaveBeenCalled();
	} );

	it( 'does not retry the same failed edits right away', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( {
			savePost,
			editPost: jest.fn(),
			createErrorNotice: jest.fn(),
			createSuccessNotice: jest.fn(),
		} );
		setStoreState( { isDirty: true } );

		const { rerender } = renderHook( () => useAutosave() );
		simulateFailedEditorSave( rerender, { isDirty: true } );

		act( () => {
			jest.advanceTimersByTime( 5000 );
		} );
		expect( savePost ).not.toHaveBeenCalled();
	} );

	it( 'flushNow retries the same failed edits when explicitly requested', async () => {
		const savePost = jest.fn( () => {
			storeState = { ...storeState, didFail: false };
			return Promise.resolve();
		} );
		useDispatch.mockReturnValue( {
			savePost,
			editPost: jest.fn(),
			createErrorNotice: jest.fn(),
			createSuccessNotice: jest.fn(),
		} );
		setStoreState( { isDirty: true } );

		const { result, rerender } = renderHook( () => useAutosave() );
		simulateFailedEditorSave( rerender, { isDirty: true } );

		await act( async () => {
			await expect( result.current.flushNow() ).resolves.toBe( true );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'flushNow returns false when Core reports a REST failure', async () => {
		const savePost = jest.fn( () => {
			storeState = { ...storeState, didFail: true };
			return Promise.resolve();
		} );
		useDispatch.mockReturnValue( {
			savePost,
			editPost: jest.fn(),
			createErrorNotice: jest.fn(),
			createSuccessNotice: jest.fn(),
		} );
		setStoreState( { isDirty: true } );

		const { result } = renderHook( () => useAutosave() );

		await act( async () => {
			await expect( result.current.flushNow() ).resolves.toBe( false );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'retries after a failed save once the edits change', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( {
			savePost,
			editPost: jest.fn(),
			createErrorNotice: jest.fn(),
			createSuccessNotice: jest.fn(),
		} );
		setStoreState( { isDirty: true } );

		const { rerender } = renderHook( () => useAutosave() );
		simulateFailedEditorSave( rerender, { isDirty: true } );

		act( () => {
			jest.advanceTimersByTime( 5000 );
		} );
		expect( savePost ).not.toHaveBeenCalled();

		simulateEdit();
		setStoreState( { isDirty: true, didFail: true } );
		rerender();

		act( () => {
			jest.advanceTimersByTime( 800 );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );
} );

describe( 'useAutosave: retries after a failed save', () => {
	const fail = ( rerender ) =>
		simulateFailedEditorSave( rerender, { isDirty: true } );
	const wait = ( ms ) =>
		act( async () => void jest.advanceTimersByTime( ms ) );
	let savePost;

	beforeEach( () => {
		savePost = jest.fn();
		useDispatch.mockReturnValue( {
			savePost,
			editPost: jest.fn(),
			createErrorNotice: jest.fn(),
			createSuccessNotice: jest.fn(),
		} );
		setStoreState( { isDirty: true } );
	} );

	it( 'saves the same edits on its own, waiting longer each time', async () => {
		const { rerender } = renderHook( () => useAutosave() );

		for ( const seconds of [ 5, 10, 20, 40, 60, 60 ] ) {
			savePost.mockClear();
			fail( rerender );
			await wait( seconds * 1000 );
			expect( savePost ).not.toHaveBeenCalled();
			await wait( 2000 );
			expect( savePost ).toHaveBeenCalledTimes( 1 );
		}
	} );

	it( 'saves as soon as the connection is back', async () => {
		const { rerender } = renderHook( () => useAutosave() );
		fail( rerender );

		act( () => void window.dispatchEvent( new Event( 'online' ) ) );
		await wait( 800 );

		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'stops once a save works, and starts over with the next failure', async () => {
		const { rerender } = renderHook( () => useAutosave() );
		fail( rerender );
		fail( rerender );
		act( () => {
			setStoreState( { isSaving: true } );
			rerender();
		} );
		act( () => {
			setStoreState( { didSucceed: true } );
			rerender();
		} );
		savePost.mockClear();

		await wait( 120000 );
		expect( savePost ).not.toHaveBeenCalled();

		fail( rerender );
		await wait( 5000 );
		await wait( 2000 );
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'stops when the document changed somewhere else', async () => {
		const { rerender } = renderHook( () => useAutosave() );
		fail( rerender );
		simulateFailedEditorSave( rerender, {
			isDirty: true,
			saveError: { code: 'cortext_document_changed' },
		} );

		await wait( 120000 );
		act( () => void window.dispatchEvent( new Event( 'online' ) ) );
		await wait( 2000 );

		expect( savePost ).not.toHaveBeenCalled();
	} );

	it( 'starts over with the next failure after a refused save', async () => {
		const { rerender } = renderHook( () => useAutosave() );
		fail( rerender );
		fail( rerender );
		simulateFailedEditorSave( rerender, {
			isDirty: true,
			saveError: { code: 'cortext_document_changed' },
		} );

		fail( rerender );
		await wait( 5000 );
		await wait( 2000 );

		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it.each( [
		[ 403, 'rest_cannot_edit', 0 ],
		[ 404, 'rest_post_invalid_id', 0 ],
		[ 403, 'rest_cookie_invalid_nonce', 1 ],
		[ 408, 'invalid_json', 1 ],
		[ 429, 'invalid_json', 1 ],
		[ 503, 'invalid_json', 1 ],
	] )(
		'after a %i (%s) it tries again %i times',
		async ( httpStatus, code, times ) => {
			const { result, rerender } = renderHook( () => useAutosave() );
			simulateFailedEditorSave( rerender, {
				isDirty: true,
				saveError: { code, data: { status: httpStatus } },
			} );

			await wait( 5000 );
			act( () => void window.dispatchEvent( new Event( 'online' ) ) );
			await wait( 2000 );

			expect( savePost ).toHaveBeenCalledTimes( times );
			expect( result.current.status ).toBe( 'error' );
		}
	);

	it( 'still asks before leaving while it tries again', () => {
		const { rerender } = renderHook( () => useAutosave() );
		fail( rerender );
		act( () => {
			setStoreState( { isDirty: true, isSaving: true } );
			rerender();
		} );

		const event = new Event( 'beforeunload', { cancelable: true } );
		window.dispatchEvent( event );

		expect( event.defaultPrevented ).toBe( true );
	} );
} );

describe( 'useAutosave: throttle', () => {
	it( 'waits for the remainder of MIN_SAVE_INTERVAL after a recent save', async () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true } );

		const { rerender } = renderHook( () => useAutosave() );

		await act( async () => {
			jest.advanceTimersByTime( 800 );
			await Promise.resolve();
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		// Clean state, then dirty again 400ms later; throttle should delay
		// the next save to 2000 - 400 = 1600ms from the first save.
		setStoreState( { isDirty: false } );
		rerender();
		act( () => {
			jest.advanceTimersByTime( 400 );
		} );
		setStoreState( { isDirty: true } );
		rerender();

		act( () => {
			jest.advanceTimersByTime( 1599 );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		act( () => {
			jest.advanceTimersByTime( 1 );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 2 );
	} );
} );

describe( 'useAutosave: flush triggers', () => {
	it( 'flushes immediately on window blur', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true } );

		renderHook( () => useAutosave() );

		act( () => {
			window.dispatchEvent( new Event( 'blur' ) );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'flushes when document becomes hidden', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true } );

		renderHook( () => useAutosave() );

		Object.defineProperty( document, 'visibilityState', {
			configurable: true,
			get: () => 'hidden',
		} );

		try {
			act( () => {
				document.dispatchEvent( new Event( 'visibilitychange' ) );
			} );
			expect( savePost ).toHaveBeenCalledTimes( 1 );
		} finally {
			// Remove the instance-level override so the prototype's
			// default 'visible' getter takes over again.
			delete document.visibilityState;
		}
	} );

	it( 'does not flush on visibilitychange when document is visible', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true } );

		renderHook( () => useAutosave() );

		// jsdom's default visibilityState is 'visible'.
		act( () => {
			document.dispatchEvent( new Event( 'visibilitychange' ) );
		} );
		expect( savePost ).not.toHaveBeenCalled();
	} );

	it( 'flushes on unmount', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true } );

		const { unmount } = renderHook( () => useAutosave() );

		unmount();
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'does not flush on blur when not dirty', () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: false } );

		renderHook( () => useAutosave() );

		act( () => {
			window.dispatchEvent( new Event( 'blur' ) );
		} );
		expect( savePost ).not.toHaveBeenCalled();
	} );

	it( 'does not flush while the post is locked', async () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true, isPostLocked: true } );

		const { result } = renderHook( () => useAutosave() );

		let didFlush;
		await act( async () => {
			didFlush = await result.current.flushNow();
		} );

		expect( didFlush ).toBe( true );
		expect( savePost ).not.toHaveBeenCalled();
	} );

	it( 'does not flush an archived document', async () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( {
			isDirty: true,
			postStatus: 'crtxt_archived',
		} );

		const { result } = renderHook( () => useAutosave() );

		await act( async () => {
			await expect( result.current.flushNow() ).resolves.toBe( true );
		} );
		expect( savePost ).not.toHaveBeenCalled();
	} );

	it( 'prompts before unload when failed saves leave edits unsaved', () => {
		setStoreState( { isDirty: true } );

		const { rerender } = renderHook( () => useAutosave() );
		simulateFailedEditorSave( rerender, { isDirty: true } );

		const event = new Event( 'beforeunload', { cancelable: true } );
		act( () => {
			window.dispatchEvent( event );
		} );

		expect( event.defaultPrevented ).toBe( true );
	} );

	it( 'does not prompt before unload while saves are healthy', () => {
		setStoreState( { isDirty: true } );

		renderHook( () => useAutosave() );

		const event = new Event( 'beforeunload', { cancelable: true } );
		act( () => {
			window.dispatchEvent( event );
		} );

		expect( event.defaultPrevented ).toBe( false );
	} );

	it( 'does not prompt before unload without unsaved edits', () => {
		setStoreState( { isDirty: false, didFail: true } );

		renderHook( () => useAutosave() );

		const event = new Event( 'beforeunload', { cancelable: true } );
		act( () => {
			window.dispatchEvent( event );
		} );

		expect( event.defaultPrevented ).toBe( false );
	} );

	it( 'waits for an in-flight autosave instead of reporting failure', async () => {
		let resolveSave;
		const savePost = jest.fn(
			() =>
				new Promise( ( resolve ) => {
					resolveSave = resolve;
				} )
		);
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true } );

		const { result, rerender } = renderHook( () =>
			useAutosave( { debounceMs: 0, minSaveIntervalMs: 0 } )
		);

		act( () => {
			jest.advanceTimersByTime( 0 );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		const flushPromise = result.current.flushNow();
		act( () => {
			setStoreState( { isDirty: false } );
			rerender();
		} );

		await act( async () => {
			resolveSave();
			await expect( flushPromise ).resolves.toBe( true );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'flushes edits made while an autosave is in flight', async () => {
		let resolveFirstSave;
		const savePost = jest
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						resolveFirstSave = resolve;
					} )
			)
			.mockResolvedValueOnce();
		const editPost = jest.fn( () => {
			storeState = { ...storeState, isDirty: true };
			simulateEdit();
		} );
		useDispatch.mockReturnValue( { savePost, editPost } );
		setStoreState( { isDirty: true, editedContent: 'first' } );

		const { result, rerender } = renderHook( () =>
			useAutosave( { debounceMs: 0, minSaveIntervalMs: 0 } )
		);

		act( () => {
			jest.advanceTimersByTime( 0 );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		const flushPromise = result.current.flushNow();
		act( () => {
			simulateEdit();
			setStoreState( {
				isDirty: false,
				isSaving: false,
				editedContent: 'second',
			} );
			rerender();
		} );

		await act( async () => {
			resolveFirstSave();
			await expect( flushPromise ).resolves.toBe( true );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'keeps flushing until a save finishes without overlapping edits', async () => {
		const resolvers = [];
		const savePost = jest.fn(
			() =>
				new Promise( ( resolve ) => {
					resolvers.push( resolve );
				} )
		);
		const editPost = jest.fn( () => {
			storeState = { ...storeState, isDirty: true };
			simulateEdit();
		} );
		useDispatch.mockReturnValue( { savePost, editPost } );
		setStoreState( { isDirty: true, editedContent: 'first' } );

		const { result } = renderHook( () =>
			useAutosave( { minSaveIntervalMs: 0 } )
		);
		const flushPromise = result.current.flushNow();
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		simulateEdit();
		storeState = {
			...storeState,
			isDirty: false,
			editedContent: 'second',
		};
		await act( async () => {
			resolvers[ 0 ]();
			await Promise.resolve();
			await Promise.resolve();
		} );
		expect( savePost ).toHaveBeenCalledTimes( 2 );

		simulateEdit();
		storeState = {
			...storeState,
			isDirty: false,
			editedContent: 'third',
		};
		await act( async () => {
			resolvers[ 1 ]();
			await Promise.resolve();
			await Promise.resolve();
		} );
		expect( savePost ).toHaveBeenCalledTimes( 3 );

		storeState = { ...storeState, isDirty: false };
		await act( async () => {
			resolvers[ 2 ]();
			await expect( flushPromise ).resolves.toBe( true );
		} );

		expect( savePost ).toHaveBeenCalledTimes( 3 );
	} );

	it( 'saves what was typed during a save without waiting when a flush has no interval', async () => {
		let resolveFirstSave;
		const savePost = jest
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						resolveFirstSave = resolve;
					} )
			)
			.mockResolvedValueOnce();
		const editPost = jest.fn( () => {
			storeState = { ...storeState, isDirty: true };
			simulateEdit();
		} );
		useDispatch.mockReturnValue( { savePost, editPost } );
		setStoreState( { isDirty: true, editedContent: 'first' } );

		const { result } = renderHook( () =>
			useAutosave( { flushIntervalMs: 0 } )
		);
		const flushPromise = result.current.flushNow();
		simulateEdit();
		storeState = {
			...storeState,
			isDirty: false,
			editedContent: 'second',
		};
		await act( async () => {
			resolveFirstSave();
			await expect( flushPromise ).resolves.toBe( true );
		} );

		expect( savePost ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'throttles overlapping flush attempts to the minimum interval', async () => {
		let resolveFirstSave;
		const savePost = jest
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						resolveFirstSave = resolve;
					} )
			)
			.mockResolvedValueOnce();
		const editPost = jest.fn( () => {
			storeState = { ...storeState, isDirty: true };
			simulateEdit();
		} );
		useDispatch.mockReturnValue( { savePost, editPost } );
		setStoreState( { isDirty: true, editedContent: 'first' } );

		const { result } = renderHook( () =>
			useAutosave( { debounceMs: 0, minSaveIntervalMs: 2000 } )
		);
		const flushPromise = result.current.flushNow();
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		act( () => {
			jest.advanceTimersByTime( 500 );
		} );
		simulateEdit();
		storeState = {
			...storeState,
			isDirty: false,
			editedContent: 'second',
		};
		await act( async () => {
			resolveFirstSave();
			await Promise.resolve();
			await Promise.resolve();
		} );

		act( () => {
			jest.advanceTimersByTime( 1499 );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		await act( async () => {
			jest.advanceTimersByTime( 1 );
			await expect( flushPromise ).resolves.toBe( true );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'throttles a flush that joins an autosave with overlapping edits', async () => {
		let resolveFirstSave;
		const savePost = jest
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						resolveFirstSave = resolve;
					} )
			)
			.mockResolvedValueOnce();
		const editPost = jest.fn( () => {
			storeState = { ...storeState, isDirty: true };
			simulateEdit();
		} );
		useDispatch.mockReturnValue( { savePost, editPost } );
		setStoreState( { isDirty: true, editedContent: 'first' } );

		const { result, rerender } = renderHook( () =>
			useAutosave( { debounceMs: 0, minSaveIntervalMs: 2000 } )
		);
		act( () => {
			jest.advanceTimersByTime( 0 );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		const flushPromise = result.current.flushNow();
		act( () => {
			jest.advanceTimersByTime( 500 );
			simulateEdit();
			setStoreState( {
				isDirty: false,
				isSaving: false,
				editedContent: 'second',
			} );
			rerender();
		} );
		await act( async () => {
			resolveFirstSave();
			await Promise.resolve();
			await Promise.resolve();
		} );

		act( () => {
			jest.advanceTimersByTime( 1499 );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		await act( async () => {
			jest.advanceTimersByTime( 1 );
			await expect( flushPromise ).resolves.toBe( true );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'waits for a store-reported save before flushing remaining edits', async () => {
		const savePost = jest.fn();
		useDispatch.mockReturnValue( { savePost } );
		setStoreState( { isDirty: true, isSaving: true } );

		const { result, rerender } = renderHook( () =>
			useAutosave( { debounceMs: 0, minSaveIntervalMs: 0 } )
		);

		let didResolve = false;
		const flushPromise = result.current.flushNow().then( ( value ) => {
			didResolve = true;
			return value;
		} );

		await act( async () => {
			await Promise.resolve();
		} );
		expect( didResolve ).toBe( false );
		expect( savePost ).not.toHaveBeenCalled();

		act( () => {
			setStoreState( { isDirty: true, isSaving: false } );
			rerender();
		} );

		await expect( flushPromise ).resolves.toBe( true );
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'waits when another save starts between flush attempts', async () => {
		let resolveFirstSave;
		const savePost = jest
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						resolveFirstSave = resolve;
					} )
			)
			.mockResolvedValueOnce();
		const editPost = jest.fn( () => {
			storeState = { ...storeState, isDirty: true };
		} );
		useDispatch.mockReturnValue( { savePost, editPost } );
		setStoreState( { isDirty: true, editedContent: 'first' } );

		const { result, rerender } = renderHook( () =>
			useAutosave( { debounceMs: 0, minSaveIntervalMs: 0 } )
		);
		const flushPromise = result.current.flushNow();
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		act( () => {
			simulateEdit();
			setStoreState( {
				isDirty: false,
				isSaving: true,
				editedContent: 'second',
			} );
			rerender();
		} );
		await act( async () => {
			resolveFirstSave();
			await Promise.resolve();
			await Promise.resolve();
		} );
		expect( savePost ).toHaveBeenCalledTimes( 1 );

		act( () => {
			setStoreState( { isDirty: true, isSaving: false } );
			rerender();
		} );
		await act( async () => {
			await expect( flushPromise ).resolves.toBe( true );
		} );
		expect( savePost ).toHaveBeenCalledTimes( 2 );
	} );
} );

describe( 'useAutosave: status', () => {
	it( 'starts idle', () => {
		const { result } = renderHook( () => useAutosave() );

		expect( result.current.status ).toBe( 'idle' );
		expect( result.current.lastSavedAt ).toBeNull();
	} );

	it( 'reports saving while a save is in flight', () => {
		setStoreState( { isSaving: true } );

		const { result } = renderHook( () => useAutosave() );

		expect( result.current.status ).toBe( 'saving' );
	} );

	it( 'reports saved and captures lastSavedAt after a successful save', () => {
		setStoreState( { isSaving: true, currentPostId: 42 } );

		const { result, rerender } = renderHook( () => useAutosave() );

		act( () => {
			setStoreState( {
				isSaving: false,
				didSucceed: true,
				currentPostId: 42,
			} );
			rerender();
		} );

		expect( result.current.status ).toBe( 'saved' );
		expect( typeof result.current.lastSavedAt ).toBe( 'number' );
		expect( mockTouchRecent ).not.toHaveBeenCalled();
	} );

	it( 'touches the configured page recent after a successful save', () => {
		setStoreState( { isSaving: false, currentPostId: 42 } );

		const { rerender } = renderHook( () =>
			useAutosave( {
				recentTarget: { id: 42 },
			} )
		);

		act( () => {
			setStoreState( { isSaving: true, currentPostId: 42 } );
			rerender();
		} );
		act( () => {
			setStoreState( {
				isSaving: false,
				didSucceed: true,
				currentPostId: 42,
			} );
			rerender();
		} );

		expect( mockTouchRecent ).toHaveBeenCalledWith( {
			id: 42,
		} );
	} );

	it( 'touches the configured row recent after a successful save', () => {
		setStoreState( { isSaving: false, currentPostId: 42 } );

		const { rerender } = renderHook( () =>
			useAutosave( {
				recentTarget: { id: 42, collectionId: 9 },
			} )
		);

		act( () => {
			setStoreState( { isSaving: true, currentPostId: 42 } );
			rerender();
		} );
		act( () => {
			setStoreState( {
				isSaving: false,
				didSucceed: true,
				currentPostId: 42,
			} );
			rerender();
		} );

		expect( mockTouchRecent ).toHaveBeenCalledWith( {
			id: 42,
			collectionId: 9,
		} );
	} );

	it( 'does not touch recent when mounted with a stale didSucceed flag', () => {
		// Simulates opening a different row while the editor store still
		// reports the previous post's save as successful. Without a real
		// isSaving transition observed by this hook, the success belongs to
		// someone else and must not enter Recents.
		setStoreState( {
			isSaving: false,
			didSucceed: true,
			currentPostId: 42,
		} );

		renderHook( () =>
			useAutosave( {
				recentTarget: { id: 42, collectionId: 9 },
			} )
		);

		expect( mockTouchRecent ).not.toHaveBeenCalled();
	} );

	it( 'touches the recent target latched at save start, not the one swapped in mid-flight', () => {
		// Edit row A → save starts → user opens row B before the save
		// resolves. When the save lands, Recents must reflect A (which was
		// actually saved), not B (which the parent has since swapped in).
		const targetA = { id: 1, collectionId: 9 };
		const targetB = { id: 2, collectionId: 9 };

		setStoreState( { isSaving: false, currentPostId: 1 } );

		const { rerender } = renderHook( ( props ) => useAutosave( props ), {
			initialProps: { recentTarget: targetA },
		} );

		act( () => {
			setStoreState( { isSaving: true, currentPostId: 1 } );
			rerender( { recentTarget: targetA } );
		} );

		// Parent swaps in row B while the save for A is still in flight.
		act( () => {
			setStoreState( { isSaving: true, currentPostId: 1 } );
			rerender( { recentTarget: targetB } );
		} );

		// Save for A resolves.
		act( () => {
			setStoreState( {
				isSaving: false,
				didSucceed: true,
				currentPostId: 1,
			} );
			rerender( { recentTarget: targetB } );
		} );

		expect( mockTouchRecent ).toHaveBeenCalledTimes( 1 );
		expect( mockTouchRecent ).toHaveBeenCalledWith( targetA );
	} );

	it( 'does not touch recent when recentTarget changes without an intervening save', () => {
		setStoreState( {
			isSaving: false,
			didSucceed: true,
			currentPostId: 42,
		} );

		const { rerender } = renderHook( ( props ) => useAutosave( props ), {
			initialProps: {
				recentTarget: { id: 1, collectionId: 9 },
			},
		} );

		act( () => {
			rerender( {
				recentTarget: { id: 2, collectionId: 9 },
			} );
		} );

		expect( mockTouchRecent ).not.toHaveBeenCalled();
	} );

	it( 'reports error after a failed save', () => {
		setStoreState( {} );

		const { result, rerender } = renderHook( () => useAutosave() );
		simulateFailedEditorSave( rerender );

		expect( result.current.status ).toBe( 'error' );
	} );

	it( 'ignores a row mutation failure without blocking pending editor edits', () => {
		const savePost = jest.fn();
		const createErrorNotice = jest.fn();
		useDispatch.mockReturnValue( {
			savePost,
			editPost: jest.fn(),
			createErrorNotice,
			createSuccessNotice: jest.fn(),
		} );
		setStoreState( { isDirty: true } );

		const { result, rerender } = renderHook( () =>
			useAutosave( { debounceMs: 0, minSaveIntervalMs: 0 } )
		);

		// A direct core-data save updates the shared error selector, but it
		// does not run through the editor store's saving state.
		act( () => {
			setStoreState( { isDirty: true, didFail: true } );
			rerender();
		} );

		expect( result.current.status ).toBe( 'idle' );
		expect( createErrorNotice ).not.toHaveBeenCalled();

		act( () => {
			jest.advanceTimersByTime( 0 );
		} );

		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'recovers to saved when a later save succeeds', () => {
		setStoreState( {} );

		const { result, rerender } = renderHook( () => useAutosave() );
		simulateFailedEditorSave( rerender );
		expect( result.current.status ).toBe( 'error' );

		act( () => {
			setStoreState( { isSaving: true, didFail: false } );
			rerender();
		} );
		act( () => {
			setStoreState( { isSaving: false, didSucceed: true } );
			rerender();
		} );

		expect( result.current.status ).toBe( 'saved' );
	} );

	it( "leaves a save refused because the document changed to the lock's notice", () => {
		const savePost = jest.fn();
		const createErrorNotice = jest.fn();
		useDispatch.mockReturnValue( {
			savePost,
			editPost: jest.fn(),
			createErrorNotice,
			createSuccessNotice: jest.fn(),
		} );
		setStoreState( { isDirty: true } );
		const { result, rerender } = renderHook( () => useAutosave() );
		simulateFailedEditorSave( rerender, {
			isDirty: true,
			saveError: { code: 'cortext_document_changed' },
		} );
		savePost.mockClear();
		act( () => {
			jest.runOnlyPendingTimers();
		} );

		expect( result.current.status ).toBe( 'idle' );
		expect( createErrorNotice ).not.toHaveBeenCalled();
		expect( savePost ).not.toHaveBeenCalled();
	} );

	it( 'shows a dismissible snackbar when a save fails', () => {
		const createErrorNotice = jest.fn();
		useDispatch.mockReturnValue( {
			savePost: jest.fn(),
			editPost: jest.fn(),
			createErrorNotice,
			createSuccessNotice: jest.fn(),
		} );
		setStoreState( {} );

		const { rerender } = renderHook( () => useAutosave() );
		simulateFailedEditorSave( rerender );

		expect( createErrorNotice ).toHaveBeenCalledWith(
			expect.any( String ),
			expect.objectContaining( {
				type: 'snackbar',
				id: 'cortext-autosave-error',
				explicitDismiss: true,
			} )
		);
	} );

	it( 'does not reopen the snackbar while retries keep failing', () => {
		const createErrorNotice = jest.fn();
		useDispatch.mockReturnValue( {
			savePost: jest.fn(),
			editPost: jest.fn(),
			createErrorNotice,
			createSuccessNotice: jest.fn(),
		} );
		setStoreState( {} );

		const { rerender } = renderHook( () => useAutosave() );
		simulateFailedEditorSave( rerender );
		expect( createErrorNotice ).toHaveBeenCalledTimes( 1 );

		// A background retry starts and fails again. Without the latch, the
		// snackbar would open again on every cycle.
		act( () => {
			setStoreState( { isSaving: true, didFail: false } );
			rerender();
		} );
		act( () => {
			setStoreState( { isSaving: false, didFail: true } );
			rerender();
		} );

		expect( createErrorNotice ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'swaps the failure snackbar for a short success snackbar after recovery', () => {
		const createSuccessNotice = jest.fn();
		useDispatch.mockReturnValue( {
			savePost: jest.fn(),
			editPost: jest.fn(),
			createErrorNotice: jest.fn(),
			createSuccessNotice,
		} );
		setStoreState( {} );

		const { rerender } = renderHook( () => useAutosave() );
		simulateFailedEditorSave( rerender );

		act( () => {
			setStoreState( { isSaving: true, didFail: false } );
			rerender();
		} );
		act( () => {
			setStoreState( { isSaving: false, didSucceed: true } );
			rerender();
		} );

		// Reusing the failure notice id swaps it in place. Omitting
		// explicitDismiss lets SnackbarList fade out the success message.
		expect( createSuccessNotice ).toHaveBeenCalledWith(
			expect.any( String ),
			expect.objectContaining( {
				id: 'cortext-autosave-error',
				type: 'snackbar',
			} )
		);
		expect(
			createSuccessNotice.mock.calls[ 0 ][ 1 ].explicitDismiss
		).toBeUndefined();
	} );

	it( 'does not announce success on a normal save with no prior failure', () => {
		const createSuccessNotice = jest.fn();
		useDispatch.mockReturnValue( {
			savePost: jest.fn(),
			editPost: jest.fn(),
			createErrorNotice: jest.fn(),
			createSuccessNotice,
		} );
		setStoreState( { isSaving: true } );

		const { rerender } = renderHook( () => useAutosave() );

		act( () => {
			setStoreState( { isSaving: false, didSucceed: true } );
			rerender();
		} );

		expect( createSuccessNotice ).not.toHaveBeenCalled();
	} );

	it( 'resets status when the current post id changes', () => {
		setStoreState( { currentPostId: 1 } );

		const { result, rerender } = renderHook( () => useAutosave() );
		simulateFailedEditorSave( rerender, { currentPostId: 1 } );
		expect( result.current.status ).toBe( 'error' );

		act( () => {
			setStoreState( { didFail: false, currentPostId: 2 } );
			rerender();
		} );

		expect( result.current.status ).toBe( 'idle' );
		expect( result.current.lastSavedAt ).toBeNull();
	} );
} );

describe( 'useAutosave: auto-draft promotion', () => {
	it( 'promotes auto-draft to private before saving when title is non-empty', () => {
		const savePost = jest.fn();
		const editPost = jest.fn();
		useDispatch.mockReturnValue( { savePost, editPost } );
		setStoreState( {
			isDirty: true,
			postStatus: 'draft',
			postTitle: 'About Us',
		} );

		renderHook( () => useAutosave() );

		act( () => {
			jest.advanceTimersByTime( 800 );
		} );

		expect( editPost ).toHaveBeenCalledWith( { status: 'private' } );
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'does not promote when title is empty', () => {
		const savePost = jest.fn();
		const editPost = jest.fn();
		useDispatch.mockReturnValue( { savePost, editPost } );
		setStoreState( {
			isDirty: true,
			postStatus: 'draft',
			postTitle: '',
		} );

		renderHook( () => useAutosave() );

		act( () => {
			jest.advanceTimersByTime( 800 );
		} );

		expect( editPost ).not.toHaveBeenCalled();
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'does not promote when title is whitespace only', () => {
		const savePost = jest.fn();
		const editPost = jest.fn();
		useDispatch.mockReturnValue( { savePost, editPost } );
		setStoreState( {
			isDirty: true,
			postStatus: 'draft',
			postTitle: '   ',
		} );

		renderHook( () => useAutosave() );

		act( () => {
			jest.advanceTimersByTime( 800 );
		} );

		expect( editPost ).not.toHaveBeenCalled();
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'does not promote when status is already private', () => {
		const savePost = jest.fn();
		const editPost = jest.fn();
		useDispatch.mockReturnValue( { savePost, editPost } );
		setStoreState( {
			isDirty: true,
			postStatus: 'private',
			postTitle: 'About Us',
		} );

		renderHook( () => useAutosave() );

		act( () => {
			jest.advanceTimersByTime( 800 );
		} );

		expect( editPost ).not.toHaveBeenCalled();
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'promotes on flush triggers (blur)', () => {
		const savePost = jest.fn();
		const editPost = jest.fn();
		useDispatch.mockReturnValue( { savePost, editPost } );
		setStoreState( {
			isDirty: true,
			postStatus: 'draft',
			postTitle: 'Team',
		} );

		renderHook( () => useAutosave() );

		act( () => {
			window.dispatchEvent( new Event( 'blur' ) );
		} );

		expect( editPost ).toHaveBeenCalledWith( { status: 'private' } );
		expect( savePost ).toHaveBeenCalledTimes( 1 );
	} );
} );
