import { act, renderHook } from '@testing-library/react';

import { notifyDocumentTrashChanged } from '../../../src/hooks/documentTrashInvalidation';
import useReturnUri from '../../../src/hooks/useReturnUri';

function openTrashFrom( uri ) {
	const { result, rerender } = renderHook(
		( props ) => useReturnUri( props.uri, props.isOverlayOpen ),
		{ initialProps: { uri, isOverlayOpen: false } }
	);
	rerender( { uri: 'trash/12', isOverlayOpen: true } );
	return result.current;
}

describe( 'useReturnUri', () => {
	it( 'remembers the last view outside Settings, Trash and Archived', () => {
		expect( openTrashFrom( 'trip-to-lisbon-12' ).current ).toBe(
			'trip-to-lisbon-12'
		);
	} );

	it.each( [ '12', 'trip-to-lisbon-12', 'collection/trips-12' ] )(
		'forgets %s once it is deleted for good',
		( uri ) => {
			const returnUriRef = openTrashFrom( uri );
			act( () => notifyDocumentTrashChanged( { deleted: [ 7, 12 ] } ) );
			expect( returnUriRef.current ).toBeNull();
		}
	);

	it( 'keeps it when Trash changes without deleting it', () => {
		const returnUriRef = openTrashFrom( 'trip-to-lisbon-12' );
		act( () => notifyDocumentTrashChanged() );
		act( () => notifyDocumentTrashChanged( { deleted: [ 7 ] } ) );
		expect( returnUriRef.current ).toBe( 'trip-to-lisbon-12' );
	} );
} );
