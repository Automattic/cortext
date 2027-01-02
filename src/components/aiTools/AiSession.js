import { Button } from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';

import { isReadingNow, updateSession } from '../../hooks/useAiActivity';
import { ago, toolName } from './toolNames';

const OPENED_SHOWN = 4;

function sessionState( session, now, isAsking ) {
	if ( session.isStopped ) {
		return __( 'Stopped', 'cortext' );
	}
	if ( isAsking ) {
		return __( 'Waiting for your answer', 'cortext' );
	}
	if ( isReadingNow( session, now ) ) {
		return __( 'Reading now', 'cortext' );
	}
	if ( session.isRunning ) {
		return __( 'Connected', 'cortext' );
	}
	return ago( session.last );
}

// What one conversation with an AI app did in Cortext.
export default function AiSession( {
	session,
	connection,
	now,
	onOpen,
	level = 3,
} ) {
	const Title = `h${ level }`;
	const Subtitle = `h${ level + 1 }`;
	const [ isExpanded, setIsExpanded ] = useState( false );
	const { opened, rows, found, searches, collections } = session;
	const shown = isExpanded ? opened : opened.slice( 0, OPENED_SHOWN );
	const isAsking =
		session.isRunning &&
		! session.isOnce &&
		connection?.state === 'waiting';
	const isReading = ! isAsking && isReadingNow( session, now );

	const details = [
		searches.length > 0
			? sprintf(
					/* translators: %s: search words. */
					__( 'Searched for %s', 'cortext' ),
					searches
						.slice( 0, 3 )
						.map( ( search ) => `“${ search }”` )
						.join( ', ' )
			  )
			: null,
		rows > 0
			? sprintf(
					/* translators: %d: number of documents. */
					_n(
						'Saw the title and properties of %d more document',
						'Saw the titles and properties of %d more documents',
						rows,
						'cortext'
					),
					rows
			  )
			: null,
		found > 0
			? sprintf(
					/* translators: %d: number of documents. */
					_n(
						'Saw the title and a few lines of %d more document',
						'Saw the titles and a few lines of %d more documents',
						found,
						'cortext'
					),
					found
			  )
			: null,
		collections > 0
			? sprintf(
					/* translators: %d: number of collections. */
					_n(
						'Saw the name of %d collection',
						'Saw the names of %d collections',
						collections,
						'cortext'
					),
					collections
			  )
			: null,
	].filter( Boolean );

	return (
		<article className="cortext-ai-session">
			<header>
				<span
					className={ `cortext-ai-dot${
						isReading ? ' is-reading' : ''
					}${
						session.isRunning && ! session.isStopped ? ' is-on' : ''
					}` }
				/>
				<Title>{ toolName( connection ) }</Title>
				<span className="cortext-ai-session__when">
					{ [ session.folder, sessionState( session, now, isAsking ) ]
						.filter( Boolean )
						.join( ' · ' ) }
				</span>
				{ session.isRunning && ! session.isStopped ? (
					<Button
						variant="secondary"
						size="small"
						aria-label={ sprintf(
							/* translators: %s: AI app. */
							__( 'Stop %s', 'cortext' ),
							toolName( connection )
						) }
						onClick={ () =>
							updateSession( session.id, { stopped: true } )
						}
					>
						{ __( 'Stop', 'cortext' ) }
					</Button>
				) : null }
			</header>
			{ opened.length > 0 ? (
				<>
					<Subtitle>{ __( 'Read', 'cortext' ) }</Subtitle>
					<ul>
						{ shown.map( ( { id, title, at } ) => (
							<li key={ id }>
								<Button
									variant="link"
									onClick={ () => onOpen( id ) }
								>
									{ title }
								</Button>
								<span className="cortext-ai-session__when">
									{ ago( at ) }
								</span>
							</li>
						) ) }
					</ul>
					{ opened.length > shown.length ? (
						<Button
							variant="link"
							onClick={ () => setIsExpanded( true ) }
						>
							{ sprintf(
								/* translators: %d: number of documents. */
								__( 'Show %d more', 'cortext' ),
								opened.length - shown.length
							) }
						</Button>
					) : null }
				</>
			) : null }
			{ details.map( ( detail ) => (
				<p key={ detail }>{ detail }</p>
			) ) }
			{ opened.length + details.length === 0 ? (
				<p>{ __( 'Hasn’t read anything.', 'cortext' ) }</p>
			) : null }
			{ session.isStopped ? (
				<p>
					{ __(
						'It can’t read anything else here. What it had already read stays in its conversation.',
						'cortext'
					) }
				</p>
			) : null }
		</article>
	);
}
