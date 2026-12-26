import { Button } from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import { useRef } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { seen, unseen } from '@wordpress/icons';

import './VersionBar.scss';

import DocumentBar from './DocumentBar';
import RevisionArrows from './RevisionArrows';
import { useVersionChanges } from './RevisionBar';
import usePhoneScreen from '../hooks/usePhoneScreen';
import { useRevisionControls } from '../hooks/useRevisions';
import { fullRevisionDate, shortRevisionDate } from '../utils/revisionDate';

// Nothing covers the canvas here: the bar is above it.
const NO_COVER = { current: null };

/**
 * The way between the open version's changes, and which one the reader is at.
 * Its room is there from the start, whatever the version changed, so the bar
 * doesn't wrap, and push the document down, once the changes are found.
 *
 * @param {Object} props
 * @param {number} props.postId   Document ID.
 * @param {string} props.postType Document post type.
 */
function VersionChanges( { postId, postType } ) {
	const anchorRef = useRef();
	const { isShowingRevisionDiff, previousRevision } = useRevisionControls( {
		postId,
		postType,
	} );
	const { stops, index, goTo } = useVersionChanges( {
		postId,
		postType,
		anchorRef,
		coverRef: NO_COVER,
		isListOpen: false,
	} );
	const count = stops?.length ?? 0;
	const total = Math.max( count, 1 );
	return (
		<>
			<span ref={ anchorRef } hidden />
			{ isShowingRevisionDiff && previousRevision ? (
				<div
					className="cortext-version-bar__arrows"
					role="group"
					aria-label={ __( 'Changes in this version', 'cortext' ) }
					style={ count ? undefined : { visibility: 'hidden' } }
				>
					<RevisionArrows
						index={ index }
						count={ count }
						goTo={ goTo }
						size="compact"
					/>
					<span className="cortext-version-bar__position">
						<span aria-hidden="true">
							{ sprintf(
								/* translators: 1: position of a change in a version. 2: how many changes the version has. */
								__( '%1$d of %2$d', 'cortext' ),
								index + 1,
								total
							) }
						</span>
						{ /* Covers the short one when there's room for it. */ }
						<span className="cortext-version-bar__position-full">
							<span>
								{ sprintf(
									/* translators: 1: position of a change in a version. 2: how many changes the version has. */
									_n(
										'%1$d of %2$d change',
										'%1$d of %2$d changes',
										total,
										'cortext'
									),
									index + 1,
									total
								) }
							</span>
						</span>
					</span>
				</div>
			) : null }
		</>
	);
}

function OpenVersionBar( { isReadOnly, postId, postType } ) {
	const reasonId = useInstanceId(
		OpenVersionBar,
		'cortext-version-bar-reason'
	);
	const {
		canRestore,
		currentRevision,
		exitRevisions,
		isCurrentVersion,
		isRestoring,
		isShowingRevisionDiff,
		previousRevision,
		restoreReason,
		restoreRevision,
		toggleDiff,
	} = useRevisionControls( { isReadOnly, postId, postType } );

	const date = currentRevision?.modified ?? currentRevision?.date;
	let name = null;
	if ( isCurrentVersion ) {
		name = __( 'Current version', 'cortext' );
	} else if ( date ) {
		name = sprintf(
			/* translators: %s: when the version was saved, e.g. "Dec 13, 2:11 PM". */
			__( 'Version from %s', 'cortext' ),
			shortRevisionDate( date )
		);
	}

	return (
		<DocumentBar className="cortext-version-bar">
			<div className="cortext-version-bar__version">
				<p
					className="cortext-document-bar__message"
					title={ date ? fullRevisionDate( date ) : undefined }
				>
					{ name }
				</p>
				{ /* The first version has nothing to compare with. */ }
				{ previousRevision ? (
					<Button
						className="cortext-version-bar__changes"
						icon={ isShowingRevisionDiff ? unseen : seen }
						variant="tertiary"
						size="compact"
						onClick={ () => toggleDiff() }
					>
						{ isShowingRevisionDiff
							? __( 'Hide changes', 'cortext' )
							: __( 'Show changes', 'cortext' ) }
					</Button>
				) : null }
				<VersionChanges postId={ postId } postType={ postType } />
			</div>
			<div className="cortext-version-bar__actions">
				{ isCurrentVersion ? null : (
					<>
						{ restoreReason ? (
							<p
								id={ reasonId }
								className="cortext-version-bar__reason"
							>
								{ restoreReason }
							</p>
						) : null }
						<Button
							variant="primary"
							size="compact"
							aria-describedby={
								restoreReason ? reasonId : undefined
							}
							accessibleWhenDisabled
							isBusy={ isRestoring }
							disabled={ ! canRestore || isRestoring }
							// The notice it raises offers Undo, and a failure
							// raises its own error notice.
							onClick={ () =>
								restoreRevision().catch( () => {} )
							}
						>
							{ __( 'Restore this version', 'cortext' ) }
						</Button>
					</>
				) }
				<Button
					variant="secondary"
					size="compact"
					onClick={ exitRevisions }
				>
					{ __( 'Exit', 'cortext' ) }
				</Button>
			</div>
		</DocumentBar>
	);
}

/**
 * The bar over a version open from History: which one it is, its changes
 * and the way between them, and the ways out, restoring it or not. A phone has them
 * in the top bar instead (see `RevisionsHeader`).
 *
 * @param {Object}  props
 * @param {boolean} props.isReadOnly Whether the document can't be edited.
 * @param {number}  props.postId     Document ID.
 * @param {string}  props.postType   Document post type.
 */
export default function VersionBar( { isReadOnly, postId, postType } ) {
	const isPhone = usePhoneScreen();
	const { isRevisionsMode } = useRevisionControls( { postId, postType } );
	// It goes with the version, so the notice a restore leaves can undo it
	// while the document saves.
	return isRevisionsMode && ! isPhone ? (
		<OpenVersionBar
			isReadOnly={ isReadOnly }
			postId={ postId }
			postType={ postType }
		/>
	) : null;
}
