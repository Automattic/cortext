import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	ExternalLink,
	Notice,
	TextControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useCallback, useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

/**
 * The current user's connection to a service: `{ connection, connect }`,
 * where `connection` is null while it loads.
 *
 * @param {string} path REST path of the connection.
 * @return {Object} The connection and a way to connect with a token.
 */
export function useConnection( path ) {
	const [ connection, setConnection ] = useState( null );
	useEffect( () => {
		let cancelled = false;
		apiFetch( { path } )
			.catch( () => ( { connected: false } ) )
			.then( ( found ) => ! cancelled && setConnection( found ) );
		return () => {
			cancelled = true;
		};
	}, [ path ] );
	const connect = useCallback(
		( token ) =>
			apiFetch( {
				path,
				method: 'PUT',
				data: { token },
			} ).then( ( saved ) => {
				setConnection( saved );
				return saved;
			} ),
		[ path ]
	);
	return { connection, connect };
}

/**
 * How to make a token for a service, and the field to paste it in.
 *
 * @param {Object}   props
 * @param {string}   props.intro      What the token is for.
 * @param {string}   props.href       Where to make one.
 * @param {string}   props.linkText   Text of the link there.
 * @param {string}   props.label      Label of the field.
 * @param {string}   props.buttonText Text of the button that connects.
 * @param {Function} props.onConnect  Saves the token; returns a promise.
 */
export function ConnectForm( {
	intro,
	href,
	linkText,
	label,
	buttonText,
	onConnect,
} ) {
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
			<Text>{ intro }</Text>
			<ExternalLink href={ href }>{ linkText }</ExternalLink>
			<TextControl
				__nextHasNoMarginBottom
				__next40pxDefaultSize
				label={ label }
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
					{ buttonText }
				</Button>
			</HStack>
		</VStack>
	);
}
