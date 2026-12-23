// Titles of the pages URL properties link to, read when someone adds or
// changes a link and when they ask for its title again. Showing a link never
// reads one: rows bring the titles the server has.
import apiFetch from '@wordpress/api-fetch';

import { toRecordId } from '../hooks/fieldIds';

const titles = new Map();
const listeners = new Set();

const titleKey = ( rowId, fieldId ) => `${ rowId }:${ toRecordId( fieldId ) }`;

export function subscribeToUrlTitles( listener ) {
	listeners.add( listener );
	return () => listeners.delete( listener );
}

/**
 * The title read in this session for the address a property holds.
 *
 * @param {number} rowId   Row.
 * @param {string} fieldId Field, as `field-<id>`.
 * @param {string} url     Address.
 * @return {?{url: string, title: string, icon: string}} Title, or null.
 */
export function readUrlTitle( rowId, fieldId, url ) {
	const entry = titles.get( titleKey( rowId, fieldId ) );
	return entry?.url === url ? entry : null;
}

/**
 * Has the server read the page a saved link leads to.
 *
 * @param {number} rowId   Row.
 * @param {string} fieldId Field, as `field-<id>`.
 * @return {Promise<boolean>} Whether the page gave a title. Without one, the
 *                            link keeps what it showed.
 */
export async function loadUrlTitle( rowId, fieldId ) {
	try {
		const { loaded, url, title, icon } = await apiFetch( {
			path: '/cortext/v1/url-titles',
			method: 'POST',
			data: { row: rowId, field: toRecordId( fieldId ) },
		} );
		if ( ! loaded ) {
			return false;
		}
		titles.set( titleKey( rowId, fieldId ), { url, title, icon } );
		listeners.forEach( ( listener ) => listener() );
		return true;
	} catch {
		return false;
	}
}
