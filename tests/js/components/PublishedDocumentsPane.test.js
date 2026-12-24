import { act, render, screen, waitFor } from '@testing-library/react';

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

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: 'core',
	useEntityRecords: jest.fn(),
} ) );

const mockInvalidateResolution = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	useDispatch: () => ( {
		invalidateResolution: mockInvalidateResolution,
	} ),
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
						{
							key: itemId,
							role: 'row',
							'data-testid': itemId,
						},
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

jest.mock( '../../../src/hooks/useCollectionDependentPages', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import { useEntityRecords } from '@wordpress/core-data';
import { DataViews } from '@wordpress/dataviews/wp';
import { useNavigate } from '@tanstack/react-router';

import { DEFAULT_GRID_PREVIEW_SIZE } from '../../../src/components/dataViewAdapter';
import PublishedDocumentsPane from '../../../src/components/PublishedDocumentsPane';
import {
	POST_TYPE,
	publishedDocumentsQuery,
} from '../../../src/components/page-queries';

import useCollectionDependentPages from '../../../src/hooks/useCollectionDependentPages';
import { notifyDocumentPublishChanged } from '../../../src/hooks/documentPublishInvalidation';

const navigate = jest.fn();
const FIRST_PAGE = publishedDocumentsQuery( {
	page: 1,
	perPage: 25,
	search: '',
	sort: { field: 'modified', direction: 'desc' },
} );

function lastQuery() {
	return useEntityRecords.mock.lastCall[ 2 ];
}

function changeView( changes ) {
	const { view, onChangeView } = DataViews.mock.lastCall[ 0 ];
	act( () => onChangeView( { ...view, ...changes } ) );
}

function documentRecord( overrides ) {
	return {
		id: 1,
		slug: 'document',
		title: { raw: 'Document' },
		modified: '2026-05-31T10:00:00',
		link: 'https://example.test/document/',
		meta: {},
		crtxt_trait: [],
		cortext_defines_trait: false,
		...overrides,
	};
}

beforeEach( () => {
	jest.clearAllMocks();
	useNavigate.mockReturnValue( navigate );
	useEntityRecords.mockReturnValue( {
		records: [],
		hasResolved: true,
	} );
} );

describe( 'PublishedDocumentsPane', () => {
	it( 'links a collection public only in pages to the first page that opens', () => {
		useEntityRecords.mockReturnValue( {
			records: [
				documentRecord( {
					id: 5,
					link: 'https://example.test/own/',
					cortext_defines_trait: true,
					cortext_published_on_pages: true,
				} ),
			],
			hasResolved: true,
		} );
		useCollectionDependentPages.mockReturnValue( {
			dependentPages: [
				{ id: 8, title: 'A', link: null },
				{ id: 9, title: 'B', link: 'https://example.test/page/' },
			],
		} );
		const { rerender } = render( <PublishedDocumentsPane isActive /> );
		const cell = () => screen.getByTestId( 'document-5-link' );

		expect( screen.getByRole( 'link', { name: 'View' } ) ).toHaveAttribute(
			'href',
			'https://example.test/page/'
		);

		// Until they load, or with none left, there's nothing to say.
		useCollectionDependentPages.mockReturnValue( { dependentPages: null } );
		rerender( <PublishedDocumentsPane isActive key="again" /> );
		expect( cell() ).toBeEmptyDOMElement();
	} );

	it( 'loads a page of the list and says how many there are', () => {
		useEntityRecords.mockReturnValue( {
			records: [ documentRecord() ],
			hasResolved: true,
			totalItems: 130,
			totalPages: 6,
		} );
		render( <PublishedDocumentsPane isActive /> );

		expect( useEntityRecords ).toHaveBeenCalledWith(
			'postType',
			POST_TYPE,
			FIRST_PAGE,
			{ enabled: true }
		);
		expect( lastQuery() ).toMatchObject( {
			page: 1,
			per_page: 25,
			status: 'publish',
			context: 'edit',
			orderby: 'modified',
			order: 'desc',
		} );
		expect( DataViews.mock.lastCall[ 0 ].paginationInfo ).toEqual( {
			totalItems: 130,
			totalPages: 6,
		} );
	} );

	it( 'searches titles, sorts and filters by type on the server', () => {
		render( <PublishedDocumentsPane isActive /> );

		changeView( {
			page: 2,
			search: 'trip',
			sort: { field: 'title', direction: 'asc' },
		} );
		expect( lastQuery() ).toMatchObject( {
			page: 2,
			search: 'trip',
			search_columns: [ 'post_title' ],
			orderby: 'title',
			order: 'asc',
		} );

		const type = ( operator, value ) =>
			changeView( { filters: [ { field: 'type', operator, value } ] } );
		type( 'is', 'collection' );
		expect( lastQuery() ).toHaveProperty( 'cortext_collections', 1 );
		type( 'isAny', [ 'document' ] );
		expect( lastQuery() ).toHaveProperty( 'cortext_no_collections', 1 );
		type( 'isAny', [ 'document', 'collection' ] );
		expect( lastQuery() ).not.toHaveProperty( 'cortext_collections' );
		expect( lastQuery() ).not.toHaveProperty( 'cortext_no_collections' );
	} );

	it( 'keeps the last page on screen while the next one loads', () => {
		useEntityRecords.mockImplementation( ( kind, name, { page } ) =>
			page === 1
				? {
						records: [ documentRecord( { id: 10 } ) ],
						hasResolved: true,
						totalItems: 26,
						totalPages: 2,
				  }
				: { records: null, hasResolved: false }
		);
		render( <PublishedDocumentsPane isActive /> );

		changeView( { page: 2 } );

		expect( screen.getByTestId( 'document-10' ) ).toBeInTheDocument();
		expect( DataViews.mock.lastCall[ 0 ].isLoading ).toBe( true );
	} );

	it( 'goes back to the first page when the open one is gone', async () => {
		useEntityRecords.mockImplementation( ( kind, name, { page } ) => ( {
			records: page === 1 ? [ documentRecord() ] : null,
			hasResolved: true,
		} ) );
		render( <PublishedDocumentsPane isActive /> );

		changeView( { page: 2 } );

		await waitFor( () => expect( lastQuery().page ).toBe( 1 ) );
	} );

	it( 'says it failed instead of saying nothing is public', () => {
		useEntityRecords.mockReturnValue( {
			records: null,
			hasResolved: true,
		} );
		render( <PublishedDocumentsPane isActive /> );

		expect(
			screen.getByText( "Couldn't load the published documents." )
		).toBeInTheDocument();
		expect( DataViews ).not.toHaveBeenCalled();
	} );

	it( 'refreshes every page it loaded when something is published', () => {
		const { rerender } = render( <PublishedDocumentsPane isActive /> );
		changeView( { page: 2 } );
		rerender( <PublishedDocumentsPane isActive={ false } /> );

		act( () => notifyDocumentPublishChanged() );

		expect( mockInvalidateResolution.mock.calls ).toEqual(
			[ FIRST_PAGE, { ...FIRST_PAGE, page: 2 } ].map( ( query ) => [
				'getEntityRecords',
				[ 'postType', POST_TYPE, query ],
			] )
		);
	} );

	it( 'gives collections their icon and marks documents with a password', () => {
		useEntityRecords.mockReturnValue( {
			records: [
				documentRecord( { id: 10, password: 'secret' } ),
				documentRecord( { id: 30, cortext_defines_trait: true } ),
			],
			hasResolved: true,
		} );
		render( <PublishedDocumentsPane isActive /> );

		expect( screen.getByTestId( 'document-30-title' ) ).toHaveTextContent(
			'"name":"collection"'
		);
		expect(
			screen.getByTestId( 'document-30-title' )
		).not.toHaveTextContent( 'Asks for a password' );
		const locked = screen.getByTestId( 'document-10-title' );
		expect( locked ).toHaveTextContent( 'Asks for a password' );
		expect( locked ).not.toHaveTextContent( 'secret' );
	} );

	it( 'skips the query while the pane is inactive', () => {
		render( <PublishedDocumentsPane isActive={ false } /> );

		expect( useEntityRecords ).toHaveBeenCalledWith(
			'postType',
			POST_TYPE,
			FIRST_PAGE,
			{ enabled: false }
		);
	} );

	it( 'waits briefly, then shows the spinner instead of the empty message until the list resolves', () => {
		jest.useFakeTimers();
		useEntityRecords.mockReturnValue( {
			records: null,
			isResolving: false,
			hasResolved: false,
		} );

		try {
			render( <PublishedDocumentsPane isActive /> );

			expect( screen.queryByTestId( 'spinner' ) ).not.toBeInTheDocument();
			expect( DataViews ).not.toHaveBeenCalled();

			act( () => {
				jest.advanceTimersByTime( 120 );
			} );

			expect( screen.getByTestId( 'spinner' ) ).toBeInTheDocument();
			expect( DataViews ).not.toHaveBeenCalled();
		} finally {
			jest.useRealTimers();
		}
	} );

	it( 'does not prepare the spinner while the pane is hidden', () => {
		jest.useFakeTimers();
		useEntityRecords.mockReturnValue( {
			records: [],
			hasResolved: false,
		} );

		try {
			const { rerender } = render(
				<PublishedDocumentsPane isActive={ false } />
			);
			act( () => {
				jest.advanceTimersByTime( 1000 );
			} );

			rerender( <PublishedDocumentsPane isActive /> );

			expect( screen.queryByTestId( 'spinner' ) ).not.toBeInTheDocument();
		} finally {
			jest.useRealTimers();
		}
	} );

	it( 'keeps the cached list on screen while it refreshes', () => {
		useEntityRecords.mockReturnValue( {
			records: [
				documentRecord( { id: 10, title: { raw: 'Public Page' } } ),
			],
			hasResolved: false,
		} );

		render( <PublishedDocumentsPane isActive /> );

		expect( screen.queryByTestId( 'spinner' ) ).not.toBeInTheDocument();
		expect( screen.getByText( 'Public Page' ) ).toBeInTheDocument();
		expect( DataViews.mock.calls[ 0 ][ 0 ].isLoading ).toBe( true );
	} );

	it( 'passes DataViews 18 layout defaults to the published documents table', () => {
		render( <PublishedDocumentsPane isActive /> );

		expect( DataViews.mock.calls[ 0 ][ 0 ].defaultLayouts ).toEqual( {
			table: { layout: { density: 'compact' } },
			grid: { layout: { previewSize: DEFAULT_GRID_PREVIEW_SIZE } },
			list: { layout: {} },
		} );
		expect( DataViews.mock.calls[ 0 ][ 0 ].view.layout ).toEqual( {
			density: 'compact',
		} );
	} );

	it( 'shows documents, rows, and collections from the same response', () => {
		useEntityRecords.mockReturnValue( {
			records: [
				documentRecord( {
					id: 10,
					slug: 'public-page',
					title: { raw: 'Public Page' },
				} ),
				documentRecord( {
					id: 20,
					slug: 'public-collection-item',
					title: { raw: 'Public Collection Item' },
					crtxt_trait: [ 99 ],
				} ),
				documentRecord( {
					id: 30,
					slug: 'public-collection',
					title: { raw: 'Public Collection' },
					cortext_defines_trait: true,
				} ),
			],
			hasResolved: true,
		} );

		render( <PublishedDocumentsPane isActive /> );

		expect( DataViews ).toHaveBeenCalledTimes( 1 );
		expect( screen.getByText( 'Public Page' ) ).toBeInTheDocument();
		expect(
			screen.getByText( 'Public Collection Item' )
		).toBeInTheDocument();
		expect( screen.getByText( 'Public Collection' ) ).toBeInTheDocument();
		expect( screen.getByTestId( 'document-10-type' ) ).toHaveTextContent(
			'Document'
		);
		expect( screen.getByTestId( 'document-20-type' ) ).toHaveTextContent(
			'Document'
		);
		expect( screen.getByTestId( 'document-30-type' ) ).toHaveTextContent(
			'Collection'
		);

		const typeField = DataViews.mock.calls[ 0 ][ 0 ].fields.find(
			( field ) => field.id === 'type'
		);
		expect( typeField.elements ).toEqual( [
			{ value: 'document', label: 'Document' },
			{ value: 'collection', label: 'Collection' },
		] );
		expect( typeField.filterBy ).toEqual( {
			operators: [ 'is', 'isAny' ],
		} );
		expect(
			DataViews.mock.calls[ 0 ][ 0 ].data.map( ( item ) =>
				typeField.getValue( { item } )
			)
		).toEqual( [ 'document', 'document', 'collection' ] );
	} );
} );
