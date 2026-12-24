import { useEffect, useRef, useState } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';

/**
 * Identifies a search and its filters, to tell which one a result answers.
 *
 * @param {string}   search  Text searched for.
 * @param {Object[]} filters Filters, each with its `type` and `value`.
 * @return {string} Query string, empty when there's nothing to look for.
 */
export function searchKey( search, filters ) {
	const params = new URLSearchParams();
	if ( search.trim() ) {
		params.set( 'search', search.trim() );
	}
	filters.forEach( ( { type, value } ) => params.set( type, value ) );
	params.sort();
	return params.toString();
}

/**
 * Asks the server for the documents a search finds, and hands them over with
 * the key they answer. The previous ones stay listed while the next search
 * loads, so the list doesn't empty between keystrokes.
 *
 * @param {string}   key      From `searchKey()`. Empty asks for nothing.
 * @param {Function} onResult Gets `{ key, documents, total }`.
 */
export function useDocumentSearch( key, onResult ) {
	useEffect( () => {
		if ( ! key ) {
			return undefined;
		}
		let isCurrent = true;
		const finish = ( body ) => {
			if ( isCurrent ) {
				onResult( {
					key,
					documents: body?.documents ?? [],
					total: body?.total ?? 0,
				} );
			}
		};
		apiFetch( { path: `/cortext/v1/document-search?${ key }` } ).then(
			finish,
			() => finish()
		);
		return () => {
			isCurrent = false;
		};
	}, [ key, onResult ] );
}

const NO_VALUES = { people: [], places: [] };

/**
 * The people and places the filters offer. Asked for ahead, so the filters
 * are complete when the palette opens, and again each time it does.
 *
 * @param {boolean} isPaletteOpen Whether the palette is open.
 * @return {{people: Object[], places: Object[]}} Values.
 */
export function useFilterValues( isPaletteOpen ) {
	const [ values, setValues ] = useState( NO_VALUES );
	const hasAsked = useRef( false );
	useEffect( () => {
		if ( isPaletteOpen || ! hasAsked.current ) {
			hasAsked.current = true;
			apiFetch( { path: '/cortext/v1/document-search/filters' } ).then(
				setValues,
				() => {}
			);
		}
	}, [ isPaletteOpen ] );
	return values;
}
