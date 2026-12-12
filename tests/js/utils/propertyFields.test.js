import {
	parseFormat,
	propertyField,
	systemPropertyFields,
} from '../../../src/utils/propertyFields';

describe( 'parseFormat', () => {
	it( 'returns undefined for falsy input', () => {
		expect( parseFormat( null ) ).toBeUndefined();
		expect( parseFormat( '' ) ).toBeUndefined();
	} );

	it( 'returns undefined for malformed JSON', () => {
		expect( parseFormat( '{not json' ) ).toBeUndefined();
	} );

	it( 'returns undefined for non-objects', () => {
		expect( parseFormat( '"hello"' ) ).toBeUndefined();
		expect( parseFormat( '[1,2]' ) ).toBeUndefined();
	} );

	it( 'parses a JSON object', () => {
		expect( parseFormat( '{"style":"comma","decimals":2}' ) ).toEqual( {
			style: 'comma',
			decimals: 2,
		} );
	} );

	it( 'accepts an already-parsed object', () => {
		expect( parseFormat( { style: 'us', time: false } ) ).toEqual( {
			style: 'us',
			time: false,
		} );
	} );
} );

describe( 'propertyField', () => {
	it( 'reads what a relation points at', () => {
		const field = propertyField( {
			id: 7,
			title: { raw: 'Author' },
			meta: {
				type: 'relation',
				related_collection_id: '12',
				relation_multiple: '0',
			},
		} );

		expect( field ).toEqual(
			expect.objectContaining( {
				id: 'field-7',
				label: 'Author',
				recordId: 7,
				cortextFieldType: 'relation',
				relatedCollectionId: 12,
				relationMultiple: false,
			} )
		);
		expect( field ).not.toHaveProperty( 'render' );
		expect( field ).not.toHaveProperty( 'header' );
	} );
} );

describe( 'propertyField for a rollup of a relation', () => {
	it( 'reads what the related rows point at', () => {
		const field = propertyField( {
			id: 9,
			title: { raw: 'Their authors' },
			meta: {
				type: 'rollup',
				rollup_aggregator: 'show_original',
				rollup_target_type: 'relation',
				rollup_target_related_collection_id: '15',
				rollup_target_relation_multiple: '1',
			},
		} );

		expect( field.relatedCollectionId ).toBe( 15 );
		expect( field.relationMultiple ).toBe( true );
	} );
} );

describe( 'systemPropertyFields', () => {
	it( 'shows a person by name and filters by user ID', () => {
		const createdBy = systemPropertyFields( [
			{ id: 3, name: 'Ada' },
		] ).find( ( field ) => field.id === 'created_by' );
		const item = { created_by: 'Ada', created_by_id: 3 };

		expect( createdBy.getValueFormatted( { item } ) ).toBe( 'Ada' );
		expect( createdBy.getValue( { item } ) ).toBe( 3 );
		expect( createdBy.elements ).toEqual( [ { value: 3, label: 'Ada' } ] );
	} );
} );
