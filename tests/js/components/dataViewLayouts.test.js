import {
	dataViewsLayoutType,
	normalizeLayoutType,
} from '../../../src/components/dataViewLayouts';

describe( 'dataViewLayouts', () => {
	it( 'accepts the board and the calendar and falls back to the table for unknown layouts', () => {
		expect( normalizeLayoutType( 'board' ) ).toBe( 'board' );
		expect( normalizeLayoutType( 'calendar' ) ).toBe( 'calendar' );
		expect( normalizeLayoutType( 'timeline' ) ).toBe( 'table' );
		expect( normalizeLayoutType( undefined ) ).toBe( 'table' );
	} );

	it( 'stands in a grid for Cortext’s own layouts when talking to DataViews', () => {
		expect( dataViewsLayoutType( 'board' ) ).toBe( 'grid' );
		expect( dataViewsLayoutType( 'calendar' ) ).toBe( 'grid' );
		expect( dataViewsLayoutType( 'list' ) ).toBe( 'list' );
		expect( dataViewsLayoutType( 'timeline' ) ).toBe( 'table' );
	} );
} );
