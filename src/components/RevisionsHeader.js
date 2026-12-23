import { Button } from '@wordpress/components';
import { useViewportMatch } from '@wordpress/compose';
import { useDispatch, useSelect } from '@wordpress/data';
import { __ } from '@wordpress/i18n';
import { backup, cog, seen, unseen } from '@wordpress/icons';
import { store as interfaceStore } from '@wordpress/interface';

import {
	READ_ONLY_ARCHIVED,
	READ_ONLY_FROZEN,
	READ_ONLY_TRASHED,
} from '../documents/readOnly';
import useInspectorScope, {
	getInspectorScope,
} from '../hooks/useInspectorScope';
import { useRevisionControls } from '../hooks/useRevisions';
import { fullRevisionDate, shortRevisionDate } from '../utils/revisionDate';
import {
	DOCUMENT_INSPECTOR,
	REVISION_HISTORY_PANEL,
} from './editorPanelConstants';

export default function RevisionsHeader( {
	isReadOnly = false,
	postId,
	postType,
} ) {
	const activeArea = useSelect(
		( select ) =>
			select( interfaceStore ).getActiveComplementaryArea(
				getInspectorScope( select )
			),
		[]
	);
	const scope = useInspectorScope();
	const { enableComplementaryArea, disableComplementaryArea } =
		useDispatch( interfaceStore );
	const isSidebarOpen =
		activeArea === REVISION_HISTORY_PANEL ||
		activeArea === DOCUMENT_INSPECTOR;
	const {
		canRestore,
		currentRevision,
		exitRevisions,
		isCurrentVersion,
		isDirty,
		isPostLocked,
		isRestoring,
		isSaving,
		isShowingRevisionDiff,
		readOnlyState,
		restoreRevision,
		toggleDiff,
	} = useRevisionControls( { isReadOnly, postId, postType } );
	const revisionDate = currentRevision?.modified ?? currentRevision?.date;

	// Why Restore is unavailable, if it is.
	let restoreReason;
	if ( isCurrentVersion ) {
		restoreReason = __( 'This is the current version.', 'cortext' );
	} else if ( readOnlyState === READ_ONLY_TRASHED ) {
		restoreReason = __(
			'Take this document out of Trash before restoring a version.',
			'cortext'
		);
	} else if ( readOnlyState === READ_ONLY_ARCHIVED ) {
		restoreReason = __(
			'Unarchive this document before restoring a version.',
			'cortext'
		);
	} else if ( readOnlyState === READ_ONLY_FROZEN ) {
		restoreReason = __(
			'Unlock this document before restoring a version.',
			'cortext'
		);
	} else if ( isReadOnly || isPostLocked ) {
		restoreReason = __(
			'This document is read-only. Resolve the editing lock before restoring a version.',
			'cortext'
		);
	} else if ( isDirty || isSaving ) {
		restoreReason = __(
			'Save your changes first, then restore the version.',
			'cortext'
		);
	}

	// On a narrow screen the versions cover the one on screen, so this is the
	// way back to them.
	const isNarrow = useViewportMatch( 'medium', '<' );
	let sidebarLabel = isSidebarOpen
		? __( 'Hide sidebar', 'cortext' )
		: __( 'Show sidebar', 'cortext' );
	if ( isNarrow ) {
		sidebarLabel = __( 'History', 'cortext' );
	}

	return (
		<div className="cortext-revisions-header">
			<div className="cortext-revisions-header__tools">
				<Button
					icon={ isNarrow ? backup : cog }
					label={ sidebarLabel }
					isPressed={ isSidebarOpen }
					onClick={ () =>
						isSidebarOpen
							? disableComplementaryArea( scope )
							: enableComplementaryArea(
									scope,
									REVISION_HISTORY_PANEL
							  )
					}
					size="compact"
				/>
				<Button
					icon={ isShowingRevisionDiff ? unseen : seen }
					label={
						isShowingRevisionDiff
							? __( 'Hide changes', 'cortext' )
							: __( 'Show changes', 'cortext' )
					}
					isPressed={ isShowingRevisionDiff }
					onClick={ () => toggleDiff() }
					size="compact"
				/>
			</div>
			{ revisionDate ? (
				<span
					className="cortext-revisions-header__label"
					title={ fullRevisionDate( revisionDate ) }
				>
					{ shortRevisionDate( revisionDate ) }
				</span>
			) : null }
			<div className="cortext-revisions-header__actions">
				<Button
					className="cortext-revisions-header__exit"
					variant="secondary"
					onClick={ exitRevisions }
					size="compact"
				>
					{ __( 'Exit', 'cortext' ) }
				</Button>
				<Button
					className="cortext-revisions-header__restore"
					// The name stays "Restore"; when it's unavailable, the
					// reason is its description and tooltip.
					label={ __( 'Restore', 'cortext' ) }
					description={ restoreReason }
					showTooltip
					accessibleWhenDisabled
					variant="primary"
					isBusy={ isRestoring }
					disabled={ ! canRestore || isRestoring }
					// The notice it raises offers Undo, and a failure raises
					// its own error notice.
					onClick={ () => restoreRevision().catch( () => {} ) }
					size="compact"
				>
					{ __( 'Restore', 'cortext' ) }
				</Button>
			</div>
		</div>
	);
}
