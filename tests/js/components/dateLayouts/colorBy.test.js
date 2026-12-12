import {
	colorStyle,
	isColorField,
	resolveColorField,
	rowColor,
} from '../../../../src/components/dateLayouts/colorBy';

const status = {
	id: 'field-1',
	cortextFieldType: 'select',
	elements: [
		{ value: 'todo', label: 'Todo', color: 'gray' },
		{ value: 'done', label: 'Done', color: 'green' },
		{ value: 'later', label: 'Later', color: 'default' },
	],
	getValue: ( { item } ) => item.status,
};
const tags = {
	id: 'field-2',
	cortextFieldType: 'multiselect',
	elements: [ { value: 'ui', label: 'UI', color: 'blue' } ],
	getValue: ( { item } ) => item.tags,
};
const notes = { id: 'field-3', cortextFieldType: 'text' };

describe( 'colorBy', () => {
	it( 'colors by a select or a multiselect', () => {
		expect( isColorField( status ) ).toBe( true );
		expect( isColorField( tags ) ).toBe( true );
		expect( isColorField( notes ) ).toBe( false );
		expect( resolveColorField( [ status, notes ], 'field-3' ) ).toBeNull();
		expect( resolveColorField( [ status, notes ], 'field-1' ) ).toBe(
			status
		);
	} );

	it( 'takes the color of the row’s option, or its first one', () => {
		expect( rowColor( { status: 'done' }, status ) ).toBe( 'green' );
		expect( rowColor( { tags: [ 'ui' ] }, tags ) ).toBe( 'blue' );
		expect( rowColor( { status: 'later' }, status ) ).toBeNull();
		expect( rowColor( { status: '' }, status ) ).toBeNull();
		expect( rowColor( { status: 'done' }, null ) ).toBeNull();
	} );

	it( 'paints with the option’s tokens', () => {
		expect( colorStyle( 'green' ) ).toEqual( {
			'--cortext-item-bg': 'var(--cortext-option-green-bg)',
			'--cortext-item-fg': 'var(--cortext-option-green-fg)',
		} );
		expect( colorStyle( null ) ).toBeUndefined();
	} );
} );
