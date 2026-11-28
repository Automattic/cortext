import { useEffect, useRef, useState } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';

// Loads every trait with its counts from `GET /cortext/v1/traits`. Fetches
// each time `enabled` turns on, so the Traits view shows fresh numbers when it
// opens, and keeps the last list visible while the next request runs.
export default function useTraits( { enabled } ) {
	const [ state, setState ] = useState( {
		traits: [],
		hasResolved: false,
		error: null,
	} );
	const requestIdRef = useRef( 0 );

	useEffect( () => {
		if ( ! enabled ) {
			return;
		}
		const requestId = ++requestIdRef.current;
		apiFetch( { path: '/cortext/v1/traits' } )
			.then( ( data ) => {
				if ( requestId !== requestIdRef.current ) {
					return;
				}
				setState( {
					traits: Array.isArray( data?.traits ) ? data.traits : [],
					hasResolved: true,
					error: null,
				} );
			} )
			.catch( ( error ) => {
				if ( requestId !== requestIdRef.current ) {
					return;
				}
				setState( ( current ) => ( {
					...current,
					hasResolved: true,
					error,
				} ) );
			} );
	}, [ enabled ] );

	return state;
}
