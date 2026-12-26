import { getClientRect } from '@dnd-kit/core';
import { useCallback, useRef } from '@wordpress/element';

import {
	DROP_EASING,
	DROP_MOVE_DURATION,
	DROP_SETTLE_DURATION,
	DROP_START_TIMEOUT,
	DROP_WATCHDOG_TIMEOUT,
	canAnimateDrop,
	dropTransform,
	nextAnimationFrame,
	waitForAnimation,
} from '../components/dropLanding';
import '../components/dropLanding.scss';

/**
 * Lands a drop made with a drag overlay: the copy slides to its place while
 * it straightens from any tilt or offset, the item shows up under it, then
 * only the copy's lifted look fades, so removing it changes nothing on screen.
 *
 * Call `prepareLanding` when a drag ends or is cancelled, and pass
 * `dropAnimation` to the drag overlay. Without motion, the drop lands at
 * once. The copy's lifted look is the `.cortext-drag-lift` element inside
 * the overlay.
 *
 * @param {Object}   [options]
 * @param {Function} [options.getTarget] Returns the box the copy lands on,
 *                                       given the drop animation's arguments.
 *                                       Defaults to the dragged item's own
 *                                       box, where a sortable list puts it.
 * @return {Object} `dropAnimation`, `prepareLanding( onLand, { duration,
 *                  ownerWindow } )` and `finishLanding()`.
 */
export default function useDropLanding( { getTarget } = {} ) {
	const pendingRef = useRef( null );
	const getTargetRef = useRef( getTarget );
	getTargetRef.current = getTarget;

	const finishLanding = useCallback( () => pendingRef.current?.land(), [] );

	const prepareLanding = useCallback(
		(
			onLand,
			{ duration = DROP_MOVE_DURATION, ownerWindow = window } = {}
		) => {
			pendingRef.current?.land();
			const pending = { duration, landed: false };
			pending.land = () => {
				if ( pending.landed ) {
					return;
				}
				pending.landed = true;
				ownerWindow.clearTimeout( pending.timer );
				if ( pendingRef.current === pending ) {
					pendingRef.current = null;
				}
				pending.reveal?.();
				onLand?.();
			};
			if ( ! canAnimateDrop( ownerWindow ) ) {
				pending.land();
				return;
			}
			pendingRef.current = pending;
			// The overlay starts the landing from a layout effect. If it never
			// does, the drop lands on its own.
			pending.timer = ownerWindow.setTimeout(
				pending.land,
				DROP_START_TIMEOUT
			);
		},
		[]
	);

	const dropAnimation = useCallback( async ( args ) => {
		const pending = pendingRef.current;
		const node = args.dragOverlay?.node;
		if ( ! pending || ! node?.isConnected ) {
			return;
		}
		const ownerWindow = node.ownerDocument.defaultView ?? window;
		ownerWindow.clearTimeout( pending.timer );
		pending.timer = ownerWindow.setTimeout(
			pending.land,
			DROP_WATCHDOG_TIMEOUT
		);

		// The item waits out of sight while its copy flies to it. What holds
		// the focus in it stays rendered, only unseen: a hidden element loses
		// the focus, and a popover the item is in would close.
		const source = args.active?.node;
		if ( source ) {
			const focused = source.ownerDocument.activeElement;
			const keepFocus =
				focused && source.contains( focused ) ? focused : null;
			const hidden = [
				[ source, { visibility: 'hidden' } ],
				keepFocus && [
					keepFocus,
					{ visibility: 'visible', opacity: 0 },
				],
			].filter( Boolean );
			const saved = hidden.map( ( [ el, style ] ) => [
				el,
				Object.fromEntries(
					Object.keys( style ).map( ( key ) => [
						key,
						el.style[ key ],
					] )
				),
			] );
			hidden.forEach( ( [ el, style ] ) =>
				Object.assign( el.style, style )
			);
			pending.reveal = () => {
				saved
					.reverse()
					.forEach( ( [ el, style ] ) =>
						Object.assign( el.style, style )
					);
			};
		}

		const lifted = node.querySelector( '.cortext-drag-lift' );
		const target = getTargetRef.current
			? getTargetRef.current( args )
			: source && getClientRect( source, { ignoreTransform: true } );
		if ( target ) {
			const transform = args.transform ?? {};
			const current = node.getBoundingClientRect();
			const options = {
				duration: pending.duration,
				easing: DROP_EASING,
				fill: 'forwards',
			};
			await Promise.all( [
				waitForAnimation(
					node.animate(
						[
							{ transform: dropTransform( transform ) },
							{
								transform: dropTransform( {
									...transform,
									x:
										( transform.x ?? 0 ) +
										target.left -
										current.left,
									y:
										( transform.y ?? 0 ) +
										target.top -
										current.top,
								} ),
							},
						],
						options
					)
				),
				// From the tilt and the offset the stylesheet gives it, if any.
				waitForAnimation(
					lifted?.animate(
						[ { rotate: '0deg', translate: '0px 0px' } ],
						options
					)
				),
			] );
		}
		pending.land();
		await nextAnimationFrame( ownerWindow );
		await waitForAnimation(
			lifted?.animate( [ { opacity: 1 }, { opacity: 0 } ], {
				duration: DROP_SETTLE_DURATION,
				easing: DROP_EASING,
				fill: 'forwards',
				pseudoElement: '::after',
			} )
		);
	}, [] );

	return { dropAnimation, prepareLanding, finishLanding };
}
