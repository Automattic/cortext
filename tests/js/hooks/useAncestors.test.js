/**
 * Tests for `src/hooks/useAncestors.js`: when the ancestors count as loaded,
 * and which paths a change in the tree refreshes.
 */

import { act, renderHook } from '@testing-library/react';

jest.mock( '@wordpress/core-data', () => ( { useEntityRecords: jest.fn() } ) );
const mockInvalidateResolution = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	useDispatch: () => ( { invalidateResolution: mockInvalidateResolution } ),
} ) );

import { useEntityRecords } from '@wordpress/core-data';
import { ancestorsQuery } from '../../../src/components/page-queries';
import { notifySidebarTreeChanged } from '../../../src/hooks/sidebarTreeInvalidation';
import useAncestors, {
	usePreloadAncestors,
} from '../../../src/hooks/useAncestors';

beforeEach( () => {
	jest.clearAllMocks();
	useEntityRecords.mockReturnValue( { records: null, hasResolved: false } );
} );

it( 'stays loaded while the ancestors refresh', () => {
	const { result, rerender } = renderHook( () => useAncestors( 5 ) );
	expect( result.current.hasLoaded ).toBe( false );

	useEntityRecords.mockReturnValue( { records: [], hasResolved: false } );
	rerender();
	expect( result.current.hasLoaded ).toBe( true );
} );

it( 'asks for nothing without a document', () => {
	renderHook( () => useAncestors( null ) );

	expect( useEntityRecords.mock.calls[ 0 ][ 3 ] ).toEqual( {
		enabled: false,
	} );
} );

it( 'refreshes every path seen so far when the tree changes', () => {
	const { rerender } = renderHook( ( { id } ) => usePreloadAncestors( id ), {
		initialProps: { id: 5 },
	} );
	rerender( { id: 8 } );

	act( () => notifySidebarTreeChanged() );

	expect( mockInvalidateResolution.mock.calls ).toEqual(
		[ 5, 8 ].map( ( id ) => [
			'getEntityRecords',
			[ 'postType', 'crtxt_document', ancestorsQuery( id ) ],
		] )
	);
} );
