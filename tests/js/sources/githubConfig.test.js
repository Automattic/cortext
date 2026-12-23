/**
 * Tests for `src/sources/configs/github.js`: the settings step of a synced
 * collection of GitHub issues.
 */

import apiFetch from '@wordpress/api-fetch';
import { fireEvent, render, screen } from '@testing-library/react';

import {
	GITHUB_SOURCE,
	GitHubConfig,
	looksLikeRepo,
} from '../../../src/sources/configs/github';
import { getSourceConfig } from '../../../src/sources/registry';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

describe( 'looksLikeRepo', () => {
	it.each( [
		[ 'WordPress/gutenberg', true ],
		[ 'https://github.com/WordPress/gutenberg/issues', true ],
		[ 'github.com/acme/widgets.js', true ],
		[ 'gutenberg', false ],
		[ '', false ],
		[ undefined, false ],
	] )( '%s → %s', ( text, expected ) => {
		expect( looksLikeRepo( text ) ).toBe( expected );
	} );
} );

describe( 'GitHub settings step', () => {
	const originalResizeObserver = window.ResizeObserver;
	beforeAll( () => {
		// The kinds switch measures itself; jsdom has no observer.
		window.ResizeObserver = class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
	} );
	afterAll( () => {
		window.ResizeObserver = originalResizeObserver;
	} );
	afterEach( () => apiFetch.mockReset() );

	it( 'registers with a way to connect again', () => {
		const step = getSourceConfig( GITHUB_SOURCE );

		expect( step.isReady( { repo: 'acme/widgets' } ) ).toBe( true );
		expect( step.isReady( {} ) ).toBe( false );
		expect( step.Reconnect ).toEqual( expect.any( Function ) );
	} );

	it( 'asks for the repository, and for a token only when wanted', async () => {
		apiFetch.mockResolvedValueOnce( { connected: false } );
		apiFetch.mockResolvedValueOnce( { connected: true, login: 'ada' } );
		render( <GitHubConfig config={ {} } onChange={ jest.fn() } /> );

		expect(
			await screen.findByText( 'Public repositories need no account.' )
		).toBeInTheDocument();
		expect( screen.queryByLabelText( 'GitHub token' ) ).toBeNull();
		fireEvent.click(
			screen.getByRole( 'button', {
				name: 'Connect GitHub for a private one',
			} )
		);
		fireEvent.change( await screen.findByLabelText( 'GitHub token' ), {
			target: { value: ' github_pat_x ' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Connect GitHub' } )
		);

		expect(
			await screen.findByText( 'Connected to GitHub as ada.' )
		).toBeInTheDocument();
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/cortext/v1/github/connection',
			method: 'PUT',
			data: { token: 'github_pat_x' },
		} );
		expect( screen.getByLabelText( 'Repository' ) ).toBeInTheDocument();
	} );

	it( 'shows why GitHub turned the token down', async () => {
		apiFetch.mockResolvedValueOnce( { connected: false } );
		apiFetch.mockRejectedValueOnce(
			new Error( 'GitHub didn’t accept the token.' )
		);
		render( <GitHubConfig config={ {} } onChange={ jest.fn() } /> );

		fireEvent.click(
			await screen.findByRole( 'button', {
				name: 'Connect GitHub for a private one',
			} )
		);
		fireEvent.change( await screen.findByLabelText( 'GitHub token' ), {
			target: { value: 'nope' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Connect GitHub' } )
		);

		expect(
			await screen.findAllByText( 'GitHub didn’t accept the token.' )
		).not.toHaveLength( 0 );
	} );
} );
