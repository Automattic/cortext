import apiFetch from '@wordpress/api-fetch';
import {
	ExternalLink,
	Notice,
	Spinner,
	TextControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useDispatch } from '@wordpress/data';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import AiSwitch from './aiTools/AiSwitch';
import ConnectApp from './aiTools/ConnectApp';
import CopyButton from './aiTools/CopyButton';
import Badge from './Badge';

// Same look as the Experiments pane.
import './ExperimentsPane.scss';
import './AiToolsPane.scss';

const PATH = '/cortext/v1/ai-tools';

const adminUrl = ( path ) =>
	`${ window.cortextSettings?.adminUrl ?? '/wp-admin/' }${ path }`;

function CopyField( { label, value, help } ) {
	return (
		<div className="cortext-ai-tools-pane__copy">
			<TextControl
				label={ label }
				value={ value }
				help={ help }
				readOnly
				onChange={ () => {} }
				onFocus={ ( event ) => event.target.select() }
				__next40pxDefaultSize
				__nextHasNoMarginBottom
			/>
			<CopyButton value={ value } __next40pxDefaultSize>
				{ __( 'Copy', 'cortext' ) }
			</CopyButton>
		</div>
	);
}

function Connection( { address, command } ) {
	if ( command ) {
		return <ConnectApp command={ command } />;
	}
	if ( address ) {
		return (
			<CopyField
				label={ __( 'Connection address', 'cortext' ) }
				value={ address }
				help={
					<>
						{ __(
							'Add it to your AI app as an MCP server, and sign in with your username and an application password.',
							'cortext'
						) }{ ' ' }
						<ExternalLink
							href={ adminUrl(
								'profile.php#application-passwords-section'
							) }
						>
							{ __( 'Create one', 'cortext' ) }
						</ExternalLink>
					</>
				}
			/>
		);
	}
	return (
		<Notice status="info" isDismissible={ false }>
			{ __(
				'To connect an app, install and activate version 0.6.0 or newer of WordPress’s MCP Adapter plugin.',
				'cortext'
			) }{ ' ' }
			<ExternalLink
				href={ adminUrl(
					'plugin-install.php?tab=search&type=term&s=mcp-adapter'
				) }
			>
				{ __( 'Find the plugin', 'cortext' ) }
			</ExternalLink>
		</Notice>
	);
}

function helpFor( { enabled, command } ) {
	if ( ! enabled ) {
		return __(
			'No app can read anything with Cortext’s tools until you turn this on.',
			'cortext'
		);
	}
	return command
		? __(
				'Every app you connect can read all of them, even with Cortext closed.',
				'cortext'
		  )
		: __(
				'On for everyone on this site. Each app can only read what the account it signs in with can read.',
				'cortext'
		  );
}

function Others( { others } ) {
	return (
		<section className="cortext-experiments-pane__group">
			<VStack spacing={ 2 }>
				<Heading level={ 3 }>
					{ __( 'Also on this connection', 'cortext' ) }
				</Heading>
				<Text
					className="cortext-experiments-pane__description"
					variant="muted"
				>
					{ others.length > 0
						? __(
								'WordPress and other plugins offer these to the same apps. The switch above doesn’t change them.',
								'cortext'
						  )
						: __(
								'WordPress and other plugins aren’t offering anything else.',
								'cortext'
						  ) }
				</Text>
			</VStack>
			{ others.length > 0 ? (
				<ul className="cortext-ai-tools-pane__others">
					{ others.map( ( { name, label, changes } ) => (
						<li key={ name }>
							<span>
								{ label }
								<code>{ name }</code>
							</span>
							{ changes ? (
								<Badge>
									{ __( 'Can make changes', 'cortext' ) }
								</Badge>
							) : null }
						</li>
					) ) }
				</ul>
			) : null }
		</section>
	);
}

export default function AiToolsPane( { isActive } ) {
	const [ settings, setSettings ] = useState( null );
	const [ hasFailed, setHasFailed ] = useState( false );
	const isSaving = useRef( false );
	const latestRequest = useRef( 0 );
	const { createErrorNotice } = useDispatch( noticesStore );

	// Only the latest answer counts.
	const request = ( options ) => {
		const current = ++latestRequest.current;
		return apiFetch( { path: PATH, ...options } ).then(
			( response ) =>
				current === latestRequest.current && setSettings( response )
		);
	};

	// Asks again on every visit, since plugins can change in between.
	useEffect( () => {
		if ( isActive ) {
			setHasFailed( false );
			request().catch( () => setHasFailed( true ) );
		}
	}, [ isActive ] );

	// The switch moves once it's saved, so it never says off while apps can
	// still read.
	const turn = ( enabled ) => {
		if ( isSaving.current ) {
			return;
		}
		isSaving.current = true;
		request( { method: 'PUT', data: { enabled } } )
			.catch( () =>
				createErrorNotice(
					__( "Couldn't save that change.", 'cortext' ),
					{ id: 'cortext-ai-tools-failed', type: 'snackbar' }
				)
			)
			.finally( () => {
				isSaving.current = false;
			} );
	};

	const isReady = settings && ! hasFailed;
	return (
		<div className="cortext-experiments-pane cortext-ai-tools-pane">
			<VStack spacing={ 2 }>
				<Heading level={ 2 }>
					{ __( 'Connected apps', 'cortext' ) }
				</Heading>
				<Text
					className="cortext-experiments-pane__description"
					variant="muted"
				>
					{ __(
						'AI apps like Claude Code can connect to Cortext to read your documents. Cortext’s tools never edit them.',
						'cortext'
					) }
				</Text>
			</VStack>
			{ hasFailed ? (
				<Notice status="error" isDismissible={ false }>
					{ __( "Couldn't load these settings.", 'cortext' ) }
				</Notice>
			) : null }
			{ ! settings && ! hasFailed ? <Spinner /> : null }
			{ isReady ? (
				<AiSwitch
					enabled={ settings.enabled }
					help={ helpFor( settings ) }
					onChange={ turn }
				/>
			) : null }
			{ isReady && settings.enabled ? (
				<section className="cortext-experiments-pane__group">
					<Heading level={ 3 }>
						{ __( 'Connect an app', 'cortext' ) }
					</Heading>
					<Connection
						address={ settings.address }
						command={ settings.command }
					/>
				</section>
			) : null }
			{ isReady && settings.address ? (
				<Others others={ settings.others } />
			) : null }
		</div>
	);
}
