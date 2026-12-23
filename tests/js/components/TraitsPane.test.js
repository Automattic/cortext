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
		Button: ( { children, onClick, className, label } ) =>
			ReactLib.createElement(
				'button',
				{ type: 'button', className, onClick, title: label },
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

const mockCreateFromTemplateAndOpen = jest.fn();
jest.mock( '../../../src/templates', () => ( {
	__esModule: true,
	TEMPLATE_KIND_ROW: 'row',
	useCreateFromTemplateAndOpen: () => mockCreateFromTemplateAndOpen,
	useTemplates: jest.fn(),
} ) );

jest.mock( '../../../src/templates/actions', () => ( {} ) );

jest.mock( '../../../src/components/TemplatesManagerModal', () => ( {
	__esModule: true,
	default: ( { kind, collectionId, onClose, onUse, onReopen } ) => (
		<div data-testid="row-templates">
			{ kind } { collectionId }
			<button type="button" onClick={ onClose }>
				Close templates
			</button>
			<button type="button" onClick={ () => onUse( { id: 5 } ) }>
				Use 5
			</button>
			<button
				type="button"
				onClick={ () => {
					onClose();
					onReopen();
				} }
			>
				Edit and go back
			</button>
		</div>
	),
} ) );

import apiFetch from '@wordpress/api-fetch';
import { DataViews } from '@wordpress/dataviews/wp';
import { useNavigate } from '@tanstack/react-router';

import { useTemplates } from '../../../src/templates';
import TraitsPane from '../../../src/components/TraitsPane';

const navigate = jest.fn();

const TRAITS = [
	{
		id: 12,
		title: 'Authors',
		singular_name: 'Author',
		path: 'authors-12',
		documents: 123,
		properties: 8,
		kind_of: [ 11 ],
		related: [
			{ id: 13, properties: [ 'Books', 'Translations' ] },
			{ id: 14, properties: [ 'Agency' ] },
			{ id: 11, properties: [ 'Editor' ] },
		],
	},
	{
		id: 11,
		title: 'People',
		singular_name: 'Person',
		path: 'people-11',
		icon: 'rocket',
		documents: 45,
		properties: 6,
		kind_of: [],
		related: [],
	},
	{
		id: 13,
		title: 'Books',
		singular_name: 'Book',
		path: 'books-13',
		documents: 6,
		properties: 0,
		kind_of: [],
		related: [ { id: 12, properties: [ 'Author' ] } ],
	},
	{
		id: 14,
		title: 'Agencies',
		path: 'agencies-14',
		documents: 2,
		properties: 0,
		kind_of: [],
		related: [],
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
	useTemplates.mockReturnValue( {
		templates: [
			{ id: 1, title: 'Profile', collection_id: 12 },
			{ id: 2, title: 'Interview', collection_id: 12, is_default: true },
			{ id: 3, title: 'Review', collection_id: 13 },
		],
	} );
} );

describe( 'TraitsPane', () => {
	it( 'does not fetch while hidden', async () => {
		await renderPane( { isActive: false } );

		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'lists every trait with its counts', async () => {
		await renderPane();

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/traits',
		} );
		expect( screen.getByTestId( '12-properties' ) ).toHaveTextContent(
			'8'
		);
		expect( screen.getByTestId( '12-documents' ) ).toHaveTextContent(
			'123'
		);
	} );

	it( 'counts the row templates of each trait’s collection', async () => {
		await renderPane();

		expect( screen.getByTestId( '12-templates' ) ).toHaveTextContent( '2' );
		expect( screen.getByTestId( '13-templates' ) ).toHaveTextContent( '1' );
		expect( screen.getByTestId( '14-templates' ) ).toHaveTextContent( '0' );
		expect( useTemplates ).toHaveBeenLastCalledWith( {
			kind: 'row',
			enabled: true,
		} );
	} );

	it( 'names the template New starts from', async () => {
		await renderPane();

		expect(
			within( screen.getByTestId( '12-templates' ) ).getByRole( 'button' )
		).toHaveAttribute( 'title', '%1$s. New starts from “%2$s”.' );
	} );

	it( 'does not load templates while hidden', async () => {
		await renderPane( { isActive: false } );

		expect( useTemplates ).toHaveBeenLastCalledWith( {
			kind: 'row',
			enabled: false,
		} );
	} );

	it( 'opens a collection’s templates from its count', async () => {
		await renderPane();

		fireEvent.click(
			within( screen.getByTestId( '13-templates' ) ).getByRole( 'button' )
		);
		expect( screen.getByTestId( 'row-templates' ) ).toHaveTextContent(
			'row 13'
		);

		fireEvent.click( screen.getByText( 'Close templates' ) );
		expect( screen.queryByTestId( 'row-templates' ) ).toBeNull();
	} );

	it( 'creates a document from a collection’s template and reopens its list', async () => {
		await renderPane();
		fireEvent.click(
			within( screen.getByTestId( '13-templates' ) ).getByRole( 'button' )
		);

		fireEvent.click( screen.getByText( 'Use 5' ) );
		expect( mockCreateFromTemplateAndOpen ).toHaveBeenCalledWith(
			{ id: 5 },
			{ collectionId: 13 }
		);

		fireEvent.click( screen.getByText( 'Edit and go back' ) );
		expect( screen.getByTestId( 'row-templates' ) ).toHaveTextContent(
			'row 13'
		);
	} );

	it( 'names a trait by its singular name, with the collection title beside it', async () => {
		await renderPane();

		const name = screen.getByTestId( '12-name' );
		expect( within( name ).getByRole( 'button' ) ).toHaveTextContent(
			/Author$/
		);
		expect( within( name ).getByText( 'Authors' ) ).toBeInTheDocument();
	} );

	it( 'names a trait without a singular name by its title, once', async () => {
		await renderPane();

		expect(
			within( screen.getByTestId( '14-name' ) ).getAllByText( 'Agencies' )
		).toHaveLength( 1 );
	} );

	it( 'finds a trait by either name', async () => {
		await renderPane();

		const { fields } = DataViews.mock.calls.at( -1 )[ 0 ];
		const name = fields.find( ( field ) => field.id === 'name' );
		const items = DataViews.mock.calls.at( -1 )[ 0 ].data;
		expect( name.getValue( { item: items[ 0 ] } ) ).toBe(
			'Author Authors'
		);
		expect( name.getValue( { item: items[ 3 ] } ) ).toBe( 'Agencies' );
	} );

	it( 'shows what a trait is a kind of, by its singular name', async () => {
		await renderPane();

		expect( screen.getByTestId( '12-kindOf' ) ).toHaveTextContent(
			'Person'
		);
		expect( screen.getByTestId( '12-kindOf' ) ).not.toHaveTextContent(
			'People'
		);
		expect( screen.getByTestId( '11-kindOf' ) ).toBeEmptyDOMElement();
	} );

	it( 'shows the first two related traits and counts the rest', async () => {
		await renderPane();

		const related = screen.getByTestId( '12-related' );
		expect( related ).toHaveTextContent( 'Book' );
		expect( related ).toHaveTextContent( 'Agencies' );
		expect( related ).not.toHaveTextContent( 'Person' );
		expect( related ).toHaveTextContent( '+%d more' );
	} );

	it.each( [
		[ 'the trait', '12-name', 'Author', 'authors-12' ],
		[ 'the document count', '12-documents', '123', 'authors-12' ],
		[ 'the trait it is a kind of', '12-kindOf', 'Person', 'people-11' ],
		[ 'a related trait', '12-related', 'Book', 'books-13' ],
	] )( 'opens the collection %s names', async ( _, cell, text, path ) => {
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

	it( 'offers every trait as a filter option for the two lists', async () => {
		await renderPane();

		const { fields } = DataViews.mock.calls.at( -1 )[ 0 ];
		const byId = Object.fromEntries(
			fields.map( ( field ) => [ field.id, field ] )
		);
		const labels = [ 'Author', 'Person', 'Book', 'Agencies' ];
		expect( byId.kindOf.elements.map( ( e ) => e.label ) ).toEqual(
			labels
		);
		expect( byId.related.elements.map( ( e ) => e.label ) ).toEqual(
			labels
		);
		const items = DataViews.mock.calls.at( -1 )[ 0 ].data;
		expect( byId.kindOf.getValue( { item: items[ 0 ] } ) ).toEqual( [
			'11',
		] );
		expect( byId.related.getValue( { item: items[ 0 ] } ) ).toEqual( [
			'13',
			'14',
			'11',
		] );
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

	it( 'says nothing matches when a search leaves no traits', async () => {
		const { filterSortAndPaginate } = jest.requireMock(
			'@wordpress/dataviews/wp'
		);
		filterSortAndPaginate.mockImplementation( () => ( {
			data: [],
			paginationInfo: { totalItems: 0, totalPages: 0 },
		} ) );

		await renderPane();

		expect( screen.getByText( 'No traits match.' ) ).toBeInTheDocument();
		expect( screen.queryByText( /No traits yet/ ) ).not.toBeInTheDocument();
	} );
} );
