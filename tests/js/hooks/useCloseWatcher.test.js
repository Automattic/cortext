import { renderHook } from '@testing-library/react';

import useCloseWatcher from '../../../src/hooks/useCloseWatcher';

describe( 'useCloseWatcher', () => {
	let watchers;

	beforeEach( () => {
		watchers = [];
		window.CloseWatcher = class {
			destroy = jest.fn();
			constructor() {
				watchers.push( this );
			}
		};
	} );

	afterEach( () => {
		delete window.CloseWatcher;
	} );

	it( 'watches only while open, with the latest callback', () => {
		const first = jest.fn();
		const latest = jest.fn();
		const { rerender } = renderHook(
			( { isOpen, onClose } ) => useCloseWatcher( isOpen, onClose ),
			{ initialProps: { isOpen: false, onClose: first } }
		);
		expect( watchers ).toHaveLength( 0 );

		rerender( { isOpen: true, onClose: first } );
		rerender( { isOpen: true, onClose: latest } );
		expect( watchers ).toHaveLength( 1 );
		watchers[ 0 ].onclose();
		expect( first ).not.toHaveBeenCalled();
		expect( latest ).toHaveBeenCalledTimes( 1 );

		rerender( { isOpen: false, onClose: latest } );
		expect( watchers[ 0 ].destroy ).toHaveBeenCalled();
	} );

	it( 'does nothing in browsers without it', () => {
		delete window.CloseWatcher;
		expect( () =>
			renderHook( () => useCloseWatcher( true, jest.fn() ) )
		).not.toThrow();
	} );
} );
