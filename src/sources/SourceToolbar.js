import { Button } from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { caution, update } from '@wordpress/icons';

import Infotip from '../components/Infotip';
import { getSyncedSource } from './syncedSource';
import { useSourceSync } from './sourceSync';
import { disconnectedHint, syncStatus } from './syncStatus';

import './sources.scss';

const MINUTE_MS = 60 * 1000;

// Re-renders every minute, so "Synced 3 minutes ago" keeps counting.
export function useMinuteClock() {
	const [ now, setNow ] = useState( () => new Date() );
	useEffect( () => {
		const timer = setInterval( () => setNow( new Date() ), MINUTE_MS );
		return () => clearInterval( timer );
	}, [] );
	return now;
}

// Where a source's rows come from, linking to them when the source has a
// page for them.
export function SourceChip( { source } ) {
	const text = source.label
		? sprintf(
				/* translators: 1: source name, like "GitHub issues". 2: what it syncs, like "Automattic/cortext". */
				__( '%1$s: %2$s', 'cortext' ),
				source.name,
				source.label
		  )
		: source.name;
	if ( ! source.url ) {
		return <span className="cortext-source-chip">{ text }</span>;
	}
	return (
		<a
			className="cortext-source-chip"
			href={ source.url }
			target="_blank"
			rel="noopener noreferrer"
		>
			{ text }
			<span className="screen-reader-text">
				{
					/* translators: accessibility text */
					__( '(opens in a new tab)', 'cortext' )
				}
			</span>
		</a>
	);
}

// A synced collection's toolbar: when it last synced, and a button to sync
// now. Its Source panel says where its documents come from.
export default function SourceToolbar( { collection } ) {
	const source = getSyncedSource( collection );
	const { isSyncing, isWaiting, error, syncedAt, refresh } =
		useSourceSync( collection );
	const now = useMinuteClock();
	if ( ! source ) {
		return null;
	}
	const canSync = source.can_sync !== false;
	const status = syncStatus(
		{ isSyncing, isWaiting, syncedAt, canSync },
		now
	);
	const warning = canSync ? error : disconnectedHint( source );

	return (
		<div className="cortext-source-toolbar">
			<span
				className="cortext-source-toolbar__status"
				title={ status.full || undefined }
				aria-live="polite"
			>
				{ status.label }
			</span>
			{ warning ? (
				<Infotip
					className="cortext-source-toolbar__warning"
					icon={ caution }
					label={
						canSync
							? __( 'Why the last sync failed', 'cortext' )
							: __( 'Why it doesn’t sync', 'cortext' )
					}
					description={ warning }
					placement="bottom"
				/>
			) : null }
			{ canSync ? (
				<Button
					className="cortext-source-toolbar__refresh"
					icon={ update }
					label={ __( 'Sync now', 'cortext' ) }
					size="compact"
					showTooltip
					isBusy={ isSyncing }
					accessibleWhenDisabled
					disabled={ isSyncing }
					onClick={ () => refresh() }
				/>
			) : null }
		</div>
	);
}
