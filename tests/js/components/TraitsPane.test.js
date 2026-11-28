import { act, fireEvent, render, screen } from '@testing-library/react';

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
		shared: [ { id: 11, documents: 18 } ],
		ancestors: [ 'Work', 'Projects board' ],
	},
	{
		id: 11,
		title: 'Projects',
		path: 'projects-11',
		icon: 'rocket',
		documents: 45,
		properties: 6,
		shared: [ { id: 12, documents: 18 } ],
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

	it( 'names the traits it shares documents with', async () => {
		await renderPane();

		const shared = screen.getByTestId( '12-shared' );
		expect( shared ).toHaveTextContent( 'Projects' );
		expect( shared ).toHaveTextContent( '18' );
	} );

	it( 'opens the collection when a trait is clicked', async () => {
		await renderPane();

		fireEvent.click( screen.getByRole( 'button', { name: /Tasks/ } ) );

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
