import { withTextColumnStyles } from '../../../src/components/publicTableColumns';

const field = ( id, type = 'text', extra = {} ) => ( {
	id,
	type,
	getValue: ( { item } ) => item[ id ],
	...extra,
} );

describe( 'withTextColumnStyles', () => {
	const rows = [ { a: 'Short', title: 'Bean stew' }, { a: 'Twelve chars' } ];

	it( 'keeps a text column as wide as its longest value, up to a cap', () => {
		const view = withTextColumnStyles(
			{ type: 'table', fields: [ 'title', 'a' ] },
			[ field( 'title' ), field( 'a' ) ],
			rows
		);

		expect( view.layout.styles ).toEqual( {
			a: { minWidth: 'max(7rem, min(12ch, 14rem))' },
		} );
	} );

	it( 'never widens a column past the width its author gave it', () => {
		const view = withTextColumnStyles(
			{
				type: 'table',
				fields: [ 'a' ],
				layout: { styles: { a: { width: 180 } } },
			},
			[ field( 'a' ) ],
			rows
		);

		expect( view.layout.styles.a ).toEqual( {
			width: 180,
			minWidth: 'max(7rem, min(12ch, 14rem, 180px))',
		} );
	} );

	it( 'leaves short values, hidden columns and other layouts alone', () => {
		const fields = [
			field( 'a', 'integer' ),
			field( 'b', 'text', { elements: [ { value: 'x' } ] } ),
			field( 'c', 'text', { cortextFieldType: 'relation' } ),
			field( 'hidden' ),
		];
		const table = { type: 'table', fields: [ 'a', 'b', 'c' ] };
		const grid = { type: 'grid', fields: [ 'hidden' ] };

		expect(
			withTextColumnStyles( table, fields, [
				{ a: 1, b: 'x', c: 'y', hidden: 'z' },
			] )
		).toEqual( table );
		expect( withTextColumnStyles( grid, fields, rows ) ).toBe( grid );
	} );
} );
