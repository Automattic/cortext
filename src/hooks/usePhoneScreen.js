import { useViewportMatch } from '@wordpress/compose';

import useMediaQuery from './useMediaQuery';

// A phone either way up. On its side it's wide enough for the desktop layout,
// but too short for the sidebar and the details panel to leave the document any
// room. Both ways are in one query so it keeps matching while the phone turns:
// `core/viewport` takes a moment to notice, and in between the screen would
// pass for a desktop one and open the details.
const PHONE_SCREEN =
	'(pointer: coarse) and (max-width: 782px), (pointer: coarse) and (max-height: 480px)';

/**
 * For selectors, which can't use `useMediaQuery`. They run again when a phone
 * turns, as its width goes past a `core/viewport` breakpoint.
 *
 * @return {boolean} Whether the screen is a phone, either way up.
 */
export function isPhoneScreen() {
	return !! window.matchMedia?.( PHONE_SCREEN )?.matches;
}

/**
 * @return {boolean} Whether the screen is narrow, or a phone on its side.
 */
export default function usePhoneScreen() {
	const isNarrow = useViewportMatch( 'medium', '<' );
	const isPhone = useMediaQuery( PHONE_SCREEN );
	return isNarrow || isPhone;
}

/**
 * @return {boolean} Whether the screen is too short for a bar under the
 *                   document, as a phone's on its side.
 */
export function usePhoneOnItsSide() {
	return useMediaQuery( '(orientation: landscape) and (max-height: 480px)' );
}
