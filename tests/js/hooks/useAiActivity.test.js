import { act, renderHook } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

import useAiActivity, {
	updateConnection,
} from '../../../src/hooks/useAiActivity';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );
jest.mock( '../../../src/settings', () => ( { hasAiActivity: () => true } ) );

const session = {
	id: 's1',
	connection: 'abc',
	last: 100,
	isRunning: true,
	isStopped: false,
};
const answer = ( data ) =>
	apiFetch.mockResolvedValue( {
		now: 101,
		connections: [],
		hidden: [],
		sessions: [],
		...data,
	} );
const change = () =>
	act( async () => {
		window.dispatchEvent( new Event( 'cortext-ai-tools-change' ) );
	} );

beforeEach( () => jest.useFakeTimers() );
afterEach( () => jest.useRealTimers() );

test( 'asks when something changes, and rests while nothing does', async () => {
	answer();
	let view;
	await act( async () => {
		view = renderHook( () => useAiActivity() );
	} );
	expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	await act( async () => jest.advanceTimersByTime( 300000 ) );
	expect( apiFetch ).toHaveBeenCalledTimes( 1 );

	answer( { sessions: [ session ] } );
	await change();
	expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	expect( view.result.current.isReading ).toBe( true );
	// It stops counting as reading by itself.
	await act( async () => jest.advanceTimersByTime( 8000 ) );
	expect( view.result.current.isReading ).toBe( false );
	expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	// A tool that's connected could go away without a word.
	await act( async () => jest.advanceTimersByTime( 30000 ) );
	expect( apiFetch ).toHaveBeenCalledTimes( 3 );

	view.unmount();
	await change();
	expect( apiFetch ).toHaveBeenCalledTimes( 3 );
} );

test( 'sends changes in order, and asks again only once they are saved', async () => {
	const requests = [];
	apiFetch.mockImplementation(
		( { method = 'GET', data } ) =>
			new Promise( ( resolve, reject ) =>
				requests.push( { method, state: data?.state, resolve, reject } )
			)
	);
	await act( async () => {
		renderHook( () => useAiActivity() );
	} );
	requests.length = 0;

	await act( async () => {
		updateConnection( 'abc', { state: 'paused' } ).catch( () => {} );
		updateConnection( 'abc', { state: 'allowed' } );
	} );
	await change();
	expect( requests ).toHaveLength( 1 );
	// One that fails doesn't hold up the rest.
	await act( async () => requests[ 0 ].reject( new Error() ) );
	expect( requests ).toHaveLength( 2 );
	await act( async () => requests[ 1 ].resolve( {} ) );
	expect( requests.map( ( { method, state } ) => state ?? method ) ).toEqual(
		[ 'paused', 'allowed', 'GET' ]
	);
} );
