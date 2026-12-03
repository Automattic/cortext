import { renderHook } from '@testing-library/react';

import {
	activeRowSourceCollectionId,
	rowSourceCollectionHint,
	rowSourceCollectionSearch,
	useRowSourceCollectionId,
} from '../../../src/router/rowSourceCollection';

describe( 'row source collection routing', () => {
	it( 'prefers a requested active membership', () => {
		expect( activeRowSourceCollectionId( [ 7, 8 ], '8' ) ).toBe( 8 );
	} );

	it( 'falls back when the requested membership is stale or inactive', () => {
		expect( activeRowSourceCollectionId( [ 7, 8 ], 9 ) ).toBe( 7 );
		expect( activeRowSourceCollectionId( [], 9 ) ).toBeNull();
	} );

	it( 'ignores a source hint inherited from another row navigation', () => {
		expect(
			rowSourceCollectionHint( { collection: 8, collectionRow: 42 }, 43 )
		).toBeNull();
		expect(
			rowSourceCollectionHint(
				{ collection: 8, collectionRow: '42' },
				42
			)
		).toBe( 8 );
	} );

	it( 'sets and clears only the source collection search parameter', () => {
		expect(
			rowSourceCollectionSearch( 42, 8 )( { filter: 'open' } )
		).toEqual( {
			filter: 'open',
			collection: 8,
			collectionRow: 42,
		} );
		expect(
			rowSourceCollectionSearch(
				42,
				null
			)( {
				filter: 'open',
				collection: 8,
				collectionRow: 42,
			} )
		).toEqual( { filter: 'open' } );
	} );

	describe( 'useRowSourceCollectionId', () => {
		function renderSource( initialProps ) {
			return renderHook(
				( { documentId, activeIds, requestedId } ) =>
					useRowSourceCollectionId(
						documentId,
						activeIds,
						requestedId
					),
				{ initialProps }
			);
		}

		it( 'keeps the collection a row fell back to when a trait is added ahead of it', () => {
			const { result, rerender } = renderSource( {
				documentId: 42,
				activeIds: [ 8 ],
				requestedId: null,
			} );
			expect( result.current ).toBe( 8 );

			rerender( {
				documentId: 42,
				activeIds: [ 7, 8 ],
				requestedId: null,
			} );

			expect( result.current ).toBe( 8 );
		} );

		it( 'falls back again once that collection is gone', () => {
			const { result, rerender } = renderSource( {
				documentId: 42,
				activeIds: [ 8, 9 ],
				requestedId: null,
			} );

			rerender( {
				documentId: 42,
				activeIds: [ 7, 9 ],
				requestedId: null,
			} );

			expect( result.current ).toBe( 7 );
		} );

		it( 'starts over on another row', () => {
			const { result, rerender } = renderSource( {
				documentId: 42,
				activeIds: [ 8 ],
				requestedId: null,
			} );

			rerender( {
				documentId: 43,
				activeIds: [ 7, 8 ],
				requestedId: null,
			} );

			expect( result.current ).toBe( 7 );
		} );

		it( 'follows the hint over the kept collection', () => {
			const { result, rerender } = renderSource( {
				documentId: 42,
				activeIds: [ 7, 8 ],
				requestedId: null,
			} );

			rerender( { documentId: 42, activeIds: [ 7, 8 ], requestedId: 8 } );

			expect( result.current ).toBe( 8 );
		} );
	} );
} );
