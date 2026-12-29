import { store as coreStore } from '@wordpress/core-data';

import { unlock } from '../lock-unlock';

export const BASE_REVISION_FIELDS = [
	'id',
	'date',
	'modified',
	'author',
	'meta',
	'featured_media',
	'cortext_carries_meta',
	'cortext_restored_from',
	'cortext_before_restore',
	'title.raw',
	'excerpt.raw',
	'content.raw',
];

// One revision at a time also carries its relations and files formatted for
// display; the revisions list leaves them out so it stays cheap.
export function revisionRecordQuery( revisionKey = 'id' ) {
	return {
		context: 'edit',
		_fields: [
			...new Set( [
				...BASE_REVISION_FIELDS,
				'cortext_hydrated_meta',
				revisionKey,
			] ),
		].join(),
	};
}

export function revisionIdentifier( revision, revisionKey = 'id' ) {
	return revision?.[ revisionKey ] ?? revision?.id;
}

function propertyMeta( meta ) {
	return Object.fromEntries(
		Object.entries( meta ?? {} ).filter(
			( [ key ] ) =>
				key.startsWith( 'field-' ) ||
				key.startsWith( 'place-coords-' ) ||
				key.startsWith( 'place-address-' ) ||
				key.startsWith( 'person-guests-' )
		)
	);
}

/**
 * Whether a revision was saved while Cortext kept its metadata: property
 * values, the icon and the cover. Older revisions hold none of them, and REST
 * reports what's missing as empty values.
 *
 * @param {?Object} revision Revision record.
 * @return {boolean} False for a revision saved before metadata was kept.
 */
export function carriesRevisionMeta( revision ) {
	return revision?.cortext_carries_meta !== false;
}

/**
 * The property values a revision stored: its fields, place coordinates and
 * addresses, guests, plus its relations, files and people formatted for display. Null for revisions
 * saved before properties were kept, which hold no values to show (a restore
 * leaves properties alone for them too).
 *
 * @param {?Object} revision Revision record.
 * @return {?Object} `{ meta, hydratedMeta }`, or null.
 */
export function revisionPropertyValues( revision ) {
	if ( ! revision || ! carriesRevisionMeta( revision ) ) {
		return null;
	}
	return {
		meta: propertyMeta( revision.meta ),
		hydratedMeta: revision.cortext_hydrated_meta ?? {},
	};
}

/**
 * Selector form for code outside React, like block bindings: the property
 * values of the revision being previewed, or null outside a preview and for
 * any document other than the one open in the editor.
 *
 * @param {Function} select   Registry select function.
 * @param {string}   postType Document post type.
 * @param {number}   postId   Document ID.
 * @return {?Object} `{ meta, hydratedMeta }`, or null.
 */
export function selectRevisionPropertyValues( select, postType, postId ) {
	// By name: the bindings source also loads in WordPress editors that
	// don't load the editor package, such as the widgets editor.
	const editorSelectors = select( 'core/editor' );
	if ( ! editorSelectors ) {
		return null;
	}
	const editor = unlock( editorSelectors );
	if (
		! editor.isRevisionsMode?.() ||
		String( editor.getCurrentPostId?.() ) !== String( postId )
	) {
		return null;
	}
	const core = select( coreStore );
	const revisionKey =
		core.getEntityConfig?.( 'postType', postType )?.revisionKey || 'id';
	const current = editor.getCurrentRevision?.();
	const revisionId =
		revisionIdentifier( current, revisionKey ) ??
		editor.getCurrentRevisionId?.();
	const record = revisionId
		? core.getRevision?.(
				'postType',
				postType,
				postId,
				revisionId,
				revisionRecordQuery( revisionKey )
		  )
		: null;
	return revisionPropertyValues( record ?? current );
}

/**
 * A row record with a previewed revision's property values in place of its
 * own.
 *
 * @param {?Object} record Row record.
 * @param {?Object} values Output of `revisionPropertyValues()`.
 * @return {?Object} The record, unchanged when `values` is null.
 */
export function withRevisionPropertyValues( record, values ) {
	if ( ! values ) {
		return record;
	}
	return {
		...record,
		meta: { ...record?.meta, ...values.meta },
		cortext_hydrated_meta: {
			...record?.cortext_hydrated_meta,
			...values.hydratedMeta,
		},
	};
}
