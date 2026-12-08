/**
 * Tests for `src/sources/configs/wordpressSite.js`: the settings step of a
 * synced collection of another WordPress site's content.
 */

import apiFetch from '@wordpress/api-fetch';
import { fireEvent, render, screen } from '@testing-library/react';

import {
	WORDPRESS_SITE_SOURCE,
	WordPressSiteConfig,
	WordPressSiteReconnect,
	typeOptions,
} from '../../../src/sources/configs/wordpressSite';
import { getSourceConfig } from '../../../src/sources/registry';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

const FOUND = {
	site: 'https://example.com',
	url: 'https://example.com/wp-json/',
	site_name: 'Ada’s Notes',
	authenticated: false,
	types: [
		{ slug: 'post', name: 'Posts', rest_base: 'posts', taxonomies: [] },
		{ slug: 'page', name: 'Pages', rest_base: 'pages', taxonomies: [] },
	],
};

describe( 'WordPress site settings step', () => {
	afterEach( () => apiFetch.mockReset() );

	it( 'registers, ready once a site and a kind of content are picked', () => {
		const step = getSourceConfig( WORDPRESS_SITE_SOURCE );

		expect( step.isReady( { url: 'example.com', type: 'post' } ) ).toBe(
			true
		);
		expect( step.isReady( { url: 'example.com' } ) ).toBe( false );
		expect( step.Reconnect ).toBe( WordPressSiteReconnect );
	} );

	it( 'offers what the site lists', () => {
		expect( typeOptions( FOUND ) ).toEqual( [
			{ value: 'post', label: 'Posts' },
			{ value: 'page', label: 'Pages' },
		] );
		expect( typeOptions( null ) ).toEqual( [] );
	} );

	it( 'finds a public site, then offers what to bring', async () => {
		apiFetch.mockResolvedValueOnce( FOUND );
		const onChange = jest.fn();
		render( <WordPressSiteConfig config={ {} } onChange={ onChange } /> );

		fireEvent.change( screen.getByLabelText( 'Site address' ), {
			target: { value: ' example.com ' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Find the site' } )
		);

		expect(
			await screen.findByText( 'Found Ada’s Notes.' )
		).toBeInTheDocument();
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/wordpress-sites/types?url=example.com',
		} );
		expect( onChange ).toHaveBeenLastCalledWith( {
			url: 'example.com',
			type: 'post',
		} );
		expect( screen.getByLabelText( 'Bring' ) ).toBeInTheDocument();
	} );

	it( 'signs in with an application password before looking', async () => {
		apiFetch.mockResolvedValueOnce( { connected: true } );
		apiFetch.mockResolvedValueOnce( { ...FOUND, authenticated: true } );
		render( <WordPressSiteConfig config={ {} } onChange={ jest.fn() } /> );

		fireEvent.change( screen.getByLabelText( 'Site address' ), {
			target: { value: 'example.com' },
		} );
		fireEvent.click(
			screen.getByLabelText( 'Sign in with an application password' )
		);
		fireEvent.change( screen.getByLabelText( 'Username' ), {
			target: { value: 'ada' },
		} );
		fireEvent.change( screen.getByLabelText( 'Application password' ), {
			target: { value: 'abcd efgh' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Find the site' } )
		);

		expect(
			await screen.findByText(
				'Found Ada’s Notes, and you’re signed in.'
			)
		).toBeInTheDocument();
		expect( apiFetch ).toHaveBeenNthCalledWith( 1, {
			path: '/cortext/v1/wordpress-sites/connection?url=example.com',
			method: 'PUT',
			data: { username: 'ada', password: 'abcd efgh' },
		} );
	} );

	it( 'says why the site couldn’t be read', async () => {
		apiFetch.mockRejectedValueOnce(
			new Error( 'Couldn’t read that site: it isn’t public.' )
		);
		render( <WordPressSiteConfig config={ {} } onChange={ jest.fn() } /> );

		fireEvent.change( screen.getByLabelText( 'Site address' ), {
			target: { value: 'secret.example.com' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Find the site' } )
		);

		expect(
			await screen.findAllByText(
				'Couldn’t read that site: it isn’t public.'
			)
		).not.toHaveLength( 0 );
		expect( screen.queryByLabelText( 'Bring' ) ).not.toBeInTheDocument();
	} );

	it( 'signs in again to the collection’s site', async () => {
		apiFetch.mockResolvedValueOnce( { connected: true } );
		const onConnected = jest.fn();
		render(
			<WordPressSiteReconnect
				source={ { url: 'https://example.com' } }
				onConnected={ onConnected }
			/>
		);

		fireEvent.change( screen.getByLabelText( 'Username' ), {
			target: { value: 'ada' },
		} );
		fireEvent.change( screen.getByLabelText( 'Application password' ), {
			target: { value: 'new one' },
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Sign in' } ) );

		await screen.findByRole( 'button', { name: 'Sign in' } );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/wordpress-sites/connection?url=https%3A%2F%2Fexample.com',
			method: 'PUT',
			data: { username: 'ada', password: 'new one' },
		} );
		await Promise.resolve();
		expect( onConnected ).toHaveBeenCalled();
	} );
} );
