import { act, renderHook, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

import useColorScheme from '../../../src/hooks/useColorScheme';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

beforeEach( () => {
	document.body.innerHTML = '<div id="cortext-root"></div>';
	window.localStorage.clear();
	window.cortextBootstrap = { colorScheme: 'auto' };
	apiFetch.mockReset().mockResolvedValue( {} );
	window.matchMedia = jest.fn( () => ( {
		matches: false,
		addEventListener: jest.fn(),
		removeEventListener: jest.fn(),
	} ) );
} );

it( 'moves every picker when one of them changes the scheme and saves it to the account', async () => {
	const sidebar = renderHook( () => useColorScheme() );
	const welcome = renderHook( () => useColorScheme() );

	act( () => welcome.result.current.setPreference( 'dark' ) );

	expect( sidebar.result.current.preference ).toBe( 'dark' );
	expect( sidebar.result.current.resolved ).toBe( 'dark' );
	expect(
		document.getElementById( 'cortext-root' ).getAttribute( 'data-theme' )
	).toBe( 'dark' );
	const reopened = renderHook( () => useColorScheme() );
	expect( reopened.result.current.preference ).toBe( 'dark' );
	await waitFor( () =>
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/color-scheme',
			method: 'PUT',
			data: { colorScheme: 'dark' },
		} )
	);
	expect( window.localStorage.getItem( 'cortext.colorScheme' ) ).toBeNull();
} );

it( 'ignores schemes it does not know', () => {
	const { result } = renderHook( () => useColorScheme() );

	act( () => result.current.setPreference( 'sepia' ) );

	expect( result.current.preference ).toBe( 'auto' );
	expect( apiFetch ).not.toHaveBeenCalled();
} );

it( 'saves rapid selections in the order they were made', async () => {
	let finishFirstSave;
	apiFetch.mockImplementationOnce(
		() =>
			new Promise( ( resolve ) => {
				finishFirstSave = resolve;
			} )
	);
	const { result } = renderHook( () => useColorScheme() );

	act( () => {
		result.current.setPreference( 'dark' );
		result.current.setPreference( 'light' );
	} );
	expect( result.current.preference ).toBe( 'light' );
	await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );
	expect( apiFetch.mock.calls[ 0 ][ 0 ].data.colorScheme ).toBe( 'dark' );

	finishFirstSave();
	await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 2 ) );
	expect( apiFetch.mock.calls[ 1 ][ 0 ].data.colorScheme ).toBe( 'light' );
} );
