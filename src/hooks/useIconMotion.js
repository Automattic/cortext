import { useCallback, useEffect, useState } from '@wordpress/element';

// How long every drawing in MovingIcon.scss moves.
export const ICON_MOTION_MS = 500;

/**
 * Moves an icon once, for something that has just happened. With reduced
 * motion it stays still.
 *
 * @return {Array} The motion for `MovingIcon`, null while it's still, and a
 *                 function that starts one by name, or stops it with null.
 */
export default function useIconMotion() {
	const [ motion, setMotion ] = useState( null );

	const play = useCallback( ( name ) => {
		const isStill =
			! name ||
			window.matchMedia?.( '(prefers-reduced-motion: reduce)' )?.matches;
		// A new object each time, so the same motion can start over.
		setMotion( isStill ? null : { name, startedAt: Date.now() } );
	}, [] );

	useEffect( () => {
		if ( ! motion ) {
			return undefined;
		}
		const timer = setTimeout( () => setMotion( null ), ICON_MOTION_MS );
		return () => clearTimeout( timer );
	}, [ motion ] );

	return [ motion, play ];
}
