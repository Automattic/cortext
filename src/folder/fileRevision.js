import apiFetch from '@wordpress/api-fetch';

import isSame from '../utils/isSame';
import {
	getEditedDocument,
	hasUnanswered,
	isReplaced,
	noteSaved,
	noteUnanswered,
	partValue,
} from './openEditors';

// What the server refuses a save with when a part of the document it writes
// changed first.
export const DOCUMENT_CHANGED_ERROR = 'cortext_document_changed';

// Reports that a document changed somewhere else. `detail.id` is the document,
// and `detail.meta` the properties that a refused save had, if any.
export const DOCUMENT_CHANGED_EVENT = 'cortext-document-changed';

const PARTS = [ 'title', 'content', 'featured_media' ];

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
 * The parts of a document that a save writes, by the names the server gives
 * them in `cortext_seen`.
 *
 * @param {Object} data What the save sends.
 * @return {string[]} Names.
 */
export function writtenParts( data ) {
	return [
		...PARTS.filter( ( part ) => part in data ),
		...Object.keys( data.meta ?? {} ).map( ( key ) => `meta.${ key }` ),
	];
}

/**
 * What a save sends, without the parts that are still as the editor got them.
 * A change of one property comes with all of them, and one of the title with
 * the text, and those may have changed somewhere else.
 *
 * @param {Object} data What the save would send.
 * @param {Object} base Record the edits started from.
 * @return {Object} What it sends. All of it when nothing changed.
 */
export function onlyChanges( data, base ) {
	const isChanged = ( part ) =>
		! isSame( partValue( data, part ), partValue( base, part ) );
	if ( ! writtenParts( data ).some( isChanged ) ) {
		return data;
	}
	const { meta, ...rest } = data;
	const next = Object.fromEntries(
		Object.entries( rest ).filter(
			( [ key ] ) => ! PARTS.includes( key ) || isChanged( key )
		)
	);
	const changedMeta = Object.entries( meta ?? {} ).filter( ( [ key ] ) =>
		isChanged( `meta.${ key }` )
	);
	return changedMeta.length
		? { ...next, meta: Object.fromEntries( changedMeta ) }
		: next;
}

/**
 * What a save sends, without the properties that have changed here since it
 * was put together. A property's own save sends nothing else, and it can go
 * back to an earlier value.
 *
 * @param {Object}   data  What the save would send.
 * @param {Function} isOld Whether a part had that value earlier.
 * @return {Object} What it sends.
 */
export function withoutOldProperties( data, isOld ) {
	if ( ! data.meta || writtenParts( data ).length < 2 ) {
		return data;
	}
	return {
		...data,
		meta: Object.fromEntries(
			Object.entries( data.meta ).filter(
				( [ key, value ] ) => ! isOld( `meta.${ key }`, value )
			)
		),
	};
}

/**
 * Request options with the version the app saw of each part of a document
 * that a save writes, so the server can refuse a save that would undo a newer
 * change. Other requests go as they are.
 *
 * @param {Object}   options apiFetch options.
 * @param {Function} getSeen Versions the app saw for a document id, or
 *                           undefined.
 * @return {Object} Options to send.
 */
export function withSeenVersion( options, getSeen ) {
	const id = savedDocumentId( options );
	const seen = id && options.data ? getSeen( id ) : undefined;
	if ( ! seen ) {
		return options;
	}
	// A part with no version didn't exist yet, unless it's there as unknown.
	const parts = writtenParts( options.data ).filter(
		( part ) => ! ( part in seen ) || seen[ part ] !== undefined
	);
	if ( ! parts.length ) {
		return options;
	}
	return {
		...options,
		data: {
			...options.data,
			cortext_seen: Object.fromEntries(
				parts.map( ( part ) => [ part, seen[ part ] ?? '' ] )
			),
		},
	};
}

let registered = false;

/**
 * Sends what the app saw of a document with every save of one that's being
 * edited. A save the server refuses because the document changed first is
 * reported, so the editor asks which version to keep.
 */
export function registerFileRevisionMiddleware() {
	if ( registered ) {
		return;
	}
	registered = true;
	apiFetch.use( async ( options, next ) => {
		const id = savedDocumentId( options );
		const base = id && options.data ? getEditedDocument( id ) : undefined;
		if ( ! base?.cortext_seen ) {
			return next( options );
		}
		const current = withoutOldProperties( options.data, ( part, value ) =>
			isReplaced( id, part, value )
		);
		const data = hasUnanswered( id )
			? current
			: onlyChanges( current, base );
		const parts = writtenParts( data );
		try {
			const saved = await next(
				withSeenVersion( { ...options, data }, () => base.cortext_seen )
			);
			if ( saved?.cortext_seen && Number( saved.id ) === id ) {
				noteSaved( id, saved, parts );
			}
			return saved;
		} catch ( error ) {
			if ( error?.code === DOCUMENT_CHANGED_ERROR ) {
				window.dispatchEvent(
					new CustomEvent( DOCUMENT_CHANGED_EVENT, {
						detail: { id, meta: data.meta },
					} )
				);
			} else if ( ! ( error?.data?.status < 500 ) ) {
				noteUnanswered( id, data );
			}
			throw error;
		}
	} );
}
