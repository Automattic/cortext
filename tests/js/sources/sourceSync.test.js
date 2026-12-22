/**
 * Tests for `src/sources/sourceSync.js`: when a synced collection syncs on
 * its own, and that one loop runs per collection.
 */

import { act, renderHook, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

const mockInvalidateResolution = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	dispatch: () => ( { invalidateResolution: mockInvalidateResolution } ),
	select: () => ( {
		getEntityRecord: () => ( { meta: { cortext_fields: [ 3, 4 ] } } ),
	} ),
} ) );

jest.mock( '@wordpress/core-data', () => ( { store: 'core' } ) );

import apiFetch from '@wordpress/api-fetch';

import {
	shouldSyncOnOpen,
	syncCollection,
	useSourceSync,
} from '../../../src/sources/sourceSync';
import { COLLECTION_ROWS_CHANGED_EVENT } from '../../../src/hooks/rowInvalidation';

const NOW = Date.parse( '2026-12-08T12:00:00Z' );

function source( overrides ) {
	return {
		type: 'fake',
		name: 'Fake',
		label: 'Fake one',
		url: '',
		synced_at: '2026-12-08T11:50:00Z',
		error: '',
		can_sync: true,
		stale_after: 300,
		is_owner: true,
		...overrides,
	};
}

describe( 'shouldSyncOnOpen', () => {
	it( 'syncs a collection that never synced', () => {
		expect( shouldSyncOnOpen( source( { synced_at: '' } ), NOW ) ).toBe(
			true
		);
		expect(
			shouldSyncOnOpen( source( { synced_at: '', stale_after: 0 } ), NOW )
		).toBe( true );
	} );

	it( 'syncs once the last sync is older than the source allows', () => {
		expect( shouldSyncOnOpen( source(), NOW ) ).toBe( true );
		expect(
			shouldSyncOnOpen(
				source( { synced_at: '2026-12-08T11:58:00Z' } ),
				NOW
			)
		).toBe( false );
	} );

	it( 'leaves a source that keeps its rows current on its own', () => {
		expect( shouldSyncOnOpen( source( { stale_after: 0 } ), NOW ) ).toBe(
			false
		);
	} );

	it( 'leaves a collection whose connection is gone', () => {
		expect(
			shouldSyncOnOpen(
				source( { can_sync: false, synced_at: '' } ),
				NOW
			)
		).toBe( false );
	} );

	it( 'leaves anything that is not a synced collection', () => {
		expect( shouldSyncOnOpen( null, NOW ) ).toBe( false );
	} );
} );

describe( 'syncCollection', () => {
	beforeEach( () => {
		apiFetch.mockReset();
		mockInvalidateResolution.mockReset();
	} );

	it( 'runs one loop per collection, however many ask', async () => {
		apiFetch
			.mockResolvedValueOnce( { done: false, counts: {} } )
			.mockResolvedValueOnce( {
				done: true,
				synced_at: '2026-12-08T12:00:00Z',
				counts: { created: 2, updated: 0, trashed: 0, left: 0 },
			} );
		const onRowsChanged = jest.fn();
		window.addEventListener( COLLECTION_ROWS_CHANGED_EVENT, onRowsChanged );

		const first = syncCollection( 7 );
		const second = syncCollection( 7 );
		expect( second ).toBe( first );
		await expect( first ).resolves.toMatchObject( { done: true } );

		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/collections/7/sync',
			method: 'POST',
			data: { full: false },
		} );
		expect( onRowsChanged ).toHaveBeenCalledTimes( 1 );
		expect( mockInvalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecord',
			[ 'postType', 'crtxt_document', 7 ]
		);
		window.removeEventListener(
			COLLECTION_ROWS_CHANGED_EVENT,
			onRowsChanged
		);
	} );

	it( 'shows what each tick brought in while a long sync runs', async () => {
		apiFetch
			.mockResolvedValueOnce( {
				done: false,
				counts: { created: 50, updated: 0, trashed: 0, left: 0 },
			} )
			.mockResolvedValueOnce( {
				done: false,
				counts: { created: 50, updated: 0, trashed: 0, left: 0 },
			} )
			.mockResolvedValueOnce( {
				done: true,
				synced_at: '2026-12-08T12:00:00Z',
				counts: { created: 80, updated: 0, trashed: 0, left: 0 },
			} );
		const onRowsChanged = jest.fn();
		window.addEventListener( COLLECTION_ROWS_CHANGED_EVENT, onRowsChanged );

		await syncCollection( 11 );

		// After the first tick, not after the second (nothing new), and at
		// the end.
		expect( onRowsChanged ).toHaveBeenCalledTimes( 2 );
		window.removeEventListener(
			COLLECTION_ROWS_CHANGED_EVENT,
			onRowsChanged
		);
	} );

	it( 'leaves the rows alone when nothing changed', async () => {
		apiFetch.mockResolvedValueOnce( {
			done: true,
			synced_at: '2026-12-08T12:00:00Z',
			counts: { created: 0, updated: 0, trashed: 0, left: 0 },
		} );
		const onRowsChanged = jest.fn();
		window.addEventListener( COLLECTION_ROWS_CHANGED_EVENT, onRowsChanged );

		await syncCollection( 8 );

		expect( onRowsChanged ).not.toHaveBeenCalled();
		window.removeEventListener(
			COLLECTION_ROWS_CHANGED_EVENT,
			onRowsChanged
		);
	} );

	it( 'starts a full sync asked for during another once that one ends', async () => {
		let finishFirst;
		apiFetch
			.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						finishFirst = () =>
							resolve( { done: true, counts: {} } );
					} )
			)
			.mockResolvedValueOnce( { done: true, counts: {} } );

		const first = syncCollection( 9 );
		const full = syncCollection( 9, { full: true } );
		expect( full ).not.toBe( first );
		await waitFor( () => expect( finishFirst ).toBeDefined() );
		finishFirst();
		await full;

		expect( apiFetch.mock.calls.map( ( [ call ] ) => call.data ) ).toEqual(
			[ { full: false }, { full: true } ]
		);
	} );
} );

describe( 'useSourceSync', () => {
	beforeEach( () => {
		apiFetch.mockReset();
		window.cortextSettings = {
			experiments: { 'synced-collections': true },
		};
	} );

	afterEach( () => {
		delete window.cortextSettings;
	} );

	it( 'syncs a stale collection when it opens, once for two panes', async () => {
		apiFetch.mockResolvedValue( {
			done: true,
			synced_at: '2026-12-08T12:00:00Z',
			counts: {},
		} );
		const collection = {
			id: 21,
			cortext_source: source( { synced_at: '' } ),
		};

		const first = renderHook( () => useSourceSync( collection ) );
		renderHook( () => useSourceSync( collection ) );

		await waitFor( () =>
			expect( first.result.current.syncedAt ).toBe(
				'2026-12-08T12:00:00Z'
			)
		);
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( first.result.current.isSyncing ).toBe( false );
	} );

	it( 'shows why a sync failed', async () => {
		apiFetch.mockRejectedValue( {
			data: { status: 409 },
			message: 'The connection is gone.',
		} );
		const collection = {
			id: 22,
			cortext_source: source( { synced_at: '' } ),
		};

		const { result } = renderHook( () => useSourceSync( collection ) );

		await waitFor( () =>
			expect( result.current.error ).toBe( 'The connection is gone.' )
		);
	} );

	it( 'does nothing with the experiment off', async () => {
		window.cortextSettings = { experiments: {} };
		const collection = {
			id: 23,
			cortext_source: source( { synced_at: '' } ),
		};

		const { result } = renderHook( () => useSourceSync( collection ) );
		act( () => result.current.refresh() );

		expect( apiFetch ).not.toHaveBeenCalled();
	} );
} );
