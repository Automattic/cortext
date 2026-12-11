/**
 * Tests for `src/components/dateLayouts/cancelOnEscape.js`.
 */
import { fireEvent } from '@testing-library/react';

import cancelOnEscape from '../../../../src/components/dateLayouts/cancelOnEscape';

describe( 'cancelOnEscape', () => {
	let frame;
	beforeEach( () => {
		frame = document.createElement( 'iframe' );
		document.body.append( frame );
	} );
	afterEach( () => frame.remove() );

	const press = () => ( {
		currentTarget: frame.contentDocument.body,
	} );

	it( 'cancels from the canvas or the page around it, and only once', () => {
		const cancel = jest.fn();
		cancelOnEscape( press(), cancel );
		fireEvent.keyDown( document.body, { key: 'a' } );
		expect( cancel ).not.toHaveBeenCalled();
		// The page around the canvas has the focus until it's clicked.
		fireEvent.keyDown( document.body, { key: 'Escape' } );
		fireEvent.keyDown( document.body, { key: 'Escape' } );
		expect( cancel ).toHaveBeenCalledTimes( 1 );

		cancelOnEscape( press(), cancel );
		fireEvent.keyDown( frame.contentDocument.body, { key: 'Escape' } );
		expect( cancel ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'leaves Escape alone once the pointer lets go', () => {
		const cancel = jest.fn();
		cancelOnEscape( press(), cancel );
		fireEvent.pointerUp( frame.contentDocument.body );
		fireEvent.keyDown( document.body, { key: 'Escape' } );
		expect( cancel ).not.toHaveBeenCalled();
	} );
} );
