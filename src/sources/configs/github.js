import {
	Button,
	Spinner,
	TextControl,
	ToggleControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import { registerSourceConfig } from '../registry';
import { ConnectForm, useConnection } from './connection';

export const GITHUB_SOURCE = 'github-issues';

const CONNECTION_PATH = '/cortext/v1/github/connection';
const NEW_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';

/**
 * Whether what someone typed names a repository, as `owner/name` or its
 * GitHub address. The server has the last word.
 *
 * @param {string} text Typed repository.
 * @return {boolean} True when it looks like one.
 */
export function looksLikeRepo( text ) {
	return /^(https?:\/\/)?(www\.)?(github\.com\/)?[\w-]+\/[\w.-]+/i.test(
		( text ?? '' ).trim()
	);
}

/**
 * How to make a GitHub token, and the field to paste it in.
 *
 * @param {Object}   props
 * @param {Function} props.onConnect Saves the token; returns a promise.
 */
export function GitHubConnectForm( { onConnect } ) {
	return (
		<ConnectForm
			intro={ __(
				'Cortext reads GitHub with a token of yours. Make a fine-grained one that can read Issues, Pull requests and Metadata on the repositories you want, then paste it here.',
				'cortext'
			) }
			href={ NEW_TOKEN_URL }
			linkText={ __( 'Make a token on GitHub', 'cortext' ) }
			label={ __( 'GitHub token', 'cortext' ) }
			buttonText={ __( 'Connect GitHub', 'cortext' ) }
			onConnect={ onConnect }
		/>
	);
}

/**
 * Which repository to sync, and what from it.
 *
 * @param {Object}   props
 * @param {Object}   props.config   Settings so far.
 * @param {Function} props.onChange Takes the new settings.
 */
export function GitHubConfig( { config, onChange } ) {
	const { connection, connect } = useConnection( CONNECTION_PATH );
	const [ isChangingToken, setIsChangingToken ] = useState( false );
	if ( ! connection ) {
		return <Spinner />;
	}
	if ( ! connection.connected || isChangingToken ) {
		return (
			<GitHubConnectForm
				onConnect={ ( token ) =>
					connect( token ).then( () => setIsChangingToken( false ) )
				}
			/>
		);
	}

	return (
		<VStack spacing={ 4 } alignment="stretch">
			<HStack justify="flex-start" wrap>
				<Text variant="muted">
					{ sprintf(
						/* translators: %s: GitHub login. */
						__( 'Connected to GitHub as %s.', 'cortext' ),
						connection.login
					) }
				</Text>
				<Button
					variant="link"
					onClick={ () => setIsChangingToken( true ) }
				>
					{ __( 'Use another token', 'cortext' ) }
				</Button>
			</HStack>
			<TextControl
				__nextHasNoMarginBottom
				__next40pxDefaultSize
				label={ __( 'Repository', 'cortext' ) }
				placeholder="WordPress/gutenberg"
				help={ __( 'owner/name, or paste its address.', 'cortext' ) }
				value={ config.repo ?? '' }
				onChange={ ( repo ) => onChange( { ...config, repo } ) }
				spellCheck={ false }
			/>
			<ToggleGroupControl
				__nextHasNoMarginBottom
				__next40pxDefaultSize
				isBlock
				label={ __( 'Bring in', 'cortext' ) }
				value={ config.kinds ?? 'both' }
				onChange={ ( kinds ) => onChange( { ...config, kinds } ) }
			>
				<ToggleGroupControlOption
					value="both"
					label={ __( 'Both', 'cortext' ) }
				/>
				<ToggleGroupControlOption
					value="issues"
					label={ __( 'Issues', 'cortext' ) }
				/>
				<ToggleGroupControlOption
					value="pulls"
					label={ __( 'Pull requests', 'cortext' ) }
				/>
			</ToggleGroupControl>
			<ToggleControl
				__nextHasNoMarginBottom
				label={ __( 'Bring the whole history', 'cortext' ) }
				help={
					config.history === 'all'
						? __(
								'Every issue ever, closed ones too. Big repositories take a while the first time.',
								'cortext'
						  )
						: __(
								'Open ones, plus the ones closed in the last 90 days.',
								'cortext'
						  )
				}
				checked={ config.history === 'all' }
				onChange={ ( all ) =>
					onChange( { ...config, history: all ? 'all' : 'recent' } )
				}
			/>
		</VStack>
	);
}

/**
 * Connecting again, for whoever created a collection whose token is gone.
 *
 * @param {Object}   props
 * @param {Function} props.onConnected Runs once the token is saved.
 */
export function GitHubReconnect( { onConnected } ) {
	const { connect } = useConnection( CONNECTION_PATH );
	return (
		<GitHubConnectForm
			onConnect={ ( token ) => connect( token ).then( onConnected ) }
		/>
	);
}

registerSourceConfig( GITHUB_SOURCE, {
	Config: GitHubConfig,
	isReady: ( config ) => looksLikeRepo( config?.repo ),
	Reconnect: GitHubReconnect,
} );
