import { PanelBody, ToggleControl } from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';

import useAiActivity, {
	hideFromAi,
	isReadingNow,
} from '../../hooks/useAiActivity';
import { hasAiActivity } from '../../settings';
import { ago, toolName } from './toolNames';

import './AiActivity.scss';

const connectionOf = ( activity, session ) =>
	activity.connections.find( ( { id } ) => id === session.connection );

// Says that an AI tool has just opened the document on screen.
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
				/* translators: %s: AI tool. */
				__( '%s is reading this', 'cortext' ),
				toolName( connectionOf( activity, session ) )
			) }
		</span>
	);
}

// In the document's details: whether AI tools can read it, and which did.
export function AiDocumentPanel( { postId } ) {
	const activity = useAiActivity();
	if ( ! hasAiActivity() || ! activity ) {
		return null;
	}
	const isHidden = activity.hidden.some( ( { id } ) => id === postId );
	const reads = new Map();
	activity.sessions.forEach( ( session ) => {
		const read = session.opened.find( ( { id } ) => id === postId );
		const name = toolName( connectionOf( activity, session ) );
		if ( read && ! ( reads.get( name ) >= read.at ) ) {
			reads.set( name, read.at );
		}
	} );
	return (
		<PanelBody title={ __( 'AI tools', 'cortext' ) } initialOpen={ false }>
			<div className="cortext-document-inspector__tools">
				<ToggleControl
					label={ __( 'Hide from AI tools', 'cortext' ) }
					help={ __(
						'Also hides the documents inside it.',
						'cortext'
					) }
					checked={ isHidden }
					onChange={ ( hidden ) => hideFromAi( postId, hidden ) }
					__nextHasNoMarginBottom
				/>
				{ [ ...reads ].map( ( [ name, at ] ) => (
					<p
						key={ name }
						className="cortext-document-inspector__help"
					>
						{ sprintf(
							/* translators: 1: AI tool. 2: time, e.g. "2 hours ago". */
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
