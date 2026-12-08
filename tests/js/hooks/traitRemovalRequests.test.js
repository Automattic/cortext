/**
 * Tests for `src/hooks/traitRemovalRequests.js`: removals asked for outside
 * the properties block reach the block that shows the document's traits.
 */

import { renderHook } from '@testing-library/react';

import {
	prepareTraitRemovals,
	requestTraitRemoval,
	useTraitRemovalHandler,
} from '../../../src/hooks/traitRemovalRequests';

describe( 'trait removal requests', () => {
	it( 'hands a removal to the handler of that document', async () => {
		const onRemove = jest.fn().mockResolvedValue( 'removed' );
		renderHook( () => useTraitRemovalHandler( 5, onRemove ) );

		await expect( requestTraitRemoval( 5, { id: 9 } ) ).resolves.toBe(
			'removed'
		);
		expect( onRemove ).toHaveBeenCalledWith( { id: 9 } );
	} );

	it( 'answers null when nothing handles the document', () => {
		renderHook( () => useTraitRemovalHandler( 5, jest.fn() ) );

		expect( requestTraitRemoval( 6, { id: 9 } ) ).toBeNull();
	} );

	it( 'stops handling once unmounted', () => {
		const { unmount } = renderHook( () =>
			useTraitRemovalHandler( 7, jest.fn() )
		);

		unmount();

		expect( requestTraitRemoval( 7, { id: 9 } ) ).toBeNull();
	} );

	it( 'saves pending edits for every trait about to go, and lets them save again after', async () => {
		const releases = { 3: jest.fn(), 4: jest.fn() };
		const onPrepare = jest.fn( async ( id ) => releases[ id ] );
		renderHook( () => useTraitRemovalHandler( 8, jest.fn(), onPrepare ) );

		const release = await prepareTraitRemovals( 8, [ 3, 4 ] );

		expect( onPrepare ).toHaveBeenCalledWith( 3 );
		expect( onPrepare ).toHaveBeenCalledWith( 4 );
		expect( releases[ 3 ] ).not.toHaveBeenCalled();
		release();
		expect( releases[ 3 ] ).toHaveBeenCalled();
		expect( releases[ 4 ] ).toHaveBeenCalled();
	} );

	it( 'lets every trait save again and fails when one could not save', async () => {
		const release = jest.fn();
		const onPrepare = jest.fn( async ( id ) => {
			if ( id === 4 ) {
				throw new Error( 'Could not save Status.' );
			}
			return release;
		} );
		renderHook( () => useTraitRemovalHandler( 9, jest.fn(), onPrepare ) );

		await expect( prepareTraitRemovals( 9, [ 3, 4 ] ) ).rejects.toThrow(
			'Could not save Status.'
		);
		expect( release ).toHaveBeenCalled();
	} );

	it( 'has nothing to save when no block shows the document', async () => {
		const release = await prepareTraitRemovals( 10, [ 3 ] );

		expect( () => release() ).not.toThrow();
	} );
} );
