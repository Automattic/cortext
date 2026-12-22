import { __, _n, sprintf } from '@wordpress/i18n';

// Pure helpers for the desktop SyncPanel so its logic is testable without the
// Electron bridge or the WordPress components.

/**
 * Builds a pairing update without treating a blank password field as a request
 * to erase the secret already held by the main process.
 *
 * @param {Object}  pairing       Editable public pairing fields.
 * @param {string}  password      Optional replacement password.
 * @param {boolean} clearPassword Whether to explicitly clear the saved password.
 * @return {Object} Safe update for the desktop bridge.
 */
export function buildPairingUpdate(
	pairing = {},
	password = '',
	clearPassword = false
) {
	const update = {
		remoteUrl: pairing.remoteUrl || '',
		username: pairing.username || '',
	};
	if ( clearPassword ) {
		update.clearApplicationPassword = true;
	} else if ( password ) {
		update.applicationPassword = password;
	}
	return update;
}

/**
 * Checks whether the form differs from the pairing the main process last
 * returned. A typed password is always pending because secrets are never read
 * back into the renderer.
 *
 * @param {Object} pairing      Current form fields.
 * @param {string} password     Pending password replacement.
 * @param {Object} savedPairing Last persisted public pairing view.
 * @return {boolean} True when saving is required before sync.
 */
export function hasUnsavedPairingChanges(
	pairing = {},
	password = '',
	savedPairing = {}
) {
	return (
		Boolean( password ) ||
		String( pairing.remoteUrl || '' ) !==
			String( savedPairing.remoteUrl || '' ) ||
		String( pairing.username || '' ) !==
			String( savedPairing.username || '' )
	);
}

/**
 * Whether a stored pairing has everything needed to sync. `hasPassword` comes
 * from the main process (which never sends the secret back); a freshly typed
 * `applicationPassword` also counts.
 *
 * @param {Object} pairing Pairing view: { remoteUrl, username, hasPassword, applicationPassword }.
 * @return {boolean} True when a sync can run.
 */
export function isPairingComplete( pairing = {} ) {
	const hasUrl = Boolean( String( pairing.remoteUrl || '' ).trim() );
	const hasUsername = Boolean( String( pairing.username || '' ).trim() );
	const hasPassword =
		Boolean( pairing.hasPassword ) ||
		Boolean( String( pairing.applicationPassword || '' ).trim() );
	return hasUrl && hasUsername && hasPassword;
}

/**
 * Sums the import summaries from both directions of a manual sync into one
 * tally. Each `*_apply` response carries `{ result: { applied, skipped,
 * deleted, conflicts } }`.
 *
 * @param {Object} syncResult The runManualSync return value.
 * @return {{applied:number, skipped:number, deleted:number, conflicts:number}} Totals.
 */
export function tallySyncResult( syncResult = {} ) {
	const totals = { applied: 0, skipped: 0, deleted: 0, conflicts: 0 };
	const resolvedCrdtUuids = new Set(
		Array.isArray( syncResult.crdt_merged_uuids )
			? syncResult.crdt_merged_uuids
			: []
	);
	const unresolvedConflicts = new Set();

	for ( const key of [ 'local_apply', 'remote_apply' ] ) {
		const summary = syncResult?.[ key ]?.result;
		if ( ! summary || typeof summary !== 'object' ) {
			continue;
		}
		totals.applied +=
			Number( summary.applied || 0 ) + Number( summary.restored || 0 );
		totals.skipped += Number( summary.skipped || 0 );
		totals.deleted += Number( summary.deleted || 0 );
		if ( Array.isArray( summary.conflicts ) ) {
			summary.conflicts.forEach( ( conflict, index ) => {
				if (
					conflict?.action === 'merge_pending' &&
					conflict.uuid &&
					resolvedCrdtUuids.has( conflict.uuid )
				) {
					return;
				}
				unresolvedConflicts.add(
					conflict?.uuid
						? `uuid:${ conflict.uuid }`
						: `${ key }:${ index }`
				);
			} );
		}
	}
	totals.applied += Number( syncResult.crdt_merges || 0 );
	totals.conflicts = unresolvedConflicts.size;

	return totals;
}

function describeCompletedChanges( applied, deleted ) {
	if ( applied > 0 && deleted > 0 ) {
		return sprintf(
			/* translators: 1: number of changes, 2: number of deletions. */
			__( 'Synced %1$s and %2$s.', 'cortext' ),
			sprintf(
				/* translators: %d: number of changes. */
				_n( '%d change', '%d changes', applied, 'cortext' ),
				applied
			),
			sprintf(
				/* translators: %d: number of deletions. */
				_n( '%d deletion', '%d deletions', deleted, 'cortext' ),
				deleted
			)
		);
	}

	if ( applied > 0 ) {
		return sprintf(
			/* translators: %d: number of changes. */
			_n( 'Synced %d change.', 'Synced %d changes.', applied, 'cortext' ),
			applied
		);
	}

	if ( deleted > 0 ) {
		return sprintf(
			/* translators: %d: number of deletions. */
			_n(
				'Synced %d deletion.',
				'Synced %d deletions.',
				deleted,
				'cortext'
			),
			deleted
		);
	}

	return '';
}

/**
 * Builds a short human summary of a completed sync.
 *
 * @param {Object} syncResult The runManualSync return value.
 * @return {string} A translatable status line.
 */
export function describeSyncOutcome( syncResult = {} ) {
	const { applied, deleted, conflicts } = tallySyncResult( syncResult );
	const completed = describeCompletedChanges( applied, deleted );

	if ( conflicts > 0 ) {
		const conflictMessage = sprintf(
			/* translators: %d: number of conflicts. */
			_n(
				'%d conflict needs review.',
				'%d conflicts need review.',
				conflicts,
				'cortext'
			),
			conflicts
		);
		return completed
			? `${ completed } ${ conflictMessage }`
			: conflictMessage;
	}

	if ( ! completed ) {
		return __( 'Already up to date.', 'cortext' );
	}

	return completed;
}
