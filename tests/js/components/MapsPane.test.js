import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

import MapsPane from '../../../src/components/MapsPane';

const mockCreateErrorNotice = jest.fn();

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

jest.mock( '@wordpress/data', () => ( {
	...jest.requireActual( '@wordpress/data' ),
	useDispatch: () => ( { createErrorNotice: mockCreateErrorNotice } ),
} ) );

describe( 'MapsPane', () => {
	beforeEach( () => {
		window.cortextSettings = { openStreetMap: { enabled: true } };
	} );

	afterEach( () => {
		delete window.cortextSettings;
		apiFetch.mockReset();
		mockCreateErrorNotice.mockReset();
	} );

	it( 'turns OpenStreetMap off for the site', () => {
		apiFetch.mockResolvedValue( { enabled: false } );
		render( <MapsPane /> );

		const checkbox = screen.getByRole( 'checkbox' );
		expect( checkbox ).toBeChecked();
		fireEvent.click( checkbox );

		expect( checkbox ).not.toBeChecked();
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/openstreetmap',
			method: 'PUT',
			data: { enabled: false },
		} );
	} );

	it( 'turns it back on and says so when saving fails', async () => {
		apiFetch.mockRejectedValue( new Error( 'nope' ) );
		render( <MapsPane /> );

		const checkbox = screen.getByRole( 'checkbox' );
		fireEvent.click( checkbox );

		await waitFor( () => expect( checkbox ).toBeChecked() );
		expect( mockCreateErrorNotice ).toHaveBeenCalled();
	} );
} );
