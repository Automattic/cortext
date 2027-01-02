import { act, renderHook, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

jest.mock( '@wordpress/data', () => ( {
	useDispatch: jest.fn(),
	useRegistry: jest.fn(),
	useSelect: jest.fn(),
} ) );

jest.mock( '@wordpress/editor', () => ( {
	store: { name: 'core/editor' },
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	store: { name: 'core' },
} ) );

// Not reset between tests: the hook adds its heartbeat handlers once and
// keeps them, as it does in the app.
const mockHeartbeatActions = {};
jest.mock( '@wordpress/hooks', () => ( {
	addAction: jest.fn( ( hookName, namespace, callback ) => {
		if ( ! mockHeartbeatActions[ hookName ] ) {
			mockHeartbeatActions[ hookName ] = {};
		}
		mockHeartbeatActions[ hookName ][ namespace ] = callback;
	} ),
	removeAction: jest.fn( ( hookName, namespace ) => {
		delete mockHeartbeatActions[ hookName ]?.[ namespace ];
	} ),
} ) );

jest.mock( '../../../src/templates/actions', () => ( {
	refreshTemplateLists: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import { useDispatch, useRegistry, useSelect } from '@wordpress/data';
import { createContext, useContext } from '@wordpress/element';
import usePostLock from '../../../src/hooks/usePostLock';
import { refreshTemplateLists } from '../../../src/templates/actions';

const HEARTBEAT_KEY = 'cortext-refresh-post-locks';

const postLockUtils = {
	ajaxUrl: 'https://example.test/wp-admin/admin-ajax.php',
	nonce: 'lock-nonce',
	unlockNonce: 'unlock-nonce',
};

// Lets a test give each mounted instance its own editor dispatch, the way the
// page and a peeked row each have their own editor.
const InstanceEditorContext = createContext( null );

let editorState;
let mockAutosave;
let coreState;
let mockClearEntityRecordEdits;
let mockEditEntityRecord;
let notifyCore;
let mockReceiveEntityRecords;
let mockUpdatePostLock;
let originalWp;

const mockRegistry = {
	select: () => ( {
		getEntityRecordNonTransientEdits: () => coreState.edits,
		getRawEntityRecord: () => coreState.record,
		isSavingEntityRecord: () => coreState.isSaving,
	} ),
	subscribe: ( callback ) => {
		notifyCore = callback;
		return () => {};
	},
};

function installDataMocks() {
	useRegistry.mockReturnValue( mockRegistry );
	useDispatch.mockImplementation( ( store ) => {
		if ( store.name === 'core/editor' ) {
			return (
				useContext( InstanceEditorContext ) ?? {
					autosave: mockAutosave,
					updatePostLock: mockUpdatePostLock,
				}
			);
		}

		return {
			clearEntityRecordEdits: mockClearEntityRecordEdits,
			editEntityRecord: mockEditEntityRecord,
			receiveEntityRecords: mockReceiveEntityRecords,
		};
	} );

	useSelect.mockImplementation( ( mapSelect ) =>
		mapSelect( ( store ) => {
			if ( store.name === 'core/editor' ) {
				return {
					getActivePostLock: () => editorState.activePostLock,
					getEditorSettings: () => ( {
						postLockUtils: editorState.postLockUtils,
					} ),
					getPostLockUser: () => editorState.user,
					isPostLocked: () => editorState.isLocked,
					isPostLockTakeover: () => editorState.isTakeover,
				};
			}

			return {};
		} )
	);
}

function receivePostLock( lock ) {
	editorState = {
		...editorState,
		activePostLock: lock.activePostLock ?? null,
		isLocked: !! lock.isLocked,
		isTakeover: !! lock.isTakeover,
		user: lock.user ?? null,
	};
}

function heartbeatCallback( hookName ) {
	return Object.values( mockHeartbeatActions[ hookName ] ?? {} )[ 0 ];
}

beforeEach( () => {
	originalWp = window.wp;
	editorState = {
		activePostLock: null,
		isLocked: false,
		isTakeover: false,
		postLockUtils,
		user: null,
	};
	coreState = {
		edits: {},
		isSaving: false,
		record: { id: 7, cortext_fingerprint: 'old', meta: {} },
	};
	mockAutosave = jest.fn();
	mockEditEntityRecord = jest.fn();
	mockClearEntityRecordEdits = jest.fn();
	mockReceiveEntityRecords = jest.fn();
	mockUpdatePostLock = jest.fn( receivePostLock );
	apiFetch.mockReset();
	installDataMocks();
	globalThis.cortextEditorSettings = { postLockUtils };
	Object.defineProperty( window.navigator, 'sendBeacon', {
		configurable: true,
		value: jest.fn(),
	} );
} );

afterEach( () => {
	if ( originalWp === undefined ) {
		delete window.wp;
	} else {
		window.wp = originalWp;
	}
	delete globalThis.cortextEditorSettings;
	jest.restoreAllMocks();
	jest.clearAllMocks();
} );

it( 'locks the document on mount', async () => {
	apiFetch.mockResolvedValue( {
		postLock: { isLocked: false, activePostLock: '100:1' },
		postLockUtils,
	} );

	const { result } = renderHook( () =>
		usePostLock( { postId: 7, postType: 'crtxt_document' } )
	);

	expect( result.current.isReadOnly ).toBe( true );

	await waitFor( () =>
		expect( mockUpdatePostLock ).toHaveBeenCalledWith( {
			isLocked: false,
			activePostLock: '100:1',
		} )
	);
	expect( apiFetch ).toHaveBeenCalledWith( {
		path: '/cortext/v1/documents/7/lock',
		method: 'POST',
		data: { fingerprint: 'old' },
	} );
} );

it( 'keeps the document read-only when someone else has the lock', async () => {
	apiFetch.mockResolvedValue( {
		postLock: {
			isLocked: true,
			user: { name: 'Current Editor', avatar: 'avatar.png' },
		},
		postLockUtils,
	} );

	const { result, rerender } = renderHook( () =>
		usePostLock( { postId: 7, postType: 'crtxt_document' } )
	);

	await waitFor( () =>
		expect( mockUpdatePostLock ).toHaveBeenCalledWith( {
			isLocked: true,
			user: { name: 'Current Editor', avatar: 'avatar.png' },
		} )
	);
	rerender();

	expect( result.current.isLocked ).toBe( true );
	expect( result.current.isReadOnly ).toBe( true );
	expect( result.current.user.name ).toBe( 'Current Editor' );
} );

it( 'refreshes our lock through heartbeat', async () => {
	apiFetch.mockResolvedValue( {
		postLock: { isLocked: false, activePostLock: '100:1' },
		postLockUtils,
	} );

	const { rerender } = renderHook( () =>
		usePostLock( { postId: 7, postType: 'crtxt_document' } )
	);

	await waitFor( () =>
		expect( mockUpdatePostLock ).toHaveBeenCalledWith( {
			isLocked: false,
			activePostLock: '100:1',
		} )
	);
	rerender();

	const sent = {};
	act( () => heartbeatCallback( 'heartbeat.send' )( sent ) );
	expect( sent[ HEARTBEAT_KEY ] ).toEqual( [
		{
			lock: '100:1',
			post_id: 7,
		},
	] );

	act( () =>
		heartbeatCallback( 'heartbeat.tick' )( {
			[ HEARTBEAT_KEY ]: [ { post_id: 7, new_lock: '110:1' } ],
		} )
	);
	expect( mockUpdatePostLock ).toHaveBeenLastCalledWith( {
		isLocked: false,
		activePostLock: '110:1',
	} );
} );

it( 'nudges heartbeat while holding a visible lock', async () => {
	const connectNow = jest.fn();
	let nudgeHeartbeat;
	const setIntervalSpy = jest
		.spyOn( window, 'setInterval' )
		.mockImplementation( ( callback ) => {
			nudgeHeartbeat = callback;
			return 123;
		} );
	const clearIntervalSpy = jest
		.spyOn( window, 'clearInterval' )
		.mockImplementation( () => {} );
	window.wp = {
		...( originalWp ?? {} ),
		heartbeat: {
			...( originalWp?.heartbeat ?? {} ),
			connectNow,
		},
	};
	apiFetch.mockResolvedValue( {
		postLock: { isLocked: false, activePostLock: '100:1' },
		postLockUtils,
	} );

	const { unmount } = renderHook( () =>
		usePostLock( { postId: 7, postType: 'crtxt_document' } )
	);

	await act( async () => {
		await Promise.resolve();
		await Promise.resolve();
	} );
	expect( mockUpdatePostLock ).toHaveBeenCalledWith( {
		isLocked: false,
		activePostLock: '100:1',
	} );
	expect( setIntervalSpy ).toHaveBeenCalledWith(
		expect.any( Function ),
		5000
	);

	act( () => nudgeHeartbeat() );

	expect( connectNow ).toHaveBeenCalledTimes( 1 );

	unmount();

	expect( clearIntervalSpy ).toHaveBeenCalledWith( 123 );
} );

it( 'becomes read-only when heartbeat says someone took over', async () => {
	apiFetch.mockResolvedValue( {
		postLock: { isLocked: false, activePostLock: '100:1' },
		postLockUtils,
	} );

	renderHook( () =>
		usePostLock( { postId: 7, postType: 'crtxt_document' } )
	);

	await waitFor( () =>
		expect( mockUpdatePostLock ).toHaveBeenCalledWith( {
			isLocked: false,
			activePostLock: '100:1',
		} )
	);

	act( () =>
		heartbeatCallback( 'heartbeat.tick' )( {
			[ HEARTBEAT_KEY ]: [
				{
					post_id: 7,
					lock_error: {
						name: 'Second Editor',
						avatar_src_2x: 'second.png',
					},
				},
			],
		} )
	);

	expect( mockAutosave ).toHaveBeenCalledTimes( 1 );
	expect( mockUpdatePostLock ).toHaveBeenLastCalledWith( {
		isLocked: true,
		isTakeover: true,
		user: { name: 'Second Editor', avatar: 'second.png' },
	} );
} );

it( 'releases its lock on unmount', async () => {
	const sendBeacon = jest.fn();
	Object.defineProperty( window.navigator, 'sendBeacon', {
		configurable: true,
		value: sendBeacon,
	} );
	apiFetch.mockResolvedValue( {
		postLock: { isLocked: false, activePostLock: '100:1' },
		postLockUtils,
	} );

	const { rerender, unmount } = renderHook( () =>
		usePostLock( { postId: 7, postType: 'crtxt_document' } )
	);

	await waitFor( () =>
		expect( mockUpdatePostLock ).toHaveBeenCalledWith( {
			isLocked: false,
			activePostLock: '100:1',
		} )
	);
	rerender();
	unmount();

	expect( sendBeacon ).toHaveBeenCalledTimes( 1 );
	const [ url, body ] = sendBeacon.mock.calls[ 0 ];
	expect( url ).toBe( postLockUtils.ajaxUrl );
	expect( body.get( 'action' ) ).toBe( 'wp-remove-post-lock' );
	expect( body.get( 'post_ID' ) ).toBe( '7' );
	expect( body.get( 'active_post_lock' ) ).toBe( '100:1' );
} );

it( 'releases its lock when editing becomes disabled', async () => {
	const sendBeacon = jest.fn();
	Object.defineProperty( window.navigator, 'sendBeacon', {
		configurable: true,
		value: sendBeacon,
	} );
	apiFetch.mockResolvedValue( {
		postLock: { isLocked: false, activePostLock: '100:1' },
		postLockUtils,
	} );

	const { rerender } = renderHook(
		( { enabled } ) =>
			usePostLock( {
				postId: 7,
				postType: 'crtxt_document',
				enabled,
			} ),
		{ initialProps: { enabled: true } }
	);

	await waitFor( () =>
		expect( mockUpdatePostLock ).toHaveBeenCalledWith( {
			isLocked: false,
			activePostLock: '100:1',
		} )
	);

	await act( async () => rerender( { enabled: false } ) );

	expect( sendBeacon ).toHaveBeenCalledTimes( 1 );
	expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	expect( mockUpdatePostLock ).toHaveBeenLastCalledWith( {
		isLocked: false,
	} );
} );

it( "releases the previous document's lock when navigating", async () => {
	const sendBeacon = jest.fn();
	Object.defineProperty( window.navigator, 'sendBeacon', {
		configurable: true,
		value: sendBeacon,
	} );
	apiFetch
		.mockResolvedValueOnce( {
			postLock: { isLocked: false, activePostLock: '100:1' },
			postLockUtils,
		} )
		.mockResolvedValueOnce( {
			postLock: { isLocked: false, activePostLock: '200:1' },
			postLockUtils,
		} );

	const { rerender } = renderHook(
		( { postId } ) => usePostLock( { postId, postType: 'crtxt_document' } ),
		{ initialProps: { postId: 7 } }
	);

	await waitFor( () =>
		expect( mockUpdatePostLock ).toHaveBeenCalledWith( {
			isLocked: false,
			activePostLock: '100:1',
		} )
	);

	await act( async () => {
		rerender( { postId: 8 } );
	} );

	expect( sendBeacon ).toHaveBeenCalledTimes( 1 );
	const [ url, body ] = sendBeacon.mock.calls[ 0 ];
	expect( url ).toBe( postLockUtils.ajaxUrl );
	expect( body.get( 'action' ) ).toBe( 'wp-remove-post-lock' );
	expect( body.get( 'post_ID' ) ).toBe( '7' );
	expect( body.get( 'active_post_lock' ) ).toBe( '100:1' );
	await waitFor( () =>
		expect( mockUpdatePostLock ).toHaveBeenCalledWith( {
			isLocked: false,
			activePostLock: '200:1',
		} )
	);
} );

it( 'keeps the document read-only when the lock check fails', async () => {
	apiFetch.mockRejectedValue( new Error( 'No connection' ) );

	const { result } = renderHook( () =>
		usePostLock( { postId: 7, postType: 'crtxt_document' } )
	);

	await waitFor( () =>
		expect( result.current.error ).toBe( 'No connection' )
	);
	expect( result.current.isReadOnly ).toBe( true );
} );

it( 'clears a lock error while disabled and reacquires when enabled again', async () => {
	apiFetch.mockRejectedValueOnce(
		new Error( 'Archived documents cannot lock' )
	);

	const { result, rerender } = renderHook(
		( { enabled } ) =>
			usePostLock( {
				enabled,
				postId: 7,
				postType: 'crtxt_document',
			} ),
		{ initialProps: { enabled: true } }
	);

	await waitFor( () =>
		expect( result.current.error ).toBe( 'Archived documents cannot lock' )
	);

	act( () => rerender( { enabled: false } ) );
	await waitFor( () => expect( result.current.error ).toBeNull() );

	apiFetch.mockResolvedValueOnce( {
		postLock: { isLocked: false, activePostLock: '120:1' },
		postLockUtils,
	} );
	act( () => rerender( { enabled: true } ) );

	await waitFor( () =>
		expect( mockUpdatePostLock ).toHaveBeenLastCalledWith( {
			isLocked: false,
			activePostLock: '120:1',
		} )
	);
	expect( apiFetch ).toHaveBeenCalledTimes( 2 );
} );

it( 'takes over in-app and reloads the fresh post', async () => {
	apiFetch
		.mockResolvedValueOnce( {
			postLock: {
				isLocked: true,
				user: { name: 'Current Editor' },
			},
			postLockUtils,
		} )
		.mockResolvedValueOnce( {
			post: { id: 7, type: 'crtxt_document', title: { raw: 'Fresh' } },
			postLock: { isLocked: false, activePostLock: '120:2' },
			postLockUtils,
		} );

	const { result } = renderHook( () =>
		usePostLock( { postId: 7, postType: 'crtxt_document' } )
	);

	await waitFor( () =>
		expect( mockUpdatePostLock ).toHaveBeenCalledWith( {
			isLocked: true,
			user: { name: 'Current Editor' },
		} )
	);

	await act( async () => {
		await result.current.takeOver();
	} );

	expect( apiFetch ).toHaveBeenLastCalledWith( {
		path: '/cortext/v1/documents/7/lock',
		method: 'POST',
		data: { fingerprint: 'old', force: true },
	} );
	expect( mockReceiveEntityRecords ).toHaveBeenCalledWith(
		'postType',
		'crtxt_document',
		[ { id: 7, type: 'crtxt_document', title: { raw: 'Fresh' } } ],
		undefined,
		true
	);
	expect( mockClearEntityRecordEdits ).toHaveBeenCalledWith(
		'postType',
		'crtxt_document',
		7
	);
	expect(
		mockClearEntityRecordEdits.mock.invocationCallOrder[ 0 ]
	).toBeLessThan( mockReceiveEntityRecords.mock.invocationCallOrder[ 0 ] );
	expect( mockUpdatePostLock ).toHaveBeenLastCalledWith( {
		isLocked: false,
		activePostLock: '120:2',
	} );
} );

function renderLockFor( postId, editor ) {
	return renderHook(
		() => usePostLock( { postId, postType: 'crtxt_document' } ),
		{
			wrapper: ( { children } ) => (
				<InstanceEditorContext.Provider value={ editor }>
					{ children }
				</InstanceEditorContext.Provider>
			),
		}
	);
}

function lockResponse( activePostLock ) {
	return {
		postLock: { isLocked: false, activePostLock },
		postLockUtils,
	};
}

describe( 'with a page and a peeked row open', () => {
	let page;
	let row;

	beforeEach( async () => {
		page = { autosave: jest.fn(), updatePostLock: jest.fn() };
		row = { autosave: jest.fn(), updatePostLock: jest.fn() };
		apiFetch.mockImplementation( ( { path } ) =>
			Promise.resolve(
				lockResponse( path.includes( '/7/' ) ? '100:1' : '200:1' )
			)
		);

		renderLockFor( 7, page );
		renderLockFor( 8, row );

		// Both lock requests resolve on the next microtasks.
		await act( async () => {
			await Promise.resolve();
			await Promise.resolve();
		} );
	} );

	it( 'refreshes both locks in every heartbeat', () => {
		const sent = {};
		act( () => heartbeatCallback( 'heartbeat.send' )( sent ) );

		expect( sent[ HEARTBEAT_KEY ] ).toEqual( [
			{ post_id: 7, lock: '100:1' },
			{ post_id: 8, lock: '200:1' },
		] );
	} );

	it( "takes over only the row when the row's lock is lost", () => {
		page.updatePostLock.mockClear();

		act( () =>
			heartbeatCallback( 'heartbeat.tick' )( {
				[ HEARTBEAT_KEY ]: [
					{ post_id: 7, new_lock: '110:1' },
					{ post_id: 8, lock_error: { name: 'Second Editor' } },
				],
			} )
		);

		expect( row.autosave ).toHaveBeenCalledTimes( 1 );
		expect( row.updatePostLock ).toHaveBeenLastCalledWith( {
			isLocked: true,
			isTakeover: true,
			user: { name: 'Second Editor', avatar: undefined },
		} );
		expect( page.autosave ).not.toHaveBeenCalled();
		expect( page.updatePostLock ).toHaveBeenCalledTimes( 1 );
		expect( page.updatePostLock ).toHaveBeenCalledWith( {
			isLocked: false,
			activePostLock: '110:1',
		} );

		const sent = {};
		act( () => heartbeatCallback( 'heartbeat.send' )( sent ) );
		expect( sent[ HEARTBEAT_KEY ] ).toEqual( [
			{ post_id: 7, lock: '110:1' },
		] );
	} );
} );

it( 'releases a lock that arrives after navigating away', async () => {
	const sendBeacon = jest.fn();
	Object.defineProperty( window.navigator, 'sendBeacon', {
		configurable: true,
		value: sendBeacon,
	} );
	let resolveFirstLock;
	apiFetch
		.mockImplementationOnce(
			() =>
				new Promise( ( resolve ) => {
					resolveFirstLock = resolve;
				} )
		)
		.mockResolvedValueOnce( lockResponse( '200:1' ) );

	const { rerender } = renderHook(
		( { postId } ) => usePostLock( { postId, postType: 'crtxt_document' } ),
		{ initialProps: { postId: 7 } }
	);

	await act( async () => {
		rerender( { postId: 8 } );
	} );
	expect( sendBeacon ).not.toHaveBeenCalled();

	await act( async () => {
		resolveFirstLock( lockResponse( '100:1' ) );
	} );

	expect( sendBeacon ).toHaveBeenCalledTimes( 1 );
	const [ , body ] = sendBeacon.mock.calls[ 0 ];
	expect( body.get( 'post_ID' ) ).toBe( '7' );
	expect( body.get( 'active_post_lock' ) ).toBe( '100:1' );
	expect( mockUpdatePostLock ).not.toHaveBeenCalledWith( {
		isLocked: false,
		activePostLock: '100:1',
	} );
} );

function deferredLock() {
	let resolve;
	const promise = new Promise( ( done ) => {
		resolve = done;
	} );
	return { promise, resolve: ( lock ) => resolve( lockResponse( lock ) ) };
}

function mockBeacon() {
	const sendBeacon = jest.fn();
	Object.defineProperty( window.navigator, 'sendBeacon', {
		configurable: true,
		value: sendBeacon,
	} );
	return sendBeacon;
}

function releasedLocks( sendBeacon ) {
	return sendBeacon.mock.calls.map( ( [ , body ] ) => [
		body.get( 'post_ID' ),
		body.get( 'active_post_lock' ),
	] );
}

it( 'releases a lock the heartbeat renewed after the user left the post', async () => {
	const sendBeacon = mockBeacon();
	apiFetch
		.mockResolvedValueOnce( lockResponse( '100:1' ) )
		.mockResolvedValueOnce( lockResponse( '200:1' ) );
	const { rerender } = renderHook(
		( { postId } ) => usePostLock( { postId, postType: 'crtxt_document' } ),
		{ initialProps: { postId: 7 } }
	);
	await waitFor( () =>
		expect( mockUpdatePostLock ).toHaveBeenCalledWith( {
			isLocked: false,
			activePostLock: '100:1',
		} )
	);

	// The heartbeat leaves with the lock on 7, then the user moves to 8.
	act( () => heartbeatCallback( 'heartbeat.send' )( {} ) );
	await act( async () => {
		rerender( { postId: 8 } );
	} );
	act( () =>
		heartbeatCallback( 'heartbeat.tick' )( {
			[ HEARTBEAT_KEY ]: [ { post_id: 7, new_lock: '110:1' } ],
		} )
	);

	expect( releasedLocks( sendBeacon ) ).toEqual( [
		[ '7', '100:1' ],
		[ '7', '110:1' ],
	] );
	expect( sendBeacon.mock.calls[ 1 ][ 1 ].get( '_wpnonce' ) ).toBe(
		'unlock-nonce'
	);
} );

it( 'keeps a late lock that another instance holds', async () => {
	const sendBeacon = mockBeacon();
	const late = deferredLock();
	apiFetch
		.mockResolvedValueOnce( lockResponse( '100:1' ) )
		.mockImplementationOnce( () => late.promise )
		.mockResolvedValueOnce( lockResponse( '900:1' ) );

	renderHook( () =>
		usePostLock( { postId: 7, postType: 'crtxt_document' } )
	);
	await waitFor( () =>
		expect( mockUpdatePostLock ).toHaveBeenCalledWith( {
			isLocked: false,
			activePostLock: '100:1',
		} )
	);
	const { rerender } = renderHook(
		( { postId } ) => usePostLock( { postId, postType: 'crtxt_document' } ),
		{ initialProps: { postId: 7 } }
	);
	await act( async () => {
		rerender( { postId: 9 } );
	} );

	await act( async () => {
		late.resolve( '100:1' );
	} );

	expect( releasedLocks( sendBeacon ) ).toEqual( [] );
} );

it( 'releases only the post left behind when navigating away and back', async () => {
	const sendBeacon = mockBeacon();
	const first = deferredLock();
	const second = deferredLock();
	apiFetch
		.mockImplementationOnce( () => first.promise )
		.mockImplementationOnce( () => second.promise )
		.mockResolvedValueOnce( lockResponse( '300:1' ) );

	const { rerender } = renderHook(
		( { postId } ) => usePostLock( { postId, postType: 'crtxt_document' } ),
		{ initialProps: { postId: 7 } }
	);
	await act( async () => {
		rerender( { postId: 8 } );
	} );
	await act( async () => {
		rerender( { postId: 7 } );
	} );

	await act( async () => {
		first.resolve( '100:1' );
		second.resolve( '200:1' );
	} );

	expect( releasedLocks( sendBeacon ) ).toEqual( [ [ '8', '200:1' ] ] );
} );

describe( 'when the document changed elsewhere', () => {
	const postLock = { isLocked: false, activePostLock: '100:1' };
	const newer = {
		id: 7,
		type: 'crtxt_document',
		cortext_fingerprint: 'new',
		title: { raw: 'Newer' },
		meta: { a: 'elsewhere', b: '' },
	};
	const render = async () => {
		const hook = renderHook( () =>
			usePostLock( { postId: 7, postType: 'crtxt_document' } )
		);
		await act( async () => {} );
		return hook;
	};

	it( 'sends the fingerprint of its copy, and keeps the copy when it matches', async () => {
		apiFetch.mockResolvedValue( { postLock, postLockUtils } );
		const { result } = await render();

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/7/lock',
			method: 'POST',
			data: { fingerprint: 'old' },
		} );
		expect( mockReceiveEntityRecords ).not.toHaveBeenCalled();
		expect( result.current.isReadOnly ).toBe( false );
	} );

	it( 'takes the newer document before it can be edited', async () => {
		apiFetch.mockResolvedValue( { post: newer, postLock, postLockUtils } );
		const { result } = await render();

		expect( mockClearEntityRecordEdits ).toHaveBeenCalled();
		expect( mockReceiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			[ newer ],
			undefined,
			true
		);
		expect( result.current.hasConflict ).toBe( false );
		expect( result.current.isReadOnly ).toBe( false );
	} );

	it( 'waits for its own save, and asks again when one ended meanwhile', async () => {
		coreState.isSaving = true;
		apiFetch
			.mockImplementationOnce( async () => {
				coreState.record = {
					...coreState.record,
					cortext_fingerprint: 'saved here',
				};
				return { post: newer, postLock, postLockUtils };
			} )
			.mockResolvedValueOnce( { postLock, postLockUtils } );
		const { result } = await render();
		expect( apiFetch ).not.toHaveBeenCalled();

		coreState.isSaving = false;
		await act( async () => notifyCore() );

		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( apiFetch ).toHaveBeenLastCalledWith(
			expect.objectContaining( { data: { fingerprint: 'saved here' } } )
		);
		expect( mockReceiveEntityRecords ).not.toHaveBeenCalled();
		expect( result.current.isReadOnly ).toBe( false );
	} );

	it( 'asks after the server refused to save a property', async () => {
		apiFetch.mockResolvedValue( { postLock, postLockUtils } );
		const { result } = await render();

		mockEditEntityRecord.mockImplementation( ( kind, name, id, edits ) => {
			coreState.edits = edits;
		} );
		apiFetch.mockResolvedValue( { post: newer, postLock, postLockUtils } );
		const report = ( id ) =>
			act( async () => {
				window.dispatchEvent(
					new CustomEvent( 'cortext-document-changed', {
						detail: { id, meta: { a: 'mine' } },
					} )
				);
			} );
		await report( 8 );
		expect( mockEditEntityRecord ).not.toHaveBeenCalled();
		await report( 7 );

		expect( coreState.edits ).toEqual( { meta: { a: 'mine' } } );
		expect( result.current.hasConflict ).toBe( true );
		expect( mockReceiveEntityRecords ).not.toHaveBeenCalled();
	} );

	it( 'takes the newer document when coming back to the tab, without blocking it', async () => {
		apiFetch.mockResolvedValue( { postLock, postLockUtils } );
		const { result } = await render();

		let answer;
		apiFetch.mockReturnValue(
			new Promise( ( resolve ) => {
				answer = resolve;
			} )
		);
		act( () => {
			document.dispatchEvent( new Event( 'visibilitychange' ) );
		} );
		expect( result.current.isReadOnly ).toBe( false );
		await act( async () =>
			answer( { post: newer, postLock, postLockUtils } )
		);
		expect( mockReceiveEntityRecords ).toHaveBeenCalled();
		expect( result.current.isReadOnly ).toBe( false );
	} );

	describe( 'and there are unsaved changes here', () => {
		beforeEach( () => {
			coreState.record.meta = { a: 'old', b: '' };
			coreState.edits = { meta: { a: 'old', b: 'mine' } };
			apiFetch.mockResolvedValue( {
				post: newer,
				postLock,
				postLockUtils,
			} );
		} );

		it( 'stays read-only and saves nothing until asked', async () => {
			const { result } = await render();

			expect( result.current ).toMatchObject( {
				hasConflict: true,
				isReadOnly: true,
			} );
			expect( mockClearEntityRecordEdits ).not.toHaveBeenCalled();
			expect( mockReceiveEntityRecords ).not.toHaveBeenCalled();
		} );

		it( 'keeps only what changed here, once the other version is kept', async () => {
			const { result } = await render();
			apiFetch.mockResolvedValue( { postLock, postLockUtils } );
			await act( () => result.current.keepUnsavedChanges() );

			expect( apiFetch ).toHaveBeenLastCalledWith(
				expect.objectContaining( {
					data: { fingerprint: 'new', keep_version: true },
				} )
			);
			expect( mockEditEntityRecord ).toHaveBeenCalledWith(
				'postType',
				'crtxt_document',
				7,
				{ meta: { a: 'elsewhere', b: 'mine' } },
				{ undoIgnore: true }
			);
			expect( mockClearEntityRecordEdits ).not.toHaveBeenCalled();
			expect( result.current.isReadOnly ).toBe( false );
		} );

		it( 'keeps asking when the other version could not be kept', async () => {
			const { result } = await render();
			apiFetch.mockRejectedValue( new Error( 'Offline' ) );
			await act( () => result.current.keepUnsavedChanges() );

			expect( result.current ).toMatchObject( {
				error: 'Offline',
				hasConflict: true,
				isReadOnly: true,
			} );
			expect( mockReceiveEntityRecords ).not.toHaveBeenCalled();
		} );

		it( 'takes the newer document when they are discarded', async () => {
			const { result } = await render();
			act( () => result.current.discardUnsavedChanges() );

			expect( mockClearEntityRecordEdits ).toHaveBeenCalled();
			expect( mockReceiveEntityRecords ).toHaveBeenCalled();
			expect( result.current.isReadOnly ).toBe( false );
		} );
	} );

	describe( 'and it is a template', () => {
		const KEY = 'cortext_template_field_values';
		const newerTemplate = {
			...newer,
			type: 'crtxt_template',
			meta: { [ KEY ]: { city: 'Porto', owner: '' } },
		};
		const renderTemplate = async () => {
			const hook = renderHook( () =>
				usePostLock( { postId: 7, postType: 'crtxt_template' } )
			);
			await act( async () => {} );
			return hook;
		};
		beforeEach( () => {
			refreshTemplateLists.mockClear();
			coreState.record.meta = { [ KEY ]: { city: 'Lisbon', owner: '' } };
			apiFetch.mockResolvedValue( {
				post: newerTemplate,
				postLock,
				postLockUtils,
			} );
		} );

		it( 'joins two different properties without asking', async () => {
			coreState.edits = {
				meta: { [ KEY ]: { city: 'Lisbon', owner: 'Ada' } },
			};
			const { result } = await renderTemplate();

			expect( mockEditEntityRecord ).toHaveBeenCalledWith(
				'postType',
				'crtxt_template',
				7,
				{ meta: { [ KEY ]: { city: 'Porto', owner: 'Ada' } } },
				{ undoIgnore: true }
			);
			expect( result.current ).toMatchObject( {
				hasConflict: false,
				isReadOnly: false,
			} );
			expect( refreshTemplateLists ).not.toHaveBeenCalled();
		} );

		it( 'asks about the same property, and lists the copy of the other version', async () => {
			coreState.edits = {
				meta: { [ KEY ]: { city: 'Braga', owner: '' } },
			};
			const { result } = await renderTemplate();
			expect( result.current.hasConflict ).toBe( true );

			apiFetch.mockResolvedValue( { postLock, postLockUtils } );
			await act( () => result.current.keepUnsavedChanges() );

			expect( mockEditEntityRecord ).toHaveBeenCalledWith(
				'postType',
				'crtxt_template',
				7,
				{ meta: { [ KEY ]: { city: 'Braga', owner: '' } } },
				{ undoIgnore: true }
			);
			expect( refreshTemplateLists ).toHaveBeenCalledTimes( 1 );
			expect( result.current.hasConflict ).toBe( false );
		} );
	} );
} );
