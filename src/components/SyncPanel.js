import { useNavigate } from '@tanstack/react-router';
import { Button, Dropdown } from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import { cloud } from '@wordpress/icons';

import { SETTINGS_SYNC_URI } from '../router/useResolveEntity';
import { desktopBridge } from '../desktopBridge';
import useDesktopSync, { describeLastSync } from './useDesktopSync';

import './SyncPanel.scss';

// Quick sync from the sidebar. Connecting and the rest of the settings live
// on the Sync screen. Only the desktop app has a bridge to sync with.
export default function SyncPanel() {
	if ( ! desktopBridge() ) {
		return null;
	}

	return (
		<Dropdown
			popoverProps={ { placement: 'top-end' } }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					className="cortext-sidebar__footer-button"
					icon={ cloud }
					label={ __( 'Sync', 'cortext' ) }
					onClick={ onToggle }
					isPressed={ isOpen }
					aria-expanded={ isOpen }
				/>
			) }
			renderContent={ ( { onClose } ) => (
				<SyncPanelContent onClose={ onClose } />
			) }
		/>
	);
}

function SyncPanelContent( { onClose } ) {
	const navigate = useNavigate();
	const sync = useDesktopSync();
	const openSettings = () => {
		onClose();
		navigate( { to: '/$', params: { _splat: SETTINGS_SYNC_URI } } );
	};

	if ( sync.pairing === null ) {
		return null;
	}

	if ( ! sync.connected ) {
		return (
			<div className="cortext-sync-panel">
				<p className="cortext-sync-panel__message">
					{ __(
						'Connect a Cortext site on the web to keep it in step with this app.',
						'cortext'
					) }
				</p>
				<Button variant="primary" onClick={ openSettings }>
					{ __( 'Connect a site', 'cortext' ) }
				</Button>
			</div>
		);
	}

	const message =
		sync.error ||
		describeLastSync( sync.lastSync ) ||
		__( 'Not synced yet.', 'cortext' );
	return (
		<div className="cortext-sync-panel">
			<p className="cortext-sync-panel__site">
				{ sprintf(
					/* translators: %s: remote site address, like example.com. */
					__( 'Connected to %s', 'cortext' ),
					new URL( sync.pairing.remoteUrl ).host
				) }
			</p>
			<p className="cortext-sync-panel__message" aria-live="polite">
				{ message }
			</p>
			<div className="cortext-sync-panel__actions">
				<Button variant="tertiary" onClick={ openSettings }>
					{ __( 'Sync settings', 'cortext' ) }
				</Button>
				<Button
					variant="primary"
					onClick={ sync.syncNow }
					isBusy={ sync.busy === 'sync' }
					disabled={ Boolean( sync.busy ) }
				>
					{ sync.busy === 'sync'
						? __( 'Syncing…', 'cortext' )
						: __( 'Sync now', 'cortext' ) }
				</Button>
			</div>
		</div>
	);
}
