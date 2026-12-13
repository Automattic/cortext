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
		previewImport( { dataSourceIds: [ 'ds-1', 'ds-2' ] } );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/notion/import/preview',
			method: 'POST',
			data: { data_source_ids: [ 'ds-1', 'ds-2' ] },
		} );
	} );

	it( 'names the export they come from', () => {
		previewImport( {
			dataSourceIds: [ 'export-ds-1' ],
			arrivingIds: [ 'export-ds-2' ],
			exportId: 'export-1',
		} );

		expect( apiFetch.mock.calls[ 0 ][ 0 ].data ).toEqual( {
			data_source_ids: [ 'export-ds-1' ],
			arriving_ids: [ 'export-ds-2' ],
			export_id: 'export-1',
		} );
	} );

	it( 'asks again when Notion says to slow down', async () => {
		jest.useFakeTimers();
		apiFetch
			.mockRejectedValueOnce( {
				data: { status: 429, retry_after: 2 },
			} )
			.mockResolvedValueOnce( { collections: [], skipped: [] } );

		const onWait = jest.fn();
		const result = previewImport(
			{ dataSourceIds: [ 'ds-1' ] },
			{ onWait }
		);
		await jest.runAllTimersAsync();

		await expect( result ).resolves.toEqual( {
			collections: [],
			skipped: [],
		} );
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( onWait.mock.calls ).toEqual( [ [ 2 ], [ 0 ] ] );
		jest.useRealTimers();
	} );

	it( 'stops asking once it’s no longer wanted', async () => {
		jest.useFakeTimers();
		apiFetch.mockRejectedValue( { data: { status: 429, retry_after: 2 } } );
		const controller = new AbortController();

		const result = previewImport(
			{ dataSourceIds: [ 'ds-1' ] },
			{ signal: controller.signal }
		).catch( ( error ) => error );
		await Promise.resolve();
		controller.abort();
		await jest.runAllTimersAsync();

		expect( await result ).toEqual( {
			data: { status: 429, retry_after: 2 },
		} );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		jest.useRealTimers();
	} );

	it( 'gives up after five server errors in a row', async () => {
		jest.useFakeTimers();
		apiFetch.mockRejectedValue( { data: { status: 503 } } );

		// Caught right away, so the rejection isn't reported as unhandled
		// while the timers run.
		const result = previewImport( { dataSourceIds: [ 'ds-1' ] } ).catch(
			( error ) => error
		);
		await jest.runAllTimersAsync();

		expect( await result ).toEqual( { data: { status: 503 } } );
		expect( apiFetch ).toHaveBeenCalledTimes( 6 );
		jest.useRealTimers();
	} );

	it( 'gives up on an error a retry won’t fix', async () => {
		apiFetch.mockRejectedValueOnce( {
			message: 'Not found',
			data: { status: 404 },
		} );

		await expect(
			previewImport( { dataSourceIds: [ 'ds-1' ] } )
		).rejects.toEqual( {
			message: 'Not found',
			data: { status: 404 },
		} );
	} );
} );

describe( 'previewReasonLabel', () => {
	it( 'says what will happen', () => {
		expect( previewReasonLabel( 'property_not_imported', 2 ) ).toBe(
			'2 properties that won’t be imported'
		);
		expect( previewReasonLabel( 'values_only', 1 ) ).toBe(
			'1 property that will be imported as plain values'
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
				text: '“Project” won’t be imported: it links to Projects, which isn’t picked.',
				action: 'Pick Projects too.',
			},
		] );
	} );

	it( 'says why a rollup or formula will be imported as values', () => {
		expect(
			previewCauseLines( 'values_only', {
				causes: [
					{
						cause: 'rollup_unsupported',
						label: 'Per stage',
						detail: 'count_per_group',
					},
				],
			} )[ 0 ].text
		).toBe(
			'“Per stage” will be imported as the values Notion calculated: Cortext can’t calculate “Count per group” yet.'
		);
		expect(
			previewCauseLines( 'values_only', {
				causes: [
					{
						cause: 'formula_static',
						label: 'Overdue',
						detail: 'Cortext doesn’t have the function “link”.',
					},
				],
			} )[ 0 ].text
		).toBe(
			'“Overdue” will be imported as the values Notion calculated. Cortext can’t run its formula: Cortext doesn’t have the function “link”.'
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
