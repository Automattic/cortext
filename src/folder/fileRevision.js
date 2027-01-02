import apiFetch from '@wordpress/api-fetch';

import { changedMetaEntries, propertyIdOfMetaKey } from '../hooks/fieldIds';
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
const DOCUMENT_PATH =
	/\/wp\/v2\/crtxt_(?:documents|templates)\/(\d+)(?:[/?]|$)/;
const AUTOSAVE_PATH = /\/autosaves(?:[/?]|$)/;

/**
 * The id of the document, or the template, a request saves, or null for any
 * other request.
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
	const changedMeta = changedMetaEntries( meta, ( key ) =>
		isChanged( `meta.${ key }` )
	);
	return changedMeta.length
		? { ...next, meta: Object.fromEntries( changedMeta ) }
		: next;
}

/**
 * What a save sends, without the properties that have changed here since it
 * was put together. A property's own save sends nothing else, and it can go
 * back to an earlier value. A person and a place take several keys.
 *
 * @param {Object}   data  What the save would send.
 * @param {Function} isOld Whether a part had that value earlier.
 * @return {Object} What it sends.
 */
export function withoutOldProperties( data, isOld ) {
	const owners = new Set(
		writtenParts( data ).map(
			( part ) =>
				propertyIdOfMetaKey( part.replace( 'meta.', '' ) ) ?? part
		)
	);
	if ( ! data.meta || owners.size < 2 ) {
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
 * Takes the properties that changed out of a save that writes other meta, such
 * as the icon. They're always saved on their own.
 *
 * @param {Object} data    What the save would send.
 * @param {Object} changes What of it changed.
 * @return {Array} What to send first, if anything, and the rest.
 */
function splitProperties( data, changes ) {
	const isProperty = ( [ key ] ) => propertyIdOfMetaKey( key ) !== null;
	const entries = Object.entries( data.meta ?? {} );
	const changed = Object.entries( changes.meta ?? {} ).filter( isProperty );
	if ( ! changed.length || entries.every( isProperty ) ) {
		return [ null, data ];
	}
	const properties = Object.fromEntries( changed );
	return [
		{ meta: properties },
		{
			...data,
			meta: Object.fromEntries(
				entries.filter( ( [ key ] ) => ! ( key in properties ) )
			),
		},
	];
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
		const send = async ( data ) => {
			try {
				const saved = await next(
					withSeenVersion(
						{ ...options, data },
						() => base.cortext_seen
					)
				);
				if ( saved?.cortext_seen && Number( saved.id ) === id ) {
					noteSaved( id, saved, writtenParts( data ) );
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
		};
		// An autosave goes to History, which keeps the whole document.
		if ( AUTOSAVE_PATH.test( options.path ?? options.url ) ) {
			return send( options.data );
		}
		const current = withoutOldProperties( options.data, ( part, value ) =>
			isReplaced( id, part, value )
		);
		const changes = onlyChanges( current, base );
		const [ properties, rest ] = splitProperties(
			hasUnanswered( id ) ? current : changes,
			// It's all of it when nothing changed.
			changes === current ? {} : changes
		);
		if ( properties ) {
			await send( properties );
		}
		return send( rest );
	} );
}
