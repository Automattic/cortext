import {
	restoreSorts,
	sortFromList,
	sortList,
} from '../../../src/utils/viewSorts';

const SAVED = {
	field: 'field-1',
	direction: 'desc',
	then: [ { field: 'title', direction: 'asc' } ],
};

describe( 'viewSorts', () => {
	it( 'reads a view saved with one sort', () => {
		expect( sortList( { field: 'title', direction: 'desc' } ) ).toEqual( [
			{ field: 'title', direction: 'desc' },
		] );
		expect( sortList( null ) ).toEqual( [] );
	} );

	it( 'goes from a saved sort to a list and back', () => {
		expect( sortList( SAVED ) ).toEqual( [
			{ field: 'field-1', direction: 'desc' },
			{ field: 'title', direction: 'asc' },
		] );
		expect( sortFromList( sortList( SAVED ) ) ).toEqual( SAVED );
		expect( sortFromList( [] ) ).toBeNull();
	} );

	it( 'keeps the other sorts when the first one changes direction', () => {
		expect(
			restoreSorts( SAVED, { field: 'field-1', direction: 'asc' } )
		).toEqual( { ...SAVED, direction: 'asc' } );
		expect(
			restoreSorts( SAVED, { field: 'title', direction: 'asc' } )
		).toEqual( { field: 'title', direction: 'asc' } );
	} );
} );
