/**
 * Tests for `src/components/useImportActivity.js`: the imports started on
 * the Import screen, and the warning before leaving while one runs.
 */

import { act, renderHook } from '@testing-library/react';

import useImportActivity from '../../src/components/useImportActivity';

describe( 'useImportActivity', () => {
	it( 'lists the newest import first and changes one by key', () => {
		const { result } = renderHook( () => useImportActivity() );

		act( () => result.current.track( 'a', { title: 'Tasks' } ) );
		act( () => result.current.track( 'b', { title: 'Handbook' } ) );
		act( () => result.current.update( 'a', { processed: 3 } ) );

		expect( result.current.jobs ).toEqual( [
			{ key: 'b', status: 'running', title: 'Handbook' },
			{ key: 'a', status: 'running', title: 'Tasks', processed: 3 },
		] );
	} );

	it( 'asks before leaving only while an import runs or waits', () => {
		const { result } = renderHook( () => useImportActivity() );
		const leave = () => {
			const event = new Event( 'beforeunload', { cancelable: true } );
			window.dispatchEvent( event );
			return event.defaultPrevented;
		};

		expect( leave() ).toBe( false );
		act( () =>
			result.current.track( 'b', { title: 'Notes', status: 'queued' } )
		);
		expect( leave() ).toBe( true );
		act( () => result.current.update( 'b', { status: 'done' } ) );
		act( () => result.current.track( 'a', { title: 'Tasks' } ) );
		expect( leave() ).toBe( true );
		act( () => result.current.update( 'a', { status: 'done' } ) );
		expect( leave() ).toBe( false );
	} );
} );
