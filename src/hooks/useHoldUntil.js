import { useEffect, useRef, useState } from '@wordpress/element';

/**
 * Whether to keep something hidden while what it waits for loads: true until
 * `isReady` turns true once, or until `maxMs` pass, whichever comes first.
 * Never true again after that.
 *
 * @param {boolean} isReady Whether what it waits for is in.
 * @param {number}  maxMs   The longest to wait.
 * @return {boolean} Whether to keep holding.
 */
export default function useHoldUntil( isReady, maxMs ) {
	const [ hasWaited, setHasWaited ] = useState( false );
	const hasBeenReadyRef = useRef( false );
	if ( isReady ) {
		hasBeenReadyRef.current = true;
	}
	const isHolding = ! hasBeenReadyRef.current && ! hasWaited;
	useEffect( () => {
		if ( ! isHolding ) {
			return undefined;
		}
		const handle = setTimeout( () => setHasWaited( true ), maxMs );
		return () => clearTimeout( handle );
	}, [ isHolding, maxMs ] );
	return isHolding;
}
