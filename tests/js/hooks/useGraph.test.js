import { act, renderHook, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

import useGraph from '../../../src/hooks/useGraph';
import { notifyCollectionRowsChanged } from '../../../src/hooks/rowInvalidation';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

const node = ( id ) => ( { id, title: `Document ${ id }`, collection: null } );

describe( 'useGraph', () => {
	beforeEach( () => {
		apiFetch.mockReset();
	} );

	it( 'asks for the links again when a row changes', async () => {
		apiFetch.mockResolvedValueOnce( { nodes: [ node( 1 ) ], edges: [] } );
		const { result } = renderHook( () =>
			useGraph( { enabled: true, center: 1 } )
		);
		await waitFor( () =>
			expect( result.current.hasResolved ).toBe( true )
		);

		apiFetch.mockResolvedValueOnce( {
			nodes: [ node( 1 ), node( 2 ) ],
			edges: [ { source: 1, target: 2, type: 'relation' } ],
		} );
		act( () => notifyCollectionRowsChanged( 7 ) );

		await waitFor( () =>
			expect( result.current.graph.nodes ).toHaveLength( 2 )
		);
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'keeps the same graph when the links did not change', async () => {
		apiFetch.mockImplementation( () =>
			Promise.resolve( { nodes: [ node( 1 ) ], edges: [] } )
		);
		const { result } = renderHook( () =>
			useGraph( { enabled: true, center: 1 } )
		);
		await waitFor( () =>
			expect( result.current.hasResolved ).toBe( true )
		);
		const before = result.current.graph;

		await act( async () => notifyCollectionRowsChanged() );

		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( result.current.graph ).toBe( before );
	} );

	it( 'asks for nothing while it is not shown', () => {
		renderHook( () => useGraph( { enabled: false } ) );
		act( () => notifyCollectionRowsChanged() );

		expect( apiFetch ).not.toHaveBeenCalled();
	} );
} );
