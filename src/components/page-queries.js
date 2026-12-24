/**
 * Shared query constants for the sidebar document tree. Pages, collections, and
 * rows all live in the unified `crtxt_document` post type. The workspace tree
 * shows every document that lives in it (pages and collections), so its
 * queries exclude only rows via `cortext_in_tree`. The same query
 * objects are passed to `invalidateResolution` after lifecycle actions so the
 * entries deep-match the resolved selector args.
 */

export const POST_TYPE = 'crtxt_document';

// Reads through every document of a large workspace, so it only runs when
// `HOME_FALLBACK_QUERY` finds nothing: the workspace is empty, or the user
// can't read its first document. `_fields` covers what the home address is
// built from.
export const ACTIVE_PAGES_QUERY = {
	per_page: 100,
	status: [ 'draft', 'private', 'publish' ],
	context: 'edit',
	cortext_in_tree: 1,
	_fields: 'id,parent,menu_order,slug',
};

// core-data refetches the open document's ancestors after every document save,
// so the query asks only for what the breadcrumb reads. Records come back with
// these fields and nothing else, even when the store holds more: add a field
// here before reading it. Keep entries top-level (`meta`, not `meta.some_key`),
// because core-data merges list records into the store one top-level key at a
// time.
const ANCESTORS_FIELDS = [
	'id',
	'parent',
	'status',
	'slug',
	'title',
	'meta',
	'cortext_in_tree',
	'crtxt_trait',
];

/**
 * Query for the documents above one: its parent pages, the collections it's
 * in, and whatever is above those.
 *
 * @param {number} id Document id.
 * @return {Object} REST query for `getEntityRecords`.
 */
export function ancestorsQuery( id ) {
	return {
		per_page: 100,
		status: [ 'draft', 'private', 'publish' ],
		context: 'edit',
		cortext_ancestors_of: id,
		_fields: ANCESTORS_FIELDS.join( ',' ),
	};
}

export const TRASHED_PAGES_QUERY = {
	per_page: 100,
	status: 'trash',
	context: 'edit',
	cortext_in_tree: 1,
	cortext_no_collections: 1,
};

// Only the first root document is needed as a home fallback when no explicit
// home is set, so this stays a single-record request rather than loading the
// whole tree. It mirrors the sidebar tree's root query so the fallback matches
// the first row the sidebar shows. `_fields` covers what the fallback path is
// built from; the record carries nothing else.
export const HOME_FALLBACK_QUERY = {
	parent: 0,
	per_page: 1,
	status: [ 'draft', 'private', 'publish' ],
	context: 'edit',
	cortext_in_tree: 1,
	cortext_tree_order: 1,
	orderby: 'menu_order',
	order: 'asc',
	_fields: 'id,parent,menu_order,slug',
};

// What the Published screen reads of each document. Keep entries top-level, as
// in `ANCESTORS_FIELDS`.
const PUBLISHED_FIELDS = [
	'id',
	'slug',
	'title',
	'meta',
	'modified',
	'link',
	'password',
	'cortext_defines_trait',
	'cortext_published_on_pages',
];

/**
 * Query for a page of the Published screen. It lists every published document,
 * collection items too.
 *
 * @param {Object}  view
 * @param {number}  view.page           Page to load, from 1.
 * @param {number}  view.perPage        Documents in a page.
 * @param {string}  view.search         Words to find in the title.
 * @param {Object}  view.sort           Field to sort by, and its direction.
 * @param {?string} view.collectionFlag Param that keeps only the collections or
 *                                      leaves them out.
 * @return {Object} REST query for `getEntityRecords`.
 */
export function publishedDocumentsQuery( {
	page,
	perPage,
	search,
	sort,
	collectionFlag,
} ) {
	return {
		page,
		per_page: perPage,
		status: 'publish',
		context: 'edit',
		orderby: sort?.field ?? 'modified',
		order: sort?.direction ?? 'desc',
		...( search ? { search, search_columns: [ 'post_title' ] } : {} ),
		...( collectionFlag ? { [ collectionFlag ]: 1 } : {} ),
		_fields: PUBLISHED_FIELDS.join( ',' ),
	};
}
