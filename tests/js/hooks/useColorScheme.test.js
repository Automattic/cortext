import { act, renderHook } from '@testing-library/react';

import useColorScheme from '../../../src/hooks/useColorScheme';

beforeEach( () => {
	document.body.innerHTML = '<div id="cortext-root"></div>';
	window.localStorage.clear();
	window.matchMedia = jest.fn( () => ( {
		matches: false,
		addEventListener: jest.fn(),
		removeEventListener: jest.fn(),
	} ) );
} );

it( 'moves every picker when one of them changes the scheme', () => {
	const sidebar = renderHook( () => useColorScheme() );
	const welcome = renderHook( () => useColorScheme() );

	act( () => welcome.result.current.setPreference( 'dark' ) );

	expect( sidebar.result.current.preference ).toBe( 'dark' );
	expect( sidebar.result.current.resolved ).toBe( 'dark' );
	expect(
		document.getElementById( 'cortext-root' ).getAttribute( 'data-theme' )
	).toBe( 'dark' );
	expect( window.localStorage.getItem( 'cortext.colorScheme' ) ).toBe(
		'dark'
	);
} );

it( 'ignores schemes it does not know', () => {
	const { result } = renderHook( () => useColorScheme() );

	act( () => result.current.setPreference( 'sepia' ) );

	expect( result.current.preference ).toBe( 'auto' );
} );
