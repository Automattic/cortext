import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import { dispatch } from '@wordpress/data';

import { TEMPLATE_POST_TYPE, TEMPLATE_META_FIELD_VALUES } from './constants';
import { countFeature } from '../usageStats';

export * from './constants';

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
	countFeature( 'template' );
	// The New menus order templates by the user's last use.
	refreshTemplateLists();
	return response?.document ?? null;
}
