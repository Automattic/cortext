import apiFetch from '@wordpress/api-fetch';
import { act, renderHook } from '@testing-library/react';

import useAppearance from '../../../src/hooks/useAppearance';

jest.mock( '@wordpress/api-fetch', () => jest.fn( () => Promise.resolve() ) );

beforeEach( () => {
	apiFetch.mockClear();
	window.localStorage.clear();
	document.documentElement.removeAttribute( 'data-cortext-theme' );
	document.documentElement.removeAttribute( 'data-cortext-scheme' );
	window.cortextBootstrap = {
		appearance: { theme: 'cortext', colorScheme: 'auto', stored: true },
	};
	window.matchMedia = jest.fn( () => ( {
		matches: false,
		addEventListener: jest.fn(),
		removeEventListener: jest.fn(),
	} ) );
} );

it( 'moves every picker when one of them changes the scheme', () => {
	const sidebar = renderHook( () => useAppearance() );
	const welcome = renderHook( () => useAppearance() );

	act( () => welcome.result.current.setPreference( 'dark' ) );

	expect( sidebar.result.current.preference ).toBe( 'dark' );
	expect( sidebar.result.current.resolved ).toBe( 'dark' );
	expect(
		document.documentElement.getAttribute( 'data-cortext-scheme' )
	).toBe( 'dark' );
	expect(
		document.documentElement.getAttribute( 'data-cortext-theme' )
	).toBe( 'cortext' );
} );

it( 'saves the pick to the account', () => {
	const { result } = renderHook( () => useAppearance() );

	act( () => result.current.setPreference( 'dark' ) );

	expect( apiFetch ).toHaveBeenCalledWith( {
		path: '/wp/v2/users/me',
		method: 'POST',
		data: {
			meta: {
				cortext_appearance: { theme: 'cortext', colorScheme: 'dark' },
			},
		},
	} );
} );

it( 'ignores schemes it does not know', () => {
	const { result } = renderHook( () => useAppearance() );

	act( () => result.current.setPreference( 'sepia' ) );

	expect( result.current.preference ).toBe( 'auto' );
	expect( apiFetch ).not.toHaveBeenCalled();
} );

it( 'moves a scheme saved in this browser to the account once', async () => {
	window.localStorage.setItem( 'cortext.colorScheme', 'dark' );
	window.cortextBootstrap.appearance = {
		theme: 'cortext',
		colorScheme: 'dark',
		stored: false,
		legacy: true,
	};

	renderHook( () => useAppearance() );
	renderHook( () => useAppearance() );
	await act( () => Promise.resolve() );

	expect( apiFetch ).toHaveBeenCalledTimes( 1 );
	expect(
		apiFetch.mock.calls[ 0 ][ 0 ].data.meta.cortext_appearance
	).toEqual( { theme: 'cortext', colorScheme: 'dark' } );
	expect( window.localStorage.getItem( 'cortext.colorScheme' ) ).toBeNull();
} );
