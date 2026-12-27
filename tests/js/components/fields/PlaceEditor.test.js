import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock( '../../../../src/utils/geocode', () => ( {
	searchPlaces: jest.fn(),
} ) );

import PlaceEditor from '../../../../src/components/fields/PlaceEditor';
import { searchPlaces } from '../../../../src/utils/geocode';

const SOL = {
	id: 1,
	name: 'Puerta del Sol',
	address: 'Puerta del Sol, Centro, Madrid, España',
	coords: '40.4169,-3.7035',
};

function renderEditor( props = {} ) {
	const onCommit = jest.fn();
	const onCancel = jest.fn();
	render(
		<PlaceEditor
			value="Sol"
			coords="40.4,-3.7"
			label="Office"
			onCommit={ onCommit }
			onCancel={ onCancel }
			{ ...props }
		/>
	);
	return { onCommit, onCancel };
}

async function searchFor( text ) {
	const input = screen.getByRole( 'searchbox', {
		name: 'Search for a place',
	} );
	fireEvent.change( input, { target: { value: text } } );
	await act( async () => {
		fireEvent.keyDown( input, { key: 'Enter' } );
	} );
}

beforeEach( () => {
	searchPlaces.mockReset();
	window.cortextSettings = { openStreetMap: { enabled: true } };
} );

afterEach( () => {
	delete window.cortextSettings;
} );

describe( 'PlaceEditor', () => {
	it( 'searches only on Enter', async () => {
		searchPlaces.mockResolvedValue( [ SOL ] );
		renderEditor();
		const input = screen.getByRole( 'searchbox', {
			name: 'Search for a place',
		} );

		expect(
			screen.getByText( 'Press Enter to look it up on OpenStreetMap.' )
		).toBeInTheDocument();
		fireEvent.change( input, { target: { value: 'Puerta del' } } );
		expect( searchPlaces ).not.toHaveBeenCalled();

		await searchFor( 'Puerta del Sol' );
		expect( searchPlaces ).toHaveBeenCalledTimes( 1 );
		expect( searchPlaces.mock.calls[ 0 ][ 0 ] ).toBe( 'Puerta del Sol' );
		expect(
			screen.getByText( 'Puerta del Sol, Centro, Madrid, España' )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'link', { name: /OpenStreetMap contributors/ } )
		).toBeInTheDocument();
	} );

	it( 'asks nothing of OpenStreetMap where the site has it off', async () => {
		window.cortextSettings = { openStreetMap: { enabled: false } };
		const { onCommit } = renderEditor();
		const input = screen.getByRole( 'searchbox', { name: 'Place' } );
		fireEvent.change( input, { target: { value: 'Oficina' } } );
		await act( async () => {
			fireEvent.keyDown( input, { key: 'Enter' } );
		} );

		expect( searchPlaces ).not.toHaveBeenCalled();
		expect( onCommit ).toHaveBeenCalledWith( {
			text: 'Oficina',
			coords: '',
			address: '',
		} );
		expect(
			screen.queryByText( /turn it on in Settings/ )
		).not.toBeInTheDocument();
	} );

	it( 'tells administrators where to turn OpenStreetMap back on', async () => {
		window.cortextSettings = {
			capabilities: { manageOptions: true },
			openStreetMap: { enabled: false },
		};
		renderEditor();
		expect(
			await screen.findByText( /turn it on in Settings/ )
		).toBeInTheDocument();
		await act( async () => {} );
	} );

	it( 'does not search on the Enter that ends an IME composition', async () => {
		renderEditor();
		const input = screen.getByRole( 'searchbox', {
			name: 'Search for a place',
		} );
		fireEvent.change( input, { target: { value: '東京' } } );

		fireEvent.keyDown( input, { key: 'Enter', isComposing: true } );
		fireEvent.keyDown( input, { key: 'Enter', keyCode: 229 } );

		expect( searchPlaces ).not.toHaveBeenCalled();
		// Let the popover finish positioning before the test ends.
		await act( async () => {} );
	} );

	it( 'saves the name and coordinates of the picked place', async () => {
		searchPlaces.mockResolvedValue( [ SOL ] );
		const { onCommit } = renderEditor();

		await searchFor( 'Puerta del Sol' );
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: /^Puerta del Sol Puerta/ } )
			);
		} );

		expect( onCommit ).toHaveBeenCalledWith( {
			text: 'Puerta del Sol',
			coords: '40.4169,-3.7035',
			address: 'Puerta del Sol, Centro, Madrid, España',
		} );
	} );

	it( 'saves an address and coordinates typed by hand', async () => {
		const { onCommit } = renderEditor();

		fireEvent.change( screen.getByLabelText( 'Address' ), {
			target: { value: 'Calle Mayor 1' },
		} );
		fireEvent.change( screen.getByLabelText( 'Coordinates' ), {
			target: { value: '40°25′0″N 3°42′0″W' },
		} );
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Save place' } )
			);
		} );

		expect( onCommit ).toHaveBeenCalledWith( {
			text: 'Sol',
			coords: '40.4166667,-3.7',
			address: 'Calle Mayor 1',
		} );
	} );

	it( 'names a place without a name after its coordinates', async () => {
		const { onCommit } = renderEditor( { value: '', coords: '' } );

		fireEvent.change( screen.getByLabelText( 'Coordinates' ), {
			target: { value: '38.7, -9.1' },
		} );
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Save place' } )
			);
		} );

		expect( onCommit ).toHaveBeenCalledWith( {
			text: '38.7, -9.1',
			coords: '38.7,-9.1',
			address: '',
		} );
	} );

	it( 'does not save coordinates it cannot read', async () => {
		const { onCommit } = renderEditor();
		const input = screen.getByLabelText( 'Coordinates' );

		fireEvent.change( input, { target: { value: '95, 200' } } );
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Save place' } )
			);
		} );

		expect( onCommit ).not.toHaveBeenCalled();
		expect( input ).toHaveAttribute( 'aria-invalid', 'true' );
	} );

	it( 'keeps typed text without coordinates', async () => {
		const { onCommit } = renderEditor();
		const input = screen.getByRole( 'searchbox', {
			name: 'Search for a place',
		} );

		fireEvent.change( input, { target: { value: 'The blue door' } } );
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Use “The blue door”' } )
			);
		} );

		expect( onCommit ).toHaveBeenCalledWith( {
			text: 'The blue door',
			coords: '',
			address: '',
		} );
		expect( searchPlaces ).not.toHaveBeenCalled();
	} );

	it( 'stays open when the save fails, and closes when it works', async () => {
		const onCommit = jest.fn().mockResolvedValue( false );
		renderEditor( { onCommit } );
		const keep = screen.getByRole( 'button', { name: 'Use “Sol”' } );
		fireEvent.change(
			screen.getByRole( 'searchbox', { name: 'Search for a place' } ),
			{ target: { value: 'Sol, Madrid' } }
		);

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Use “Sol, Madrid”' } )
			);
		} );
		expect( onCommit ).toHaveBeenCalledTimes( 1 );
		expect(
			screen.getByRole( 'searchbox', { name: 'Search for a place' } )
		).toBeInTheDocument();

		onCommit.mockResolvedValue( true );
		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Use “Sol, Madrid”' } )
			);
		} );
		expect(
			screen.queryByRole( 'searchbox', { name: 'Search for a place' } )
		).not.toBeInTheDocument();
		expect( keep ).not.toBeInTheDocument();
	} );

	it( 'saves nothing when the place stays the same', () => {
		const { onCommit } = renderEditor();

		fireEvent.click( screen.getByRole( 'button', { name: 'Use “Sol”' } ) );

		expect( onCommit ).not.toHaveBeenCalled();
	} );

	it( 'removes the place when the search is cleared', async () => {
		const { onCommit } = renderEditor();
		fireEvent.change(
			screen.getByRole( 'searchbox', { name: 'Search for a place' } ),
			{ target: { value: ' ' } }
		);

		await act( async () => {
			fireEvent.click(
				screen.getByRole( 'button', { name: 'Remove place' } )
			);
		} );

		expect( onCommit ).toHaveBeenCalledWith( {
			text: '',
			coords: '',
			address: '',
		} );
	} );

	it( 'says when nothing matched', async () => {
		searchPlaces.mockResolvedValue( [] );
		renderEditor();

		await searchFor( 'Nowhere at all' );

		expect( screen.getByText( 'No places match.' ) ).toBeInTheDocument();
	} );

	it( 'says when OpenStreetMap could not be reached', async () => {
		searchPlaces.mockRejectedValue( new Error( 'Nominatim answered 429' ) );
		renderEditor();

		await searchFor( 'Madrid' );

		expect( screen.getByRole( 'alert' ) ).toHaveTextContent(
			"Couldn't reach OpenStreetMap"
		);
	} );

	it( 'cancels once when its own trigger closes it', async () => {
		const { onCancel } = renderEditor();

		await act( async () => {
			fireEvent.click( screen.getByRole( 'button', { name: 'Office' } ) );
		} );

		expect( onCancel ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'cancels once when Escape closes it', async () => {
		const { onCancel } = renderEditor();

		await act( async () => {
			fireEvent.keyDown(
				screen.getByRole( 'searchbox', { name: 'Search for a place' } ),
				{ key: 'Escape' }
			);
		} );

		expect( onCancel ).toHaveBeenCalledTimes( 1 );
	} );
} );
