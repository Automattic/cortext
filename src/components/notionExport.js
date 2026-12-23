// Uploads a Notion export file for the server to import. The file goes up
// in chunks no bigger than the site takes in one request, then the server
// unpacks it a few seconds per request and answers with what it holds.
// Its pages import through `runImport` with the export's id.

import apiFetch from '@wordpress/api-fetch';
import { __ } from '@wordpress/i18n';

import { retryWait, sleep } from './notionImport';

const EXPORTS_PATH = '/cortext/v1/notion/exports';

/**
 * Runs a request, trying it again after a dropped connection or a server
 * error the way import ticks do.
 *
 * @param {Function} request Makes the request.
 * @return {Promise<Object>} Its response.
 */
async function retrying( request ) {
	let failures = 0;
	while ( true ) {
		try {
			return await request();
		} catch ( err ) {
			const wait = retryWait( err, failures );
			if ( wait === null ) {
				throw err;
			}
			failures += 1;
			await sleep( wait * 1000 );
		}
	}
}

/**
 * Uploads and unpacks a Notion export.
 *
 * @param {File}     file       The ZIP file Notion gave.
 * @param {Function} onProgress Called with `{ phase: 'uploading', sent,
 *                              total }` after each chunk, then with
 *                              `{ phase: 'unpacking' }`.
 * @return {Promise<{id: string, summary: Object}>} The export's id and what
 *         it holds: `{ pages, collections, rows, main_page }`, the lists in
 *         the shapes Notion's lists come in.
 */
export async function uploadExport( file, onProgress ) {
	// A file dropped on the screen can be anything. The server checks what's
	// inside; this saves uploading a big file only to have it turned down.
	if ( ! file.name.toLowerCase().endsWith( '.zip' ) ) {
		throw new Error(
			__(
				'That’s not a ZIP file. Use the one Notion gives you when you export.',
				'cortext'
			)
		);
	}

	const { id, chunk_size: chunkSize } = await apiFetch( {
		path: EXPORTS_PATH,
		method: 'POST',
		data: { size: file.size },
	} );

	for ( let offset = 0; offset < file.size; offset += chunkSize ) {
		const body = new window.FormData();
		body.append( 'offset', String( offset ) );
		body.append( 'chunk', file.slice( offset, offset + chunkSize ) );
		await retrying( () =>
			apiFetch( {
				path: `${ EXPORTS_PATH }/${ id }/chunks`,
				method: 'POST',
				body,
			} )
		);
		onProgress?.( {
			phase: 'uploading',
			sent: Math.min( offset + chunkSize, file.size ),
			total: file.size,
		} );
	}

	onProgress?.( { phase: 'unpacking' } );
	while ( true ) {
		const response = await retrying( () =>
			apiFetch( {
				path: `${ EXPORTS_PATH }/${ id }/unpack`,
				method: 'POST',
			} )
		);
		if ( response.status === 'ready' ) {
			return { id, summary: response.summary };
		}
	}
}
