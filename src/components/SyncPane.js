import {
	Button,
	Notice,
	Spinner,
	TextControl,
	ToggleControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { humanTimeDiff } from '@wordpress/date';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import useDesktopSync, { describeLastSync } from './useDesktopSync';

import './SyncPane.scss';

function siteName( remoteUrl ) {
	try {
		const url = new URL( remoteUrl );
		return `${ url.host }${ url.pathname.replace( /\/$/, '' ) }`;
	} catch {
		return remoteUrl;
	}
}

function ConnectForm( { sync } ) {
	const [ address, setAddress ] = useState( '' );
	const [ manual, setManual ] = useState( false );
	const [ username, setUsername ] = useState( '' );
	const [ password, setPassword ] = useState( '' );
	const connecting = sync.busy === 'connect';

	function submit( event ) {
		event.preventDefault();
		if ( manual ) {
			sync.saveManualPairing( {
				remoteUrl: address,
				username,
				applicationPassword: password,
			} );
		} else {
			sync.connect( address );
		}
	}

	return (
		<form className="cortext-sync-pane__card" onSubmit={ submit }>
			<TextControl
				__next40pxDefaultSize
				__nextHasNoMarginBottom
				label={ __( 'Site address', 'cortext' ) }
				placeholder="example.com"
				value={ address }
				onChange={ setAddress }
				disabled={ connecting }
				autoComplete="url"
			/>
			{ manual ? (
				<>
					<TextControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						label={ __( 'Username', 'cortext' ) }
						value={ username }
						onChange={ setUsername }
						disabled={ connecting }
						autoComplete="username"
					/>
					<TextControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						type="password"
						label={ __( 'Application Password', 'cortext' ) }
						help={ __(
							'Create one on the site under Users, then your profile, then Application Passwords.',
							'cortext'
						) }
						value={ password }
						onChange={ setPassword }
						disabled={ connecting }
						autoComplete="off"
					/>
				</>
			) : null }
			<HStack justify="flex-start" spacing={ 3 }>
				<Button
					__next40pxDefaultSize
					variant="primary"
					type="submit"
					isBusy={ connecting }
					disabled={ connecting || ! address.trim() }
				>
					{ __( 'Connect', 'cortext' ) }
				</Button>
				<Button
					variant="link"
					onClick={ () => setManual( ! manual ) }
					disabled={ connecting }
				>
					{ manual
						? __( 'Approve on the site instead', 'cortext' )
						: __(
								'Use an Application Password instead',
								'cortext'
						  ) }
				</Button>
			</HStack>
			{ connecting && ! manual ? (
				<Text variant="muted">
					{ __(
						'Log in and approve the connection in the window that opened.',
						'cortext'
					) }
				</Text>
			) : null }
		</form>
	);
}

function Connection( { sync } ) {
	const { pairing, lastSync, busy } = sync;
	const syncing = busy === 'sync';
	const summary = describeLastSync( lastSync );

	return (
		<VStack spacing={ 6 }>
			<div className="cortext-sync-pane__card">
				<VStack spacing={ 1 }>
					<Text weight={ 600 }>
						{ sprintf(
							/* translators: %s: remote site address, like example.com. */
							__( 'Connected to %s', 'cortext' ),
							siteName( pairing.remoteUrl )
						) }
					</Text>
					<Text variant="muted">
						{ sprintf(
							/* translators: %s: username on the remote site. */
							__( 'as %s', 'cortext' ),
							pairing.username
						) }
					</Text>
				</VStack>
				<Text
					className="cortext-sync-pane__status"
					variant="muted"
					aria-live="polite"
				>
					{ lastSync
						? sprintf(
								/* translators: 1: how long ago, like "2 minutes ago". 2: what the sync did. */
								__( 'Last synced %1$s. %2$s', 'cortext' ),
								humanTimeDiff( lastSync.at ),
								summary
						  )
						: __( 'Not synced yet.', 'cortext' ) }
				</Text>
				<HStack justify="flex-start" spacing={ 3 }>
					<Button
						__next40pxDefaultSize
						variant="primary"
						onClick={ sync.syncNow }
						isBusy={ syncing }
						disabled={ Boolean( busy ) }
					>
						{ syncing
							? __( 'Syncing…', 'cortext' )
							: __( 'Sync now', 'cortext' ) }
					</Button>
					<Button
						__next40pxDefaultSize
						variant="tertiary"
						isDestructive
						onClick={ sync.disconnect }
						disabled={ Boolean( busy ) }
					>
						{ __( 'Disconnect', 'cortext' ) }
					</Button>
				</HStack>
			</div>
			<ToggleControl
				__nextHasNoMarginBottom
				label={ __( 'Sync automatically', 'cortext' ) }
				help={ __(
					'Checks both sites every minute and syncs when either one changed.',
					'cortext'
				) }
				checked={ sync.autoSync }
				onChange={ sync.setAutoSync }
				disabled={ busy === 'auto' }
			/>
		</VStack>
	);
}

export default function SyncPane() {
	const sync = useDesktopSync();

	return (
		<div className="cortext-sync-pane">
			<VStack spacing={ 2 }>
				<Heading level={ 2 }>{ __( 'Sync', 'cortext' ) }</Heading>
				<Text
					className="cortext-sync-pane__description"
					variant="muted"
				>
					{ __(
						'Keep this app and your Cortext site on the web in step. Changes travel both ways.',
						'cortext'
					) }
				</Text>
			</VStack>
			{ sync.error ? (
				<Notice status="error" isDismissible={ false }>
					{ sync.error }
				</Notice>
			) : null }
			{ sync.pairing === null ? <Spinner /> : null }
			{ sync.pairing && sync.connected ? (
				<Connection sync={ sync } />
			) : null }
			{ sync.pairing && ! sync.connected ? (
				<ConnectForm sync={ sync } />
			) : null }
		</div>
	);
}
