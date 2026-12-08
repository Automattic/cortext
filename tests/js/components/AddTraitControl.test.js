/**
 * Tests for `src/components/AddTraitControl.js`: the "Add trait" picker after a
 * row's property groups. It searches collections on the server and hands the
 * pick to its caller, which owns the write, staying open until it's done.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';

let mockAllCollections;
let mockCollectionQuery;
let mockTotalPages;
let mockHasResolved;
let mockQueryEnabled;

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: {},
	useEntityRecords: ( kind, name, query, options ) => {
		mockCollectionQuery = query;
		mockQueryEnabled = options?.enabled;
		return {
			records:
				typeof mockAllCollections === 'function'
					? mockAllCollections( query )
					: mockAllCollections,
			isResolving: false,
			hasResolved: mockHasResolved,
			totalPages: mockTotalPages,
		};
	},
} ) );

jest.mock( '@wordpress/components', () => {
	const { forwardRef } = require( 'react' );
	return {
		__esModule: true,
		// Like the real one, a button that stays focusable while disabled
		// only says so and ignores clicks.
		Button: forwardRef(
			(
				{ children, label, onClick, disabled, accessibleWhenDisabled },
				ref
			) => (
				<button
					ref={ ref }
					type="button"
					aria-label={ label }
					disabled={ disabled && ! accessibleWhenDisabled }
					aria-disabled={
						disabled && accessibleWhenDisabled ? true : undefined
					}
					onClick={ disabled ? undefined : onClick }
				>
					{ children ?? label }
				</button>
			)
		),
		Popover: ( { children } ) => <div>{ children }</div>,
		SearchControl: ( { value, onChange, placeholder } ) => (
			<input
				aria-label={ placeholder }
				value={ value }
				onChange={ ( event ) => onChange( event.target.value ) }
			/>
		),
		Spinner: () => <span>loading</span>,
	};
} );

jest.mock( '../../../src/components/DocumentIcon', () => ( {
	__esModule: true,
	default: ( { icon } ) => <span data-testid="icon" data-icon={ icon } />,
} ) );

import AddTraitControl from '../../../src/components/AddTraitControl';

beforeEach( () => {
	mockAllCollections = [];
	mockCollectionQuery = undefined;
	mockTotalPages = 1;
	mockQueryEnabled = undefined;
	mockHasResolved = true;
} );

function renderControl( props = {} ) {
	const onAdd = jest.fn();
	render(
		<AddTraitControl
			currentIds={ new Set( [ 1 ] ) }
			onAdd={ onAdd }
			{ ...props }
		/>
	);
	return onAdd;
}

describe( 'AddTraitControl', () => {
	it( 'hands the picked collection to the caller and closes', async () => {
		mockAllCollections = [ { id: 3, title: { raw: 'Goals' }, meta: {} } ];
		const onAdd = renderControl();

		fireEvent.click( screen.getByText( 'Add trait' ) );
		await act( async () => fireEvent.click( screen.getByText( 'Goals' ) ) );

		expect( onAdd ).toHaveBeenCalledWith( mockAllCollections[ 0 ] );
		expect( screen.queryByLabelText( 'Search traits' ) ).toBeNull();
	} );

	it( 'stays open on the pick until the caller is done with it', async () => {
		mockAllCollections = [
			{ id: 3, title: { raw: 'Goals' }, meta: {} },
			{ id: 4, title: { raw: 'Notes' }, meta: {} },
		];
		let finish;
		const onAdd = jest.fn(
			() => new Promise( ( resolve ) => ( finish = resolve ) )
		);
		renderControl( { onAdd } );

		fireEvent.click( screen.getByText( 'Add trait' ) );
		fireEvent.click( screen.getByText( 'Goals' ) );

		expect( screen.getByLabelText( 'Search traits' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'Goals' ).closest( 'button' )
		).toHaveTextContent( 'loading' );
		// The pick keeps its focus, and the other traits can't be picked.
		const notes = screen.getByText( 'Notes' ).closest( 'button' );
		expect( notes ).toBeEnabled();
		expect( notes ).toHaveAttribute( 'aria-disabled', 'true' );
		fireEvent.click( notes );
		expect( onAdd ).toHaveBeenCalledTimes( 1 );

		await act( async () => finish() );

		expect( screen.queryByLabelText( 'Search traits' ) ).toBeNull();
	} );

	it( 'waits for the first answer before saying there are no more traits', () => {
		mockHasResolved = false;
		renderControl();

		fireEvent.click( screen.getByText( 'Add trait' ) );

		expect( screen.queryByText( 'No more traits.' ) ).toBeNull();
	} );

	it( 'says there are no more traits once the search has answered', () => {
		mockAllCollections = [ { id: 1, title: { raw: 'Goals' }, meta: {} } ];
		renderControl();

		fireEvent.click( screen.getByText( 'Add trait' ) );

		expect( screen.getByText( 'No more traits.' ) ).toBeInTheDocument();
	} );

	it( 'shows a failed add next to a custom toggle', () => {
		renderControl( {
			error: "Couldn't update traits.",
			renderToggle: ( { ref } ) => (
				<button ref={ ref } type="button">
					Custom toggle
				</button>
			),
		} );

		expect( screen.getByRole( 'alert' ) ).toHaveTextContent(
			"Couldn't update traits."
		);
	} );

	it( 'opens the same picker from a custom toggle', async () => {
		mockAllCollections = [ { id: 3, title: { raw: 'Goals' }, meta: {} } ];
		const onAdd = renderControl( {
			renderToggle: ( { ref, isOpen, onToggle } ) => (
				<button
					ref={ ref }
					type="button"
					aria-expanded={ isOpen }
					onClick={ onToggle }
				>
					Custom toggle
				</button>
			),
		} );

		expect( screen.queryByText( 'Add trait' ) ).toBeNull();
		fireEvent.click( screen.getByText( 'Custom toggle' ) );
		await act( async () => fireEvent.click( screen.getByText( 'Goals' ) ) );

		expect( onAdd ).toHaveBeenCalledWith( mockAllCollections[ 0 ] );
	} );

	it( 'lists a collection by its singular name', async () => {
		mockAllCollections = [
			{
				id: 3,
				title: { raw: 'People' },
				meta: { cortext_singular_name: 'Person' },
			},
		];
		const onAdd = renderControl();

		fireEvent.click( screen.getByText( 'Add trait' ) );

		expect( screen.queryByText( 'People' ) ).toBeNull();
		await act( async () =>
			fireEvent.click( screen.getByText( 'Person' ) )
		);
		expect( onAdd ).toHaveBeenCalledWith( mockAllCollections[ 0 ] );
	} );

	it( 'lists a collection without a singular name by its title', () => {
		mockAllCollections = [
			{
				id: 3,
				title: { raw: 'Goals' },
				meta: { cortext_singular_name: '' },
			},
		];
		renderControl();

		fireEvent.click( screen.getByText( 'Add trait' ) );

		expect( screen.getByText( 'Goals' ) ).toBeInTheDocument();
	} );

	it( 'shows the collection glyph for a collection without an icon', () => {
		mockAllCollections = [
			{ id: 3, title: { raw: 'Goals' }, meta: {} },
			{
				id: 4,
				title: { raw: 'Ideas' },
				meta: { cortext_document_icon: '💡' },
			},
		];
		renderControl();

		fireEvent.click( screen.getByText( 'Add trait' ) );

		const icons = screen.getAllByTestId( 'icon' );
		expect( icons[ 0 ] ).toHaveAttribute(
			'data-icon',
			JSON.stringify( { type: 'wp', name: 'collection' } )
		);
		expect( icons[ 1 ] ).toHaveAttribute( 'data-icon', '💡' );
	} );

	it( 'omits collections the row already belongs to from suggestions', () => {
		mockAllCollections = [
			{ id: 1, title: { raw: 'Projects' }, meta: {} },
			{ id: 3, title: { raw: 'Goals' }, meta: {} },
		];
		renderControl();

		fireEvent.click( screen.getByText( 'Add trait' ) );

		expect( screen.getByText( 'Goals' ) ).toBeInTheDocument();
		expect( screen.queryByText( 'Projects' ) ).toBeNull();
	} );

	it( 'asks for collections only while the search is open', () => {
		renderControl();

		expect( mockQueryEnabled ).toBe( false );
		fireEvent.click( screen.getByText( 'Add trait' ) );

		expect( mockQueryEnabled ).toBe( true );
	} );

	it( 'disables the button while a write is in flight', () => {
		renderControl( { isSaving: true } );

		expect( screen.getByText( 'Add trait' ) ).toBeDisabled();
		expect( screen.getByText( 'loading' ) ).toBeInTheDocument();
	} );

	it( 'shows the last write error', () => {
		renderControl( { error: 'Membership failed.' } );

		expect( screen.getByRole( 'alert' ) ).toHaveTextContent(
			'Membership failed.'
		);
	} );

	it( 'searches collections on the server instead of a local first page', async () => {
		const emptyResults = [];
		const searchResults = [
			{ id: 123, title: { raw: 'Remote archive' }, meta: {} },
		];
		mockAllCollections = ( query ) =>
			query.search === 'Remote' ? searchResults : emptyResults;
		renderControl();

		fireEvent.click( screen.getByText( 'Add trait' ) );
		fireEvent.change( screen.getByLabelText( 'Search traits' ), {
			target: { value: 'Remote' },
		} );

		expect(
			await screen.findByText( 'Remote archive' )
		).toBeInTheDocument();
		expect( mockCollectionQuery ).toEqual(
			expect.objectContaining( {
				cortext_collections: 1,
				page: 1,
				per_page: 20,
				search: 'Remote',
			} )
		);
	} );

	it( 'loads later result pages', async () => {
		const firstPage = [
			{ id: 21, title: { raw: 'First page' }, meta: {} },
		];
		const secondPage = [
			{ id: 22, title: { raw: 'Second page' }, meta: {} },
		];
		mockTotalPages = 2;
		mockAllCollections = ( query ) =>
			query.page === 2 ? secondPage : firstPage;
		renderControl();

		fireEvent.click( screen.getByText( 'Add trait' ) );
		expect( await screen.findByText( 'First page' ) ).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Load more traits' } )
		);

		expect( await screen.findByText( 'Second page' ) ).toBeInTheDocument();
		expect( screen.getByText( 'First page' ) ).toBeInTheDocument();
		expect( mockCollectionQuery.page ).toBe( 2 );
	} );

	it( 'says what a trait does at the top of the picker', () => {
		renderControl();

		fireEvent.click( screen.getByText( 'Add trait' ) );

		expect(
			screen.getByText(
				'Pick a trait to give this document its properties.'
			)
		).toBeInTheDocument();
	} );

	it( 'takes the help line from the caller', () => {
		renderControl( { help: 'Custom help.' } );

		fireEvent.click( screen.getByText( 'Add trait' ) );

		expect( screen.getByText( 'Custom help.' ) ).toBeInTheDocument();
	} );

	it( 'says how to get a trait when there are no collections', () => {
		renderControl();

		fireEvent.click( screen.getByText( 'Add trait' ) );

		expect(
			screen.getByText(
				'No collections yet. Create one and you can add it here as a trait.'
			)
		).toBeInTheDocument();
		expect( screen.queryByText( 'No more traits.' ) ).toBeNull();
	} );

	it( 'says nothing matches a search with no results', () => {
		renderControl();

		fireEvent.click( screen.getByText( 'Add trait' ) );
		fireEvent.change( screen.getByLabelText( 'Search traits' ), {
			target: { value: ' Zebras ' },
		} );

		expect(
			screen.getByText( 'No traits match “Zebras”.' )
		).toBeInTheDocument();
	} );
} );
