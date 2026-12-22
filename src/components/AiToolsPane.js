import apiFetch from '@wordpress/api-fetch';
import {
	Button,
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
import { useCopyToClipboard } from '@wordpress/compose';
import { useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import configurationFor from './aiTools/configurationFor';
import Badge from './Badge';

// Same look as the Experiments pane.
import './ExperimentsPane.scss';
import './AiToolsPane.scss';

const PATH = '/cortext/v1/ai-tools';

const adminUrl = ( path ) =>
	`${ window.cortextSettings?.adminUrl ?? '/wp-admin/' }${ path }`;

function CopyButton( { value, children } ) {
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
		<Button ref={ ref } variant="secondary" __next40pxDefaultSize>
			{ copied ? __( 'Copied!', 'cortext' ) : children }
		</Button>
	);
}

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
			<CopyButton value={ value }>{ __( 'Copy', 'cortext' ) }</CopyButton>
		</div>
	);
}

function Connection( { address, command } ) {
	if ( command ) {
		return (
			<>
				<CopyField
					label={ __( 'Connection command', 'cortext' ) }
					value={ command }
					help={ __(
						'Add it to an AI tool on this computer as a local MCP server. It works with Cortext closed too.',
						'cortext'
					) }
				/>
				<VStack spacing={ 2 } alignment="topLeft">
					<CopyButton value={ configurationFor( command ) }>
						{ __( 'Copy for Claude Desktop', 'cortext' ) }
					</CopyButton>
					<Text
						className="cortext-experiments-pane__description"
						variant="muted"
					>
						{ __(
							'In Claude’s settings, open Developer, choose Edit Config and paste it in that file. If the file isn’t empty, add it to what’s there. Then quit Claude and open it again.',
							'cortext'
						) }
					</Text>
				</VStack>
			</>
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
							'The tool can only read what that account can read.',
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

	return (
		<div className="cortext-experiments-pane">
			<VStack spacing={ 2 }>
				<Heading level={ 2 }>{ __( 'AI tools', 'cortext' ) }</Heading>
				<Text
					className="cortext-experiments-pane__description"
					variant="muted"
				>
					{ __(
						'Let assistants like Claude find and read your documents. They can’t change them with Cortext’s tools.',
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
										'WordPress and other plugins offer these to the same AI tools, separately from Cortext.',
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
