/**
 * Tests for `src/components/notionImportPreview.js`: asking what an import
 * would leave out of its properties, and the wording for it.
 */

import apiFetch from '@wordpress/api-fetch';

import {
	previewCauseLines,
	previewImport,
	previewReasonLabel,
} from '../../src/components/notionImportPreview';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

describe( 'previewImport', () => {
	beforeEach( () => apiFetch.mockReset() );

	it( 'asks for the collections picked through the API', () => {
		previewImport( [ 'ds-1', 'ds-2' ] );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/notion/import/preview',
			method: 'POST',
			data: { data_source_ids: [ 'ds-1', 'ds-2' ] },
		} );
	} );

	it( 'names the export they come from', () => {
		previewImport( [ 'export-ds-1' ], 'export-1' );

		expect( apiFetch.mock.calls[ 0 ][ 0 ].data ).toEqual( {
			data_source_ids: [ 'export-ds-1' ],
			export_id: 'export-1',
		} );
	} );
} );

describe( 'previewReasonLabel', () => {
	it( 'says what will happen', () => {
		expect( previewReasonLabel( 'property_not_imported', 2 ) ).toBe(
			'2 properties that won’t come in'
		);
		expect( previewReasonLabel( 'values_only', 1 ) ).toBe(
			'1 property that will come in as plain values'
		);
	} );

	it( 'keeps the wording that reads the same before and after', () => {
		expect( previewReasonLabel( 'unsupported_property', 1 ) ).toBe(
			'1 property Cortext doesn’t have yet'
		);
	} );
} );

describe( 'previewCauseLines', () => {
	it( 'asks to pick the collection a relation links to', () => {
		expect(
			previewCauseLines( 'property_not_imported', {
				causes: [
					{
						cause: 'relation_target_not_imported',
						label: 'Project',
						detail: 'Projects',
					},
				],
			} )
		).toEqual( [
			{
				text: '“Project” won’t come in: it links to Projects, which isn’t picked.',
				action: 'Pick Projects too.',
			},
		] );
	} );

	it( 'says why a rollup or formula won’t come in as it is', () => {
		expect(
			previewCauseLines( 'property_not_imported', {
				causes: [
					{
						cause: 'rollup_unsupported',
						label: 'Done',
						detail: 'percent_checked',
					},
				],
			} )[ 0 ].text
		).toBe(
			'“Done” won’t come in: Cortext can’t calculate “Percent checked” yet.'
		);
		expect(
			previewCauseLines( 'values_only', {
				causes: [ { cause: 'formula_static', label: 'Overdue' } ],
			} )[ 0 ].text
		).toBe(
			'“Overdue” will come in as the values Notion calculated: Cortext can’t run its formula yet.'
		);
	} );

	it( 'has nothing to add for a property Cortext doesn’t have', () => {
		expect(
			previewCauseLines( 'unsupported_property', {
				labels: [ 'Signed off' ],
			} )
		).toEqual( [] );
	} );
} );
