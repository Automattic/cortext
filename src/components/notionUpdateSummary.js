import { __, _n, sprintf } from '@wordpress/i18n';

/**
 * The line an import of a collection imported before ends with: what it
 * added, updated and moved to Trash.
 *
 * @param {Object} counts         Counts from the finished job.
 * @param {number} counts.created Documents added.
 * @param {number} counts.updated Documents whose title or properties changed.
 * @param {number} counts.trashed Documents moved to Trash.
 * @return {string} The summary line.
 */
export function updateSummary( { created = 0, updated = 0, trashed = 0 } ) {
	const parts = [];
	if ( created ) {
		parts.push(
			sprintf(
				/* translators: %d: number of documents added */
				_n( '%d new document', '%d new documents', created, 'cortext' ),
				created
			)
		);
	}
	if ( updated ) {
		parts.push(
			sprintf(
				/* translators: %d: number of documents updated */
				_n( '%d updated', '%d updated', updated, 'cortext' ),
				updated
			)
		);
	}
	if ( trashed ) {
		parts.push(
			sprintf(
				/* translators: %d: number of documents moved to Trash */
				_n(
					'%d moved to Trash',
					'%d moved to Trash',
					trashed,
					'cortext'
				),
				trashed
			)
		);
	}

	if ( ! parts.length ) {
		return __( 'Already up to date with Notion.', 'cortext' );
	}

	return sprintf(
		/* translators: %s: comma-separated list such as "2 new documents, 3 updated" */
		__( 'Updated from Notion: %s.', 'cortext' ),
		parts.join( ', ' )
	);
}
