import { __ } from '@wordpress/i18n';
import { Button, Dropdown, TextControl, Spinner } from '@wordpress/components';
import { useState, useEffect } from '@wordpress/element';
import { cloud } from '@wordpress/icons';

import {
	isPairingComplete,
	describeSyncOutcome,
	buildPairingUpdate,
	hasUnsavedPairingChanges,
} from './syncOutcome';

// Bridge exposed by the desktop preload script. Absent on the web, where this
// panel renders nothing.
function bridge() {
	return typeof window !== 'undefined' ? window.cortextDesktop : undefined;
}

export default function SyncPanel() {
	if ( ! bridge() ) {
		return null;
	}

	return (
		<Dropdown
			popoverProps={ { placement: 'top-end' } }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					className="cortext-sidebar__footer-button"
					icon={ cloud }
					label={ __( 'Sync with remote', 'cortext' ) }
					onClick={ onToggle }
					isPressed={ isOpen }
					aria-expanded={ isOpen }
				/>
			) }
			renderContent={ () => <SyncPanelContent /> }
		/>
	);
}

function SyncPanelContent() {
	const [ pairing, setPairing ] = useState( {
		remoteUrl: '',
		username: '',
		hasPassword: false,
	} );
	const [ password, setPassword ] = useState( '' );
	const [ savedPairing, setSavedPairing ] = useState( null );
	const [ busy, setBusy ] = useState( false );
	const [ message, setMessage ] = useState( '' );

	useEffect( () => {
		bridge()
			?.getPairing()
			.then( ( stored ) => {
				if ( stored ) {
					setPairing( stored );
					setSavedPairing( stored );
				}
			} )
			.catch( () => {} );
	}, [] );

	const hasUnsavedChanges = hasUnsavedPairingChanges(
		pairing,
		password,
		savedPairing || {}
	);
	const canSync =
		Boolean( savedPairing ) &&
		! hasUnsavedChanges &&
		isPairingComplete( pairing );

	async function save() {
		setBusy( true );
		setMessage( '' );
		try {
			const view = await bridge().savePairing(
				buildPairingUpdate( pairing, password )
			);
			setPairing( view );
			setSavedPairing( view );
			setPassword( '' );
			setMessage( __( 'Connection saved.', 'cortext' ) );
		} catch ( err ) {
			setMessage(
				err?.message ||
					__( 'Could not save the connection.', 'cortext' )
			);
		} finally {
			setBusy( false );
		}
	}

	async function clearPassword() {
		setBusy( true );
		setMessage( '' );
		try {
			const view = await bridge().savePairing(
				buildPairingUpdate( pairing, '', true )
			);
			setPairing( view );
			setSavedPairing( view );
			setPassword( '' );
			setMessage( __( 'Application Password cleared.', 'cortext' ) );
		} catch ( err ) {
			setMessage(
				err?.message || __( 'Could not clear the password.', 'cortext' )
			);
		} finally {
			setBusy( false );
		}
	}

	async function syncNow() {
		setBusy( true );
		setMessage( '' );
		try {
			// Sync serializes merged blocks in this window, so every block type
			// has to be registered first, even if no document was opened yet.
			await import( /* webpackChunkName: "editor" */ './initEditor' );
			const result = await bridge().runSync();
			setMessage( describeSyncOutcome( result ) );
		} catch ( err ) {
			setMessage( err?.message || __( 'Sync failed.', 'cortext' ) );
		} finally {
			setBusy( false );
		}
	}

	return (
		<div className="cortext-sync-panel">
			<TextControl
				__next40pxDefaultSize
				__nextHasNoMarginBottom
				label={ __( 'Remote site URL', 'cortext' ) }
				value={ pairing.remoteUrl }
				onChange={ ( value ) =>
					setPairing( { ...pairing, remoteUrl: value } )
				}
				placeholder="https://example.com"
				disabled={ busy }
			/>
			<TextControl
				__next40pxDefaultSize
				__nextHasNoMarginBottom
				label={ __( 'Username', 'cortext' ) }
				value={ pairing.username }
				onChange={ ( value ) =>
					setPairing( { ...pairing, username: value } )
				}
				disabled={ busy }
			/>
			<TextControl
				__next40pxDefaultSize
				__nextHasNoMarginBottom
				type="password"
				label={
					pairing.hasPassword
						? __( 'Application Password (saved)', 'cortext' )
						: __( 'Application Password', 'cortext' )
				}
				value={ password }
				onChange={ setPassword }
				disabled={ busy }
			/>
			<div className="cortext-sync-panel__actions">
				{ pairing.hasPassword ? (
					<Button
						variant="tertiary"
						onClick={ clearPassword }
						disabled={ busy }
					>
						{ __( 'Clear saved password', 'cortext' ) }
					</Button>
				) : null }
				<Button variant="secondary" onClick={ save } disabled={ busy }>
					{ __( 'Save connection', 'cortext' ) }
				</Button>
				<Button
					variant="primary"
					onClick={ syncNow }
					disabled={ busy || ! canSync }
				>
					{ __( 'Sync now', 'cortext' ) }
				</Button>
			</div>
			{ busy ? <Spinner /> : null }
			{ hasUnsavedChanges ? (
				<p className="cortext-sync-panel__message">
					{ __( 'Save changes before syncing.', 'cortext' ) }
				</p>
			) : null }
			{ message ? (
				<p className="cortext-sync-panel__message">{ message }</p>
			) : null }
		</div>
	);
}
