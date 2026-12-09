jest.mock( '../../../../src/hooks/useCollectionFields', () => jest.fn() );

import { render } from '@testing-library/react';

import useCollectionFields from '../../../../src/hooks/useCollectionFields';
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
