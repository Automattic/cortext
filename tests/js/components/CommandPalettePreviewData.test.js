import { act, render, screen } from '@testing-library/react';

const mockApiFetch = jest.fn();
jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: ( ...args ) => mockApiFetch( ...args ),
} ) );

const mockReadOnlyDataView = jest.fn();
jest.mock( '../../../src/components/PublicDataView', () => {
	const actual = jest.requireActual(
		'../../../src/components/PublicDataView'
	);
	return {
		...actual,
		ReadOnlyDataView: ( props ) => {
			mockReadOnlyDataView( props );
			return <div data-testid="rows" />;
		},
	};
} );

import {
	PreviewProperties,
	PreviewTable,
	blockView,
	previewTableArgs,
} from '../../../src/components/CommandPalettePreviewData';
import {
	forgetPreviewRows,
	preloadPreviewRows,
} from '../../../src/hooks/usePreviewRows';

const FIELDS = [
	{ id: 1, label: 'Status', type: 'text' },
	{ id: 2, label: 'Notes', type: 'text' },
	{ id: 3, label: 'Done', type: 'checkbox' },
	{ id: 4, label: 'Tags', type: 'multiselect', options: [] },
];

function rowsBody( extra = {} ) {
	return {
		rows: [
			{
				id: 77,
				title: { raw: 'Ship it', rendered: 'Ship it' },
				meta: {
					'field-1': 'Doing',
					'field-2': '',
					'field-3': false,
					'field-4': [],
				},
			},
		],
		total: 1,
		totalPages: 1,
		collection: { id: 9, title: { raw: 'Projects', rendered: 'Projects' } },
		fields: FIELDS,
		...extra,
	};
}

function requestedPaths() {
	return mockApiFetch.mock.calls.map( ( [ { path } ] ) =>
		decodeURIComponent( path )
	);
}

async function renderAndFetch( element ) {
	let result;
	await act( async () => {
		result = render( element );
	} );
	await act( async () => {
		jest.advanceTimersByTime( 80 );
	} );
	return result;
}

beforeEach( () => {
	jest.useFakeTimers();
	forgetPreviewRows();
	mockApiFetch.mockReset();
	mockApiFetch.mockResolvedValue( rowsBody() );
	mockReadOnlyDataView.mockReset();
	window.localStorage.clear();
} );

afterEach( () => {
	jest.useRealTimers();
} );

describe( 'blockView', () => {
	it( 'opens on the first view kept in the block', () => {
		expect(
			blockView( {
				view_list: [
					{
						slug: 'board',
						title: 'Board',
						view: {
							type: 'board',
							sort: { field: 'title', direction: 'desc' },
						},
					},
					{ slug: 'table', title: 'Table', view: { type: 'table' } },
				],
			} )
		).toEqual(
			expect.objectContaining( {
				type: 'board',
				sort: { field: 'title', direction: 'desc' },
			} )
		);
	} );

	it( 'reads the single view of a block saved before named views', () => {
		expect( blockView( { view: { type: 'grid' } } ) ).toEqual(
			expect.objectContaining( { type: 'grid' } )
		);
	} );
} );

describe( 'PreviewTable', () => {
	it( "asks for the collection's own view, the one this browser last showed", async () => {
		window.localStorage.setItem(
			'cortext.activeViews',
			JSON.stringify( { 9: 'view-2' } )
		);
		mockApiFetch.mockResolvedValue(
			rowsBody( {
				view: { slug: 'view-2', title: 'Grid', view: { type: 'grid' } },
			} )
		);

		await renderAndFetch( <PreviewTable collectionId={ 9 } /> );

		expect( requestedPaths() ).toEqual( [
			'/cortext/v1/rows?context=edit&trait=9&per_page=8&view=view-2',
		] );
		expect( mockReadOnlyDataView ).toHaveBeenLastCalledWith(
			expect.objectContaining( {
				view: expect.objectContaining( { type: 'grid', perPage: 8 } ),
				showPagination: false,
				isServerPaginated: true,
			} )
		);
		// A collection's own table sits under its title already.
		expect( screen.queryByText( 'Projects' ) ).toBeNull();
	} );

	it( "asks for the collection's first view when this browser remembers none", async () => {
		await renderAndFetch( <PreviewTable collectionId={ 9 } /> );

		expect( requestedPaths() ).toEqual( [
			'/cortext/v1/rows?context=edit&trait=9&per_page=8&view=*',
		] );
	} );

	it( 'sends the order and filters of a view kept in a block, and names the collection', async () => {
		await renderAndFetch(
			<PreviewTable
				collectionId={ 9 }
				attributes={ {
					collectionId: 9,
					view: {
						type: 'table',
						sort: { field: 'title', direction: 'desc' },
					},
				} }
			/>
		);

		expect( requestedPaths()[ 0 ] ).toContain(
			'view[sort][field]=title&view[sort][direction]=desc'
		);
		expect( screen.getByText( 'Projects' ) ).toBeInTheDocument();
	} );

	it( 'waits a moment before asking, and asks again only when its answer is old', async () => {
		const { unmount } = render( <PreviewTable collectionId={ 9 } /> );
		expect( mockApiFetch ).not.toHaveBeenCalled();
		unmount();

		await renderAndFetch( <PreviewTable collectionId={ 9 } /> );
		expect( mockApiFetch ).toHaveBeenCalledTimes( 1 );

		// Coming back paints the kept rows without a request.
		await act( async () => {
			render( <PreviewTable collectionId={ 9 } /> );
		} );
		expect( mockApiFetch ).toHaveBeenCalledTimes( 1 );
		expect( screen.getAllByTestId( 'rows' ) ).toHaveLength( 2 );

		// An old answer still paints at once, and is asked for again.
		jest.advanceTimersByTime( 30000 );
		await act( async () => {
			render( <PreviewTable collectionId={ 9 } /> );
		} );
		expect( screen.getAllByTestId( 'rows' ) ).toHaveLength( 3 );
		await act( async () => {
			jest.advanceTimersByTime( 0 );
		} );
		expect( mockApiFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'shows preloaded rows without asking again', async () => {
		await act( async () => {
			preloadPreviewRows( previewTableArgs( 9, null ) );
		} );
		expect( mockApiFetch ).toHaveBeenCalledTimes( 1 );

		await act( async () => {
			render( <PreviewTable collectionId={ 9 } /> );
		} );

		expect( mockApiFetch ).toHaveBeenCalledTimes( 1 );
		expect( screen.getByTestId( 'rows' ) ).toBeInTheDocument();

		// Preloading what is kept and fresh asks for nothing.
		preloadPreviewRows( previewTableArgs( 9, null ) );
		expect( mockApiFetch ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'shares one request between two tables of a collection', async () => {
		await renderAndFetch(
			<>
				<PreviewTable collectionId={ 9 } />
				<PreviewTable collectionId={ 9 } />
			</>
		);

		expect( mockApiFetch ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'shows nothing when the rows cannot be loaded', async () => {
		mockApiFetch.mockRejectedValue( new Error( 'nope' ) );

		const { container } = await renderAndFetch(
			<PreviewTable collectionId={ 9 } />
		);

		expect( container ).toBeEmptyDOMElement();
	} );
} );

describe( 'PreviewProperties', () => {
	it( 'lists only the properties that have a value', async () => {
		await renderAndFetch(
			<PreviewProperties collectionId={ 9 } rowId={ 77 } />
		);

		expect( requestedPaths() ).toEqual( [
			'/cortext/v1/rows?context=edit&trait=9&include[0]=77',
		] );
		expect( screen.getByText( 'Status' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Doing' ) ).toBeInTheDocument();
		expect( screen.queryByText( 'Notes' ) ).toBeNull();
		expect( screen.queryByText( 'Done' ) ).toBeNull();
		expect( screen.queryByText( 'Tags' ) ).toBeNull();
	} );

	it( 'shows relations as the chips the document shows them in', async () => {
		const body = rowsBody( {
			fields: [ { id: 5, label: 'Author', type: 'relation' } ],
		} );
		body.rows[ 0 ].meta = {
			'field-5': [ { id: 12, title: { raw: 'Toni Morrison' } } ],
		};
		mockApiFetch.mockResolvedValue( body );

		const { container } = await renderAndFetch(
			<PreviewProperties collectionId={ 9 } rowId={ 77 } />
		);

		expect(
			container.querySelector( '.cortext-relation-edit__toggle-ref' )
		).toHaveTextContent( 'Toni Morrison' );
		expect(
			container.querySelector( '[data-cortext-field-type="relation"]' )
		).not.toBeNull();
	} );

	it( 'follows the order and hidden properties of the row page', async () => {
		const body = rowsBody( {
			fields: [
				{ id: 1, label: 'Status', type: 'text' },
				{ id: 2, label: 'Owner', type: 'text' },
				{ id: 3, label: 'Secret', type: 'text' },
			],
			collection: {
				id: 9,
				title: { raw: 'Projects' },
				detail_layout: {
					fields: [
						{ field: 'field-2', visible: true },
						{ field: 'field-3', visible: false },
						{ field: 'field-1', visible: true },
					],
				},
			},
		} );
		body.rows[ 0 ].meta = {
			'field-1': 'Doing',
			'field-2': 'Ana',
			'field-3': 'Hidden',
		};
		mockApiFetch.mockResolvedValue( body );

		const { container } = await renderAndFetch(
			<PreviewProperties collectionId={ 9 } rowId={ 77 } />
		);

		expect(
			Array.from(
				container.querySelectorAll(
					'.cortext-row-detail__property-label-text'
				),
				( node ) => node.textContent
			)
		).toEqual( [ 'Owner', 'Status' ] );
	} );

	it( 'lists at most six', async () => {
		const fields = Array.from( { length: 8 }, ( _, index ) => ( {
			id: index + 1,
			label: `Property ${ index + 1 }`,
			type: 'text',
		} ) );
		const body = rowsBody( { fields } );
		body.rows[ 0 ].meta = Object.fromEntries(
			fields.map( ( field ) => [ `field-${ field.id }`, 'value' ] )
		);
		mockApiFetch.mockResolvedValue( body );

		await renderAndFetch(
			<PreviewProperties collectionId={ 9 } rowId={ 77 } />
		);

		expect( screen.getAllByText( 'value' ) ).toHaveLength( 6 );
		expect( screen.queryByText( 'Property 7' ) ).toBeNull();
	} );
} );
