import { act, renderHook, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import useCollectionViews from '../../../src/hooks/useCollectionViews';
import {
	addNamedView,
	createDefaultViewConfig,
	renameActiveView,
} from '../../../src/components/collectionViewConfig';

const PATH = '/cortext/v1/collections/7/views';

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise( ( onResolve, onReject ) => {
		resolve = onResolve;
		reject = onReject;
	} );
	return { promise, resolve, reject };
}

async function renderLoaded( stored = createDefaultViewConfig() ) {
	apiFetch.mockResolvedValueOnce( stored );
	const hook = renderHook( () => useCollectionViews( 7 ) );
	await waitFor( () =>
		expect( hook.result.current.isLoading ).toBe( false )
	);
	return hook;
}

beforeEach( () => {
	jest.resetAllMocks();
} );

it( 'loads the stored views', async () => {
	const stored = renameActiveView( createDefaultViewConfig(), 'Backlog' );
	const { result } = await renderLoaded( stored );

	expect( apiFetch ).toHaveBeenCalledWith( { path: PATH } );
	expect( result.current.isLoading ).toBe( false );
	expect( result.current.viewConfig.view_list[ 0 ].title ).toBe( 'Backlog' );
} );

it( 'sends only the latest change while a save is in flight', async () => {
	const { result } = await renderLoaded();
	const firstSave = deferred();
	apiFetch.mockImplementation( ( { data } ) =>
		apiFetch.mock.calls.length === 2 ? firstSave.promise : data
	);

	const first = renameActiveView( createDefaultViewConfig(), 'First' );
	const second = renameActiveView( createDefaultViewConfig(), 'Second' );
	const latest = addNamedView( second );
	act( () => {
		result.current.saveViewConfig( first );
		result.current.saveViewConfig( second );
		result.current.saveViewConfig( latest );
	} );

	// The view changes show at once, before any save finishes.
	expect( result.current.viewConfig.view_list ).toHaveLength( 2 );

	await act( async () => firstSave.resolve( first ) );
	await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 3 ) );

	const saves = apiFetch.mock.calls
		.slice( 1 )
		.map( ( [ request ] ) => request );
	expect( saves.map( ( request ) => request.method ) ).toEqual( [
		'PUT',
		'PUT',
	] );
	expect( saves[ 0 ].data.view_list[ 0 ].title ).toBe( 'First' );
	expect( saves[ 1 ].data.view_list ).toHaveLength( 2 );
	// The stale response to the first save doesn't replace the newer views.
	expect( result.current.viewConfig.view_list ).toHaveLength( 2 );
} );

it( 'reports a failed save and keeps the views on screen', async () => {
	const { result } = await renderLoaded();
	const error = { message: 'Unlock this document before editing it.' };
	apiFetch.mockRejectedValueOnce( error );

	const renamed = renameActiveView( createDefaultViewConfig(), 'Renamed' );
	await act( async () => {
		await result.current.saveViewConfig( renamed );
	} );

	await waitFor( () => expect( result.current.saveError ).toBe( error ) );
	expect( result.current.viewConfig.view_list[ 0 ].title ).toBe( 'Renamed' );
} );

it( 'falls back to the default views when they cannot be loaded', async () => {
	const error = { message: 'Collection not found.' };
	apiFetch.mockRejectedValueOnce( error );

	const { result } = renderHook( () => useCollectionViews( 7 ) );

	await waitFor( () => expect( result.current.error ).toBe( error ) );
	expect( result.current.isLoading ).toBe( false );
	expect( result.current.viewConfig ).toEqual( createDefaultViewConfig() );
} );
