import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';

const NO_VALUES = { status: 'loading', people: [], places: [] };

/**
 * The people and places a search can be filtered by. Nothing is asked for
 * until someone types or reaches for the filters, so opening the search costs
 * no request. The last answer stays while a new one arrives.
 *
 * @param {boolean} isOpen Whether the search is open.
 * @return {[Object, Function]} The values, with a `status` of 'loading',
 *                              'ready' or 'error', and a function that asks
 *                              for them, once each time the search opens
 *                              unless it fails.
 */
export default function useSearchFilterValues( isOpen ) {
	const [ values, setValues ] = useState( NO_VALUES );
	const hasAsked = useRef( false );

	useEffect( () => {
		if ( ! isOpen ) {
			hasAsked.current = false;
		}
	}, [ isOpen ] );

	const load = useCallback( () => {
		if ( hasAsked.current ) {
			return;
		}
		hasAsked.current = true;
		apiFetch( { path: '/cortext/v1/documents/filter-values' } ).then(
			( { people, places } ) =>
				setValues( { status: 'ready', people, places } ),
			() => {
				hasAsked.current = false;
				setValues( ( current ) =>
					current.status === 'ready'
						? current
						: { ...NO_VALUES, status: 'error' }
				);
			}
		);
	}, [] );

	return [ values, load ];
}
