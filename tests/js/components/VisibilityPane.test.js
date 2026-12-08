import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';

jest.mock( '@wordpress/i18n', () => ( {
	__: ( value ) => value,
	_n: ( single, plural, count ) => ( count === 1 ? single : plural ),
	_x: ( value ) => value,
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
		ExternalLink: ( { children, href } ) =>
			ReactLib.createElement( 'a', { href }, children ),
		Notice: ( { children } ) =>
			ReactLib.createElement( 'div', { role: 'alert' }, children ),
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
		DataViews: jest.fn( ( { data, fields, getItemId } ) =>
			ReactLib.createElement(
				'div',
				{ 'data-testid': 'dataviews' },
				data.map( ( item ) => {
					const itemId = getItemId( item );
					return ReactLib.createElement(
						'div',
						{ key: itemId, role: 'row' },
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
		),
	};
} );

jest.mock( '@wordpress/date', () => ( {
	__esModule: true,
	dateI18n: ( format, value ) => value,
	getSettings: () => ( { formats: { date: 'Y-m-d', time: 'H:i' } } ),
} ) );

jest.mock( '@tanstack/react-router', () => ( {
	__esModule: true,
	useNavigate: jest.fn(),
} ) );

jest.mock( '../../../src/components/DocumentIcon', () => ( {
	__esModule: true,
	default: ( { icon } ) => <span data-testid="document-icon">{ icon }</span>,
} ) );

jest.mock( '../../../src/components/DocumentVisibilityHost', () => ( {
	__esModule: true,
	openDocumentVisibility: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import { DataViews } from '@wordpress/dataviews/wp';
import { useNavigate } from '@tanstack/react-router';

import { DEFAULT_GRID_PREVIEW_SIZE } from '../../../src/components/dataViewAdapter';
import { openDocumentVisibility } from '../../../src/components/DocumentVisibilityHost';
import VisibilityPane, {
	visibilityPath,
} from '../../../src/components/VisibilityPane';

const navigate = jest.fn();

function overviewItem( overrides ) {
	return {
		id: 1,
		title: 'Document',
		slug: 'document',
		type: 'document',
		status: 'private',
		visibility: 'private',
		through: [],
		link: '',
		modified: '2026-05-31T10:00:00',
		icon: '',
		...overrides,
	};
}

function respond( items ) {
	apiFetch.mockResolvedValue( {
		items,
		total: items.length,
		totalPages: items.length > 0 ? 1 : 0,
	} );
}

function lastProps() {
	return DataViews.mock.calls.at( -1 )[ 0 ];
}

beforeEach( () => {
	jest.clearAllMocks();
	useNavigate.mockReturnValue( navigate );
	respond( [] );
} );

describe( 'visibilityPath', () => {
	it( 'sends paging, search, sort and the visibility filter to the server', () => {
		const path = visibilityPath( {
			page: 2,
			perPage: 25,
			search: 'dune',
			sort: { field: 'title', direction: 'asc' },
			filters: [
				{ field: 'visibility', operator: 'is', value: 'through' },
			],
		} );
		const query = new URLSearchParams( path.split( '?' )[ 1 ] );

		expect( path.startsWith( '/cortext/v1/visibility?' ) ).toBe( true );
		expect( Object.fromEntries( query ) ).toEqual( {
			page: '2',
			per_page: '25',
			search: 'dune',
			visibility: 'through',
			orderby: 'title',
			order: 'asc',
		} );
	} );

	it( 'leaves out an empty search and filter', () => {
		const path = visibilityPath( {
			page: 1,
			perPage: 25,
			search: '',
			sort: { field: 'modified', direction: 'desc' },
			filters: [],
		} );

		expect( path ).not.toContain( 'search=' );
		expect( path ).not.toContain( 'visibility=' );
	} );
} );

describe( 'VisibilityPane', () => {
	it( 'asks the server only while the pane shows', async () => {
		const { rerender } = render( <VisibilityPane isActive={ false } /> );
		expect( apiFetch ).not.toHaveBeenCalled();

		rerender( <VisibilityPane isActive /> );
		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 1 ) );

		rerender( <VisibilityPane isActive={ false } /> );
		rerender( <VisibilityPane isActive /> );
		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 2 ) );
	} );

	it( 'waits briefly, then shows the spinner until the first page arrives', () => {
		jest.useFakeTimers();
		apiFetch.mockReturnValue( new Promise( () => {} ) );

		try {
			render( <VisibilityPane isActive /> );
			expect( screen.queryByTestId( 'spinner' ) ).not.toBeInTheDocument();

			act( () => {
				jest.advanceTimersByTime( 120 );
			} );

			expect( screen.getByTestId( 'spinner' ) ).toBeInTheDocument();
			expect( DataViews ).not.toHaveBeenCalled();
		} finally {
			jest.useRealTimers();
		}
	} );

	it( 'shows how the web sees each document', async () => {
		respond( [
			overviewItem( {
				id: 10,
				title: 'Handbook',
				visibility: 'public',
				link: 'https://example.test/handbook/',
			} ),
			overviewItem( {
				id: 20,
				title: 'Dune',
				visibility: 'through',
				through: [ { id: 30, title: 'Books' } ],
			} ),
			overviewItem( { id: 30, title: 'Books', type: 'collection' } ),
		] );

		render( <VisibilityPane isActive /> );

		expect( await screen.findByText( 'Handbook' ) ).toBeInTheDocument();
		expect( screen.getByTestId( '10-visibility' ) ).toHaveTextContent(
			'Public'
		);
		expect( screen.getByTestId( '20-visibility' ) ).toHaveTextContent(
			'Public as a row of %s'
		);
		expect( screen.getByTestId( '30-visibility' ) ).toHaveTextContent(
			'Private'
		);
		expect( screen.getByTestId( '30-type' ) ).toHaveTextContent(
			'Collection'
		);
		expect( screen.getByTestId( '10-link' ) ).toHaveTextContent( 'View' );
		expect( screen.getByTestId( '20-link' ) ).toHaveTextContent( 'N/A' );
		expect( lastProps().paginationInfo ).toEqual( {
			totalItems: 3,
			totalPages: 1,
		} );
		expect( lastProps().defaultLayouts ).toEqual( {
			table: { layout: { density: 'compact' } },
			grid: { layout: { previewSize: DEFAULT_GRID_PREVIEW_SIZE } },
			list: { layout: {} },
		} );
	} );

	it( 'opens a document and asks who can see it', async () => {
		respond( [
			overviewItem( { id: 10, slug: 'handbook', title: 'Handbook' } ),
		] );

		render( <VisibilityPane isActive /> );
		fireEvent.click( await screen.findByText( 'Handbook' ) );

		expect( navigate ).toHaveBeenCalledWith( {
			to: '/$',
			params: { _splat: 'handbook-10' },
		} );

		const action = lastProps().actions.find(
			( { id } ) => id === 'visibility'
		);
		action.callback( [ lastProps().data[ 0 ] ] );
		expect( openDocumentVisibility ).toHaveBeenCalledWith( 10 );
	} );

	it( 'asks again with the new filter when the view changes', async () => {
		render( <VisibilityPane isActive /> );
		await waitFor( () => expect( DataViews ).toHaveBeenCalled() );

		act( () => {
			lastProps().onChangeView( {
				...lastProps().view,
				filters: [
					{ field: 'visibility', operator: 'is', value: 'public' },
				],
			} );
		} );

		await waitFor( () => expect( apiFetch ).toHaveBeenCalledTimes( 2 ) );
		expect( apiFetch.mock.calls[ 1 ][ 0 ].path ).toContain(
			'visibility=public'
		);
	} );

	it( 'says so when the list fails to load', async () => {
		apiFetch.mockRejectedValue( new Error( 'nope' ) );

		render( <VisibilityPane isActive /> );

		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
			"Couldn't load your documents."
		);
	} );
} );
