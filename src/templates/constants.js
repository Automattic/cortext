// Template names and meta keys, with no dependencies, so the router and
// other light modules can read them without loading the data stores.
export const TEMPLATE_POST_TYPE = 'crtxt_template';
export const TEMPLATE_KIND_PAGE = 'page';
export const TEMPLATE_KIND_ROW = 'row';

export const TEMPLATE_META_KIND = 'cortext_template_kind';
export const TEMPLATE_META_COLLECTION_ID = 'cortext_template_collection_id';
export const TEMPLATE_META_FIELD_VALUES = 'cortext_template_field_values';

// The collection a row template makes documents for, or null for any other
// template.
export function templateCollectionId( template ) {
	return template?.meta?.[ TEMPLATE_META_KIND ] === TEMPLATE_KIND_ROW
		? Number( template.meta[ TEMPLATE_META_COLLECTION_ID ] ) || null
		: null;
}
