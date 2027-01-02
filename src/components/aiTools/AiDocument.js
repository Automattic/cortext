import { PanelBody, ToggleControl } from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import useAiActivity, {
	fetchHiddenWith,
	hideFromAi,
	isReadingNow,
} from '../../hooks/useAiActivity';
import { hasAiActivity } from '../../settings';
import { ago, toolName } from './toolNames';

import './AiActivity.scss';

const connectionOf = ( activity, session ) =>
	activity.connections.find( ( { id } ) => id === session.connection );

// Says that an AI app has just opened the document on screen.
export function AiReadingNow( { postId } ) {
	const activity = useAiActivity();
	const session = activity?.sessions.find(
		( candidate ) =>
			isReadingNow( candidate, activity.now ) &&
			candidate.opened[ 0 ]?.id === postId
	);
	if ( ! session ) {
		return null;
	}
	return (
		<span className="cortext-ai-reading" role="status">
			<span className="cortext-ai-dot is-reading" />
			{ sprintf(
				/* translators: %s: AI app. */
				__( '%s is reading this', 'cortext' ),
				toolName( connectionOf( activity, session ) )
			) }
		</span>
	);
}

// A document inside a hidden one is hidden too, and can't be shown on its own.
function HideFromAi( { postId, hidden } ) {
	const hiddenIds = hidden.map( ( { id } ) => id ).join();
	// Undefined until it's known.
	const [ hiddenWith, setHiddenWith ] = useState();
	useEffect( () => {
		if ( ! hiddenIds ) {
			setHiddenWith( null );
			return;
		}
		let isCurrent = true;
		const show = ( document ) => isCurrent && setHiddenWith( document );
		fetchHiddenWith( postId ).then( show, () => show( null ) );
		return () => {
			isCurrent = false;
		};
	}, [ postId, hiddenIds ] );

	return (
		<ToggleControl
			label={ __( 'Hide from AI apps', 'cortext' ) }
			help={
				hiddenWith
					? sprintf(
							/* translators: %s: document title. */
							__( 'Hidden because “%s” is hidden.', 'cortext' ),
							hiddenWith.title
					  )
					: __( 'Also hides the documents inside it.', 'cortext' )
			}
			checked={
				!! hiddenWith || hidden.some( ( { id } ) => id === postId )
			}
			disabled={ hiddenWith !== null }
			onChange={ ( isHidden ) => hideFromAi( postId, isHidden ) }
			__nextHasNoMarginBottom
		/>
	);
}

// In the document's details: whether AI apps can read it, and which did.
export function AiDocumentPanel( { postId } ) {
	const activity = useAiActivity();
	if ( ! hasAiActivity() || ! activity ) {
		return null;
	}
	const reads = new Map();
	activity.sessions.forEach( ( session ) => {
		const read = session.opened.find( ( { id } ) => id === postId );
		const name = toolName( connectionOf( activity, session ) );
		if ( read && ! ( reads.get( name ) >= read.at ) ) {
			reads.set( name, read.at );
		}
	} );
	return (
		<PanelBody title={ __( 'AI apps', 'cortext' ) } initialOpen={ false }>
			<div className="cortext-document-inspector__tools">
				<HideFromAi
					key={ postId }
					postId={ postId }
					hidden={ activity.hidden }
				/>
				{ [ ...reads ].map( ( [ name, at ] ) => (
					<p
						key={ name }
						className="cortext-document-inspector__help"
					>
						{ sprintf(
							/* translators: 1: AI app. 2: time, e.g. "2 hours ago". */
							__( '%1$s read it %2$s', 'cortext' ),
							name,
							ago( at )
						) }
					</p>
				) ) }
			</div>
		</PanelBody>
	);
}
