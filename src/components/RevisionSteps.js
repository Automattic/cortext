import { Button } from '@wordpress/components';
import { useReducedMotion } from '@wordpress/compose';
import { useRef } from '@wordpress/element';
import { __, isRTL, sprintf } from '@wordpress/i18n';
import { chevronLeft, chevronRight } from '@wordpress/icons';

import { revisionIdentifier } from '../hooks/revisionProperties';
import {
	useRevisionAuthor,
	useRevisionControls,
	useRevisions,
} from '../hooks/useRevisions';
import { fullRevisionDate, revisionDayAndTime } from '../utils/revisionDate';
import { findCanvasFrame } from './canvasFrame';

/**
 * Where the open version is among the document's versions.
 *
 * @param {Object} args
 * @param {number} args.postId   Document ID.
 * @param {string} args.postType Document post type.
 * @return {?Object} Who saved it and when, its position as text, whether it's
 *                   the current one, and the IDs of the versions on either
 *                   side. Null until it's in the list.
 */
export function useOpenVersion( { postId, postType } ) {
	const { currentRevisionId } = useRevisionControls( { postId, postType } );
	const { data, revisionKey } = useRevisions( postType, postId );
	const idAt = ( index ) => revisionIdentifier( data[ index ], revisionKey );
	const index = data.findIndex(
		( _, position ) => idAt( position ) === currentRevisionId
	);
	const { user } = useRevisionAuthor( data[ index ]?.author );
	if ( index < 0 ) {
		return null;
	}
	return {
		author: user?.name || __( 'Unknown author', 'cortext' ),
		date: data[ index ].modified ?? data[ index ].date,
		position: sprintf(
			/* translators: 1: position of a version, counting from the first one. 2: how many versions the document has. */
			__( 'Version %1$d of %2$d', 'cortext' ),
			data.length - index,
			data.length
		),
		isCurrent: index === 0,
		olderId: idAt( index + 1 ),
		newerId: idAt( index - 1 ),
	};
}

/**
 * On a phone, who saved the open version and when, and the way to the ones
 * before and after it.
 *
 * @param {Object}   props
 * @param {Object}   props.version        From `useOpenVersion`.
 * @param {?string}  props.note           What sets the version apart, if
 *                                        anything does.
 * @param {Function} props.selectRevision Opens a version.
 */
export default function RevisionSteps( { version, note, selectRevision } ) {
	const isReducedMotion = useReducedMotion();
	const textRef = useRef();
	const { author, date, olderId, newerId } = version;

	const goTo = ( id, isOlder ) => {
		selectRevision( id );
		if ( isReducedMotion ) {
			return;
		}
		// An older version comes from the side of its button.
		const from = isOlder === isRTL() ? 24 : -24;
		[ textRef.current, findCanvasFrame( textRef.current ) ].forEach(
			( element ) =>
				element?.animate(
					[
						{ opacity: 0, transform: `translateX(${ from }px)` },
						{ opacity: 1, transform: 'none' },
					],
					{ duration: 240, easing: 'ease-out' }
				)
		);
	};

	return (
		<>
			<Button
				icon={ isRTL() ? chevronRight : chevronLeft }
				aria-label={ __( 'Older version', 'cortext' ) }
				accessibleWhenDisabled
				disabled={ ! olderId }
				onClick={ () => goTo( olderId, true ) }
			>
				<span>{ __( 'Older', 'cortext' ) }</span>
			</Button>
			<span ref={ textRef } className="cortext-revision-steps__text">
				<span className="cortext-revision-steps__author">
					{ author }
				</span>
				<span
					className="cortext-revision-steps__date"
					title={ fullRevisionDate( date ) }
				>
					{ note ? `${ note } · ` : null }
					{ revisionDayAndTime( date ) }
				</span>
			</span>
			<Button
				icon={ isRTL() ? chevronLeft : chevronRight }
				iconPosition="right"
				aria-label={ __( 'Newer version', 'cortext' ) }
				accessibleWhenDisabled
				disabled={ ! newerId }
				onClick={ () => goTo( newerId, false ) }
			>
				<span>{ __( 'Newer', 'cortext' ) }</span>
			</Button>
		</>
	);
}
