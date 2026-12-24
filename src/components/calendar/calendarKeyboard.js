import { defaultKeyboardCoordinateGetter } from '@dnd-kit/core';

const DIRECTIONS = {
	ArrowLeft: { axis: 'x', sign: -1 },
	ArrowRight: { axis: 'x', sign: 1 },
	ArrowUp: { axis: 'y', sign: -1 },
	ArrowDown: { axis: 'y', sign: 1 },
};

function center( rect ) {
	return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

// The day an arrow key carries a card to: left and right go to the day
// beside it on screen, up and down to the same weekday a week away. Days
// are the droppables nearest along the arrow and closest across it.
export function nextDayRect( from, rects, { axis, sign } ) {
	const across = axis === 'x' ? 'y' : 'x';
	return rects
		.map( ( rect ) => ( { rect, point: center( rect ) } ) )
		.filter( ( { point } ) => ( point[ axis ] - from[ axis ] ) * sign > 1 )
		.sort(
			( first, second ) =>
				Math.abs( first.point[ across ] - from[ across ] ) -
					Math.abs( second.point[ across ] - from[ across ] ) ||
				Math.abs( first.point[ axis ] - from[ axis ] ) -
					Math.abs( second.point[ axis ] - from[ axis ] )
		)[ 0 ]?.rect;
}

// Moves a dragged card by keyboard from day to day. Other keys work as in
// dnd-kit.
export function calendarKeyboardCoordinates( event, args ) {
	const direction = DIRECTIONS[ event.code ];
	const { context, currentCoordinates } = args;
	const collisionRect = context?.collisionRect;
	if ( ! direction || ! collisionRect ) {
		return defaultKeyboardCoordinateGetter( event, args );
	}
	event.preventDefault();

	// The day the card is over, or the card itself before it has moved.
	const overRect = context.over
		? context.droppableRects.get( context.over.id )
		: null;
	const from = center( overRect ?? collisionRect );
	const rects = ( context.droppableContainers?.getEnabled?.() ?? [] )
		.map( ( container ) => context.droppableRects.get( container.id ) )
		.filter( Boolean );
	const next = nextDayRect( from, rects, direction );
	if ( ! next ) {
		return currentCoordinates;
	}
	const target = center( next );
	const card = center( collisionRect );
	return {
		x: currentCoordinates.x + target.x - card.x,
		y: currentCoordinates.y + target.y - card.y,
	};
}
