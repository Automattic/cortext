import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import { dispatch } from '@wordpress/data';

export const TEMPLATE_POST_TYPE = 'crtxt_template';
export const TEMPLATE_KIND_PAGE = 'page';
export const TEMPLATE_KIND_ROW = 'row';

export const TEMPLATE_META_KIND = 'cortext_template_kind';
export const TEMPLATE_META_COLLECTION_ID = 'cortext_template_collection_id';
export const TEMPLATE_META_FIELD_VALUES = 'cortext_template_field_values';

// Creating, duplicating and marking a default go through the templates
// endpoint, which core-data doesn't see, so every list of templates reloads.
export function refreshTemplateLists() {
	dispatch( coreStore ).receiveEntityRecords(
		'postType',
		TEMPLATE_POST_TYPE,
		[],
		undefined,
		true
	);
}

export async function createTemplate( data = {} ) {
	const response = await apiFetch( {
		path: '/cortext/v1/templates',
		method: 'POST',
		data,
	} );
	refreshTemplateLists();
	return response?.template ?? null;
}

export async function duplicateTemplate( id ) {
	const response = await apiFetch( {
		path: `/cortext/v1/templates/${ id }/duplicate`,
		method: 'POST',
	} );
	refreshTemplateLists();
	return response?.template ?? null;
}

export async function setTemplateDefault( id, isDefault ) {
	const response = await apiFetch( {
		path: `/cortext/v1/templates/${ id }`,
		method: 'POST',
		data: { is_default: isDefault },
	} );
	refreshTemplateLists();
	return response?.template ?? null;
}

// The defaults a template fills in, saved like any other template field so
// the editor and every list see them right away.
export async function saveTemplateFieldValues( id, fieldValues ) {
	const saved = await dispatch( coreStore ).saveEntityRecord(
		'postType',
		TEMPLATE_POST_TYPE,
		{ id, meta: { [ TEMPLATE_META_FIELD_VALUES ]: fieldValues } },
		{ throwOnError: true }
	);
	return saved?.meta?.[ TEMPLATE_META_FIELD_VALUES ] ?? fieldValues;
}

export function deleteTemplate( id ) {
	return dispatch( coreStore ).deleteEntityRecord(
		'postType',
		TEMPLATE_POST_TYPE,
		id,
		{ force: true },
		{ throwOnError: true }
	);
}

export async function instantiateTemplate( id, data = {} ) {
	const response = await apiFetch( {
		path: `/cortext/v1/templates/${ id }/instantiate`,
		method: 'POST',
		data,
	} );
	return response?.document ?? null;
}
