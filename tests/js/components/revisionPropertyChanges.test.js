/**
 * Tests for `src/components/revisionPropertyChanges.js`, which History and
 * the revision preview use to tell which properties a version changed.
 */
import {
	changedProperties,
	isBlank,
	metaValues,
	valuesEqual,
} from '../../../src/components/revisionPropertyChanges';

const FIELDS = [
	{ id: 'field-1', label: 'Status', cortextFieldType: 'text' },
	{ id: 'field-2', label: 'Total', cortextFieldType: 'rollup' },
	{ id: 'field-3', label: 'Reviewer', cortextFieldType: 'person' },
];

const labels = ( changes ) => changes.map( ( { field } ) => field.label );

describe( 'changedProperties', () => {
	it( 'lists the properties whose stored value differs', () => {
		const changes = changedProperties(
			FIELDS,
			{ 'field-1': 'Todo', 'field-2': '1' },
			{ 'field-1': 'Doing', 'field-2': '9' }
		);

		// Computed properties belong to neither version.
		expect( labels( changes ) ).toEqual( [ 'Status' ] );
		expect( changes[ 0 ] ).toMatchObject( {
			before: [ 'Todo' ],
			after: [ 'Doing' ],
		} );
	} );

	it( 'counts a person property changed when only its guests did', () => {
		const changes = changedProperties(
			FIELDS,
			{ 'field-3': [ 4 ], 'person-guests-3': '[]' },
			{
				'field-3': [ 4 ],
				'person-guests-3': '[{"name":"Grace"}]',
			}
		);

		expect( labels( changes ) ).toEqual( [ 'Reviewer' ] );
	} );

	it( 'leaves out a property blank in both, however REST reports it', () => {
		expect(
			changedProperties( FIELDS, {}, { 'field-1': '', 'field-2': 0 } )
		).toEqual( [] );
	} );
} );

describe( 'revision value helpers', () => {
	it( 'normalizes meta to an array', () => {
		expect( metaValues( { 'field-1': 'a' }, 'field-1' ) ).toEqual( [
			'a',
		] );
		expect( metaValues( { 'field-1': [ 'a', 'b' ] }, 'field-1' ) ).toEqual(
			[ 'a', 'b' ]
		);
		expect( metaValues( null, 'field-1' ) ).toEqual( [] );
	} );

	it( 'compares values by content', () => {
		expect( valuesEqual( [ 'a' ], [ 'a' ] ) ).toBe( true );
		expect( valuesEqual( [ 'a' ], [ 'b' ] ) ).toBe( false );
		expect( valuesEqual( undefined, [] ) ).toBe( true );
	} );

	it( 'treats missing values and REST defaults as blank', () => {
		expect( isBlank( [] ) ).toBe( true );
		expect( isBlank( [ '' ] ) ).toBe( true );
		expect( isBlank( [ 0 ] ) ).toBe( true );
		expect( isBlank( [ false ] ) ).toBe( true );
		expect( isBlank( [ 'a' ] ) ).toBe( false );
	} );
} );
