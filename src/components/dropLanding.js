// Timings and helpers shared by the drops that land a dragged preview on its
// place: rows in a table, list or grid, and everything that lands through
// `useDropLanding` (board cards, row properties and the other lists). The preview
// slides to the place, the item shows up under it, then only the preview's
// lifted look fades.

export const DROP_MOVE_DURATION = 80;
// A preview going back to its place lands with the items that close its gap,
// which slide back over `--cortext-transition-fast`.
export const DROP_RETURN_DURATION = 120;
export const DROP_SETTLE_DURATION = 100;
export const DROP_EASING = 'cubic-bezier(0.2, 0, 0, 1)';
// The drag library starts the landing from a layout effect. If it never does,
// the drop lands after this long; once started, it lands after the watchdog.
export const DROP_START_TIMEOUT = 100;
export const DROP_WATCHDOG_TIMEOUT = 500;
const DROP_FRAME_TIMEOUT = 100;

export function canAnimateDrop( ownerWindow ) {
	return (
		! ownerWindow.matchMedia?.( '(prefers-reduced-motion: reduce)' )
			?.matches &&
		typeof ownerWindow.Element?.prototype?.animate === 'function'
	);
}

export function dropTransform( transform = {} ) {
	const { x = 0, y = 0, scaleX = 1, scaleY = 1 } = transform;
	return `translate3d(${ x }px, ${ y }px, 0) scaleX(${ scaleX }) scaleY(${ scaleY })`;
}

export function waitForAnimation( animation ) {
	return animation?.finished?.catch( () => undefined ) ?? Promise.resolve();
}

export function nextAnimationFrame( ownerWindow ) {
	return new Promise( ( resolve ) => {
		let settled = false;
		let timeout = null;
		const finish = () => {
			if ( settled ) {
				return;
			}
			settled = true;
			ownerWindow.clearTimeout( timeout );
			resolve();
		};
		timeout = ownerWindow.setTimeout( finish, DROP_FRAME_TIMEOUT );
		if ( typeof ownerWindow.requestAnimationFrame === 'function' ) {
			ownerWindow.requestAnimationFrame( finish );
		} else {
			finish();
		}
	} );
}
