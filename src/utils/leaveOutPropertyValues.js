import { isPropertyMetaKey } from '../hooks/fieldIds';

const DOCUMENT_PATH = /^\/?wp\/v2\/crtxt_documents\/\d+(\?|$)/;

/**
 * API middleware that leaves a document's property values out of a save that
 * isn't about them. Core Data sends all of a document's `meta` when one key
 * changes, such as the icon, with the values as they were last read. If a
 * property has changed type since, those can be incomplete, and saving them
 * would lose the rest.
 *
 * Property values are always saved without other meta, so those saves go
 * through as they are.
 *
 * @param {Object}   options Request options.
 * @param {Function} next    Next middleware.
 * @return {Promise} The request.
 */
export function leaveOutPropertyValues( options, next ) {
	const meta = options.data?.meta;
	if ( ! meta || ! DOCUMENT_PATH.test( options.path ?? '' ) ) {
		return next( options );
	}
	const own = Object.entries( meta ).filter(
		( [ key ] ) => ! isPropertyMetaKey( key )
	);
	if ( ! own.length ) {
		return next( options );
	}
	return next( {
		...options,
		data: { ...options.data, meta: Object.fromEntries( own ) },
	} );
}
