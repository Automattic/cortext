import { useNavigate } from '@tanstack/react-router';
import {
	Button,
	DropdownMenu,
	Icon,
	MenuGroup,
	MenuItem,
	RadioControl,
	Spinner,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
} from '@wordpress/components';
import { useDispatch } from '@wordpress/data';
import { dateI18n, getSettings } from '@wordpress/date';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __, _n, isRTL, sprintf } from '@wordpress/i18n';
import {
	backup,
	chevronLeft,
	chevronRight,
	moreVertical,
	page,
	unseen,
} from '@wordpress/icons';
import { store as noticesStore } from '@wordpress/notices';

import useAiActivity, {
	askingSession,
	clearActivity,
	hideFromAi,
	isReadingNow,
	removeConnection,
	turnAi,
	updateConnection,
} from '../../hooks/useAiActivity';
import AiApproval, { AiToolMaker } from './AiApproval';
import AiDocumentPicker from './AiDocumentPicker';
import AiSession from './AiSession';
import AiSwitch from './AiSwitch';
import AppIcon from './AppIcon';
import ConnectApp from './ConnectApp';
import { ago, appOf, toolName } from './toolNames';

import './AiActivity.scss';
import './AiToolsDesktop.scss';

// The sessions that read something, the latest first.
const withReads = ( sessions ) =>
	sessions
		.filter(
			( { opened, searches, found, collections } ) =>
				opened.length + searches.length + found + collections > 0
		)
		.sort( ( a, b ) => b.last - a.last );

function reachOf( { isLimited, roots }, hiddenCount ) {
	if ( ! isLimited ) {
		return hiddenCount > 0
			? __( 'Everything except hidden documents', 'cortext' )
			: __( 'Everything', 'cortext' );
	}
	if ( roots.length === 0 ) {
		return __( 'Nothing until you choose', 'cortext' );
	}
	return sprintf(
		/* translators: %d: number of documents. */
		_n( 'Only %d document', 'Only %d documents', roots.length, 'cortext' ),
		roots.length
	);
}

function stateOf( { state }, reading, enabled ) {
	if ( ! enabled ) {
		return state === 'paused'
			? __( 'Stays paused when you turn it on', 'cortext' )
			: __( 'Can’t read while this is off', 'cortext' );
	}
	if ( reading ) {
		const title = reading.opened[ 0 ]?.title;
		return title
			? sprintf(
					/* translators: %s: document title. */
					__( 'Reading “%s”', 'cortext' ),
					title
			  )
			: __( 'Searching', 'cortext' );
	}
	switch ( state ) {
		case 'paused':
			return __( 'Paused', 'cortext' );
		case 'blocked':
			return __( 'Not allowed', 'cortext' );
		case 'waiting':
			return __( 'Asks each time', 'cortext' );
		default:
			return __( 'Connected', 'cortext' );
	}
}

// The one change a row offers outside its menu.
function actionFor( state, name ) {
	if ( state === 'allowed' ) {
		return {
			next: 'paused',
			text: __( 'Pause', 'cortext' ),
			/* translators: %s: AI app. */
			label: sprintf( __( 'Pause %s', 'cortext' ), name ),
		};
	}
	return state === 'paused'
		? {
				next: 'allowed',
				text: __( 'Resume', 'cortext' ),
				/* translators: %s: AI app. */
				label: sprintf( __( 'Resume %s', 'cortext' ), name ),
		  }
		: {
				next: 'allowed',
				text: __( 'Allow', 'cortext' ),
				/* translators: %s: AI app. */
				label: sprintf( __( 'Allow %s', 'cortext' ), name ),
		  };
}

function Connection( { connection, sessions, now, hiddenCount, enabled } ) {
	const [ isChoosing, setIsChoosing ] = useState( false );
	const rowRef = useRef( null );
	const { id, state, roots, isLimited, signer } = connection;
	const name = toolName( connection );
	const rootIds = roots.map( ( root ) => root.id );
	const setRoots = ( ids ) => updateConnection( id, { roots: ids } );
	const reading =
		state !== 'paused' &&
		sessions.find(
			( session ) =>
				session.connection === id && isReadingNow( session, now )
		);
	const action = actionFor( state, name );
	return (
		<li ref={ rowRef } tabIndex={ -1 } aria-label={ name }>
			<div className="cortext-ai-row">
				<span className="cortext-ai-tile">
					<AppIcon app={ appOf( connection ) } />
				</span>
				<div className="cortext-ai-row__text">
					<strong>{ name }</strong>
					<span className="cortext-ai-row__state">
						{ reading ? (
							<span className="cortext-ai-dot is-reading" />
						) : null }
						<span>{ stateOf( connection, reading, enabled ) }</span>
						{ enabled && state !== 'blocked' ? (
							<span>
								{ `· ${ reachOf( connection, hiddenCount ) }` }
							</span>
						) : null }
					</span>
					{ signer ? null : (
						<AiToolMaker connection={ connection } />
					) }
				</div>
				{ enabled ? (
					<Button
						variant="secondary"
						size="compact"
						aria-label={ action.label }
						onClick={ () =>
							updateConnection( id, { state: action.next } )
						}
					>
						{ action.text }
					</Button>
				) : null }
				<DropdownMenu
					icon={ moreVertical }
					label={ sprintf(
						/* translators: %s: AI app. */
						__( 'More actions for %s', 'cortext' ),
						name
					) }
					toggleProps={ { size: 'compact' } }
					popoverProps={ { placement: 'bottom-end' } }
				>
					{ ( { onClose } ) => (
						<MenuGroup
							label={
								signer
									? sprintf(
											/* translators: %s: company that signed the program. */
											__(
												'Started by a program from %s',
												'cortext'
											),
											signer
									  )
									: undefined
							}
						>
							<MenuItem
								onClick={ () => {
									setIsChoosing( true );
									onClose();
								} }
							>
								{ __( 'Choose documents', 'cortext' ) }
							</MenuItem>
							<MenuItem
								isDestructive
								onClick={ () => {
									onClose();
									removeConnection( id );
								} }
							>
								{ __( 'Remove', 'cortext' ) }
							</MenuItem>
						</MenuGroup>
					) }
				</DropdownMenu>
			</div>
			{ isChoosing ? (
				<div className="cortext-ai-row__choice">
					<RadioControl
						label={ sprintf(
							/* translators: %s: AI app. */
							__( 'What %s can read', 'cortext' ),
							name
						) }
						selected={ isLimited ? 'chosen' : 'all' }
						options={ [
							{
								value: 'all',
								label: __(
									'Everything except hidden documents',
									'cortext'
								),
							},
							{
								value: 'chosen',
								label: __(
									'Only the documents you choose, and what’s inside them',
									'cortext'
								),
							},
						] }
						onChange={ ( value ) =>
							setRoots( value === 'all' ? null : [] )
						}
					/>
					{ isLimited ? (
						<AiDocumentPicker
							label={ __( 'Documents it can read', 'cortext' ) }
							documents={ roots }
							onAdd={ ( root ) =>
								setRoots( [ ...rootIds, root ] )
							}
							onRemove={ ( root ) =>
								setRoots(
									rootIds.filter( ( item ) => item !== root )
								)
							}
						/>
					) : null }
					<Button
						variant="secondary"
						size="compact"
						onClick={ () => {
							setIsChoosing( false );
							rowRef.current.focus();
						} }
					>
						{ __( 'Done', 'cortext' ) }
					</Button>
				</div>
			) : null }
		</li>
	);
}

function NavRow( { icon, title, detail, onClick } ) {
	return (
		<li>
			<Button className="cortext-ai-nav" onClick={ onClick }>
				<Icon icon={ icon } />
				<span>{ title }</span>
				<span className="cortext-ai-nav__detail">{ detail }</span>
				<Icon icon={ isRTL() ? chevronLeft : chevronRight } />
			</Button>
		</li>
	);
}

function NoApps( { onConnect } ) {
	return (
		<div className="cortext-ai-empty">
			<div className="cortext-ai-empty__tiles">
				{ [ 'claude', 'codex', 'other' ].map( ( app ) => (
					<span key={ app } className="cortext-ai-tile">
						<AppIcon app={ app } />
					</span>
				) ) }
			</div>
			<strong>{ __( 'No apps connected yet', 'cortext' ) }</strong>
			<p>
				{ __(
					'Connect one, then ask it about something you’ve written here.',
					'cortext'
				) }
			</p>
			<Button variant="primary" size="compact" onClick={ onConnect }>
				{ __( 'Connect an app', 'cortext' ) }
			</Button>
		</div>
	);
}

function AppList( { activity, connections, waiting, setView } ) {
	const { enabled, sessions, hidden, now } = activity;
	const rows = connections.filter(
		( connection ) => ! waiting.includes( connection )
	);
	const [ latest ] = withReads( sessions );
	let latestText = __( 'Nothing yet', 'cortext' );
	if ( latest ) {
		latestText = sprintf(
			/* translators: 1: AI app. 2: time, e.g. "2 hours ago". */
			__( '%1$s, %2$s', 'cortext' ),
			toolName(
				activity.connections.find(
					( { id } ) => id === latest.connection
				)
			),
			isReadingNow( latest, now )
				? __( 'now', 'cortext' )
				: ago( latest.last )
		);
	}
	return (
		<>
			{ enabled || rows.length > 0 ? (
				<section className="cortext-ai-section">
					<header>
						<Heading level={ 3 }>
							{ __( 'Apps', 'cortext' ) }
						</Heading>
						{ enabled && rows.length > 0 ? (
							<Button
								variant="secondary"
								size="compact"
								onClick={ () => setView( 'connect' ) }
							>
								{ __( 'Connect an app', 'cortext' ) }
							</Button>
						) : null }
					</header>
					{ rows.length > 0 ? (
						<ul
							className={ `cortext-ai-list${
								enabled ? '' : ' is-off'
							}` }
						>
							{ rows.map( ( connection ) => (
								<Connection
									key={ connection.id }
									connection={ connection }
									sessions={ sessions }
									now={ now }
									hiddenCount={ hidden.length }
									enabled={ enabled }
								/>
							) ) }
						</ul>
					) : (
						<NoApps onConnect={ () => setView( 'connect' ) } />
					) }
				</section>
			) : null }
			<ul className="cortext-ai-list">
				<NavRow
					icon={ unseen }
					title={ __( 'Hidden documents', 'cortext' ) }
					detail={ hidden.length }
					onClick={ () => setView( 'hidden' ) }
				/>
				<NavRow
					icon={ backup }
					title={ __( 'Activity', 'cortext' ) }
					detail={ latestText }
					onClick={ () => setView( 'activity' ) }
				/>
			</ul>
		</>
	);
}

function Connect( { activity, isAsking } ) {
	return (
		<ConnectApp command={ activity.command }>
			{ ( app ) => {
				const isConnected = activity.connections.some(
					( connection ) =>
						connection.state === 'allowed' &&
						appOf( connection ) === app.id
				);
				let title = sprintf(
					/* translators: %s: AI app. */
					__( 'Waiting for %s', 'cortext' ),
					app.name
				);
				if ( app.id === 'other' ) {
					title = __( 'Waiting for your app', 'cortext' );
				} else if ( isConnected ) {
					title = sprintf(
						/* translators: %s: AI app. */
						__( '%s is connected', 'cortext' ),
						app.name
					);
				}
				return (
					<div className="cortext-ai-wait" role="status">
						{ isAsking ? null : (
							<>
								<span
									className={ `cortext-ai-dot ${
										isConnected && app.id !== 'other'
											? 'is-on'
											: 'is-waiting'
									}` }
								/>
								<div>
									<strong>{ title }</strong>
									<p>
										{ isConnected && app.id !== 'other'
											? __(
													'Ask it about one of your documents.',
													'cortext'
											  )
											: __(
													'Ask it about one of your documents. Cortext will ask you here before it reads anything.',
													'cortext'
											  ) }
									</p>
								</div>
							</>
						) }
					</div>
				);
			} }
		</ConnectApp>
	);
}

function Hidden( { activity } ) {
	const { hidden } = activity;
	return (
		<>
			<AiDocumentPicker
				label={ __( 'Hide a document', 'cortext' ) }
				documents={ hidden }
				onAdd={ ( id ) => hideFromAi( id, true ) }
			/>
			{ hidden.length > 0 ? (
				<ul className="cortext-ai-list">
					{ hidden.map( ( { id, title } ) => (
						<li key={ id } className="cortext-ai-hidden">
							<Icon icon={ page } />
							<span>{ title }</span>
							<Button
								variant="tertiary"
								size="compact"
								aria-label={ sprintf(
									/* translators: %s: document title. */
									__( 'Stop hiding “%s”', 'cortext' ),
									title
								) }
								onClick={ () => hideFromAi( id, false ) }
							>
								{ __( 'Stop hiding', 'cortext' ) }
							</Button>
						</li>
					) ) }
				</ul>
			) : null }
		</>
	);
}

function dayOf( seconds ) {
	const day = ( date ) => dateI18n( 'Y-m-d', date );
	const date = new Date( seconds * 1000 );
	const yesterday = new Date();
	yesterday.setDate( yesterday.getDate() - 1 );
	if ( day( date ) === day( new Date() ) ) {
		return __( 'Today', 'cortext' );
	}
	return day( date ) === day( yesterday )
		? __( 'Yesterday', 'cortext' )
		: dateI18n( getSettings().formats.date, date );
}

function Activity( { activity } ) {
	const navigate = useNavigate();
	const sessions = withReads( activity.sessions );
	if ( sessions.length === 0 ) {
		return (
			<div className="cortext-ai-empty">
				<strong>{ __( 'Nothing yet', 'cortext' ) }</strong>
				<p>
					{ __(
						'What an app reads in Cortext will show here.',
						'cortext'
					) }
				</p>
			</div>
		);
	}
	const days = new Map();
	sessions.forEach( ( session ) => {
		const day = dayOf( session.last );
		days.set( day, [ ...( days.get( day ) ?? [] ), session ] );
	} );
	return (
		<>
			{ [ ...days ].map( ( [ day, list ] ) => (
				<section key={ day } className="cortext-ai-section">
					<Heading level={ 3 }>{ day }</Heading>
					<div className="cortext-ai-list">
						{ list.map( ( session ) => (
							<AiSession
								key={ session.id }
								level={ 4 }
								session={ session }
								connection={ activity.connections.find(
									( { id } ) => id === session.connection
								) }
								now={ activity.now }
								onOpen={ ( id ) =>
									navigate( {
										to: '/$',
										params: { _splat: String( id ) },
									} )
								}
							/>
						) ) }
					</div>
				</section>
			) ) }
			<div>
				<Button
					variant="secondary"
					size="compact"
					onClick={ clearActivity }
				>
					{ __( 'Clear activity', 'cortext' ) }
				</Button>
			</div>
		</>
	);
}

const VIEWS = {
	list: {
		title: () => __( 'Connected apps', 'cortext' ),
		intro: () =>
			__(
				'AI apps like Claude Code can connect to Cortext to read your documents, never to edit them.',
				'cortext'
			),
	},
	connect: {
		title: () => __( 'Connect an app', 'cortext' ),
		View: Connect,
	},
	hidden: {
		title: () => __( 'Hidden documents', 'cortext' ),
		intro: () =>
			__(
				'No app can find or read these, or anything inside them.',
				'cortext'
			),
		View: Hidden,
	},
	activity: {
		title: () => __( 'Activity', 'cortext' ),
		intro: () =>
			__(
				'The last 20 times an app read something, up to 30 days back. This list stays on your computer.',
				'cortext'
			),
		View: Activity,
	},
};

function switchHelp( enabled, isFirstTime ) {
	if ( enabled ) {
		return __(
			'Cortext asks you before a new app reads anything.',
			'cortext'
		);
	}
	return isFirstTime
		? __(
				'Nothing can connect until you turn this on. Cortext will ask you about each app first.',
				'cortext'
		  )
		: __(
				'No app can read anything, not even one that was reading. Your apps and hidden documents stay saved.',
				'cortext'
		  );
}

// The AI apps on this computer: whether they can read, how to connect one,
// what each can reach and what they read.
export default function AiToolsDesktop() {
	const activity = useAiActivity();
	const { createErrorNotice } = useDispatch( noticesStore );
	const [ view, setView ] = useState( 'list' );
	const headingRef = useRef( null );
	const focusedRef = useRef( null );

	// Whatever takes the focused control away sends the keyboard to the title.
	useEffect( () => {
		const heading = headingRef.current;
		if (
			heading &&
			focusedRef.current?.isConnected === false &&
			heading.ownerDocument.activeElement === heading.ownerDocument.body
		) {
			heading.focus();
		}
	}, [ activity, view ] );

	if ( ! activity ) {
		return <Spinner />;
	}
	const { enabled, sessions, hidden } = activity;
	// An app that can't be recognized again is only of use while it runs, and
	// one that never got an answer has nothing to keep while this is off.
	const connections = activity.connections.filter(
		( { id, isKnown, state } ) =>
			( isKnown && ( enabled || state !== 'waiting' ) ) ||
			sessions.some(
				( session ) => session.connection === id && session.isRunning
			)
	);
	const waiting = connections.filter( ( connection ) =>
		askingSession( connection, sessions )
	);
	const isFirstTime =
		! enabled && connections.length === 0 && hidden.length === 0;
	const { title, intro, View } = VIEWS[ view ];

	const turn = ( next ) =>
		turnAi( next ).catch( () =>
			createErrorNotice( __( "Couldn't save that change.", 'cortext' ), {
				id: 'cortext-ai-tools-failed',
				type: 'snackbar',
			} )
		);

	return (
		<div
			className="cortext-experiments-pane cortext-ai-tools-pane"
			onFocus={ ( event ) => {
				focusedRef.current = event.target;
			} }
		>
			<header className="cortext-ai-header">
				{ View ? (
					<Button
						size="compact"
						icon={ isRTL() ? chevronRight : chevronLeft }
						onClick={ () => setView( 'list' ) }
					>
						{ VIEWS.list.title() }
					</Button>
				) : null }
				<Heading ref={ headingRef } level={ 2 } tabIndex={ -1 }>
					{ title() }
				</Heading>
				{ intro ? (
					<Text
						className="cortext-experiments-pane__description"
						variant="muted"
					>
						{ intro() }
					</Text>
				) : null }
			</header>
			{ waiting.map( ( connection ) => (
				<AiApproval
					key={ connection.id }
					connection={ connection }
					session={ askingSession( connection, sessions ) }
					hiddenCount={ hidden.length }
					onAnswer={ () => view === 'connect' && setView( 'list' ) }
				/>
			) ) }
			{ View ? (
				<View activity={ activity } isAsking={ waiting.length > 0 } />
			) : (
				<AiSwitch
					enabled={ enabled }
					help={ switchHelp( enabled, isFirstTime ) }
					onChange={ turn }
				/>
			) }
			{ ! View && ! isFirstTime ? (
				<AppList
					activity={ activity }
					connections={ connections }
					waiting={ waiting }
					setView={ setView }
				/>
			) : null }
		</div>
	);
}
