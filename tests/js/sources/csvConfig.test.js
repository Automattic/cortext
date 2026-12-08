/**
 * Tests for `src/sources/configs/csv.js`: the settings step of a synced
 * collection of a published CSV file.
 */

import apiFetch from '@wordpress/api-fetch';
import { useState } from '@wordpress/element';
import { fireEvent, render, screen } from '@testing-library/react';

import {
	CSV_SOURCE,
	CsvConfig,
	looksLikeCsvAddress,
} from '../../../src/sources/configs/csv';
import { getSourceConfig } from '../../../src/sources/registry';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

const PUBLISHED =
	'https://docs.google.com/spreadsheets/d/e/2PACX-1v/pub?output=csv';

/**
 * The step with its settings kept, like the modal keeps them.
 *
 * @param {Object}   props
 * @param {Function} props.onChange Sees every change.
 */
function Harness( { onChange } ) {
	const [ config, setConfig ] = useState( {} );
	return (
		<CsvConfig
			config={ config }
			onChange={ ( next ) => {
				onChange( next );
				setConfig( next );
			} }
		/>
	);
}

describe( 'looksLikeCsvAddress', () => {
	it.each( [
		[ PUBLISHED, true ],
		[ 'https://example.com/team.csv', true ],
		[ 'http://example.com/team.csv', false ],
		[ 'https://example.com', false ],
		[ 'https://exam', false ],
		[ '', false ],
		[ undefined, false ],
	] )( '%s → %s', ( text, expected ) => {
		expect( looksLikeCsvAddress( text ) ).toBe( expected );
	} );
} );

describe( 'CSV settings step', () => {
	afterEach( () => apiFetch.mockReset() );

	it( 'is ready once the address and both columns are set', () => {
		const step = getSourceConfig( CSV_SOURCE );

		expect(
			step.isReady( {
				url: PUBLISHED,
				title_column: 'Name',
				id_column: 'Name',
			} )
		).toBe( true );
		expect( step.isReady( { url: PUBLISHED } ) ).toBe( false );
		expect( step.isReady( {} ) ).toBe( false );
	} );

	it( 'loads the columns once the address looks complete, picking the first for both', async () => {
		apiFetch.mockResolvedValueOnce( [ 'Name', 'Email', 'Team' ] );
		const onChange = jest.fn();
		render( <Harness onChange={ onChange } /> );

		fireEvent.change( screen.getByLabelText( 'CSV address' ), {
			target: { value: 'https://exam' },
		} );
		fireEvent.change( screen.getByLabelText( 'CSV address' ), {
			target: { value: PUBLISHED },
		} );

		expect( await screen.findByLabelText( 'Title column' ) ).toHaveValue(
			'Name'
		);
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: `/cortext/v1/sources/csv/columns?url=${ encodeURIComponent(
				PUBLISHED
			) }`,
		} );
		expect( onChange ).toHaveBeenLastCalledWith( {
			url: PUBLISHED,
			title_column: 'Name',
			id_column: 'Name',
		} );

		fireEvent.change( screen.getByLabelText( 'Unique column' ), {
			target: { value: 'Email' },
		} );
		expect( onChange ).toHaveBeenLastCalledWith( {
			url: PUBLISHED,
			title_column: 'Name',
			id_column: 'Email',
		} );
	} );

	it( 'shows why the file couldn’t be read', async () => {
		apiFetch.mockRejectedValueOnce(
			new Error( 'Couldn’t read that sheet without signing in.' )
		);
		render( <Harness onChange={ jest.fn() } /> );

		fireEvent.change( screen.getByLabelText( 'CSV address' ), {
			target: {
				value: 'https://docs.google.com/spreadsheets/d/abc/edit',
			},
		} );

		expect(
			await screen.findAllByText(
				'Couldn’t read that sheet without signing in.'
			)
		).not.toHaveLength( 0 );
		expect( screen.queryByLabelText( 'Title column' ) ).toBeNull();
	} );
} );
