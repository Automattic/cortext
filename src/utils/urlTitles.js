// Titles of the pages URL properties link to, for people who can edit them.
// Rows bring the titles the server has. The links on screen that come without
// one are asked for together, one request at a time, and once per session.
import apiFetch from '@wordpress/api-fetch';

import { toRecordId } from '../hooks/fieldIds';

const PATH = '/cortext/v1/url-titles';
const BATCH_SIZE = 100;
// Lets the cells of a table that is opening gather in one request.
const BATCH_DELAY_MS = 50;

const titles = new Map();
const asked = new Set();
const listeners = new Set();
let waiting = [];
let isRunning = false;

const titleKey = ( row, field ) => `${ row }:${ field }`;
const askedKey = ( { row, field, url } ) => `${ row }:${ field }:${ url }`;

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
	const entry = titles.get( titleKey( rowId, toRecordId( fieldId ) ) );
	return entry?.url === url ? entry : null;
}

function store( answers ) {
	let changed = false;
	answers.forEach( ( { row, field, url, title, icon } ) => {
		if ( title ) {
			titles.set( titleKey( row, field ), { url, title, icon } );
			changed = true;
		}
	} );
	if ( changed ) {
		listeners.forEach( ( listener ) => listener() );
	}
}

async function request( items, refresh = false ) {
	const response = await apiFetch( {
		path: PATH,
		method: 'POST',
		data: {
			items: items.map( ( { row, field } ) => ( { row, field } ) ),
			refresh,
		},
	} );
	const answers = response?.titles ?? [];
	store( answers );
	return answers;
}

async function run() {
	while ( waiting.length > 0 ) {
		const batch = waiting.slice( 0, BATCH_SIZE );
		let answered = batch.length;
		try {
			// The server answers in order, as many as fit in its time limit.
			answered = ( await request( batch ) ).length || batch.length;
		} catch {
			// The address stays. The link asks again the next time it shows.
			batch.forEach( ( item ) => asked.delete( askedKey( item ) ) );
		}
		waiting = waiting.slice( answered );
	}
	isRunning = false;
}

/**
 * Asks for the title of a link on screen that came without one.
 *
 * @param {number} rowId   Row.
 * @param {string} fieldId Field, as `field-<id>`.
 * @param {string} url     Address, once saved.
 */
export function requestUrlTitle( rowId, fieldId, url ) {
	const item = { row: rowId, field: toRecordId( fieldId ), url };
	if (
		! item.field ||
		asked.has( askedKey( item ) ) ||
		window.navigator.onLine === false
	) {
		return;
	}
	asked.add( askedKey( item ) );
	waiting.push( item );
	if ( ! isRunning ) {
		isRunning = true;
		setTimeout( run, BATCH_DELAY_MS );
	}
}

/**
 * Reads a link's page again, even with a title stored.
 *
 * @param {number} rowId   Row.
 * @param {string} fieldId Field, as `field-<id>`.
 * @return {Promise<boolean>} Whether the page gave a title. Without one, the
 *                            link keeps the title it had.
 */
export async function refreshUrlTitle( rowId, fieldId ) {
	try {
		const [ answer ] = await request(
			[ { row: rowId, field: toRecordId( fieldId ) } ],
			true
		);
		return answer?.loaded === true;
	} catch {
		return false;
	}
}
