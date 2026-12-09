import { useCallback, useMemo } from '@wordpress/element';
import { useEntityRecords } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';

import {
	instantiateTemplate,
	TEMPLATE_META_COLLECTION_ID,
	TEMPLATE_META_FIELD_VALUES,
	TEMPLATE_META_KIND,
	TEMPLATE_POST_TYPE,
} from './actions';
import {
	afterDocumentTrash,
	applyInvalidationPack,
} from '../documents/invalidation';

const EMPTY = [];

// What menus, lists and counts read. The body stays out: opening a template
// loads it in full.
const LIST_FIELDS = [
	'id',
	'title',
	'meta',
	'modified_gmt',
	'cortext_is_default',
];

function toTemplate( record ) {
	const meta = record.meta ?? {};
	return {
		id: record.id,
		title: record.title?.raw ?? '',
		kind: meta[ TEMPLATE_META_KIND ],
		collection_id: Number( meta[ TEMPLATE_META_COLLECTION_ID ] ) || null,
		field_values: meta[ TEMPLATE_META_FIELD_VALUES ] ?? {},
		is_default: Boolean( record.cortext_is_default ),
		modified: record.modified_gmt,
	};
}

/**
 * Templates of a kind and, for rows, of a collection, newest edit first.
 *
 * @param {Object}  options
 * @param {string}  options.kind         Template kind, page or row.
 * @param {?number} options.collectionId Collection, for row templates.
 * @param {boolean} options.enabled      False holds off loading, for screens
 *                                       kept mounted while hidden.
 * @return {{templates: Array, isResolving: boolean}} The templates.
 */
export function useTemplates( { kind, collectionId, enabled = true } = {} ) {
	const query = useMemo(
		// No `context` here: core-data already asks for `edit`, and leaving it
		// out stores the list with the records the editor opens.
		() => ( {
			status: [ 'private', 'draft', 'publish' ],
			per_page: -1,
			orderby: 'modified',
			order: 'desc',
			_fields: LIST_FIELDS,
			...( kind ? { cortext_kind: kind } : {} ),
			...( collectionId ? { cortext_collection: collectionId } : {} ),
		} ),
		[ kind, collectionId ]
	);
	const { records, hasResolved } = useEntityRecords(
		'postType',
		TEMPLATE_POST_TYPE,
		query,
		{ enabled }
	);
	const templates = useMemo(
		() => ( records ? records.map( toTemplate ) : EMPTY ),
		[ records ]
	);
	return useMemo(
		() => ( { templates, isResolving: ! hasResolved && ! records } ),
		[ templates, hasResolved, records ]
	);
}

export function useInstantiateTemplate() {
	const { invalidateResolution } = useDispatch( 'core' );
	return useCallback(
		async ( id, data = {} ) => {
			const created = await instantiateTemplate( id, data );
			if ( created?.id ) {
				applyInvalidationPack(
					invalidateResolution,
					afterDocumentTrash
				);
			}
			return created;
		},
		[ invalidateResolution ]
	);
}
