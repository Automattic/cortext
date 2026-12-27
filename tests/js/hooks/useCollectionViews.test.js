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
	deleteActiveView,
	normalizeViewConfig,
	renameActiveView,
	setActiveView,
	updateActiveView,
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

// A server that keeps the views the way the REST endpoint does.
function fakeServer( initial ) {
	const server = { views: normalizeViewConfig( initial ), version: 1 };
	const answer = () => ( {
		...server.views,
		version: `v${ server.version }`,
	} );
	apiFetch.mockImplementation( async ( { method, data } ) => {
		if ( method !== 'PUT' ) {
			return answer();
		}
		if ( data.version !== `v${ server.version }` ) {
			throw {
				code: 'cortext_collection_views_changed',
				data: { status: 409, views: answer() },
			};
		}
		server.save( data );
		return answer();
	} );
	server.save = ( config ) => {
		server.views = normalizeViewConfig( config );
		server.version += 1;
	};
	return server;
}

async function openSession() {
	const hook = renderHook( () => useCollectionViews( 7 ) );
	await waitFor( () =>
		expect( hook.result.current.isLoading ).toBe( false )
	);
	return {
		hook,
		change: ( update, options ) =>
			act( async () => {
				await hook.result.current.saveViewConfig(
					update( hook.result.current.viewConfig ),
					options
				);
			} ),
	};
}

const titles = ( config ) => config.view_list.map( ( { title } ) => title );
const sortBy = ( field ) => ( config ) =>
	updateActiveView( config, {
		...config.view_list[ 0 ].view,
		sort: { field, direction: 'asc' },
	} );

describe( 'two sessions on the same views', () => {
	it( 'keeps the view the other session added', async () => {
		const server = fakeServer( createDefaultViewConfig() );
		const first = await openSession();
		const second = await openSession();

		await first.change( ( config ) =>
			addNamedView( config, { title: 'Theirs' } )
		);
		await second.change( ( config ) => renameActiveView( config, 'Mine' ) );

		expect( titles( server.views ) ).toEqual( [ 'Mine', 'Theirs' ] );
		expect( titles( second.hook.result.current.viewConfig ) ).toEqual( [
			'Mine',
			'Theirs',
		] );
		expect( second.hook.result.current.merge.overwritten ).toEqual( [] );
	} );

	it( 'keeps both views added under the same slug', async () => {
		const server = fakeServer( createDefaultViewConfig() );
		const first = await openSession();
		const second = await openSession();

		await first.change( ( config ) =>
			addNamedView( config, { title: 'Theirs' } )
		);
		await second.change( ( config ) =>
			addNamedView( config, { title: 'Mine' } )
		);

		expect( titles( server.views ).sort() ).toEqual( [
			'Mine',
			'Table',
			'Theirs',
		] );
		expect( second.hook.result.current.merge.renamed ).toEqual( {
			'view-1': 'view-2',
		} );
	} );

	it( 'keeps the later change to the same view and hands back the other one', async () => {
		const server = fakeServer( createDefaultViewConfig() );
		const first = await openSession();
		const second = await openSession();

		await first.change( sortBy( 'field-1' ) );
		await second.change( sortBy( 'field-2' ) );

		expect( server.views.view_list[ 0 ].view.sort.field ).toBe( 'field-2' );
		const { overwritten } = second.hook.result.current.merge;
		expect( overwritten ).toHaveLength( 1 );
		expect( overwritten[ 0 ].view.sort.field ).toBe( 'field-1' );
	} );

	it( 'gives way with a change nobody made', async () => {
		const server = fakeServer( createDefaultViewConfig() );
		const first = await openSession();
		const second = await openSession();

		await first.change( sortBy( 'field-1' ) );
		await second.change( sortBy( 'field-2' ), { automatic: true } );

		expect( server.views.view_list[ 0 ].view.sort.field ).toBe( 'field-1' );
		expect( second.hook.result.current.merge.overwritten ).toEqual( [] );
	} );

	it( 'loses no view when one side deletes what the other changed', async () => {
		const start = setActiveView(
			addNamedView( createDefaultViewConfig(), { title: 'Second' } ),
			'default'
		);
		const server = fakeServer( start );
		const first = await openSession();
		const second = await openSession();

		await first.change( sortBy( 'field-1' ) );
		await second.change( deleteActiveView );
		expect( titles( server.views ) ).toEqual( [ 'Table', 'Second' ] );
		expect( second.hook.result.current.merge.kept ).toHaveLength( 1 );

		await second.change( deleteActiveView );
		expect( titles( server.views ) ).toEqual( [ 'Second' ] );
		await first.change( sortBy( 'field-3' ) );
		expect( titles( server.views ) ).toEqual( [ 'Table', 'Second' ] );
		expect( first.hook.result.current.merge.restored ).toHaveLength( 1 );
	} );

	it( 'does not take its own save with a lost answer for someone else’s', async () => {
		const server = fakeServer( createDefaultViewConfig() );
		const session = await openSession();
		const answer = apiFetch.getMockImplementation();
		apiFetch.mockImplementationOnce( async ( request ) => {
			await answer( request );
			throw { code: 'fetch_error', message: 'Offline' };
		} );

		await session.change( sortBy( 'field-1' ) );
		await session.change( sortBy( 'field-2' ) );

		expect( server.views.view_list[ 0 ].view.sort.field ).toBe( 'field-2' );
		expect( session.hook.result.current.merge.overwritten ).toEqual( [] );
	} );
} );
