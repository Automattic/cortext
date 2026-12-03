import {
	dataViewsLayoutType,
	normalizeLayoutType,
} from '../../../src/components/dataViewLayouts';

describe( 'dataViewLayouts', () => {
	it( 'accepts the board and falls back to the table for unknown layouts', () => {
		expect( normalizeLayoutType( 'board' ) ).toBe( 'board' );
		expect( normalizeLayoutType( 'calendar' ) ).toBe( 'table' );
		expect( normalizeLayoutType( undefined ) ).toBe( 'table' );
	} );

	it( 'stands in a grid for the board when talking to DataViews', () => {
		expect( dataViewsLayoutType( 'board' ) ).toBe( 'grid' );
		expect( dataViewsLayoutType( 'list' ) ).toBe( 'list' );
		expect( dataViewsLayoutType( 'calendar' ) ).toBe( 'table' );
	} );
} );
