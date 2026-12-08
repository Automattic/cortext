import { defaultKeyboardCoordinateGetter } from '@dnd-kit/core';

const SIDEWAYS = { ArrowLeft: -1, ArrowRight: 1 };

// Left and right arrows carry a card to the next column; up and down move it
// in small steps like dnd-kit's default.
export function boardKeyboardCoordinates( event, args ) {
	const sign = SIDEWAYS[ event.code ];
	const { context, currentCoordinates } = args;
	const collisionRect = context?.collisionRect;
	if ( ! sign || ! collisionRect ) {
		return defaultKeyboardCoordinateGetter( event, args );
	}

	const center = collisionRect.left + collisionRect.width / 2;
	const next = ( context.droppableContainers?.getEnabled?.() ?? [] )
		.map( ( container ) => context.droppableRects.get( container.id ) )
		.filter( Boolean )
		.map( ( rect ) => ( { rect, center: rect.left + rect.width / 2 } ) )
		.filter( ( target ) => ( target.center - center ) * sign > 1 )
		.sort(
			( first, second ) =>
				Math.abs( first.center - center ) -
				Math.abs( second.center - center )
		)[ 0 ];
	if ( ! next ) {
		event.preventDefault();
		return currentCoordinates;
	}

	event.preventDefault();
	return {
		x: currentCoordinates.x + next.center - center,
		y: currentCoordinates.y,
	};
}
