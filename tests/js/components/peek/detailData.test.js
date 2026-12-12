jest.mock( '../../../../src/hooks/useCollectionFields', () => jest.fn() );
jest.mock( '@wordpress/core-data', () => ( {
	store: 'core',
	useEntityRecord: jest.fn(),
} ) );
let mockLoadError;
jest.mock( '@wordpress/data', () => ( {
	useSelect: ( mapSelect ) =>
		mapSelect( () => ( { getResolutionError: () => mockLoadError } ) ),
} ) );
jest.mock( '../../../../src/templates/useTemplateEditing', () => jest.fn() );
jest.mock( '../../../../src/components/TemplateBar', () => () => null );
jest.mock( '../../../../src/components/TemplatePeekActions', () => () => null );
const mockDismissDocument = jest.fn();
jest.mock( '../../../../src/components/DocumentPeekProvider', () => ( {
	useDocumentPeekSurface: () => ( { dismissDocument: mockDismissDocument } ),
} ) );

import { render } from '@testing-library/react';

import { useEntityRecord } from '@wordpress/core-data';
import useCollectionFields from '../../../../src/hooks/useCollectionFields';
import useTemplateEditing from '../../../../src/templates/useTemplateEditing';
import { getPeekDetailData } from '../../../../src/components/peek/detailData';

describe( 'document peek detail data', () => {
	const DetailData = getPeekDetailData( 'crtxt_document' );

	it( 'loads custom collection rows and unnamed types the same way', () => {
		expect( getPeekDetailData( 'crtxt_tasks' ) ).toBe( DetailData );
		expect( getPeekDetailData( null ) ).toBe( DetailData );
	} );

	it( 'adds the title to the collection fields', () => {
		const status = { id: 'field-7', label: 'Status' };
		useCollectionFields.mockReturnValue( {
			detailFields: [ status ],
			allDetailFields: [ status ],
			detailLayoutEntries: [ 'entry' ],
		} );
		const children = jest.fn( () => null );

		render(
			<DetailData peek={ { collectionId: 7 } }>{ children }</DetailData>
		);

		expect( useCollectionFields ).toHaveBeenCalledWith( 7 );
		const data = children.mock.calls.at( -1 )[ 0 ];
		expect( data.fields.map( ( field ) => field.id ) ).toEqual( [
			'title',
			'field-7',
		] );
		expect( data.allFields.map( ( field ) => field.id ) ).toEqual( [
			'title',
			'field-7',
		] );
		expect( data.detailLayoutEntries ).toEqual( [ 'entry' ] );
	} );

	it( 'keeps the same field lists when only the peek mode changes', () => {
		const status = { id: 'field-7', label: 'Status' };
		useCollectionFields.mockReturnValue( {
			detailFields: [ status ],
			allDetailFields: [ status ],
			detailLayoutEntries: [],
		} );
		const children = jest.fn( () => null );

		const { rerender } = render(
			<DetailData peek={ { collectionId: 7, mode: 'side' } }>
				{ children }
			</DetailData>
		);
		rerender(
			<DetailData peek={ { collectionId: 7, mode: 'modal' } }>
				{ children }
			</DetailData>
		);

		const [ first, second ] = children.mock.calls.map(
			( [ data ] ) => data
		);
		expect( second.fields ).toBe( first.fields );
		expect( second.allFields ).toBe( first.allFields );
	} );

	it( 'renders nothing until the collection fields load', () => {
		useCollectionFields.mockReturnValue( {} );
		const children = jest.fn( () => null );

		render(
			<DetailData peek={ { collectionId: 7 } }>{ children }</DetailData>
		);

		expect( children ).not.toHaveBeenCalled();
	} );
} );

describe( 'template peek detail data', () => {
	const DetailData = getPeekDetailData( 'crtxt_template' );
	const peek = { docId: 318, postType: 'crtxt_template', collectionId: 7 };

	it( "hands over the template's properties, defaults and how they save", () => {
		const record = { id: 318, type: 'crtxt_template' };
		const template = {
			collectionId: 7,
			collection: { id: 7 },
			fields: [ { id: 'field-1', label: 'Status' } ],
			traits: [ { id: 7, title: 'Tasks' } ],
			fallbackRecord: { id: 318, meta: { 'field-1': 'todo' } },
			mutationContext: { saveRowField: jest.fn() },
		};
		useEntityRecord.mockReturnValue( { record } );
		useTemplateEditing.mockReturnValue( template );
		const children = jest.fn( () => null );

		render( <DetailData peek={ peek }>{ children }</DetailData> );

		expect( useTemplateEditing ).toHaveBeenLastCalledWith( record );
		expect( children ).toHaveBeenLastCalledWith(
			expect.objectContaining( {
				fields: template.fields,
				allFields: template.fields,
				detailLayoutEntries: [],
				traits: template.traits,
				propertiesRecord: template.fallbackRecord,
				mutationContext: template.mutationContext,
				banner: expect.anything(),
				actions: expect.anything(),
			} )
		);
	} );

	it( 'shows the loading pane while the template loads', () => {
		useEntityRecord.mockReturnValue( {
			record: undefined,
			hasResolved: false,
		} );
		useTemplateEditing.mockReturnValue( { fields: [] } );
		const children = jest.fn( () => null );

		render( <DetailData peek={ peek }>{ children }</DetailData> );

		expect( children ).toHaveBeenLastCalledWith( {
			fields: [],
			allFields: [],
			detailLayoutEntries: [],
			traits: [],
		} );
		expect( mockDismissDocument ).not.toHaveBeenCalled();
	} );

	it( 'stays open when the template failed to load for another reason', () => {
		mockLoadError = { code: 'internal_error', data: { status: 500 } };
		useEntityRecord.mockReturnValue( {
			record: undefined,
			hasResolved: true,
		} );
		useTemplateEditing.mockReturnValue( { fields: [] } );

		render( <DetailData peek={ peek }>{ () => null }</DetailData> );

		expect( mockDismissDocument ).not.toHaveBeenCalled();
		mockLoadError = undefined;
	} );

	it( 'closes the peek when the template is gone', () => {
		useEntityRecord.mockReturnValue( {
			record: undefined,
			hasResolved: true,
		} );
		useTemplateEditing.mockReturnValue( { fields: [] } );

		const children = jest.fn( () => null );
		render( <DetailData peek={ peek }>{ children }</DetailData> );

		expect( mockDismissDocument ).toHaveBeenCalled();
		expect( children ).not.toHaveBeenCalled();
	} );
} );
