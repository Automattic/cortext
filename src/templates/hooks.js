import { useCallback, useMemo } from '@wordpress/element';
import { useEntityRecord, useEntityRecords } from '@wordpress/core-data';
import { useDispatch } from '@wordpress/data';
import { __, sprintf } from '@wordpress/i18n';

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
import { traitLabel } from '../documents/traits';

const EMPTY = [];

// What menus, lists and counts read. The body stays out: opening a template
// loads it in full.
const LIST_FIELDS = [
	'id',
	'title',
	'meta',
	'modified_gmt',
	'cortext_is_default',
	'menu_order',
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
		menu_order: record.menu_order ?? 0,
	};
}

/**
 * Templates of a kind and, for rows, of a collection. `menuTemplates` puts
 * them in menu order.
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
			orderby: 'menu_order',
			order: 'asc',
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

/**
 * Saves a new order for the New menus. Only templates whose place changed are
 * saved.
 *
 * @return {Function} Called with the templates in their new order, the
 *                    default left out.
 */
export function useReorderTemplates() {
	const { saveEntityRecord } = useDispatch( 'core' );
	return useCallback(
		( ordered ) =>
			Promise.all(
				ordered
					.map( ( template, index ) => ( { template, index } ) )
					.filter(
						( { template, index } ) =>
							( template.menu_order ?? 0 ) !== index
					)
					.map( ( { template, index } ) =>
						saveEntityRecord(
							'postType',
							TEMPLATE_POST_TYPE,
							{ id: template.id, menu_order: index },
							{ throwOnError: true }
						)
					)
			),
		[ saveEntityRecord ]
	);
}

/**
 * Titles for a templates list, naming what its templates create: pages from
 * the sidebar, or the documents of one collection ("Task templates").
 *
 * @param {?number} collectionId Collection, for row templates.
 * @return {{manage: string, pick: string}} The list's title, and the title
 *                                          when picking a template from it.
 */
export function useTemplatesTitles( collectionId = null ) {
	const { record: collection } = useEntityRecord(
		'postType',
		'crtxt_document',
		collectionId ?? 0,
		{ enabled: Boolean( collectionId ) }
	);
	if ( ! collectionId ) {
		return {
			manage: __( 'Page templates', 'cortext' ),
			pick: __( 'New page from a template', 'cortext' ),
		};
	}
	const name = collection
		? traitLabel(
				collection.meta?.cortext_singular_name,
				collection.title?.raw ?? ''
		  )
		: '';
	if ( ! name ) {
		return {
			manage: __( 'Templates', 'cortext' ),
			pick: __( 'New document from a template', 'cortext' ),
		};
	}
	return {
		manage: sprintf(
			/* translators: %s: what a collection's documents are called, like "Task". */
			__( '%s templates', 'cortext' ),
			name
		),
		pick: sprintf(
			/* translators: %s: what a collection's documents are called, like "Task". */
			__( 'New %s from a template', 'cortext' ),
			name
		),
	};
}
