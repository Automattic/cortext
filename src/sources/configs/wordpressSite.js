import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	Notice,
	SelectControl,
	TextControl,
	ToggleControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { addQueryArgs } from '@wordpress/url';

import { registerSourceConfig } from '../registry';

export const WORDPRESS_SITE_SOURCE = 'wordpress-site';

const CONNECTION_PATH = '/cortext/v1/wordpress-sites/connection';
const TYPES_PATH = '/cortext/v1/wordpress-sites/types';

/**
 * Saves the current user's application password for a site, once the site
 * takes it.
 *
 * @param {string} url      Site address.
 * @param {string} username Username.
 * @param {string} password Application password.
 * @return {Promise} Resolves with `{ connected, username, name }`.
 */
function signIn( url, username, password ) {
	return apiFetch( {
		path: addQueryArgs( CONNECTION_PATH, { url } ),
		method: 'PUT',
		data: { username: username.trim(), password: password.trim() },
	} );
}

/**
 * The username and application password fields.
 *
 * @param {Object}   props
 * @param {string}   props.username   Username so far.
 * @param {string}   props.password   Application password so far.
 * @param {Function} props.onUsername Takes the username.
 * @param {Function} props.onPassword Takes the application password.
 */
function SignInFields( { username, password, onUsername, onPassword } ) {
	return (
		<>
			<TextControl
				__nextHasNoMarginBottom
				__next40pxDefaultSize
				label={ __( 'Username', 'cortext' ) }
				value={ username }
				onChange={ onUsername }
				autoComplete="off"
				spellCheck={ false }
			/>
			<TextControl
				__nextHasNoMarginBottom
				__next40pxDefaultSize
				label={ __( 'Application password', 'cortext' ) }
				help={ __(
					'Make one on that site, in Users → Profile → Application Passwords. It stays here, just for you, and never shows again.',
					'cortext'
				) }
				type="password"
				value={ password }
				onChange={ onPassword }
				autoComplete="off"
				spellCheck={ false }
			/>
		</>
	);
}

/**
 * The kinds of content a site lists, as select options.
 *
 * @param {?Object} site What `/wordpress-sites/types` found.
 * @return {Array} `{ value, label }` options.
 */
export function typeOptions( site ) {
	return ( site?.types ?? [] ).map( ( type ) => ( {
		value: type.slug,
		label: type.name,
	} ) );
}

/**
 * Which site to bring content from, and what from it.
 *
 * @param {Object}   props
 * @param {Object}   props.config   Settings so far.
 * @param {Function} props.onChange Takes the new settings.
 */
export function WordPressSiteConfig( { config, onChange } ) {
	const [ address, setAddress ] = useState( config.url ?? '' );
	const [ wantsSignIn, setWantsSignIn ] = useState( false );
	const [ username, setUsername ] = useState( '' );
	const [ password, setPassword ] = useState( '' );
	const [ site, setSite ] = useState( null );
	const [ isLooking, setIsLooking ] = useState( false );
	const [ error, setError ] = useState( null );
	const url = address.trim();

	const lookUp = async () => {
		if ( ! url || isLooking ) {
			return;
		}
		setIsLooking( true );
		setError( null );
		try {
			if ( wantsSignIn && username.trim() && password.trim() ) {
				await signIn( url, username, password );
				setPassword( '' );
			}
			const found = await apiFetch( {
				path: addQueryArgs( TYPES_PATH, { url } ),
			} );
			setSite( found );
			const picked =
				found.types.find( ( type ) => type.slug === config.type ) ??
				found.types[ 0 ];
			onChange( { url, type: picked?.slug } );
		} catch ( err ) {
			setError( err?.message ?? String( err ) );
		} finally {
			setIsLooking( false );
		}
	};

	return (
		<VStack spacing={ 4 } alignment="stretch">
			<TextControl
				__nextHasNoMarginBottom
				__next40pxDefaultSize
				label={ __( 'Site address', 'cortext' ) }
				placeholder="example.com"
				help={ __(
					'Any public WordPress site works, P2s and WordPress.com sites included.',
					'cortext'
				) }
				value={ address }
				onChange={ ( next ) => {
					setAddress( next );
					setSite( null );
					onChange( { url: next.trim() } );
				} }
				onKeyDown={ ( event ) => {
					if ( event.key === 'Enter' ) {
						event.preventDefault();
						lookUp();
					}
				} }
				spellCheck={ false }
			/>
			<ToggleControl
				__nextHasNoMarginBottom
				label={ __(
					'Sign in with an application password',
					'cortext'
				) }
				help={ __(
					'For a site of yours, to bring drafts and private content too.',
					'cortext'
				) }
				checked={ wantsSignIn }
				onChange={ setWantsSignIn }
			/>
			{ wantsSignIn ? (
				<SignInFields
					username={ username }
					password={ password }
					onUsername={ setUsername }
					onPassword={ setPassword }
				/>
			) : null }
			{ error ? (
				<Notice status="error" isDismissible={ false }>
					{ error }
				</Notice>
			) : null }
			<HStack justify="flex-start">
				<Button
					__next40pxDefaultSize
					variant="secondary"
					onClick={ lookUp }
					disabled={ ! url || isLooking }
					isBusy={ isLooking }
					accessibleWhenDisabled
				>
					{ __( 'Find the site', 'cortext' ) }
				</Button>
			</HStack>
			{ site ? (
				<>
					<Text variant="muted">
						{ site.authenticated
							? sprintf(
									/* translators: %s: site name. */
									__(
										'Found %s, and you’re signed in.',
										'cortext'
									),
									site.site_name || site.site
							  )
							: sprintf(
									/* translators: %s: site name. */
									__( 'Found %s.', 'cortext' ),
									site.site_name || site.site
							  ) }
					</Text>
					<SelectControl
						__nextHasNoMarginBottom
						__next40pxDefaultSize
						label={ __( 'Bring', 'cortext' ) }
						help={ __(
							'Each one becomes a document with its content, and keeps up as the site changes.',
							'cortext'
						) }
						value={ config.type ?? '' }
						options={ typeOptions( site ) }
						onChange={ ( type ) => onChange( { ...config, type } ) }
					/>
				</>
			) : null }
		</VStack>
	);
}

/**
 * Signing in again, for whoever created a collection whose application
 * password is gone.
 *
 * @param {Object}   props
 * @param {Object}   props.source      `cortext_source` of the collection.
 * @param {Function} props.onConnected Runs once the site takes the password.
 */
export function WordPressSiteReconnect( { source, onConnected } ) {
	const [ username, setUsername ] = useState( '' );
	const [ password, setPassword ] = useState( '' );
	const [ isSaving, setIsSaving ] = useState( false );
	const [ error, setError ] = useState( null );
	const isComplete = Boolean( username.trim() && password.trim() );
	const submit = () => {
		if ( ! isComplete || isSaving ) {
			return;
		}
		setIsSaving( true );
		setError( null );
		signIn( source.url, username, password )
			.then( onConnected )
			.catch( ( err ) => setError( err?.message ?? String( err ) ) )
			.finally( () => setIsSaving( false ) );
	};

	return (
		<VStack spacing={ 3 } alignment="stretch">
			<SignInFields
				username={ username }
				password={ password }
				onUsername={ setUsername }
				onPassword={ setPassword }
			/>
			{ error ? (
				<Notice status="error" isDismissible={ false }>
					{ error }
				</Notice>
			) : null }
			<HStack justify="flex-start">
				<Button
					__next40pxDefaultSize
					variant="secondary"
					onClick={ submit }
					disabled={ ! isComplete || isSaving }
					isBusy={ isSaving }
					accessibleWhenDisabled
				>
					{ __( 'Sign in', 'cortext' ) }
				</Button>
			</HStack>
		</VStack>
	);
}

registerSourceConfig( WORDPRESS_SITE_SOURCE, {
	Config: WordPressSiteConfig,
	isReady: ( config ) => Boolean( config?.url && config?.type ),
	Reconnect: WordPressSiteReconnect,
} );
