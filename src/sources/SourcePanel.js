import { Button, Notice, PanelBody } from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import './configs';
import { getSyncedSource } from './syncedSource';
import { getSourceConfig } from './registry';
import { useSourceSync } from './sourceSync';
import { SourceChip, useMinuteClock } from './SourceToolbar';
import { disconnectedHint, syncStatus } from './syncStatus';

// Inspector panel for a synced collection: where its rows come from, when it
// last synced and why that failed, and a sync that goes through everything.
export default function SourcePanel( { collection } ) {
	const source = getSyncedSource( collection );
	const { isSyncing, error, syncedAt, refresh } = useSourceSync( collection );
	const now = useMinuteClock();
	if ( ! source ) {
		return null;
	}
	const canSync = source.can_sync !== false;
	const Reconnect = getSourceConfig( source.type )?.Reconnect;
	const status = syncStatus( { isSyncing, syncedAt, canSync: true }, now );

	return (
		<PanelBody title={ __( 'Source', 'cortext' ) }>
			<div className="cortext-document-inspector__tools">
				<div className="cortext-source-panel__row">
					<span className="cortext-source-panel__label">
						{ __( 'Documents come from', 'cortext' ) }
					</span>
					<span>
						<SourceChip source={ source } />
					</span>
				</div>
				<div className="cortext-source-panel__row">
					<span className="cortext-source-panel__label">
						{ __( 'Last sync', 'cortext' ) }
					</span>
					<span title={ status.full || undefined }>
						{ status.label }
					</span>
				</div>
				{ ! canSync || error ? (
					<Notice status="warning" isDismissible={ false }>
						{ canSync ? error : disconnectedHint( source ) }
					</Notice>
				) : null }
				{ ! canSync && source.is_owner && Reconnect ? (
					<Reconnect
						source={ source }
						onConnected={ () => refresh() }
					/>
				) : null }
				<div>
					<Button
						variant="secondary"
						onClick={ () => refresh( { full: true } ) }
						isBusy={ isSyncing }
						disabled={ ! canSync || isSyncing }
						accessibleWhenDisabled
						__next40pxDefaultSize
					>
						{ __( 'Sync everything', 'cortext' ) }
					</Button>
				</div>
				<p className="cortext-document-inspector__help">
					{ __(
						'Goes through everything the source has again, not only what changed since the last sync.',
						'cortext'
					) }
				</p>
			</div>
		</PanelBody>
	);
}
