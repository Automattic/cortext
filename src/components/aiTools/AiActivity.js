import { useNavigate, useParams } from '@tanstack/react-router';
import { speak } from '@wordpress/a11y';
import { Button, Popover } from '@wordpress/components';
import { useEffect, useRef, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { closeSmall } from '@wordpress/icons';

import useAiActivity, {
	askingSession,
	isReadingNow,
} from '../../hooks/useAiActivity';
import { SETTINGS_AI_TOOLS_URI } from '../../router/useResolveEntity';
import AiApproval from './AiApproval';
import AiSession from './AiSession';
import { toolName } from './toolNames';

import './AiActivity.scss';

const SESSIONS_SHOWN = 4;

// The one line the sidebar shows, the most pressing first.
function summarize( { waiting, running, byId, now } ) {
	if ( waiting.length > 0 ) {
		return {
			title: sprintf(
				/* translators: %s: AI app. */
				__( '%s wants to connect', 'cortext' ),
				toolName( waiting[ 0 ] )
			),
			detail: __( 'Waiting for your answer', 'cortext' ),
			state: 'is-asking',
		};
	}
	const reading = running.find( ( session ) => isReadingNow( session, now ) );
	if ( reading ) {
		const title = reading.opened[ 0 ]?.title;
		return {
			title: toolName( byId[ reading.connection ] ),
			detail: title
				? sprintf(
						/* translators: %s: document title. */
						__( 'Reading “%s”', 'cortext' ),
						title
				  )
				: __( 'Searching', 'cortext' ),
			state: 'is-reading',
		};
	}
	return {
		title:
			running.length === 1
				? toolName( byId[ running[ 0 ].connection ] )
				: sprintf(
						/* translators: %d: number of AI apps. */
						__( '%d AI apps', 'cortext' ),
						running.length
				  ),
		detail: __( 'Connected', 'cortext' ),
		state: 'is-on',
	};
}

// Shows in the sidebar while an AI app is connected or needs an answer, and
// opens what the apps are doing.
export default function AiActivity( { collapsed } ) {
	const navigate = useNavigate();
	const activity = useAiActivity();
	const anchorRef = useRef( null );
	const panelRef = useRef( null );
	// 'asked' when an app's question opened it, 'opened' when the person did.
	const [ opened, setOpened ] = useState( null );
	const isOpen = opened !== null;
	const close = () => setOpened( null );
	// The settings page has the same question.
	const isInSettings =
		useParams( { strict: false } )._splat === SETTINGS_AI_TOOLS_URI;

	const isOn = activity?.enabled ?? false;
	useEffect( () => {
		if ( ! isOn ) {
			setOpened( null );
		}
	}, [ isOn ] );

	const connections = activity?.connections ?? [];
	const sessions = activity?.sessions ?? [];
	const now = activity?.now ?? 0;
	const byId = Object.fromEntries(
		connections.map( ( connection ) => [ connection.id, connection ] )
	);
	const running = sessions.filter(
		( session ) => session.isRunning && ! session.isStopped
	);
	const waiting = connections.filter( ( connection ) =>
		askingSession( connection, sessions )
	);
	const firstWaiting = waiting[ 0 ];
	const firstWaitingId = firstWaiting?.id;
	const question = firstWaiting ? toolName( firstWaiting ) : '';
	useEffect( () => {
		// An answer takes its buttons away, and the keyboard's place with them.
		if (
			panelRef.current?.ownerDocument.activeElement?.matches( 'body' ) &&
			panelRef.current.dataset.opened === 'opened'
		) {
			panelRef.current.focus();
		}
		if ( ! firstWaitingId ) {
			return;
		}
		if ( ! isInSettings ) {
			setOpened( ( current ) => current ?? 'asked' );
		}
		speak(
			sprintf(
				/* translators: %s: AI app. */
				__(
					'%s wants to read your documents. Answer from Activity, at the end of the sidebar.',
					'cortext'
				),
				question
			),
			'assertive'
		);
	}, [ firstWaitingId, isInSettings, question ] );

	const summary =
		running.length > 0
			? summarize( { waiting, running, byId, now } )
			: {
					title: __( 'AI apps', 'cortext' ),
					detail: __( 'None reading now', 'cortext' ),
					state: '',
			  };
	const open = ( uri ) => {
		close();
		navigate( { to: '/$', params: { _splat: String( uri ) } } );
	};

	if ( running.length === 0 && ! isOpen ) {
		return null;
	}

	return (
		<>
			<Button
				ref={ anchorRef }
				className={ `cortext-ai-status ${ summary.state }` }
				aria-expanded={ isOpen }
				label={ `${ summary.title }. ${ summary.detail }` }
				showTooltip={ collapsed }
				// The question doesn't take the focus, so the first press does.
				onClick={ () =>
					setOpened( opened === 'opened' ? null : 'opened' )
				}
			>
				<span className={ `cortext-ai-dot ${ summary.state }` } />
				{ ! collapsed ? (
					<span className="cortext-ai-status__text">
						<span>{ summary.title }</span>
						<span>{ summary.detail }</span>
					</span>
				) : null }
			</Button>
			{ isOpen ? (
				<Popover
					key={ opened }
					ref={ panelRef }
					role="dialog"
					data-opened={ opened }
					aria-label={ __( 'Activity', 'cortext' ) }
					anchor={ anchorRef.current }
					placement="right-end"
					offset={ 8 }
					focusOnMount={
						opened === 'opened' ? 'firstElement' : false
					}
					className="cortext-ai-panel"
					onClose={ close }
					// A question stays until it's answered or closed.
					onFocusOutside={ () => waiting.length === 0 && close() }
				>
					<div className="cortext-ai-panel__header">
						<h2>{ __( 'Activity', 'cortext' ) }</h2>
						<Button
							variant="link"
							onClick={ () => open( SETTINGS_AI_TOOLS_URI ) }
						>
							{ __( 'Settings', 'cortext' ) }
						</Button>
						<Button
							size="small"
							icon={ closeSmall }
							label={ __( 'Close', 'cortext' ) }
							onClick={ close }
						/>
					</div>
					{ waiting.map( ( connection ) => (
						<AiApproval
							key={ connection.id }
							connection={ connection }
							session={ askingSession( connection, sessions ) }
							hiddenCount={ activity.hidden.length }
						/>
					) ) }
					{ sessions
						.filter(
							( session ) =>
								! waiting.some(
									( { id } ) => id === session.connection
								)
						)
						.slice( 0, SESSIONS_SHOWN )
						.map( ( session ) => (
							<AiSession
								key={ session.id }
								session={ session }
								connection={ byId[ session.connection ] }
								now={ now }
								onOpen={ open }
							/>
						) ) }
				</Popover>
			) : null }
		</>
	);
}
