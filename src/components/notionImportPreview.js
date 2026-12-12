// What importing some Notion collections would leave out of their
// properties, asked for before importing, and its wording. The losses come
// in the shape of an import's report (see `importReport.js`), with each
// collection listed by its data source id.

import { __, _n, sprintf } from '@wordpress/i18n';

import { quote, reasonLabel, rollupValuesWhy } from './importReport';
import { fetchRetrying } from './notionImport';

/**
 * POST /cortext/v1/notion/import/preview. It writes nothing, so a rate
 * limit or a server error is tried again the way an import's tick is.
 *
 * @param {Object}   pick               What to preview.
 * @param {string[]} pick.dataSourceIds Collections to import together.
 * @param {string[]} [pick.arrivingIds] Collections an import that runs
 *                                      first brings in, which their
 *                                      relations can count on.
 * @param {string}   [pick.exportId]    Export they come from, if any.
 * @param {Object}   [retry]            `fetchRetrying()`'s `signal` and
 *                                      `onWait`.
 * @return {Promise<Object>} `{ collections, skipped }`.
 */
export function previewImport(
	{ dataSourceIds, arrivingIds = [], exportId },
	retry
) {
	return fetchRetrying(
		{
			path: '/cortext/v1/notion/import/preview',
			method: 'POST',
			data: {
				data_source_ids: dataSourceIds,
				...( arrivingIds.length ? { arriving_ids: arrivingIds } : {} ),
				...( exportId ? { export_id: exportId } : {} ),
			},
		},
		retry
	);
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
				/* translators: %d: number of Notion relations an import would leave out */
				_n(
					'%d property that won’t be imported',
					'%d properties that won’t be imported',
					count,
					'cortext'
				),
				count
			);
		case 'values_only':
			return sprintf(
				/* translators: %d: number of Notion formulas and rollups an import would bring as the values Notion calculated */
				_n(
					'%d property that will be imported as plain values',
					'%d properties that will be imported as plain values',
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
 * Why each property of a collection won't be imported as it is in Notion,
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
 * Why a property won't be imported, or will be imported as plain values.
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
								'%1$s won’t be imported: it links to %2$s, which isn’t picked.',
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
								'%s won’t be imported: it links to a collection that isn’t picked.',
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
						'%1$s won’t be imported: it links to %2$s, which can’t take new links right now.',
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
		case 'rollup_target_not_imported':
		case 'rollup_reads_title':
		case 'rollup_target_type':
		case 'rollup_unsupported':
			return {
				text: sprintf(
					/* translators: 1: rollup property name, 2: why, as a sentence */
					__(
						'%1$s will be imported as the values Notion calculated: %2$s',
						'cortext'
					),
					name,
					rollupValuesWhy( cause, detail )
				),
			};
		case 'formula_static':
			return {
				text: sprintf(
					/* translators: 1: formula property name, 2: why, as a sentence */
					__(
						'%1$s will be imported as the values Notion calculated. Cortext can’t run its formula: %2$s',
						'cortext'
					),
					name,
					detail
				),
			};
		case 'values_only':
			return {
				text: sprintf(
					/* translators: %s: formula or rollup property name */
					__(
						'%s will be imported as the values Notion calculated: the export doesn’t say how to work them out.',
						'cortext'
					),
					name
				),
			};
		default:
			return {
				text: sprintf(
					/* translators: %s: property name */
					__( '%s won’t be imported.', 'cortext' ),
					name
				),
			};
	}
}
