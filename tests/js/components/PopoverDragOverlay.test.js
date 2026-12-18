import { render } from '@testing-library/react';

import PopoverDragOverlay, {
	popoverDragListeners,
} from '../../../src/components/PopoverDragOverlay';

describe( 'PopoverDragOverlay', () => {
	it( 'leaves only a hidden anchor in the popover', () => {
		const { container } = render(
			<div className="popover">
				<PopoverDragOverlay />
			</div>
		);

		const popover = container.querySelector( '.popover' );
		expect( popover.children ).toHaveLength( 1 );
		expect( popover.firstChild ).toHaveAttribute( 'hidden' );
	} );
} );

describe( 'popoverDragListeners', () => {
	const keyDown = ( key ) => ( { key, preventDefault: jest.fn() } );

	it( 'leaves the listeners alone while nothing is dragged', () => {
		const listeners = { onKeyDown: jest.fn() };

		expect( popoverDragListeners( listeners, false ) ).toBe( listeners );
	} );

	it( 'takes Escape from the popover while the item is dragged', () => {
		const listeners = { onKeyDown: jest.fn(), onPointerDown: jest.fn() };
		const dragging = popoverDragListeners( listeners, true );
		const escape = keyDown( 'Escape' );
		const arrow = keyDown( 'ArrowDown' );

		dragging.onKeyDown( escape );
		dragging.onKeyDown( arrow );

		expect( escape.preventDefault ).toHaveBeenCalled();
		expect( arrow.preventDefault ).not.toHaveBeenCalled();
		expect( listeners.onKeyDown ).toHaveBeenCalledTimes( 2 );
		expect( dragging.onPointerDown ).toBe( listeners.onPointerDown );
	} );
} );
