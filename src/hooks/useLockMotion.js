import { useLayoutEffect, useRef } from '@wordpress/element';

import useIconMotion from './useIconMotion';

// Lists show a saved lock once they load again, a moment after it happened.
const LOCK_SHOWN_WITHIN_MS = 4000;

let lastChange = null;

/**
 * Notes that a document was locked or unlocked from this screen. Call it once
 * that's saved and before the document's record changes.
 *
 * @param {number}  documentId Document ID.
 * @param {boolean} isLocked   Whether it's locked now.
 */
export function noteLockChange( documentId, isLocked ) {
	lastChange = { documentId, isLocked, at: Date.now() };
}

/**
 * The motion of a document's lock, when it closes or opens in front of the
 * user. Opening a document that was already locked doesn't move it.
 *
 * @param {?number} documentId Document ID.
 * @param {boolean} isLocked   Whether the document shows as locked.
 * @return {?Object} The motion for `MovingIcon`, or null.
 */
export default function useLockMotion( documentId, isLocked ) {
	const [ motion, play ] = useIconMotion();
	const shownRef = useRef( { documentId, isLocked } );

	// Before paint, so the lock is never seen in its new state first.
	useLayoutEffect( () => {
		const shown = shownRef.current;
		shownRef.current = { documentId, isLocked };
		if ( shown.documentId !== documentId ) {
			play( null );
			return;
		}
		if (
			shown.isLocked !== isLocked &&
			lastChange?.documentId === documentId &&
			lastChange.isLocked === isLocked &&
			Date.now() - lastChange.at < LOCK_SHOWN_WITHIN_MS
		) {
			play( isLocked ? 'lock' : 'unlock' );
		}
	}, [ documentId, isLocked, play ] );

	return motion;
}
