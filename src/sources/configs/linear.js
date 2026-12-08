import apiFetch from '@wordpress/api-fetch';
import {
	Button,
	Notice,
	SelectControl,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import { registerSourceConfig } from '../registry';
import { ConnectForm, useConnection } from './connection';

export const LINEAR_SOURCE = 'linear-issues';

const CONNECTION_PATH = '/cortext/v1/linear/connection';
const TEAMS_PATH = '/cortext/v1/linear/teams';
const API_KEYS_URL = 'https://linear.app/settings/account/security';

/**
 * How to make a Linear API key, and the field to paste it in.
 *
 * @param {Object}   props
 * @param {Function} props.onConnect Saves the key; returns a promise.
 */
export function LinearConnectForm( { onConnect } ) {
	return (
		<ConnectForm
			intro={ __(
				'Cortext reads Linear with a personal API key of yours. Make one that can read, then paste it here.',
				'cortext'
			) }
			href={ API_KEYS_URL }
			linkText={ __( 'Make a key on Linear', 'cortext' ) }
			label={ __( 'Linear API key', 'cortext' ) }
			buttonText={ __( 'Connect Linear', 'cortext' ) }
			onConnect={ onConnect }
		/>
	);
}

/**
 * Which team's issues to sync, from the teams the key can read. Picks the
 * first one when none is picked.
 *
 * @param {Object}   props
 * @param {Object}   props.config   Settings so far.
 * @param {Function} props.onChange Takes the new settings.
 */
function LinearTeamPicker( { config, onChange } ) {
	const [ teams, setTeams ] = useState( null );
	const [ error, setError ] = useState( null );
	useEffect( () => {
		let cancelled = false;
		apiFetch( { path: TEAMS_PATH } )
			.then( ( found ) => {
				if ( cancelled ) {
					return;
				}
				setTeams( found );
				if ( ! config.team && found.length > 0 ) {
					onChange( { ...config, team: found[ 0 ].id } );
				}
			} )
			.catch( ( err ) => {
				if ( ! cancelled ) {
					setTeams( [] );
					setError( err?.message ?? String( err ) );
				}
			} );
		return () => {
			cancelled = true;
		};
		// Loads once; picks the first team only when none was picked.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [] );

	if ( ! teams ) {
		return <Spinner />;
	}
	if ( error ) {
		return (
			<Notice status="error" isDismissible={ false }>
				{ error }
			</Notice>
		);
	}
	if ( teams.length === 0 ) {
		return (
			<Text>
				{ __(
					'No teams here yet. This key can’t see any in Linear.',
					'cortext'
				) }
			</Text>
		);
	}
	return (
		<SelectControl
			__nextHasNoMarginBottom
			__next40pxDefaultSize
			label={ __( 'Team', 'cortext' ) }
			help={ __(
				'Each of its issues becomes a document, comments included.',
				'cortext'
			) }
			value={ config.team ?? '' }
			options={ teams.map( ( team ) => ( {
				value: team.id,
				label: `${ team.name } (${ team.key })`,
			} ) ) }
			onChange={ ( team ) => onChange( { ...config, team } ) }
		/>
	);
}

/**
 * Which Linear team to sync, once connected.
 *
 * @param {Object}   props
 * @param {Object}   props.config   Settings so far.
 * @param {Function} props.onChange Takes the new settings.
 */
export function LinearConfig( { config, onChange } ) {
	const { connection, connect } = useConnection( CONNECTION_PATH );
	const [ isChangingKey, setIsChangingKey ] = useState( false );
	if ( ! connection ) {
		return <Spinner />;
	}
	if ( ! connection.connected || isChangingKey ) {
		return (
			<LinearConnectForm
				onConnect={ ( key ) =>
					connect( key ).then( () => setIsChangingKey( false ) )
				}
			/>
		);
	}

	return (
		<VStack spacing={ 4 } alignment="stretch">
			<HStack justify="flex-start" wrap>
				<Text variant="muted">
					{ sprintf(
						/* translators: %s: Linear workspace name. */
						__( 'Connected to %s on Linear.', 'cortext' ),
						connection.organization
					) }
				</Text>
				<Button
					variant="link"
					onClick={ () => setIsChangingKey( true ) }
				>
					{ __( 'Use another key', 'cortext' ) }
				</Button>
			</HStack>
			<LinearTeamPicker
				// A new key can see other teams.
				key={ connection.connected_at }
				config={ config }
				onChange={ onChange }
			/>
		</VStack>
	);
}

/**
 * Connecting again, for whoever created a collection whose key is gone.
 *
 * @param {Object}   props
 * @param {Function} props.onConnected Runs once the key is saved.
 */
export function LinearReconnect( { onConnected } ) {
	const { connect } = useConnection( CONNECTION_PATH );
	return (
		<LinearConnectForm
			onConnect={ ( key ) => connect( key ).then( onConnected ) }
		/>
	);
}

registerSourceConfig( LINEAR_SOURCE, {
	Config: LinearConfig,
	isReady: ( config ) => Boolean( config?.team ),
	Reconnect: LinearReconnect,
} );
