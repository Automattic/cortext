import { __, sprintf } from '@wordpress/i18n';

import { fullDate, shortDate } from '../components/DocumentEditedInfo';

/**
 * What a synced collection says about its sync: "Syncing…", "Synced 3
 * minutes ago", "Not synced yet" or "Disconnected", with the full date
 * of the last sync when there is one.
 *
 * @param {Object}  sync           From `useSourceSync`, with `canSync`.
 * @param {boolean} sync.isSyncing Whether a sync is running.
 * @param {boolean} sync.isWaiting Whether the source asked it to wait.
 * @param {string}  sync.syncedAt  When the last sync started (ISO 8601).
 * @param {boolean} sync.canSync   Whether the connection is still there.
 * @param {Date}    now            Moment relative dates count from.
 * @return {{label: string, full: string}} The status, and the full date.
 */
export function syncStatus(
	{ isSyncing, isWaiting = false, syncedAt, canSync },
	now = new Date()
) {
	const moment = new Date( syncedAt || '' );
	const hasDate = ! Number.isNaN( moment.getTime() );
	const full = hasDate ? fullDate( moment ) : '';
	if ( ! canSync ) {
		return { label: __( 'Disconnected', 'cortext' ), full };
	}
	if ( isSyncing && isWaiting ) {
		return {
			label: __( 'Waiting for the source, then going on…', 'cortext' ),
			full,
		};
	}
	if ( isSyncing ) {
		return { label: __( 'Syncing…', 'cortext' ), full };
	}
	if ( ! hasDate ) {
		return { label: __( 'Not synced yet', 'cortext' ), full };
	}
	return {
		label: sprintf(
			/* translators: %s: when the collection last synced, like "3 minutes ago". */
			__( 'Synced %s', 'cortext' ),
			// The server's clock can run a little ahead of this one.
			shortDate( moment, moment > now ? moment : now )
		),
		full,
	};
}

/**
 * What to do about a collection whose connection is gone, for the person
 * looking at it.
 *
 * @param {Object} source `cortext_source` of the collection.
 * @return {string} The hint.
 */
export function disconnectedHint( source ) {
	return source?.is_owner
		? __(
				'The connection this collection syncs with is gone. Connect again in its Source panel to keep it up to date.',
				'cortext'
		  )
		: __(
				'The connection this collection syncs with is gone. Whoever created it can connect again.',
				'cortext'
		  );
}
