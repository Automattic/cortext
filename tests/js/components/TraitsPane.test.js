import { act, fireEvent, render, screen, within } from '@testing-library/react';

jest.mock( '@wordpress/i18n', () => ( {
	__: ( value ) => value,
	_n: ( single, plural, count ) => ( count === 1 ? single : plural ),
	sprintf: ( value ) => value,
} ) );

jest.mock( '@wordpress/components', () => {
	const ReactLib = require( 'react' );
	return {
		__esModule: true,
		Button: ( { children, onClick, className } ) =>
			ReactLib.createElement(
				'button',
				{ type: 'button', className, onClick },
				children
			),
		Spinner: () =>
			ReactLib.createElement( 'div', { 'data-testid': 'spinner' } ),
		__experimentalHeading: ( { children, level = 2 } ) =>
			ReactLib.createElement( `h${ level }`, null, children ),
		__experimentalText: ( { children } ) =>
			ReactLib.createElement( 'span', null, children ),
		__experimentalVStack: ( { children, className } ) =>
			ReactLib.createElement( 'div', { className }, children ),
	};
} );

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

jest.mock( '@wordpress/dataviews/wp', () => {
	const ReactLib = require( 'react' );
	return {
		__esModule: true,
		DataViews: jest.fn( ( { data, fields, getItemId, empty } ) =>
			data.length
				? ReactLib.createElement(
						'div',
						{ 'data-testid': 'dataviews' },
						data.map( ( item ) => {
							const itemId = getItemId( item );
							return ReactLib.createElement(
								'div',
								{ key: itemId, 'data-testid': itemId },
								fields.map( ( field ) =>
									ReactLib.createElement(
										'div',
										{
											key: field.id,
											'data-testid': `${ itemId }-${ field.id }`,
										},
										field.render
											? field.render( { item } )
											: field.getValue( { item } )
									)
								)
							);
						} )
				  )
				: empty
		),
		filterSortAndPaginate: jest.fn( ( data ) => ( {
			data,
			paginationInfo: { totalItems: data.length, totalPages: 1 },
		} ) ),
	};
} );

jest.mock( '@tanstack/react-router', () => ( {
	__esModule: true,
	useNavigate: jest.fn(),
} ) );

jest.mock( '../../../src/components/DocumentIcon', () => ( {
	__esModule: true,
	default: ( { icon } ) => <span data-testid="document-icon">{ icon }</span>,
} ) );

import apiFetch from '@wordpress/api-fetch';
import { DataViews } from '@wordpress/dataviews/wp';
import { useNavigate } from '@tanstack/react-router';

import TraitsPane from '../../../src/components/TraitsPane';

const navigate = jest.fn();

const TRAITS = [
	{
		id: 12,
		title: 'Tasks',
		path: 'tasks-12',
		documents: 123,
		properties: 8,
		shared: [
			{ id: 11, documents: 18 },
			{ id: 13, documents: 6 },
			{ id: 14, documents: 2 },
		],
		ancestors: [
			{ id: 3, title: 'Work', path: 'work-3' },
			{ id: 5, title: 'Projects board', path: 'projects-board-5' },
		],
	},
	{
		id: 11,
		title: 'Projects',
		path: 'projects-11',
		icon: 'rocket',
		documents: 45,
		properties: 6,
		shared: [ { id: 12, documents: 18 } ],
		ancestors: [ { id: 3, title: 'Work', path: 'work-3' } ],
	},
	{
		id: 13,
		title: 'Bugs',
		path: 'bugs-13',
		documents: 6,
		properties: 0,
		shared: [ { id: 12, documents: 6 } ],
		ancestors: [],
	},
	{
		id: 14,
		title: 'Ideas',
		path: 'ideas-14',
		documents: 2,
		properties: 0,
		shared: [ { id: 12, documents: 2 } ],
		ancestors: [],
	},
];

async function renderPane( props = { isActive: true } ) {
	let result;
	await act( async () => {
		result = render( <TraitsPane { ...props } /> );
	} );
	return result;
}

beforeEach( () => {
	jest.clearAllMocks();
	useNavigate.mockReturnValue( navigate );
	apiFetch.mockResolvedValue( { traits: TRAITS } );
} );

describe( 'TraitsPane', () => {
	it( 'does not fetch while hidden', async () => {
		await renderPane( { isActive: false } );

		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'lists every trait with its counts and where it lives', async () => {
		await renderPane();

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/traits',
		} );
		expect( screen.getByTestId( '12-documents' ) ).toHaveTextContent(
			'123'
		);
		expect( screen.getByTestId( '12-properties' ) ).toHaveTextContent(
			'8'
		);
		expect( screen.getByTestId( '12-ancestors' ) ).toHaveTextContent(
			'Work › Projects board'
		);
	} );

	it( 'shows the two biggest overlaps and counts the rest', async () => {
		await renderPane();

		const shared = screen.getByTestId( '12-shared' );
		expect( shared ).toHaveTextContent( 'Projects' );
		expect( shared ).toHaveTextContent( 'Bugs' );
		expect( shared ).not.toHaveTextContent( 'Ideas' );
		expect( shared ).toHaveTextContent( '+%d more' );
	} );

	it.each( [
		[ 'the document count', '12-documents', '123', 'tasks-12' ],
		[ 'an overlapping trait', '12-shared', 'Projects', 'projects-11' ],
		[
			'a page above it',
			'12-ancestors',
			'Projects board',
			'projects-board-5',
		],
	] )( 'opens what %s names', async ( _, cell, text, path ) => {
		await renderPane();

		fireEvent.click(
			within( screen.getByTestId( cell ) ).getByRole( 'button', {
				name: new RegExp( text ),
			} )
		);

		expect( navigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: path },
		} );
	} );

	it( 'sorts Lives in by the path of titles, from the ids DataViews passes', async () => {
		await renderPane();

		const { fields } = DataViews.mock.calls.at( -1 )[ 0 ];
		const byId = Object.fromEntries(
			fields.map( ( field ) => [ field.id, field ] )
		);
		// "Work" before "Work/Projects board".
		expect( byId.ancestors.sort( [ '3' ], [ '3', '5' ], 'asc' ) ).toBe(
			-1
		);
		expect( byId.ancestors.sort( [ '3' ], [ '3', '5' ], 'desc' ) ).toBe(
			1
		);
		expect( byId.ancestors.sort( [], [ '3' ], 'asc' ) ).toBe( -1 );
		expect( byId.shared.enableSorting ).toBe( false );
	} );

	it( 'offers every trait and every page as filter options', async () => {
		await renderPane();

		const { fields } = DataViews.mock.calls.at( -1 )[ 0 ];
		const byId = Object.fromEntries(
			fields.map( ( field ) => [ field.id, field ] )
		);
		expect( byId.shared.elements.map( ( e ) => e.label ) ).toEqual( [
			'Tasks',
			'Projects',
			'Bugs',
			'Ideas',
		] );
		expect( byId.ancestors.elements ).toEqual( [
			{ value: '3', label: 'Work' },
			{ value: '5', label: 'Projects board' },
		] );
		expect(
			byId.ancestors.getValue( {
				item: { ancestors: TRAITS[ 0 ].ancestors },
			} )
		).toEqual( [ '3', '5' ] );
	} );

	it( 'opens the collection when a trait is clicked', async () => {
		await renderPane();

		fireEvent.click(
			within( screen.getByTestId( '12-title' ) ).getByRole( 'button' )
		);

		expect( navigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'tasks-12' },
		} );
	} );

	it( 'refetches each time the pane opens', async () => {
		const { rerender } = await renderPane();
		await act( async () => {
			rerender( <TraitsPane isActive={ false } /> );
		} );
		await act( async () => {
			rerender( <TraitsPane isActive /> );
		} );

		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'says the list could not load instead of showing an empty workspace', async () => {
		apiFetch.mockRejectedValue( new Error( 'Server error' ) );

		await renderPane();

		expect(
			screen.getByText( "Couldn't load traits." )
		).toBeInTheDocument();
		expect( screen.queryByText( /No traits yet/ ) ).not.toBeInTheDocument();
	} );

	it( 'says so when there are no traits', async () => {
		apiFetch.mockResolvedValue( { traits: [] } );

		await renderPane();

		expect(
			screen.getByText(
				'No traits yet. Add a collection and its trait shows up here.'
			)
		).toBeInTheDocument();
	} );
} );
