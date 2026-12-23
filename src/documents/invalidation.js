import {
	ACTIVE_PAGES_QUERY,
	HOME_FALLBACK_QUERY,
	POST_TYPE as PAGE_POST_TYPE,
	PUBLISHED_DOCUMENTS_QUERY,
	TRASHED_PAGES_QUERY,
} from '../components/page-queries';
import {
	DOCUMENT_POST_TYPE,
	FULL_PAGE_COLLECTION_QUERY,
	collectionSearchQuery,
	traitPickerQuery,
} from '../collections';

const ACTIVE_PAGES = [
	'getEntityRecords',
	[ 'postType', PAGE_POST_TYPE, ACTIVE_PAGES_QUERY ],
];

const TRASHED_PAGES = [
	'getEntityRecords',
	[ 'postType', PAGE_POST_TYPE, TRASHED_PAGES_QUERY ],
];

const FULL_PAGE_COLLECTIONS = [
	'getEntityRecords',
	[ 'postType', DOCUMENT_POST_TYPE, FULL_PAGE_COLLECTION_QUERY ],
];

const COLLECTION_PICKER = [
	'getEntityRecords',
	[ 'postType', DOCUMENT_POST_TYPE, collectionSearchQuery( '' ) ],
];

const TRAIT_PICKER = [
	'getEntityRecords',
	[ 'postType', DOCUMENT_POST_TYPE, traitPickerQuery( 1, '' ) ],
];

const HOME_FALLBACK = [
	'getEntityRecords',
	[ 'postType', PAGE_POST_TYPE, HOME_FALLBACK_QUERY ],
];

const PUBLISHED_DOCUMENTS = [
	'getEntityRecords',
	[ 'postType', PAGE_POST_TYPE, PUBLISHED_DOCUMENTS_QUERY ],
];

/**
 * A direct document update can change labels and icons already shown in the
 * Favorites lookup without moving anything in or out of Trash.
 */
export const afterDocumentIdentityChange = [ FULL_PAGE_COLLECTIONS ];

/**
 * An import adds collections to the Favorites lookup, and its documents can be
 * the first ones in the workspace, which gives it a home.
 */
export const afterImport = [
	ACTIVE_PAGES,
	HOME_FALLBACK,
	FULL_PAGE_COLLECTIONS,
];

/**
 * A lifecycle change on any document can affect the trashed-pages list, the
 * collections lookup that Favorites resolves titles from, the first page of
 * the collection and trait pickers, the Published pane's status-filtered
 * membership, and the documents the home fallback is found in. Refresh them
 * all after archive, trash, restore, permanent delete, and duplicate.
 */
export const afterDocumentTrash = [
	ACTIVE_PAGES,
	TRASHED_PAGES,
	FULL_PAGE_COLLECTIONS,
	COLLECTION_PICKER,
	TRAIT_PICKER,
	PUBLISHED_DOCUMENTS,
	HOME_FALLBACK,
];

/**
 * Apply an invalidation pack with `invalidateResolution`.
 *
 * @param {Function}     dispatcher `invalidateResolution` from `useDispatch( 'core' )`.
 * @param {Array<Array>} pack       Named pack from this file.
 */
export function applyInvalidationPack( dispatcher, pack ) {
	if ( ! dispatcher || ! Array.isArray( pack ) ) {
		return;
	}
	pack.forEach( ( [ selector, args ] ) => {
		dispatcher( selector, args );
	} );
}

/**
 * Publishing or unpublishing a document changes only who can see it, so only
 * the Published pane's list needs a refresh.
 */
export const afterDocumentPublish = [ PUBLISHED_DOCUMENTS ];
