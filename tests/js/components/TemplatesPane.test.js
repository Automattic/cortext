import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock( '@wordpress/i18n', () => ( {
	__: ( value ) => value,
	sprintf: ( template, value ) => template.replace( '%s', value ),
} ) );

jest.mock( '@wordpress/icons', () => ( { plus: 'plus' } ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: ( { children, onClick, disabled } ) => (
		<button type="button" onClick={ onClick } disabled={ disabled }>
			{ children }
		</button>
	),
	__experimentalHeading: ( { children } ) => <h2>{ children }</h2>,
	__experimentalHStack: ( { children } ) => <div>{ children }</div>,
	__experimentalText: ( { children } ) => <p>{ children }</p>,
	__experimentalVStack: ( { children } ) => <div>{ children }</div>,
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	useEntityRecord: ( _kind, _name, id ) => ( {
		record: id ? { id, title: { raw: 'Tasks' } } : null,
	} ),
} ) );

jest.mock( '../../../src/components/TemplatesList', () =>
	jest.fn( ( props ) => (
		<div data-testid="list">
			{ props.kind } { props.collectionId }
			{ props.error ? <span role="alert">{ props.error }</span> : null }
		</div>
	) )
);

const mockOpenTemplate = jest.fn();
const mockCreateTemplate = jest.fn();
const mockCreateFromTemplateAndOpen = jest.fn();
jest.mock( '../../../src/templates', () => ( {
	TEMPLATE_KIND_PAGE: 'page',
	TEMPLATE_KIND_ROW: 'row',
	useCreateFromTemplateAndOpen: () => mockCreateFromTemplateAndOpen,
	useCreateTemplate: () => mockCreateTemplate,
	useOpenTemplate: () => mockOpenTemplate,
	useTemplatesTitles: ( collectionId ) => ( {
		manage: collectionId ? 'Task templates' : 'Page templates',
		pick: 'New page from a template',
	} ),
} ) );

import TemplatesPane from '../../../src/components/TemplatesPane';
import TemplatesList from '../../../src/components/TemplatesList';

beforeEach( () => {
	jest.clearAllMocks();
} );

describe( 'TemplatesPane', () => {
	it( "lists a collection's templates and opens them in the peek", () => {
		render( <TemplatesPane collectionId={ 210 } isActive /> );

		expect( screen.getByTestId( 'list' ) ).toHaveTextContent( 'row 210' );
		expect(
			screen.getByText(
				'Documents you add to Tasks can start from one of these.'
			)
		).toBeInTheDocument();
		TemplatesList.mock.calls.at( -1 )[ 0 ].onEdit( 5 );
		expect( mockOpenTemplate ).toHaveBeenCalledWith( 5, {
			collectionId: 210,
		} );
	} );

	it( "lists the sidebar's templates without a collection", () => {
		render( <TemplatesPane collectionId={ null } isActive /> );

		expect( screen.getByTestId( 'list' ) ).toHaveTextContent( 'page' );
	} );

	it( "doesn't load the list while hidden", () => {
		render( <TemplatesPane collectionId={ 210 } isActive={ false } /> );

		expect( screen.queryByTestId( 'list' ) ).toBeNull();
	} );

	it( 'starts a template in the collection, or says why it could not', async () => {
		mockCreateTemplate
			.mockResolvedValueOnce( { id: 9 } )
			.mockRejectedValueOnce( new Error( 'Nope' ) );
		render( <TemplatesPane collectionId={ 210 } isActive /> );

		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'New template' } )
			)
		);
		expect( mockCreateTemplate ).toHaveBeenCalledWith( {
			kind: 'row',
			collectionId: 210,
		} );

		await act( async () =>
			fireEvent.click(
				screen.getByRole( 'button', { name: 'New template' } )
			)
		);
		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Nope' );
	} );
	it( 'creates a document from a template, or says why it could not', async () => {
		mockCreateFromTemplateAndOpen
			.mockResolvedValueOnce( { id: 12 } )
			.mockRejectedValueOnce( new Error( 'Nope' ) );
		render( <TemplatesPane collectionId={ 210 } isActive /> );

		await act( async () =>
			TemplatesList.mock.calls.at( -1 )[ 0 ].onUse( { id: 5 } )
		);
		expect( mockCreateFromTemplateAndOpen ).toHaveBeenCalledWith(
			{ id: 5 },
			{ collectionId: 210 }
		);
		expect( screen.queryByRole( 'alert' ) ).toBeNull();

		await act( async () =>
			TemplatesList.mock.calls.at( -1 )[ 0 ].onUse( null )
		);
		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Nope' );
	} );
} );
