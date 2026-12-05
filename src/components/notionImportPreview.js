// What importing some Notion collections would leave out of their
// properties, asked for before importing, and its wording. The losses come
// in the shape of an import's report (see `importReport.js`), with each
// collection listed by its data source id.

import apiFetch from '@wordpress/api-fetch';
import { __, _n, sprintf } from '@wordpress/i18n';

import { quote, reasonLabel, rollupLabel } from './importReport';

/**
 * POST /cortext/v1/notion/import/preview — writes nothing.
 *
 * @param {string[]} dataSourceIds Collections to import together.
 * @param {string}   [exportId]    Export they come from, if any.
 * @return {Promise<Object>} `{ collections, skipped }`.
 */
export function previewImport( dataSourceIds, exportId ) {
	return apiFetch( {
		path: '/cortext/v1/notion/import/preview',
		method: 'POST',
		data: {
			data_source_ids: dataSourceIds,
			...( exportId ? { export_id: exportId } : {} ),
		},
	} );
}

/**
 * Heading for one reason, with its count.
 *
 * @param {string} reason Reason key from the preview.
 * @param {number} count  How many properties it covers.
 * @return {string} Heading.
 */
export function previewReasonLabel( reason, count ) {
	switch ( reason ) {
		case 'property_not_imported':
			return sprintf(
				/* translators: %d: number of Notion relations and rollups an import would leave out */
				_n(
					'%d property that won’t come in',
					'%d properties that won’t come in',
					count,
					'cortext'
				),
				count
			);
		case 'values_only':
			return sprintf(
				/* translators: %d: number of Notion formulas an import would bring as the values Notion calculated */
				_n(
					'%d property that will come in as plain values',
					'%d properties that will come in as plain values',
					count,
					'cortext'
				),
				count
			);
		default:
			return reasonLabel( reason, count );
	}
}

/**
 * Why each property of a collection won't come in as it is in Notion,
 * and what to do about it.
 *
 * @param {string} reason   Reason key from the preview.
 * @param {Object} document Collection entry with `causes`.
 * @return {Array<Object>} Lines, each `{ text, action? }`.
 */
export function previewCauseLines( reason, document ) {
	return ( document.causes ?? [] ).map( ( { cause, label, detail } ) =>
		propertyCause( cause, quote( label ?? '' ), detail ?? '' )
	);
}

/**
 * Why a property won't come in, or will come in as plain values.
 *
 * @param {string} cause  Cause from the preview.
 * @param {string} name   The property, quoted.
 * @param {string} detail What the cause refers to.
 * @return {Object} `{ text, action? }`.
 */
function propertyCause( cause, name, detail ) {
	switch ( cause ) {
		case 'relation_target_not_imported':
			return detail
				? {
						text: sprintf(
							/* translators: 1: property name, 2: collection name */
							__(
								'%1$s won’t come in: it links to %2$s, which isn’t picked.',
								'cortext'
							),
							name,
							detail
						),
						action: sprintf(
							/* translators: %s: collection name */
							__( 'Pick %s too.', 'cortext' ),
							detail
						),
				  }
				: {
						text: sprintf(
							/* translators: %s: property name */
							__(
								'%s won’t come in: it links to a collection that isn’t picked.',
								'cortext'
							),
							name
						),
						action: __( 'Pick that collection too.', 'cortext' ),
				  };
		case 'relation_target_unavailable':
			return {
				text: sprintf(
					/* translators: 1: property name, 2: collection name */
					__(
						'%1$s won’t come in: it links to %2$s, which can’t take new links right now.',
						'cortext'
					),
					name,
					detail
				),
				action: sprintf(
					/* translators: %s: collection name */
					__(
						'Check that %s isn’t archived, locked or still importing.',
						'cortext'
					),
					detail
				),
			};
		case 'rollup_relation_skipped':
			return {
				text: sprintf(
					/* translators: 1: rollup property name, 2: relation property name */
					__(
						'%1$s won’t come in: it rolls up %2$s, which won’t come in either.',
						'cortext'
					),
					name,
					quote( detail )
				),
			};
		case 'rollup_target_not_imported':
			return {
				text: sprintf(
					/* translators: 1: rollup property name, 2: name of the property it reads */
					__(
						'%1$s won’t come in: it reads %2$s, which won’t come in either.',
						'cortext'
					),
					name,
					quote( detail )
				),
			};
		case 'rollup_reads_title':
			return {
				text: sprintf(
					/* translators: %s: rollup property name */
					__(
						'%s won’t come in: Cortext can only count titles in a rollup for now.',
						'cortext'
					),
					name
				),
			};
		case 'rollup_target_type':
			return {
				text: sprintf(
					/* translators: 1: rollup property name, 2: name of the property it reads */
					__(
						'%1$s won’t come in: Cortext can’t calculate it on %2$s.',
						'cortext'
					),
					name,
					quote( detail )
				),
			};
		case 'rollup_unsupported':
			return {
				text: sprintf(
					/* translators: 1: rollup property name, 2: calculation name, like "Percent checked" */
					__(
						'%1$s won’t come in: Cortext can’t calculate “%2$s” yet.',
						'cortext'
					),
					name,
					rollupLabel( detail )
				),
			};
		case 'formula_static':
			return {
				text: sprintf(
					/* translators: %s: formula property name */
					__(
						'%s will come in as the values Notion calculated: Cortext can’t run its formula yet.',
						'cortext'
					),
					name
				),
			};
		case 'values_only':
			return {
				text: sprintf(
					/* translators: %s: formula or rollup property name */
					__(
						'%s will come in as the values Notion calculated: the export doesn’t say how to work them out.',
						'cortext'
					),
					name
				),
			};
		default:
			return {
				text: sprintf(
					/* translators: %s: property name */
					__( '%s won’t come in.', 'cortext' ),
					name
				),
			};
	}
}
