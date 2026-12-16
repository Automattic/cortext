export const DOCUMENT_POST_TYPE = 'crtxt_document';

// core-data refetches this list after every document save, so it asks only for
// what its consumers read. Records come back with these fields and nothing
// else, even when the store holds more: add a field here before reading it.
// Keep entries top-level (`meta`, not `meta.some_key`), because core-data
// merges list records into the store one top-level key at a time.
const COLLECTION_FIELDS = [
	'id',
	'parent',
	'slug',
	'title',
	'meta',
	'cortext_defines_trait',
	'crtxt_trait',
];

// The page preloads this list (Screen::preload_paths()): change the query
// there too, or Favorites waits for it again.
export const COLLECTION_QUERY = {
	per_page: 100,
	context: 'edit',
	status: [ 'draft', 'private', 'publish' ],
	cortext_collections: 1,
	_fields: COLLECTION_FIELDS.join( ',' ),
};

export const FULL_PAGE_COLLECTION_QUERY = COLLECTION_QUERY;

/**
 * Query for collection pickers. Searches on the server so collections past
 * the first page stay reachable, and asks only for `id` and `title`: `meta`
 * is what makes the shared collections list expensive to refetch. The server
 * matches a collection search against the title and the singular name.
 *
 * @param {string} search Search term; empty lists the first page.
 * @return {Object} REST query for `getEntityRecords`.
 */
export function collectionSearchQuery( search ) {
	const query = { ...COLLECTION_QUERY, _fields: 'id,title' };
	if ( search ) {
		query.search = search;
	}
	return query;
}

/**
 * Query for the trait picker ("Add trait", the Traits panel and Kind of). It
 * names traits by their singular names and shows their icons, so it asks for
 * `meta`, a page at a time.
 *
 * @param {number} page   Page to load, from 1.
 * @param {string} search Search term; empty lists every trait.
 * @return {Object} REST query for `getEntityRecords`.
 */
export function traitPickerQuery( page, search ) {
	const query = { ...COLLECTION_QUERY, per_page: 20, page };
	if ( search ) {
		query.search = search;
	}
	return query;
}

// Shared field-list query shape. Exported so mutation hooks can invalidate
// the exact resolver `useCollectionFields` uses without copy-pasting the parameters and
// drifting out of sync. Does not include `include`, which is per-collection.
export const FIELD_LIST_QUERY_BASE = {
	per_page: 100,
	orderby: 'include',
	// `crtxt_field` posts are stored as `private`; without an explicit
	// `status` REST defaults to `publish` and returns zero rows.
	status: [ 'draft', 'private', 'publish' ],
	context: 'edit',
};

export function buildFieldListQuery( fieldIds ) {
	return { include: fieldIds, ...FIELD_LIST_QUERY_BASE };
}

// The `crtxt_field` post IDs a collection lists, in display order.
export function collectionFieldIds( collection ) {
	const raw = collection?.meta?.cortext_fields;
	if ( ! Array.isArray( raw ) ) {
		return [];
	}
	return raw.map( ( id ) => Number( id ) ).filter( Boolean );
}
