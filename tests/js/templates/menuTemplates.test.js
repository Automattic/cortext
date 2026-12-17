import { menuTemplates } from '../../../src/templates/menuTemplates';

function template( id, { isDefault = false, menuOrder = 0, modified } ) {
	return { id, is_default: isDefault, menu_order: menuOrder, modified };
}

describe( 'menuTemplates', () => {
	const templates = [
		template( 1, { menuOrder: 2, modified: '2026-12-10T10:00:00' } ),
		template( 2, { menuOrder: 1, modified: '2026-12-01T10:00:00' } ),
		template( 3, { menuOrder: 3, modified: '2026-12-11T10:00:00' } ),
		template( 4, {
			isDefault: true,
			menuOrder: 4,
			modified: '2026-11-01T10:00:00',
		} ),
	];

	it( 'lists the templates in their set order, the default included', () => {
		const { shown, hasMore } = menuTemplates( templates );

		expect( shown.map( ( { id } ) => id ) ).toEqual( [ 2, 1, 3, 4 ] );
		expect( hasMore ).toBe( false );
	} );

	it( 'cuts the list at the limit', () => {
		const { shown, hasMore } = menuTemplates( templates, { limit: 2 } );

		expect( shown.map( ( { id } ) => id ) ).toEqual( [ 2, 1 ] );
		expect( hasMore ).toBe( true );
	} );

	it( 'puts the newest edit first among templates nobody placed', () => {
		const { shown } = menuTemplates( [
			template( 1, { modified: '2026-12-01T10:00:00' } ),
			template( 2, { modified: '2026-12-03T10:00:00' } ),
		] );

		expect( shown.map( ( { id } ) => id ) ).toEqual( [ 2, 1 ] );
	} );

	it( 'puts the newest template first when edits tie', () => {
		const { shown } = menuTemplates( [
			template( 1, { modified: '2026-12-01T10:00:00' } ),
			template( 2, { modified: '2026-12-01T10:00:00' } ),
		] );

		expect( shown.map( ( { id } ) => id ) ).toEqual( [ 2, 1 ] );
	} );
} );
