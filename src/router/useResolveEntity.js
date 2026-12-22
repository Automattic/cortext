import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import apiFetch from '@wordpress/api-fetch';
import {
	DOCUMENT_LOCATOR_CHANGED_EVENT,
	useDocumentLocatorInvalidation,
} from '../hooks/documentLocatorInvalidation';

// Resolves a document URI like `<slug>-<id>` or bare `<id>` to a post entity.
// Only the trailing id is authoritative; the slug is cosmetic, so renames
// don't break existing links and fresh drafts stay addressable as a bare id.
//
// Two REST requests, sent together:
//   1. `/cortext/v1/documents/<id>` returns the post type, rest_base, the
//      collections the document belongs to (`trait_ids`) and whether it
//      lives in the page tree (`in_tree`). A row lives only in its
//      collections; a page keeps its place in the tree with or without them.
//   2. `/wp/v2/<rest_base>/<id>` returns the record (slug, parent, meta).
// The second goes out before the first says which rest_base to use, because
// every document is a `crtxt_documents` record today. If the locator names
// another one, the record is read again from there.

// Pulls the trailing `<digits>`, optionally preceded by `-`, out of a URI.
// Matches `foo-42` and bare `42`. Returns null otherwise so callers can
// route to empty state instead of 404.
export function parseIdFromUri( uri ) {
	const match = ( uri ?? '' ).match( /(?:^|-)(\d+)$/ );
	return match ? parseInt( match[ 1 ], 10 ) : null;
}

const DOCUMENTS_REST_BASE = 'crtxt_documents';

function fetchDocumentRecord( restBase, id ) {
	return apiFetch( {
		path: `/wp/v2/${ restBase }/${ id }?context=edit&_fields=id,slug,status,parent,type,created_at,created_by,created_by_id,modified_at,modified_by,modified_by_id,cortext_hydrated_meta`,
	} );
}

// What each document resolved to the last time, by id. Going back to one shows
// it from here at once, while both requests check it again.
const lastResolutions = new Map();
window.addEventListener( DOCUMENT_LOCATOR_CHANGED_EVENT, ( event ) =>
	lastResolutions.delete( event.detail.documentId )
);

function normalizeTraitIds( raw ) {
	if ( ! Array.isArray( raw ) ) {
		return [];
	}
	return raw.map( ( id ) => Number( id ) ).filter( ( id ) => id > 0 );
}

export function useResolveDocument( uri ) {
	const id = parseIdFromUri( uri );
	const [ locatorRevision, setLocatorRevision ] = useState( 0 );
	const requestIdRef = useRef( 0 );
	const [ state, setState ] = useState( {
		entity: null,
		traitIds: [],
		inTree: true,
		isResolving: true,
		notFound: false,
		forbidden: false,
		id,
	} );
	const invalidateLocator = useCallback(
		( { traitIds } ) => {
			// Mark the current request stale synchronously. Waiting for the next
			// effect cleanup leaves a small window where an older locator response
			// could overwrite the memberships returned by the successful PUT.
			requestIdRef.current += 1;
			if ( Array.isArray( traitIds ) ) {
				setState( ( current ) =>
					current.id === id
						? { ...current, traitIds, isResolving: true }
						: current
				);
			}
			setLocatorRevision( ( current ) => current + 1 );
		},
		[ id ]
	);
	useDocumentLocatorInvalidation( id, invalidateLocator );

	// Once `id` is real, this collapses to the id so canonicalization rewrites
	// (`/42` → `/about-us-42`) don't re-fetch. When `id` is null, distinct
	// unparseable URIs each get their own key so empty → malformed (and
	// malformed-A → malformed-B) re-run the effect and flip notFound.
	const fetchKey =
		id !== null
			? `id:${ id }:locator:${ locatorRevision }`
			: `uri:${ uri ?? '' }`;

	useEffect( () => {
		if ( ! id ) {
			setState( {
				entity: null,
				traitIds: [],
				inTree: true,
				isResolving: false,
				notFound: Boolean( uri ),
				id: null,
			} );
			return undefined;
		}

		let cancelled = false;
		const requestId = ++requestIdRef.current;
		const isCurrentRequest = () =>
			! cancelled && requestId === requestIdRef.current;
		const finishFailedResolution = ( error ) => {
			if ( ! isCurrentRequest() ) {
				return;
			}
			const isGone =
				isForbiddenError( error ) || error?.data?.status === 404;
			if ( isGone ) {
				lastResolutions.delete( id );
			}
			setState( ( current ) =>
				current.id === id &&
				current.entity &&
				! ( isGone && current.isRemembered )
					? { ...current, isResolving: false, notFound: false }
					: {
							entity: null,
							traitIds: [],
							inTree: true,
							isResolving: false,
							notFound: true,
							forbidden: isForbiddenError( error ),
							id,
					  }
			);
		};
		setState( ( current ) =>
			current.id === id && current.entity
				? { ...current, isResolving: true, notFound: false }
				: {
						entity: null,
						traitIds: [],
						inTree: true,
						...lastResolutions.get( id ),
						isRemembered: lastResolutions.has( id ),
						isResolving: true,
						notFound: false,
						id,
				  }
		);

		const locatorRequest = apiFetch( {
			path: `/cortext/v1/documents/${ id }`,
		} );
		const recordRequest = fetchDocumentRecord( DOCUMENTS_REST_BASE, id );
		// The locator decides what a failure means, and the record is only read
		// after it, so a rejection before then isn't unhandled.
		recordRequest.catch( () => {} );
		locatorRequest
			.then( async ( locator ) => {
				if ( ! isCurrentRequest() ) {
					return;
				}
				const restBase = locator?.rest_base ?? locator?.type;
				if ( ! restBase ) {
					finishFailedResolution();
					return;
				}
				const traitIds = normalizeTraitIds( locator?.trait_ids );
				const inTree = locator?.in_tree !== false;
				try {
					const entity = await ( restBase === DOCUMENTS_REST_BASE
						? recordRequest
						: fetchDocumentRecord( restBase, id ) );
					if ( isCurrentRequest() ) {
						const resolution = { entity, traitIds, inTree };
						lastResolutions.set( id, resolution );
						setState( {
							...resolution,
							isResolving: false,
							notFound: false,
							id,
						} );
					}
				} catch ( error ) {
					finishFailedResolution( error );
				}
			} )
			.catch( finishFailedResolution );

		return () => {
			cancelled = true;
		};
		// `fetchKey` already encodes both id and (when id is null) uri.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ fetchKey ] );

	return state;
}

// The document exists but the current user can't open it.
export function isForbiddenError( error ) {
	const status = error?.data?.status;
	return status === 401 || status === 403;
}

// Builds the URL segment: `<slug>-<id>` when a slug exists, or bare `<id>`
// for fresh drafts. `parseIdFromUri` only reads the trailing digits, so the
// slug part is purely cosmetic.
export function computeDocumentUri( entity ) {
	const slug = typeof entity?.slug === 'string' ? entity.slug.trim() : '';
	return slug ? `${ slug }-${ entity.id }` : `${ entity.id }`;
}

export const SETTINGS_URI = 'settings';
export const SETTINGS_EXPERIMENTS_URI = 'settings/experiments';
export const SETTINGS_IMPORT_URI = 'settings/import';
export const SETTINGS_MAPS_URI = 'settings/maps';
// Where Published was before, for old links.
export const SETTINGS_PUBLISHED_URI = 'settings/published';
export const SETTINGS_AI_TOOLS_URI = 'settings/ai-tools';
export const SETTINGS_USAGE_STATS_URI = 'settings/usage-statistics';
export const PUBLISHED_DOCUMENTS_URI = 'published';
export const IMPORT_URI = 'import';
export const TRASH_URI = 'trash';
export const ARCHIVED_URI = 'archived';
export const TRAITS_URI = 'traits';
export const GRAPH_URI = 'graph';

// Strips the prefix from a splat URI and returns { prefix, tail }.
export function parseSplatUri( uri ) {
	const slash = ( uri ?? '' ).indexOf( '/' );
	if ( slash === -1 ) {
		return { prefix: null, tail: uri ?? '' };
	}
	return {
		prefix: uri.slice( 0, slash ),
		tail: uri.slice( slash + 1 ),
	};
}

// `trash` opens the Trash view, `trash/<id>` with that item selected.
export function trashUri( id = null ) {
	return id ? `${ TRASH_URI }/${ id }` : TRASH_URI;
}

export function isTrashUri( uri ) {
	return uri === TRASH_URI || parseSplatUri( uri ).prefix === TRASH_URI;
}

// `archived` opens the Archived view, `archived/<id>` with that item selected.
export function archivedUri( id = null ) {
	return id ? `${ ARCHIVED_URI }/${ id }` : ARCHIVED_URI;
}

export function isArchivedUri( uri ) {
	return uri === ARCHIVED_URI || parseSplatUri( uri ).prefix === ARCHIVED_URI;
}

export function isSettingsUri( uri ) {
	return uri === SETTINGS_URI || parseSplatUri( uri ).prefix === SETTINGS_URI;
}
