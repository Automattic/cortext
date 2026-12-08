/**
 * Tests for `src/sources/configs/linear.js`: the settings step of a synced
 * collection of Linear issues.
 */

import apiFetch from '@wordpress/api-fetch';
import { fireEvent, render, screen } from '@testing-library/react';

import {
	LINEAR_SOURCE,
	LinearConfig,
} from '../../../src/sources/configs/linear';
import { getSourceConfig } from '../../../src/sources/registry';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

const TEAMS = [
	{ id: 'team-des', key: 'DES', name: 'Design' },
	{ id: 'team-eng', key: 'ENG', name: 'Engineering' },
];

describe( 'Linear settings step', () => {
	afterEach( () => apiFetch.mockReset() );

	it( 'registers with a way to connect again', () => {
		const step = getSourceConfig( LINEAR_SOURCE );

		expect( step.isReady( { team: 'team-eng' } ) ).toBe( true );
		expect( step.isReady( {} ) ).toBe( false );
		expect( step.Reconnect ).toEqual( expect.any( Function ) );
	} );

	it( 'asks for a key first, then for the team', async () => {
		apiFetch.mockResolvedValueOnce( { connected: false } );
		apiFetch.mockResolvedValueOnce( {
			connected: true,
			organization: 'Acme',
			connected_at: 1,
		} );
		apiFetch.mockResolvedValueOnce( TEAMS );
		const onChange = jest.fn();
		render( <LinearConfig config={ {} } onChange={ onChange } /> );

		fireEvent.change( await screen.findByLabelText( 'Linear API key' ), {
			target: { value: ' lin_api_x ' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Connect Linear' } )
		);

		expect(
			await screen.findByText( 'Connected to Acme on Linear.' )
		).toBeInTheDocument();
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/linear/connection',
			method: 'PUT',
			data: { token: 'lin_api_x' },
		} );
		const picker = await screen.findByLabelText( 'Team' );
		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/cortext/v1/linear/teams',
		} );
		expect( onChange ).toHaveBeenCalledWith( { team: 'team-des' } );

		fireEvent.change( picker, { target: { value: 'team-eng' } } );
		expect( onChange ).toHaveBeenLastCalledWith( { team: 'team-eng' } );
	} );

	it( 'shows why Linear turned the key down', async () => {
		apiFetch.mockResolvedValueOnce( { connected: false } );
		apiFetch.mockRejectedValueOnce(
			new Error( 'Couldn’t sign in to Linear with the saved key.' )
		);
		render( <LinearConfig config={ {} } onChange={ jest.fn() } /> );

		fireEvent.change( await screen.findByLabelText( 'Linear API key' ), {
			target: { value: 'nope' },
		} );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Connect Linear' } )
		);

		expect(
			await screen.findAllByText(
				'Couldn’t sign in to Linear with the saved key.'
			)
		).not.toHaveLength( 0 );
	} );
} );
