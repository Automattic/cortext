import { act, renderHook, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import useLifecycleCounts from '../../../src/hooks/useLifecycleCounts';
import { notifyDocumentArchiveChanged } from '../../../src/hooks/documentArchiveInvalidation';
import { notifyDocumentPublishChanged } from '../../../src/hooks/documentPublishInvalidation';
import { notifyDocumentTrashChanged } from '../../../src/hooks/documentTrashInvalidation';

beforeEach( () => {
	apiFetch.mockReset();
} );

it( 'loads the counts without loading the documents', async () => {
	apiFetch.mockResolvedValue( { trash: 3, archived: 2 } );
	const { result } = renderHook( () => useLifecycleCounts() );
	expect( result.current ).toEqual( {
		trash: 0,
		archived: 0,
		published: false,
	} );

	await waitFor( () =>
		expect( result.current ).toEqual( { trash: 3, archived: 2 } )
	);
	expect( apiFetch.mock.calls ).toEqual( [
		[ { path: '/cortext/v1/documents/lifecycle-counts' } ],
	] );
} );

it( 'asks once when an action changes both views', async () => {
	apiFetch
		.mockResolvedValueOnce( { trash: 1, archived: 1 } )
		.mockResolvedValueOnce( { trash: 2, archived: 0 } );
	const { result } = renderHook( () => useLifecycleCounts() );
	await waitFor( () => expect( result.current.trash ).toBe( 1 ) );

	act( () => {
		notifyDocumentTrashChanged();
		notifyDocumentArchiveChanged( { action: 'trash' } );
	} );

	await waitFor( () =>
		expect( result.current ).toEqual( { trash: 2, archived: 0 } )
	);
	expect( apiFetch ).toHaveBeenCalledTimes( 2 );
} );

it( 'keeps the last counts when a refresh fails', async () => {
	apiFetch
		.mockResolvedValueOnce( { trash: 4, archived: 0 } )
		.mockRejectedValueOnce( new Error( 'offline' ) );
	const { result } = renderHook( () => useLifecycleCounts() );
	await waitFor( () => expect( result.current.trash ).toBe( 4 ) );

	await act( async () => notifyDocumentTrashChanged() );

	expect( apiFetch ).toHaveBeenCalledTimes( 2 );
	expect( result.current.trash ).toBe( 4 );
} );

it( 'knows from the page whether anything is published, and follows changes', async () => {
	window.cortextSettings = { hasPublished: true };
	const counts = { trash: 0, archived: 0 };
	apiFetch
		.mockResolvedValueOnce( { ...counts, published: true } )
		.mockResolvedValueOnce( { ...counts, published: false } );
	const { result } = renderHook( () => useLifecycleCounts() );
	delete window.cortextSettings;
	expect( result.current.published ).toBe( true );
	await act( async () => {} );

	await act( async () => notifyDocumentPublishChanged() );

	expect( result.current.published ).toBe( false );
	expect( apiFetch ).toHaveBeenCalledTimes( 2 );
} );
