import { act, renderHook } from '@testing-library/react';

const mockGetEntityRecord = jest.fn( async () => ( {} ) );
jest.mock( '@wordpress/data', () => ( {
	resolveSelect: () => ( { getEntityRecord: mockGetEntityRecord } ),
} ) );

import {
	ActiveEditorProvider,
	PendingSavesScope,
	useActiveEditor,
	useEditorsLocked,
	useScopedPendingSaves,
} from '../../../src/components/ActiveEditorContext';
import { trackPendingWrites } from '../../../src/utils/pendingWrites';

function wrapper( { children } ) {
	return <ActiveEditorProvider>{ children }</ActiveEditorProvider>;
}

describe( 'ActiveEditorProvider', () => {
	it( 'flushes the registered canvas and peek editors', async () => {
		const flushCanvas = jest.fn().mockResolvedValue( true );
		const flushPeek = jest.fn().mockResolvedValue( true );
		const { result } = renderHook( () => useActiveEditor(), { wrapper } );

		act( () => {
			result.current.registerActiveEditor( { flush: flushCanvas } );
			result.current.registerPeekEditor( { flush: flushPeek } );
		} );

		await expect( result.current.flushActiveEditor() ).resolves.toBe(
			true
		);
		expect( flushCanvas ).toHaveBeenCalledTimes( 1 );
		expect( flushPeek ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'reports a failed editor flush and clears an unmounted editor', async () => {
		const flush = jest.fn().mockResolvedValue( false );
		const { result } = renderHook( () => useActiveEditor(), { wrapper } );

		act( () => {
			result.current.registerActiveEditor( { flush } );
		} );
		await expect( result.current.flushActiveEditor() ).resolves.toBe(
			false
		);

		act( () => result.current.registerActiveEditor( null ) );
		await expect( result.current.flushActiveEditor() ).resolves.toBe(
			true
		);
		expect( flush ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'saves everything before the desktop app quits, even after a failure', async () => {
		const flushCanvas = jest.fn().mockResolvedValue( false );
		const flushPeek = jest.fn().mockRejectedValue( new Error( 'No' ) );
		const flushProperties = jest.fn().mockResolvedValue( true );
		const { result, unmount } = renderHook( () => useActiveEditor(), {
			wrapper,
		} );
		act( () => {
			result.current.registerActiveEditor( { flush: flushCanvas } );
			result.current.registerPeekEditor( { flush: flushPeek } );
			result.current.registerPendingSaves( flushProperties );
		} );
		const input = document.body.appendChild(
			document.createElement( 'input' )
		);
		let finishRename;
		let isSaved = false;
		input.addEventListener( 'blur', () =>
			trackPendingWrites(
				{ method: 'POST' },
				() =>
					new Promise( ( resolve ) => {
						finishRename = resolve;
					} )
			)
		);
		input.focus();

		const saved = window.cortextSaveBeforeQuit().then( () => {
			isSaved = true;
		} );
		await new Promise( ( resolve ) => setTimeout( resolve, 10 ) );
		expect( flushCanvas ).toHaveBeenCalledTimes( 1 );
		expect( flushPeek ).toHaveBeenCalledTimes( 1 );
		expect( flushProperties ).toHaveBeenCalledTimes( 1 );
		expect( isSaved ).toBe( false );

		finishRename();
		await saved;
		input.remove();
		unmount();
		expect( window.cortextSaveBeforeQuit ).toBeUndefined();
	} );

	it( 'waits for registered pending saves and reports their failure', async () => {
		const flushSaves = jest.fn().mockResolvedValue( false );
		const { result } = renderHook( () => useActiveEditor(), { wrapper } );

		let unregister;
		act( () => {
			unregister = result.current.registerPendingSaves( flushSaves );
		} );
		await expect( result.current.flushActiveEditor() ).resolves.toBe(
			false
		);

		act( () => unregister() );
		await expect( result.current.flushActiveEditor() ).resolves.toBe(
			true
		);
		expect( flushSaves ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'locks the editors until every overlapping lock is released', () => {
		const { result } = renderHook(
			() => ( { api: useActiveEditor(), isLocked: useEditorsLocked() } ),
			{ wrapper }
		);
		const { api } = result.current;
		expect( result.current.isLocked ).toBe( false );

		let unlockFirst;
		let unlockSecond;
		act( () => {
			unlockFirst = api.lockEditors();
			unlockSecond = api.lockEditors();
		} );
		expect( result.current.isLocked ).toBe( true );

		act( () => {
			unlockFirst();
			unlockFirst();
		} );
		expect( result.current.isLocked ).toBe( true );
		// Locking does not hand consumers of the editor API a new value.
		expect( result.current.api ).toBe( api );

		act( () => unlockSecond() );
		expect( result.current.isLocked ).toBe( false );
	} );

	it( 'waits only for the open editors showing one of the given documents', async () => {
		mockGetEntityRecord.mockClear();
		const { result } = renderHook( () => useActiveEditor(), { wrapper } );
		act( () => {
			result.current.registerActiveEditor( {
				postId: 10,
				postType: 'crtxt_document',
			} );
			result.current.registerPeekEditor( {
				postId: 20,
				postType: 'crtxt_document',
			} );
		} );

		await result.current.waitForOpenDocuments( [ '10', 30 ] );

		expect( mockGetEntityRecord ).toHaveBeenCalledTimes( 1 );
		expect( mockGetEntityRecord ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			10
		);
	} );
} );

describe( 'PendingSavesScope', () => {
	function scopedWrapper( { children } ) {
		return (
			<ActiveEditorProvider>
				<PendingSavesScope>{ children }</PendingSavesScope>
			</ActiveEditorProvider>
		);
	}

	it( 'keeps the saves registered inside to itself, and the rest from above', async () => {
		const save = jest.fn().mockResolvedValue( false );
		const { result } = renderHook(
			() => ( {
				scoped: useActiveEditor(),
				flushScoped: useScopedPendingSaves(),
				isLocked: useEditorsLocked(),
			} ),
			{ wrapper: scopedWrapper }
		);

		act( () => {
			result.current.scoped.registerPendingSaves( save );
		} );

		await expect( result.current.flushScoped() ).resolves.toBe( false );
		expect( save ).toHaveBeenCalledTimes( 1 );
		// The app-level flush doesn't reach the scope.
		await expect( result.current.scoped.flushActiveEditor() ).resolves.toBe(
			true
		);
		expect( save ).toHaveBeenCalledTimes( 1 );

		// Locking still reaches the editors above.
		act( () => {
			result.current.scoped.lockEditors();
		} );
		expect( result.current.isLocked ).toBe( true );
	} );
} );
