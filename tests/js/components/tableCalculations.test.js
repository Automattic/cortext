import {
	calculationOptionsForField,
	formatCalculationValue,
	isEmptyValue,
	sanitizeCalculations,
	withColumnCalculation,
} from '../../../src/components/tableCalculations';

const field = ( overrides = {} ) => ( {
	id: 'field-1',
	label: 'Field',
	type: 'text',
	cortextType: 'text',
	getValue: ( { item } ) => item.value,
	...overrides,
} );

describe( 'isEmptyValue', () => {
	it( 'treats nullish, empty string, and empty arrays as empty', () => {
		expect( isEmptyValue( null ) ).toBe( true );
		expect( isEmptyValue( undefined ) ).toBe( true );
		expect( isEmptyValue( '' ) ).toBe( true );
		expect( isEmptyValue( [] ) ).toBe( true );
	} );

	it( 'keeps false and zero as non-empty values', () => {
		expect( isEmptyValue( false ) ).toBe( false );
		expect( isEmptyValue( 0 ) ).toBe( false );
	} );
} );

describe( 'calculationOptionsForField', () => {
	it( 'allows only count and percent calculations for text-like fields', () => {
		expect( calculationOptionsForField( field() ) ).toEqual( [
			'count',
			'countValues',
			'countUnique',
			'empty',
			'notEmpty',
			'percentEmpty',
			'percentNotEmpty',
		] );
	} );

	it( 'counts values on the built-in person properties', () => {
		expect(
			calculationOptionsForField(
				field( {
					id: 'created_by',
					type: 'integer',
					cortextType: 'person',
				} )
			)
		).toContain( 'countUnique' );
	} );

	it( 'limits person properties to row-presence calculations', () => {
		expect(
			calculationOptionsForField(
				field( { type: 'array', cortextType: 'person', recordId: 9 } )
			)
		).not.toContain( 'countUnique' );
	} );

	it( 'allows numeric summary calculations for numbers', () => {
		expect(
			calculationOptionsForField(
				field( { type: 'text', cortextType: 'number' } )
			)
		).toEqual( [
			'count',
			'countValues',
			'countUnique',
			'empty',
			'notEmpty',
			'percentEmpty',
			'percentNotEmpty',
			'sum',
			'average',
			'median',
			'min',
			'max',
			'range',
		] );
	} );

	it( 'keeps count options for select fields', () => {
		expect(
			calculationOptionsForField(
				field( { type: 'text', cortextType: 'select' } )
			)
		).toEqual( [
			'count',
			'countValues',
			'countUnique',
			'empty',
			'notEmpty',
			'percentEmpty',
			'percentNotEmpty',
		] );
	} );

	it( 'limits multiselect fields to row-presence calculations', () => {
		expect(
			calculationOptionsForField(
				field( { type: 'array', cortextType: 'multiselect' } )
			)
		).toEqual( [
			'count',
			'empty',
			'notEmpty',
			'percentEmpty',
			'percentNotEmpty',
		] );
	} );

	it( 'limits checkbox fields to counting rows', () => {
		expect(
			calculationOptionsForField(
				field( { type: 'boolean', cortextType: 'checkbox' } )
			)
		).toEqual( [ 'count' ] );
	} );

	it( 'offers a formula the calculations of its result type', () => {
		expect(
			calculationOptionsForField(
				field( {
					type: 'boolean',
					cortextType: 'formula',
					cortextQueryType: 'checkbox',
				} )
			)
		).toEqual( [ 'count' ] );
		expect(
			calculationOptionsForField(
				field( {
					type: 'number',
					cortextType: 'formula',
					cortextQueryType: 'number',
				} )
			)
		).toContain( 'sum' );
	} );
} );

describe( 'formatCalculationValue', () => {
	it( 'formats the totals the server sends', () => {
		const numberField = field( { cortextType: 'number' } );

		expect( formatCalculationValue( 30, numberField, 'sum' ) ).toBe( '30' );
		expect(
			formatCalculationValue( 0.25, numberField, 'percentEmpty' )
		).toBe( '25%' );
		expect( formatCalculationValue( null, numberField, 'average' ) ).toBe(
			''
		);
		expect( formatCalculationValue( 0, numberField, 'countValues' ) ).toBe(
			'0'
		);
	} );

	it( 'leaves percent totals blank when the server has no rows', () => {
		// The server sends null for percent calculations with no matching
		// rows. Show that as blank, not "0%".
		const numberField = field( { cortextType: 'number' } );

		expect(
			formatCalculationValue( null, numberField, 'percentEmpty' )
		).toBe( '' );
		expect(
			formatCalculationValue( null, numberField, 'percentNotEmpty' )
		).toBe( '' );
	} );
} );

describe( 'sanitizeCalculations', () => {
	it( 'keeps valid entries and drops stale or disallowed entries', () => {
		expect(
			sanitizeCalculations(
				{
					'field-1': 'sum',
					'field-2': 'sum',
					'field-3': 'count',
					'field-4': 'countUnique',
					'field-5': 'countUnique',
					'field-6': 'countUnique',
				},
				[
					field( { id: 'field-1', cortextType: 'number' } ),
					field( { id: 'field-2', cortextType: 'text' } ),
					field( { id: 'field-4', cortextType: 'select' } ),
					field( { id: 'field-5', cortextType: 'multiselect' } ),
					field( { id: 'field-6', cortextType: 'checkbox' } ),
				]
			)
		).toEqual( {
			'field-1': 'sum',
			'field-4': 'countUnique',
		} );
	} );
} );

describe( 'withColumnCalculation', () => {
	it( 'sets and clears calculations on the view object', () => {
		const view = { type: 'table' };
		const withSum = withColumnCalculation( view, 'field-1', 'sum' );
		expect( withSum.calculations ).toEqual( { 'field-1': 'sum' } );
		expect(
			withColumnCalculation( withSum, 'field-1', null ).calculations
		).toBeUndefined();
	} );
} );
