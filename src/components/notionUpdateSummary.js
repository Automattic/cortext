import { __, _n, sprintf } from '@wordpress/i18n';

/**
 * The line an import of a collection imported before ends with: what it
 * added, updated, moved to Trash, and took out of a collection while it
 * lives on in another.
 *
 * @param {Object} counts         Counts from the finished job.
 * @param {number} counts.created Documents added.
 * @param {number} counts.updated Documents whose title or properties changed.
 * @param {number} counts.trashed Documents moved to Trash.
 * @param {number} counts.left    Documents that left a collection and live
 *                                on in another.
 * @param {string} counts.source  Where the import came from, `scf` for
 *                                Secure Custom Fields and Notion otherwise.
 * @return {string} The summary line.
 */
export function updateSummary( {
	created = 0,
	updated = 0,
	trashed = 0,
	left = 0,
	source,
} ) {
	const fromSCF = source === 'scf';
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
	if ( left ) {
		parts.push(
			sprintf(
				/* translators: %d: number of documents that left a collection and are still in another */
				_n(
					'%d left its collection',
					'%d left their collection',
					left,
					'cortext'
				),
				left
			)
		);
	}

	if ( ! parts.length ) {
		return fromSCF
			? __( 'Already up to date with Secure Custom Fields.', 'cortext' )
			: __( 'Already up to date with Notion.', 'cortext' );
	}

	const list = parts.join( ', ' );
	if ( fromSCF ) {
		return sprintf(
			/* translators: %s: comma-separated list such as "2 new documents, 3 updated" */
			__( 'Updated from Secure Custom Fields: %s.', 'cortext' ),
			list
		);
	}
	return sprintf(
		/* translators: %s: comma-separated list such as "2 new documents, 3 updated" */
		__( 'Updated from Notion: %s.', 'cortext' ),
		list
	);
}
