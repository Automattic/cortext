import { act, renderHook } from '@testing-library/react';

import useHoldUntil from '../../../src/hooks/useHoldUntil';

describe( 'useHoldUntil', () => {
	afterEach( () => jest.useRealTimers() );

	it( 'holds until ready, then never again', () => {
		const { result, rerender } = renderHook(
			( { isReady } ) => useHoldUntil( isReady, 1000 ),
			{ initialProps: { isReady: false } }
		);
		expect( result.current ).toBe( true );

		rerender( { isReady: true } );
		expect( result.current ).toBe( false );

		rerender( { isReady: false } );
		expect( result.current ).toBe( false );
	} );

	it( 'stops holding at the cap when it never gets ready', () => {
		jest.useFakeTimers();
		const { result } = renderHook( () => useHoldUntil( false, 1000 ) );

		act( () => jest.advanceTimersByTime( 999 ) );
		expect( result.current ).toBe( true );
		act( () => jest.advanceTimersByTime( 1 ) );
		expect( result.current ).toBe( false );
	} );

	it( 'never holds what is ready from the start', () => {
		const { result } = renderHook( () => useHoldUntil( true, 1000 ) );

		expect( result.current ).toBe( false );
	} );
} );
