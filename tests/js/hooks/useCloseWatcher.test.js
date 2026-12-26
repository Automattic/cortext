import { fireEvent, renderHook } from '@testing-library/react';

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

	it( 'watches the frame that may have focus as well', () => {
		const onClose = jest.fn();
		const frame = { CloseWatcher: window.CloseWatcher };
		const { unmount } = renderHook( () =>
			useCloseWatcher( true, onClose, () => frame )
		);
		expect( watchers ).toHaveLength( 2 );
		watchers[ 1 ].onclose();
		expect( onClose ).toHaveBeenCalledTimes( 1 );
		unmount();
		expect( watchers[ 1 ].destroy ).toHaveBeenCalled();
	} );

	it( 'closes with Escape from the page or the frame in browsers without it', () => {
		delete window.CloseWatcher;
		const onClose = jest.fn();
		const frame = document.body.appendChild(
			document.createElement( 'iframe' )
		).contentWindow;
		const { unmount } = renderHook( () =>
			useCloseWatcher( true, onClose, () => frame )
		);
		fireEvent.keyDown( document.body, { key: 'Escape' } );
		fireEvent.keyDown( frame.document.body, { key: 'Escape' } );
		fireEvent.keyDown( document.body, { key: 'a' } );
		expect( onClose ).toHaveBeenCalledTimes( 2 );

		unmount();
		fireEvent.keyDown( document.body, { key: 'Escape' } );
		expect( onClose ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'does nothing in browsers without it', () => {
		delete window.CloseWatcher;
		expect( () =>
			renderHook( () => useCloseWatcher( true, jest.fn() ) )
		).not.toThrow();
	} );
} );
