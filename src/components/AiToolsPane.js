import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	ExternalLink,
	Notice,
	Spinner,
	TextControl,
	ToggleControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useCopyToClipboard } from '@wordpress/compose';
import { useDispatch } from '@wordpress/data';
import { useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import Badge from './Badge';

// Same look as the Experiments pane.
import './ExperimentsPane.scss';
import './AiToolsPane.scss';

const PATH = '/cortext/v1/ai-tools';

const adminUrl = ( path ) =>
	`${ window.cortextSettings?.adminUrl ?? '/wp-admin/' }${ path }`;

function CopyField( { label, value, help } ) {
	const [ copied, setCopied ] = useState( false );
	const ref = useCopyToClipboard( value, () => setCopied( true ) );

	useEffect( () => {
		if ( ! copied ) {
			return undefined;
		}
		const timer = setTimeout( () => setCopied( false ), 2000 );
		return () => clearTimeout( timer );
	}, [ copied ] );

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
			<Button ref={ ref } variant="secondary" __next40pxDefaultSize>
				{ copied
					? __( 'Copied!', 'cortext' )
					: __( 'Copy', 'cortext' ) }
			</Button>
		</div>
	);
}

function Connection( { address, command } ) {
	if ( command ) {
		return (
			<CopyField
				label={ __( 'Connection command', 'cortext' ) }
				value={ command }
				help={ __(
					'Add it to an AI tool on this computer as a local MCP server. It works with Cortext closed too.',
					'cortext'
				) }
			/>
		);
	}
	if ( address ) {
		return (
			<CopyField
				label={ __( 'Connection address', 'cortext' ) }
				value={ address }
				help={
					<>
						{ __(
							'Add it to your AI tool as an MCP server, and sign in with your username and an application password.',
							'cortext'
						) }{ ' ' }
						<ExternalLink
							href={ adminUrl(
								'profile.php#application-passwords-section'
							) }
						>
							{ __( 'Create one', 'cortext' ) }
						</ExternalLink>{ ' ' }
						{ __(
							'The tool only reaches what that account can open.',
							'cortext'
						) }
					</>
				}
			/>
		);
	}
	return (
		<Notice status="info" isDismissible={ false }>
			{ __(
				'To connect AI tools, install and activate WordPress’s MCP Adapter plugin.',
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

export default function AiToolsPane( { isActive } ) {
	const [ settings, setSettings ] = useState( null );
	const [ hasFailed, setHasFailed ] = useState( false );
	const [ isSaving, setIsSaving ] = useState( false );
	const { createErrorNotice } = useDispatch( noticesStore );

	// Asks again on every visit, since plugins can change in between.
	useEffect( () => {
		if ( ! isActive ) {
			return undefined;
		}
		let cancelled = false;
		setHasFailed( false );
		apiFetch( { path: PATH } )
			.then( ( response ) => ! cancelled && setSettings( response ) )
			.catch( () => ! cancelled && setHasFailed( true ) );
		return () => {
			cancelled = true;
		};
	}, [ isActive ] );

	const saveChanges = async ( changes ) => {
		setIsSaving( true );
		setSettings( { ...settings, changes } );
		try {
			setSettings(
				await apiFetch( {
					path: PATH,
					method: 'PUT',
					data: { changes },
				} )
			);
		} catch {
			setSettings( settings );
			createErrorNotice( __( "Couldn't save that change.", 'cortext' ), {
				id: 'cortext-ai-tools-failed',
				type: 'snackbar',
			} );
		}
		setIsSaving( false );
	};

	const isConnected = !! ( settings?.address || settings?.command );

	return (
		<div className="cortext-experiments-pane">
			<VStack spacing={ 2 }>
				<Heading level={ 2 }>{ __( 'AI tools', 'cortext' ) }</Heading>
				<Text
					className="cortext-experiments-pane__description"
					variant="muted"
				>
					{ __(
						'Let assistants like Claude find and read your documents.',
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
			{ settings && ! hasFailed ? (
				<Connection
					address={ settings.address }
					command={ settings.command }
				/>
			) : null }
			{ isConnected && ! hasFailed ? (
				<div className="cortext-experiments-pane__toggles">
					<div className="cortext-experiments-pane__toggle">
						<ToggleControl
							label={ __(
								'Let AI tools change your Cortext documents',
								'cortext'
							) }
							help={ __(
								'With this on, they can create, rename, move and archive documents, and change their properties. They can never publish or delete them.',
								'cortext'
							) }
							checked={ settings.changes }
							disabled={ isSaving }
							onChange={ saveChanges }
							__nextHasNoMarginBottom
						/>
					</div>
				</div>
			) : null }
			{ settings?.address && ! hasFailed ? (
				<section className="cortext-experiments-pane__group">
					<VStack spacing={ 2 }>
						<Heading level={ 3 }>
							{ __( 'Also on this connection', 'cortext' ) }
						</Heading>
						<Text
							className="cortext-experiments-pane__description"
							variant="muted"
						>
							{ settings.others.length > 0
								? __(
										'WordPress and other plugins offer these to the same AI tools. The setting above doesn’t cover them.',
										'cortext'
								  )
								: __(
										'WordPress and other plugins aren’t offering anything else.',
										'cortext'
								  ) }
						</Text>
					</VStack>
					{ settings.others.length > 0 ? (
						<ul className="cortext-ai-tools-pane__others">
							{ settings.others.map(
								( { name, label, changes } ) => (
									<li key={ name }>
										<span>
											{ label }
											<code>{ name }</code>
										</span>
										{ changes ? (
											<Badge>
												{ __(
													'Can make changes',
													'cortext'
												) }
											</Badge>
										) : null }
									</li>
								)
							) }
						</ul>
					) : null }
				</section>
			) : null }
		</div>
	);
}
