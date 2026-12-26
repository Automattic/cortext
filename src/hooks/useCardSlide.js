import { useCallback, useLayoutEffect, useRef } from '@wordpress/element';

import {
	DROP_RETURN_DURATION,
	canAnimateDrop,
} from '../components/dropLanding';

// While a card is dragged, the cards that move to open or close a gap slide
// to their new place instead of jumping there. `getPositions` gives the
// `{ card, top, left }` of each card in the container, by a key that stays
// the same while the card stays in its column or week. Call the returned
// function when a drag starts.
export default function useCardSlide( {
	isDragging,
	containerRef,
	getPositions,
} ) {
	const positionsRef = useRef( null );

	useLayoutEffect( () => {
		if ( ! isDragging ) {
			positionsRef.current = null;
			return;
		}
		const container = containerRef.current;
		const before = positionsRef.current;
		const after = getPositions( container );
		const ownerWindow = container?.ownerDocument?.defaultView ?? window;
		if ( before && canAnimateDrop( ownerWindow ) ) {
			for ( const [ key, { card, top, left } ] of after ) {
				const previous = before.get( key );
				if (
					previous &&
					( previous.top !== top || previous.left !== left )
				) {
					card.animate(
						[
							{
								transform: `translate(${
									previous.left - left
								}px, ${ previous.top - top }px)`,
							},
							{ transform: 'none' },
						],
						{ duration: DROP_RETURN_DURATION, easing: 'ease' }
					);
				}
			}
		}
		positionsRef.current = after;
	} );

	return useCallback( () => {
		positionsRef.current = getPositions( containerRef.current );
	}, [ containerRef, getPositions ] );
}
