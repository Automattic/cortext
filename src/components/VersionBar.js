import { Button } from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import { __, sprintf } from '@wordpress/i18n';

import './VersionBar.scss';

import DocumentBar from './DocumentBar';
import usePhoneScreen from '../hooks/usePhoneScreen';
import { useRevisionControls } from '../hooks/useRevisions';
import { fullRevisionDate, shortRevisionDate } from '../utils/revisionDate';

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
						variant="tertiary"
						size="compact"
						onClick={ () => toggleDiff() }
					>
						{ isShowingRevisionDiff
							? __( 'Hide changes', 'cortext' )
							: __( 'Show changes', 'cortext' ) }
					</Button>
				) : null }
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
 * The bar over a version open from History: which one it is, whether its
 * changes are marked, and the ways out, restoring it or not. A phone has them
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
