import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import { dispatch } from '@wordpress/data';

import { TEMPLATE_POST_TYPE, TEMPLATE_META_FIELD_VALUES } from './constants';
import { countFeature } from '../usageStats';

export * from './constants';

// What menus, lists and counts read. The body stays out: opening a template
// loads it in full.
const LIST_FIELDS = [
	'id',
	'title',
	'meta',
	'modified_gmt',
	'cortext_is_default',
	'cortext_excerpt',
	'menu_order',
];

/**
 * The core-data query for the templates of a kind and, for rows, of a
 * collection.
 *
 * @param {string}  kind         Template kind, page or row.
 * @param {?number} collectionId Collection, for row templates.
 * @return {Object} Query arguments.
 */
export function templatesQuery( kind, collectionId ) {
	// No `context` here: core-data already asks for `edit`, and leaving it
	// out stores the list with the records the editor opens.
	return {
		status: [ 'private', 'draft', 'publish' ],
		per_page: -1,
		orderby: 'menu_order',
		order: 'asc',
		_fields: LIST_FIELDS,
		...( kind ? { cortext_kind: kind } : {} ),
		...( collectionId ? { cortext_collection: collectionId } : {} ),
	};
}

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

// The order of a New menu, every template's place at once. Moving a template
// keeps its edit date. The menu's list reloads in the background, so it keeps
// showing until the new order arrives.
export async function reorderTemplates( templates ) {
	await apiFetch( {
		path: '/cortext/v1/templates/order',
		method: 'POST',
		data: { ids: templates.map( ( template ) => template.id ) },
	} );
	const [ first ] = templates;
	if ( first ) {
		dispatch( coreStore ).invalidateResolution( 'getEntityRecords', [
			'postType',
			TEMPLATE_POST_TYPE,
			templatesQuery( first.kind, first.collection_id ),
		] );
	}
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
	return {
		values: saved?.meta?.[ TEMPLATE_META_FIELD_VALUES ] ?? fieldValues,
		hydrated: saved?.cortext_hydrated_meta ?? {},
	};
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
	return response?.document ?? null;
}
