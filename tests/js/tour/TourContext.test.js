import { act, renderHook, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import {
	COMMAND_PALETTE_OPENED_EVENT,
	DOCUMENT_CREATED_EVENT,
} from '../../../src/hooks/productEvents';
import { TourProvider, useTour } from '../../../src/tour/TourContext';

function wrapper( { children } ) {
	return <TourProvider>{ children }</TourProvider>;
}

function lastSaved() {
	return apiFetch.mock.calls.at( -1 )[ 0 ];
}

beforeEach( () => {
	apiFetch.mockReset();
	apiFetch.mockResolvedValue( {} );
	window.cortextSettings = { tour: { off: false, done: [ 'welcome' ] } };
} );

afterEach( () => {
	delete window.cortextSettings;
} );

it( 'starts from the progress sent with the page, without a request', () => {
	const { result } = renderHook( () => useTour(), { wrapper } );

	expect( result.current.tour ).toEqual( {
		off: false,
		done: [ 'welcome' ],
	} );
	expect( apiFetch ).not.toHaveBeenCalled();
} );

it( 'saves a completed step to the account', async () => {
	const { result } = renderHook( () => useTour(), { wrapper } );

	act( () => result.current.complete( 'color-scheme' ) );

	expect( result.current.tour.done ).toEqual( [ 'welcome', 'color-scheme' ] );
	await waitFor( () =>
		expect( lastSaved() ).toEqual( {
			path: '/cortext/v1/tour',
			method: 'PUT',
			data: { off: false, done: [ 'welcome', 'color-scheme' ] },
			keepalive: true,
		} )
	);
} );

it( 'does not save a step that was already done', () => {
	const { result } = renderHook( () => useTour(), { wrapper } );

	act( () => result.current.complete( 'welcome' ) );

	expect( apiFetch ).not.toHaveBeenCalled();
} );

it( 'reopens a step to go back to it', async () => {
	const { result } = renderHook( () => useTour(), { wrapper } );

	act( () => result.current.reopen( 'welcome' ) );

	expect( result.current.tour.done ).toEqual( [] );
	await waitFor( () => expect( lastSaved().data.done ).toEqual( [] ) );
} );

it( 'turns the tour off and starts it over', async () => {
	const { result } = renderHook( () => useTour(), { wrapper } );

	act( () => result.current.skip() );
	expect( result.current.tour.off ).toBe( true );

	act( () => result.current.restart() );
	expect( result.current.tour ).toEqual( { off: false, done: [] } );
	expect( result.current.round ).toBe( 1 );
	await waitFor( () =>
		expect( lastSaved().data ).toEqual( { off: false, done: [] } )
	);
} );

it( 'saves changes in the order they were made', async () => {
	let finishFirst;
	apiFetch.mockImplementationOnce(
		() => new Promise( ( resolve ) => ( finishFirst = resolve ) )
	);
	const { result } = renderHook( () => useTour(), { wrapper } );

	act( () => result.current.complete( 'color-scheme' ) );
	act( () => result.current.skip() );
	await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );

	await act( async () => finishFirst( {} ) );
	await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 2 ) );
	expect( lastSaved().data ).toEqual( {
		off: true,
		done: [ 'welcome', 'color-scheme' ],
	} );
} );

it( 'keeps the progress on screen when saving fails', async () => {
	apiFetch.mockRejectedValueOnce( new Error( 'offline' ) );
	const { result } = renderHook( () => useTour(), { wrapper } );

	act( () => result.current.complete( 'color-scheme' ) );
	await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );

	expect( result.current.tour.done ).toContain( 'color-scheme' );
} );

it( 'finishes a step when the user does what it points at', () => {
	const { result } = renderHook( () => useTour(), { wrapper } );

	act( () => {
		window.dispatchEvent( new CustomEvent( DOCUMENT_CREATED_EVENT ) );
	} );
	expect( result.current.tour.done ).toContain( 'create-document' );

	act( () => {
		window.dispatchEvent( new CustomEvent( COMMAND_PALETTE_OPENED_EVENT ) );
	} );
	expect( result.current.tour.done ).toContain( 'command-palette' );
} );

it( 'ignores those actions while the tour is off', () => {
	window.cortextSettings = { tour: { off: true, done: [] } };
	const { result } = renderHook( () => useTour(), { wrapper } );

	act( () => {
		window.dispatchEvent( new CustomEvent( DOCUMENT_CREATED_EVENT ) );
	} );

	expect( result.current.tour.done ).toEqual( [] );
	expect( apiFetch ).not.toHaveBeenCalled();
} );
