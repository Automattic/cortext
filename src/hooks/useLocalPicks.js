/**
 * WordPress dependencies
 */
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';

/**
 * Keeps the picks of an editor that saves on each one. They show right
 * away, and go back to what's stored when their save fails.
 *
 * @param {*}        value     Stored value.
 * @param {Function} fromValue Turns `value` into the list of picks.
 * @return {Object} `current` picks, `currentRef` with the same list for
 *                  quick picks in a row, and `save( next, send )`, which
 *                  shows `next` while `send` stores it. `send` fails by
 *                  rejecting or by resolving to `false`.
 */
export default function useLocalPicks( value, fromValue ) {
	const [ current, setCurrent ] = useState( () => fromValue( value ) );
	const currentRef = useRef( current );
	const valueRef = useRef( value );
	const pendingSavesRef = useRef( 0 );

	const show = useCallback( ( next ) => {
		currentRef.current = next;
		setCurrent( next );
	}, [] );

	// A save response can land between two quick picks. Taking `value` then
	// would drop the later pick, so the picks stay local until every save
	// settles.
	useEffect( () => {
		valueRef.current = value;
		if ( pendingSavesRef.current === 0 ) {
			show( fromValue( value ) );
		}
	}, [ value, fromValue, show ] );

	const save = async ( next, send ) => {
		show( next );
		pendingSavesRef.current += 1;
		let didSave;
		try {
			didSave = ( await send() ) !== false;
		} catch {
			didSave = false;
		}
		pendingSavesRef.current -= 1;
		if ( pendingSavesRef.current === 0 && ! didSave ) {
			show( fromValue( valueRef.current ) );
		}
	};

	return { current, currentRef, save };
}
