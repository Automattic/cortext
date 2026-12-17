import { menuTemplates } from '../../../src/templates/menuTemplates';

function template( id, { isDefault = false, lastUsed = null, modified } ) {
	return { id, is_default: isDefault, last_used: lastUsed, modified };
}

describe( 'menuTemplates', () => {
	it( 'lists the default, then the last used, then the last edited', () => {
		const templates = [
			template( 1, { modified: '2026-12-10T10:00:00' } ),
			template( 2, { lastUsed: 100, modified: '2026-12-01T10:00:00' } ),
			template( 3, { modified: '2026-12-11T10:00:00' } ),
			template( 4, { lastUsed: 200, modified: '2026-12-02T10:00:00' } ),
			template( 5, {
				isDefault: true,
				modified: '2026-11-01T10:00:00',
			} ),
		];

		const { shown, hasMore } = menuTemplates( templates );

		expect( shown.map( ( { id } ) => id ) ).toEqual( [ 5, 4 ] );
		expect( hasMore ).toBe( true );
	} );

	it( 'falls back to the last edited when nothing was used', () => {
		const { shown, hasMore } = menuTemplates( [
			template( 1, { modified: '2026-12-01T10:00:00' } ),
			template( 2, { modified: '2026-12-03T10:00:00' } ),
		] );

		expect( shown.map( ( { id } ) => id ) ).toEqual( [ 2, 1 ] );
		expect( hasMore ).toBe( false );
	} );
} );
