import { store as coreStore } from '@wordpress/core-data';
import { dispatch } from '@wordpress/data';
import { useCallback, useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { describeSyncOutcome, tallySyncResult } from './syncOutcome';

// Bridge exposed by the desktop preload script. Absent on the web, where the
// sync screens never render.
export function desktopBridge() {
	return typeof window !== 'undefined' ? window.cortextDesktop : undefined;
}

// Cached records predate what a sync just wrote, so they load again.
function refreshAfterSync( result ) {
	const { applied, deleted } = tallySyncResult( result );
	if ( applied + deleted > 0 ) {
		dispatch( coreStore ).invalidateResolutionForStore();
	}
}

/**
 * Describes the last sync for people: what happened, or what went wrong.
 *
 * @param {Object|null} lastSync `{ at, result, error }` from the desktop app.
 * @return {string} Summary, or an empty string before the first sync.
 */
export function describeLastSync( lastSync ) {
	if ( ! lastSync ) {
		return '';
	}
	return lastSync.error || describeSyncOutcome( lastSync.result ?? {} );
}

/**
 * Connection and sync state shared by the sync screen and the sidebar button.
 *
 * @return {Object} State and actions.
 */
export default function useDesktopSync() {
	const [ pairing, setPairing ] = useState( null );
	const [ autoSync, setAutoSyncState ] = useState( true );
	const [ lastSync, setLastSync ] = useState( null );
	const [ busy, setBusy ] = useState( '' );
	const [ error, setError ] = useState( '' );

	useEffect( () => {
		const bridge = desktopBridge();
		if ( ! bridge ) {
			return undefined;
		}
		bridge
			.getPairing()
			.then( setPairing )
			.catch( () => setPairing( {} ) );
		bridge
			.getStatus()
			.then( ( status ) => {
				setAutoSyncState( status.autoSync );
				setLastSync( status.lastSync );
			} )
			.catch( () => {} );
		return bridge.onSyncOutcome( ( outcome ) => {
			if ( outcome.result ) {
				refreshAfterSync( outcome.result );
			}
			setLastSync( outcome );
		} );
	}, [] );

	const run = useCallback( async ( name, action ) => {
		setBusy( name );
		setError( '' );
		try {
			return await action();
		} catch ( caught ) {
			setError(
				caught?.message ||
					__( 'Something went wrong. Try again.', 'cortext' )
			);
			return null;
		} finally {
			setBusy( '' );
		}
	}, [] );

	const connected = Boolean(
		pairing?.remoteUrl && pairing?.username && pairing?.hasPassword
	);

	return {
		pairing,
		connected,
		autoSync,
		lastSync,
		busy,
		error,
		connect: ( remoteUrl ) =>
			run( 'connect', async () =>
				setPairing( await desktopBridge().connect( remoteUrl ) )
			),
		saveManualPairing: ( manual ) =>
			run( 'connect', async () =>
				setPairing( await desktopBridge().saveManualPairing( manual ) )
			),
		disconnect: () =>
			run( 'disconnect', async () =>
				setPairing( await desktopBridge().clearPairing() )
			),
		syncNow: () =>
			run( 'sync', async () => {
				// Sync serializes merged blocks in this window, so every block
				// type has to be registered first, even if no document was
				// opened yet.
				await import( /* webpackChunkName: "editor" */ './initEditor' );
				await desktopBridge().runSync();
			} ),
		setAutoSync: ( enabled ) =>
			run( 'auto', async () =>
				setAutoSyncState( await desktopBridge().setAutoSync( enabled ) )
			),
	};
}
