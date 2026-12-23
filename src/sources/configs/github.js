import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	ExternalLink,
	Notice,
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
import { useCallback, useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import { registerSourceConfig } from '../registry';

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
 * The current user's GitHub connection: `{ connection, connect }`, where
 * `connection` is null while it loads.
 *
 * @return {Object} The connection and a way to connect.
 */
function useGitHubConnection() {
	const [ connection, setConnection ] = useState( null );
	useEffect( () => {
		let cancelled = false;
		apiFetch( { path: CONNECTION_PATH } )
			.catch( () => ( { connected: false } ) )
			.then( ( found ) => ! cancelled && setConnection( found ) );
		return () => {
			cancelled = true;
		};
	}, [] );
	const connect = useCallback(
		( token ) =>
			apiFetch( {
				path: CONNECTION_PATH,
				method: 'PUT',
				data: { token },
			} ).then( ( saved ) => {
				setConnection( saved );
				return saved;
			} ),
		[]
	);
	return { connection, connect };
}

/**
 * How to make a GitHub token, and the field to paste it in.
 *
 * @param {Object}   props
 * @param {Function} props.onConnect Saves the token; returns a promise.
 * @param {Function} props.onCancel  Leaves without connecting, when there's
 *                                   somewhere to go back to.
 */
export function GitHubConnectForm( { onConnect, onCancel } ) {
	const [ token, setToken ] = useState( '' );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ error, setError ] = useState( null );
	const trimmed = token.trim();
	const submit = () => {
		if ( ! trimmed || isSaving ) {
			return;
		}
		setIsSaving( true );
		setError( null );
		onConnect( trimmed )
			.catch( ( err ) => setError( err?.message ?? String( err ) ) )
			.finally( () => setIsSaving( false ) );
	};

	return (
		<VStack spacing={ 3 } alignment="stretch">
			<Text>
				{ __(
					'For a private repository, Cortext needs a token of yours. Make a fine-grained one that can only read Issues, Pull requests and Metadata on that repository, then paste it here.',
					'cortext'
				) }
			</Text>
			<ExternalLink href={ NEW_TOKEN_URL }>
				{ __( 'Make a token on GitHub', 'cortext' ) }
			</ExternalLink>
			<TextControl
				__nextHasNoMarginBottom
				__next40pxDefaultSize
				label={ __( 'GitHub token', 'cortext' ) }
				help={ __(
					'It stays on your site, just for you, and never shows again.',
					'cortext'
				) }
				type="password"
				value={ token }
				onChange={ setToken }
				autoComplete="off"
				spellCheck={ false }
			/>
			{ error && (
				<Notice status="error" isDismissible={ false }>
					{ error }
				</Notice>
			) }
			<HStack justify="flex-start">
				<Button
					__next40pxDefaultSize
					variant="secondary"
					onClick={ submit }
					disabled={ ! trimmed || isSaving }
					isBusy={ isSaving }
					accessibleWhenDisabled
				>
					{ __( 'Connect GitHub', 'cortext' ) }
				</Button>
				{ onCancel ? (
					<Button
						__next40pxDefaultSize
						variant="tertiary"
						onClick={ onCancel }
					>
						{ __( 'Cancel', 'cortext' ) }
					</Button>
				) : null }
			</HStack>
		</VStack>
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
	const { connection, connect } = useGitHubConnection();
	const [ isConnecting, setIsConnecting ] = useState( false );
	if ( ! connection ) {
		return <Spinner />;
	}
	if ( isConnecting ) {
		return (
			<GitHubConnectForm
				onConnect={ ( token ) =>
					connect( token ).then( () => setIsConnecting( false ) )
				}
				onCancel={ () => setIsConnecting( false ) }
			/>
		);
	}

	return (
		<VStack spacing={ 4 } alignment="stretch">
			<TextControl
				__nextHasNoMarginBottom
				__next40pxDefaultSize
				label={ __( 'Repository', 'cortext' ) }
				placeholder="Automattic/cortext"
				help={ __( 'owner/name, or paste its address.', 'cortext' ) }
				value={ config.repo ?? '' }
				onChange={ ( repo ) => onChange( { ...config, repo } ) }
				spellCheck={ false }
			/>
			<HStack justify="flex-start" wrap>
				<Text variant="muted">
					{ connection.connected
						? sprintf(
								/* translators: %s: GitHub login. */
								__( 'Connected to GitHub as %s.', 'cortext' ),
								connection.login
						  )
						: __(
								'Public repositories need no account.',
								'cortext'
						  ) }
				</Text>
				<Button
					variant="link"
					onClick={ () => setIsConnecting( true ) }
				>
					{ connection.connected
						? __( 'Use another token', 'cortext' )
						: __( 'Connect GitHub for a private one', 'cortext' ) }
				</Button>
			</HStack>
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
	const { connect } = useGitHubConnection();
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
