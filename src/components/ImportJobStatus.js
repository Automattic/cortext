import { __, _n, sprintf } from '@wordpress/i18n';
import { useEffect, useState } from '@wordpress/element';
import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
} from '@wordpress/components';

import { updateSummary } from './notionUpdateSummary';

/**
 * Seconds left before Notion takes requests again, counting down from the
 * wait the last tick reported, or null when there's no wait.
 *
 * @param {number} retryAfter Seconds Notion asked to wait.
 * @return {number|null} Seconds left.
 */
function useCountdown( retryAfter ) {
	const [ left, setLeft ] = useState( null );

	useEffect( () => {
		if ( ! retryAfter ) {
			setLeft( null );
			return undefined;
		}

		setLeft( retryAfter );
		const intervalId = window.setInterval( () => {
			setLeft( ( t ) => {
				if ( t === null || t <= 1 ) {
					window.clearInterval( intervalId );
					return null;
				}
				return t - 1;
			} );
		}, 1000 );
		return () => window.clearInterval( intervalId );
	}, [ retryAfter ] );

	return left;
}

/**
 * One line saying where an import of an item is: waiting its turn, running,
 * done or failed.
 *
 * @param {Object} props
 * @param {Object} props.job Progress kept for the item.
 */
export function ImportJobLine( { job } ) {
	const timeUntilRetry = useCountdown( job.retryAfter ?? 0 );
	const processed = job.processed ?? 0;

	let line = null;
	switch ( job.status ) {
		case 'queued':
			line = __( 'Waiting for the imports before it…', 'cortext' );
			break;

		case 'error':
			line = __( 'Couldn’t finish the import.', 'cortext' );
			break;

		case 'running':
			if ( timeUntilRetry !== null && job.source === 'notion-export' ) {
				// An export waits on this site, never on Notion.
				line = sprintf(
					/* translators: %d: seconds remaining before retry */
					__( 'Trying again in %d s…', 'cortext' ),
					timeUntilRetry
				);
			} else if ( timeUntilRetry !== null ) {
				line = processed
					? sprintf(
							/* translators: 1: documents processed so far, 2: seconds remaining before retry */
							_n(
								'Imported %1$d document. Waiting for Notion: %2$d s…',
								'Imported %1$d documents. Waiting for Notion: %2$d s…',
								processed,
								'cortext'
							),
							processed,
							timeUntilRetry
					  )
					: sprintf(
							/* translators: %d: seconds remaining before retry */
							__( 'Waiting for Notion: %d s…', 'cortext' ),
							timeUntilRetry
					  );
			} else if ( job.phase === 'relations' ) {
				line = __( 'Linking documents…', 'cortext' );
			} else if ( job.phase === 'content' ) {
				line = sprintf(
					/* translators: 1: documents whose content is in, 2: documents whose content is being brought in */
					_n(
						'Bringing in content: %1$d of %2$d document…',
						'Bringing in content: %1$d of %2$d documents…',
						job.contentTotal ?? 0,
						'cortext'
					),
					job.contentDone ?? 0,
					job.contentTotal ?? 0
				);
			} else if ( job.total ) {
				line = sprintf(
					/* translators: 1: documents imported so far, 2: documents the import brings in */
					_n(
						'Importing %1$d of %2$d document…',
						'Importing %1$d of %2$d documents…',
						job.total,
						'cortext'
					),
					Math.min( processed, job.total ),
					job.total
				);
			} else if ( processed ) {
				line = sprintf(
					/* translators: %d: documents imported so far */
					_n(
						'Imported %d document so far…',
						'Imported %d documents so far…',
						processed,
						'cortext'
					),
					processed
				);
			} else {
				line = __( 'Importing…', 'cortext' );
			}
			break;

		case 'done':
			if ( job.updating ) {
				line = updateSummary( job );
			} else if ( processed ) {
				line = sprintf(
					/* translators: %d: documents processed */
					_n(
						'%d document imported.',
						'%d documents imported.',
						processed,
						'cortext'
					),
					processed
				);
			}
			break;
	}

	if ( ! line ) {
		return null;
	}
	return <Text variant="muted">{ line }</Text>;
}
