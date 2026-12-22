import { act, fireEvent, render, screen } from '@testing-library/react';

import PersonEdit from '../../../../src/components/fields/PersonEdit';
import { searchPeople } from '../../../../src/components/mention/peopleDirectory';

jest.mock( '@wordpress/components', () => {
	const { createElement, forwardRef } = require( '@wordpress/element' );

	const Button = forwardRef( ( props, ref ) => {
		const { children, label, onClick, variant, size, ...rest } = props;
		return createElement(
			'button',
			{ ref, type: 'button', onClick, 'aria-label': label, ...rest },
			children ?? label
		);
	} );
	Button.displayName = 'Button';

	const SearchControl = forwardRef(
		( { label, value, onChange, onKeyDown }, ref ) =>
			createElement( 'input', {
				ref,
				'aria-label': label,
				value,
				onChange: ( event ) => onChange( event.target.value ),
				onKeyDown,
			} )
	);
	SearchControl.displayName = 'SearchControl';

	const Popover = ( { children } ) => createElement( 'div', null, children );

	return { __esModule: true, Button, Popover, SearchControl };
} );

jest.mock( '../../../../src/components/mention/peopleDirectory', () => ( {
	PEOPLE_PER_PAGE: 5,
	searchPeople: jest.fn(),
} ) );

const ana = { id: 1, name: 'Ana', avatar: '' };
const bo = { id: 2, name: 'Bo', avatar: '' };

async function click( name ) {
	await act( async () => {
		fireEvent.click( screen.getByRole( 'button', { name } ) );
	} );
}

// Lets the search debounce run out and its answer land.
async function settle() {
	await act( async () => {
		jest.advanceTimersByTime( 250 );
	} );
}

async function renderEdit( props ) {
	const onSave = jest.fn();
	await act( async () => {
		render(
			<PersonEdit
				rowId={ 9 }
				value={ [] }
				onSave={ onSave }
				label="Owner"
				{ ...props }
			/>
		);
	} );
	await settle();
	return onSave;
}

describe( 'PersonEdit', () => {
	beforeEach( () => {
		jest.useFakeTimers();
		// A new array each time, like the real search.
		searchPeople.mockReset();
		searchPeople.mockImplementation( async () => [ ana, bo ] );
	} );

	afterEach( () => {
		jest.useRealTimers();
	} );

	it( 'searches once per term among the people who can open the row', async () => {
		await renderEdit();
		await settle();
		expect( searchPeople ).toHaveBeenCalledTimes( 1 );
		expect( searchPeople ).toHaveBeenCalledWith( '', 9, 5 );

		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Search people' ), {
				target: { value: 'an' },
			} );
		} );
		await settle();
		await settle();
		expect( searchPeople ).toHaveBeenCalledTimes( 2 );
		expect( searchPeople ).toHaveBeenLastCalledWith( 'an', 9, 5 );
	} );

	it( 'asks for more people when some are already chosen', async () => {
		await renderEdit( { value: [ ana ] } );
		expect( searchPeople ).toHaveBeenCalledWith( '', 9, 6 );
	} );

	it( 'waits for the first answer before saying nobody matched', async () => {
		searchPeople.mockImplementation( () => new Promise( () => {} ) );
		await renderEdit();
		expect(
			screen.queryByText( 'No people match.' )
		).not.toBeInTheDocument();
	} );

	it( 'adds people and leaves chosen ones out of the results', async () => {
		const onSave = await renderEdit( { value: [ ana ] } );
		expect(
			screen.queryByRole( 'button', { name: /^Ana$/ } )
		).not.toBeInTheDocument();

		await click( 'Bo' );
		expect( onSave ).toHaveBeenLastCalledWith( {
			users: [ 1, 2 ],
			guests: [],
		} );
	} );

	it( 'swaps the person when limited to one', async () => {
		const onSave = await renderEdit( { value: [ ana ], single: true } );
		await click( 'Bo' );
		expect( onSave ).toHaveBeenLastCalledWith( {
			users: [ 2 ],
			guests: [],
		} );
	} );

	it.each( [
		[ 'resolves to false', () => Promise.resolve( false ) ],
		[ 'rejects', () => Promise.reject( new Error( 'offline' ) ) ],
	] )( 'shows who is stored again when a save %s', async ( _, onSave ) => {
		await renderEdit( { value: [ ana ], onSave } );
		await click( 'Bo' );

		expect(
			screen.queryByRole( 'button', { name: 'Remove Bo' } )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Remove Ana' } )
		).toBeInTheDocument();
	} );

	it( 'removes a person', async () => {
		const onSave = await renderEdit( { value: [ ana, bo ] } );
		await click( 'Remove Ana' );
		expect( onSave ).toHaveBeenLastCalledWith( {
			users: [ 2 ],
			guests: [],
		} );
	} );

	it( 'adds a name that matches nobody as a guest', async () => {
		const onSave = await renderEdit( { value: [ ana ] } );
		searchPeople.mockImplementation( async () => [] );
		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Search people' ), {
				target: { value: 'Rosa Ortega' },
			} );
		} );
		await settle();
		await settle();

		expect(
			screen.queryByText( 'No people match.' )
		).not.toBeInTheDocument();
		await click( 'Add “Rosa Ortega”' );
		expect( onSave ).toHaveBeenLastCalledWith( {
			users: [ 1 ],
			guests: [ { name: 'Rosa Ortega' } ],
		} );
	} );

	async function typeAndEnter( text, { waitForResults = true } = {} ) {
		const search = screen.getByLabelText( 'Search people' );
		await act( async () => {
			fireEvent.change( search, { target: { value: text } } );
		} );
		if ( waitForResults ) {
			await settle();
			await settle();
		}
		await act( async () => {
			fireEvent.keyDown( search, { key: 'Enter' } );
		} );
	}

	it( 'adds the first match on Enter', async () => {
		const onSave = await renderEdit( { value: [ ana ] } );
		await typeAndEnter( 'B' );
		expect( onSave ).toHaveBeenLastCalledWith( {
			users: [ 1, 2 ],
			guests: [],
		} );
	} );

	it( 'adds a guest on Enter when nobody matches', async () => {
		const onSave = await renderEdit();
		searchPeople.mockImplementation( async () => [] );
		await typeAndEnter( 'Rosa Ortega' );
		expect( onSave ).toHaveBeenLastCalledWith( {
			users: [],
			guests: [ { name: 'Rosa Ortega' } ],
		} );
	} );

	it( 'waits for the search of what is typed before Enter adds anyone', async () => {
		const onSave = await renderEdit();
		await typeAndEnter( 'B', { waitForResults: false } );
		expect( onSave ).not.toHaveBeenCalled();
	} );

	it( 'keeps a guest’s email and removes guests like anyone else', async () => {
		const rosa = {
			id: 0,
			guest: true,
			name: 'Rosa Ortega',
			email: 'rosa@example.org',
		};
		const onSave = await renderEdit( {
			value: [ ana, rosa, { id: 0, guest: true, name: 'Cy' } ],
		} );
		await click( 'Remove Cy' );
		expect( onSave ).toHaveBeenLastCalledWith( {
			users: [ 1 ],
			guests: [ { name: 'Rosa Ortega', email: 'rosa@example.org' } ],
		} );
	} );

	it( 'waits for the search of what is typed before offering a guest', async () => {
		await renderEdit();
		searchPeople.mockImplementation( async () => [] );
		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Search people' ), {
				target: { value: 'Rox' },
			} );
		} );
		await settle();
		await settle();
		expect(
			screen.getByRole( 'button', { name: 'Add “Rox”' } )
		).toBeInTheDocument();

		// The next search hasn't answered yet.
		searchPeople.mockImplementation( () => new Promise( () => {} ) );
		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Search people' ), {
				target: { value: 'Ros' },
			} );
		} );
		await settle();
		await settle();
		expect(
			screen.queryByRole( 'button', { name: /^Add/ } )
		).not.toBeInTheDocument();
	} );

	it( 'does not offer a guest when the only match is already there', async () => {
		await renderEdit( { value: [ ana ] } );
		searchPeople.mockImplementation( async () => [ ana ] );
		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Search people' ), {
				target: { value: 'Ana' },
			} );
		} );
		await settle();
		await settle();
		expect(
			screen.queryByRole( 'button', { name: 'Add “Ana”' } )
		).not.toBeInTheDocument();
	} );

	it( 'does not offer a guest who is already there', async () => {
		await renderEdit( { value: [ { id: 0, guest: true, name: 'Rosa' } ] } );
		searchPeople.mockImplementation( async () => [] );
		await act( async () => {
			fireEvent.change( screen.getByLabelText( 'Search people' ), {
				target: { value: 'rosa' },
			} );
		} );
		await settle();
		await settle();
		expect(
			screen.queryByRole( 'button', { name: 'Add “rosa”' } )
		).not.toBeInTheDocument();
	} );
} );
