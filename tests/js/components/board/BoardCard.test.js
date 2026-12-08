/**
 * Tests for `src/components/board/BoardCard.js`.
 */
import { createEvent, fireEvent, render, screen } from '@testing-library/react';

import BoardCard from '../../../../src/components/board/BoardCard';

// jsdom drops `pointerType` from the event init, so set it on the event.
function pointerDown( element, pointerType ) {
	const event = createEvent.pointerDown( element );
	Object.defineProperty( event, 'pointerType', { value: pointerType } );
	fireEvent( element, event );
}

function renderCard() {
	const onPointerDown = jest.fn();
	render(
		<BoardCard
			item={ { id: 1, title: 'Write spec', meta: {} } }
			titleField={ {
				id: 'title',
				getValue: ( { item } ) => item.title,
				render: ( { item } ) => <span>{ item.title }</span>,
			} }
			cardFields={ [] }
			onOpen={ jest.fn() }
			drag={ {
				attributes: {},
				listeners: { onPointerDown },
				setActivatorNodeRef: () => {},
			} }
		/>
	);
	return onPointerDown;
}

describe( 'BoardCard', () => {
	it( 'starts a mouse drag anywhere on the card', () => {
		const onPointerDown = renderCard();

		pointerDown( screen.getByText( 'Write spec' ), 'mouse' );

		expect( onPointerDown ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'starts a touch or pen drag only from the handle, so swipes scroll', () => {
		const onPointerDown = renderCard();

		pointerDown( screen.getByText( 'Write spec' ), 'touch' );
		pointerDown( screen.getByText( 'Write spec' ), 'pen' );
		expect( onPointerDown ).not.toHaveBeenCalled();

		pointerDown(
			screen.getByRole( 'button', { name: 'Move: Write spec' } ),
			'touch'
		);
		expect( onPointerDown ).toHaveBeenCalledTimes( 1 );
	} );
} );
