import apiFetch from '@wordpress/api-fetch';
import { select } from '@wordpress/data';
import { store as coreStore } from '@wordpress/core-data';

import { DOCUMENT_POST_TYPE } from '../collections';

// Header saves carry: the revision of the document's file the app last saw.
export const REVISION_HEADER = 'X-Cortext-File-Revision';

const WRITE_METHODS = [ 'POST', 'PUT', 'PATCH' ];
const DOCUMENT_PATH = /\/wp\/v2\/crtxt_documents\/(\d+)(?:[/?]|$)/;

/**
 * The id of the document a request saves, or null for any other request.
 *
 * @param {Object} options apiFetch options.
 * @return {number|null} Document id.
 */
export function savedDocumentId( options ) {
	const method = ( options?.method ?? 'GET' ).toUpperCase();
	const match = DOCUMENT_PATH.exec( options?.path ?? options?.url ?? '' );
	return WRITE_METHODS.includes( method ) && match
		? Number( match[ 1 ] )
		: null;
}

/**
 * Request options with the file revision the app saw for the document a
 * save is for, so the server can refuse a save made before the file's
 * latest change. Other requests, and documents with no file, go as they
 * are.
 *
 * @param {Object}   options     apiFetch options.
 * @param {Function} getRevision Revision the app saw for a document id, or
 *                               undefined.
 * @return {Object} Options to send.
 */
export function withFileRevision( options, getRevision ) {
	const id = savedDocumentId( options );
	const revision = id ? getRevision( id ) : undefined;
	if ( revision === undefined || revision === null ) {
		return options;
	}
	return {
		...options,
		headers: {
			...options.headers,
			[ REVISION_HEADER ]: String( revision ),
		},
	};
}

let registered = false;

/**
 * Sends the file revision with every save of a document. A save the server
 * refuses because the file changed first is reported like a file change,
 * so the document keeps its edits and asks which version to keep.
 *
 * @param {string} changedEvent Event that reports file changes.
 */
export function registerFileRevisionMiddleware( changedEvent ) {
	if ( registered ) {
		return;
	}
	registered = true;
	apiFetch.use( async ( options, next ) => {
		const sent = withFileRevision(
			options,
			( id ) =>
				select( coreStore ).getEntityRecord(
					'postType',
					DOCUMENT_POST_TYPE,
					id
				)?.cortext_file?.revision
		);
		try {
			return await next( sent );
		} catch ( error ) {
			if ( error?.code === 'cortext_file_changed' ) {
				window.dispatchEvent(
					new CustomEvent( changedEvent, {
						detail: { documents: [ savedDocumentId( options ) ] },
					} )
				);
			}
			throw error;
		}
	} );
}
