import { act, renderHook } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';

import useRelatedDocuments from '../../../src/hooks/useRelatedDocuments';
import { notifyCollectionRowsChanged } from '../../../src/hooks/rowInvalidation';

jest.mock( '@wordpress/api-fetch', () => jest.fn() );

const answer = ( title ) =>
	apiFetch.mockResolvedValueOnce( { documents: [ { id: 1, title } ] } );
const settle = () => act( () => jest.advanceTimersByTimeAsync( 500 ) );

function render( props ) {
	return renderHook(
		( { id, isHeld } ) =>
			useRelatedDocuments( id, isHeld ).map( ( { title } ) => title ),
		{ initialProps: props }
	);
}

describe( 'useRelatedDocuments', () => {
	beforeEach( () => {
		jest.useFakeTimers();
		apiFetch.mockReset();
	} );
	afterEach( () => {
		jest.useRealTimers();
	} );

	it( 'loads them once the document settles', async () => {
		answer( 'Miles Davis' );
		const { result } = render( { id: 7, isHeld: false } );
		expect( apiFetch ).not.toHaveBeenCalled();
		await settle();

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/graph/7/related',
		} );
		expect( result.current ).toEqual( [ 'Miles Davis' ] );
	} );

	it( 'asks once for a run of changes', async () => {
		answer( 'Before' );
		const { result } = render( { id: 7, isHeld: false } );
		await settle();

		answer( 'After' );
		act( () => {
			notifyCollectionRowsChanged( 3 );
			notifyCollectionRowsChanged( 3 );
		} );
		await settle();

		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( result.current ).toEqual( [ 'After' ] );
	} );

	it( 'keeps the list while the palette is open', async () => {
		answer( 'Late' );
		const { result, rerender } = render( { id: 7, isHeld: false } );
		rerender( { id: 7, isHeld: true } );
		await settle();
		expect( result.current ).toEqual( [] );

		rerender( { id: 7, isHeld: false } );
		expect( result.current ).toEqual( [ 'Late' ] );
	} );

	it( 'never shows the ones of another document', async () => {
		answer( 'Miles Davis' );
		const { result, rerender } = render( { id: 7, isHeld: false } );
		await settle();
		apiFetch.mockRejectedValueOnce( new Error( 'network' ) );
		rerender( { id: 8, isHeld: false } );
		expect( result.current ).toEqual( [] );
		await settle();

		expect( result.current ).toEqual( [] );
	} );
} );
