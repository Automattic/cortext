/**
 * Capability checks for a document record. Every editable record is a
 * `crtxt_document`; its UX capabilities are derived from state, not from a
 * stored type.
 */

export function hasTrait( record ) {
	const terms = record?.crtxt_trait;
	return Array.isArray( terms ) && terms.length > 0;
}

/**
 * Whether the document defines a trait (is a collection). Identity lives in
 * the mirror term, surfaced to the client as the read-only
 * `cortext_defines_trait` REST field, so an empty collection (no custom
 * fields) still reads as a collection.
 *
 * @param {Object} record Document record.
 */
export function definesTrait( record ) {
	return record?.cortext_defines_trait === true;
}

/**
 * Whether visitors can open the document at its own address. A collection
 * published along with a page that shows it has none until someone publishes
 * the collection too.
 *
 * @param {Object} record Document record.
 */
export function hasPublicAddress( record ) {
	return (
		record?.status === 'publish' &&
		record.cortext_published_on_pages !== true
	);
}

/**
 * Whether the document lives in the page tree. Pages and collections do,
 * with or without traits; a row lives only in its collections. Records
 * fetched without the read-only `cortext_in_tree` field count as in the tree,
 * like documents without the mark on the server.
 *
 * @param {Object} record Document record.
 */
export function isInTree( record ) {
	return record?.cortext_in_tree !== false;
}

/**
 * UX feature flags. A document that defines a trait (is a collection)
 * appears in the workspace tree as a leaf; a row lives inside its
 * collections' data views, not in the tree at all. A row can still hold
 * pages, which sit under it outside the sidebar, like Notion's pages
 * inside a database row.
 *
 * @param {Object} record Document record.
 */
export function documentFeatures( record ) {
	const isCollection = definesTrait( record );
	return {
		hierarchy: isInTree( record ),
		canCreateChild: ! isCollection,
	};
}
