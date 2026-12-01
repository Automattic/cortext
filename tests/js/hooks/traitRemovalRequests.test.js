/**
 * Tests for `src/hooks/traitRemovalRequests.js`: removals asked for outside
 * the properties block reach the block that shows the document's traits.
 */

import { renderHook } from '@testing-library/react';

import {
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
} );
