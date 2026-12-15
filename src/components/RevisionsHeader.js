import {
	Button,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalConfirmDialog as ConfirmDialog,
} from '@wordpress/components';
import { useDispatch, useSelect } from '@wordpress/data';
import { createInterpolateElement, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { cog, seen, unseen } from '@wordpress/icons';
import { store as interfaceStore } from '@wordpress/interface';

import {
	READ_ONLY_ARCHIVED,
	READ_ONLY_FROZEN,
	READ_ONLY_TRASHED,
} from '../documents/readOnly';
import { useRestoreChanges } from './RevisionRestoreChanges';
import { useRevisionControls } from '../hooks/useRevisions';
import { fullRevisionDate, shortRevisionDate } from '../utils/revisionDate';
import {
	DOCUMENT_INSPECTOR,
	INSPECTOR_SCOPE,
	REVISION_HISTORY_PANEL,
} from './editorPanelConstants';

const RESTORE_SUMMARY_LIMIT = 3;

function valueOrEmpty( value ) {
	return value === '' || value === null || value === undefined
		? __( 'Empty', 'cortext' )
		: value;
}

// One property a restore changes: its value now and after, or only that it
// changes, as `propertyChange()` describes it.
function RestoreChange( { change } ) {
	const label = <span>{ change.field.label }</span>;
	if ( change.note ) {
		return createInterpolateElement(
			/* translators: "<label />" is the property name, "<note />" says it changes. */
			__( '<label />: <note />', 'cortext' ),
			{ label, note: <span>{ change.note }</span> }
		);
	}
	return createInterpolateElement(
		/* translators: "<label />" is the property name, "<before />" its value now, "<after />" its value after restoring. */
		__( '<label />: <before /> → <after />', 'cortext' ),
		{
			label,
			before: <span>{ valueOrEmpty( change.before ) }</span>,
			after: <span>{ valueOrEmpty( change.after ) }</span>,
		}
	);
}

// What the restore will overwrite, named where the decision is made: a few
// properties with their values now and after, and how many more.
function RestoreSummary( { changes } ) {
	if ( changes.length === 0 ) {
		return null;
	}
	const shown = changes.slice( 0, RESTORE_SUMMARY_LIMIT );
	const more = changes.length - shown.length;
	// The dialog wraps its message in an inline element, so this is built of
	// spans laid out as blocks.
	return (
		<span className="cortext-revisions-header__restore-summary">
			<span>{ __( 'This will change:', 'cortext' ) }</span>
			{ shown.map( ( change ) => (
				<span
					key={ change.field.id }
					className="cortext-revisions-header__restore-change"
				>
					<RestoreChange change={ change } />
				</span>
			) ) }
			{ more > 0 ? (
				<span>
					{ sprintf(
						/* translators: %d: number of other properties a restore would change. */
						_n(
							'And %d more property.',
							'And %d more properties.',
							more,
							'cortext'
						),
						more
					) }
				</span>
			) : null }
		</span>
	);
}

export default function RevisionsHeader( {
	isReadOnly = false,
	postId,
	postType,
} ) {
	const [ isConfirming, setIsConfirming ] = useState( false );
	const activeArea = useSelect(
		( select ) =>
			select( interfaceStore ).getActiveComplementaryArea(
				INSPECTOR_SCOPE
			),
		[]
	);
	const { enableComplementaryArea, disableComplementaryArea } =
		useDispatch( interfaceStore );
	const isSidebarOpen =
		activeArea === REVISION_HISTORY_PANEL ||
		activeArea === DOCUMENT_INSPECTOR;
	const { changes: restoreChanges } = useRestoreChanges();
	const {
		canRestore,
		currentRevision,
		exitRevisions,
		isDirty,
		isPostLocked,
		isRestoring,
		isSaving,
		isShowingRevisionDiff,
		readOnlyState,
		restoreRevision,
		toggleDiff,
	} = useRevisionControls( { isReadOnly, postId, postType } );
	const revisionDate = currentRevision?.date ?? currentRevision?.modified;

	let restoreReason = __( 'Restore revision', 'cortext' );
	if ( readOnlyState === READ_ONLY_TRASHED ) {
		restoreReason = __(
			'Take this document out of Trash before restoring a revision.',
			'cortext'
		);
	} else if ( readOnlyState === READ_ONLY_ARCHIVED ) {
		restoreReason = __(
			'Unarchive this document before restoring a revision.',
			'cortext'
		);
	} else if ( readOnlyState === READ_ONLY_FROZEN ) {
		restoreReason = __(
			'Unlock this document before restoring a revision.',
			'cortext'
		);
	} else if ( isReadOnly || isPostLocked ) {
		restoreReason = __(
			'This document is read-only. Resolve the editing lock before restoring a revision.',
			'cortext'
		);
	} else if ( isDirty || isSaving ) {
		restoreReason = __(
			'Save your changes first, then restore the revision.',
			'cortext'
		);
	}

	return (
		<div className="cortext-revisions-header">
			<div className="cortext-revisions-header__tools">
				<Button
					icon={ cog }
					label={
						isSidebarOpen
							? __( 'Hide sidebar', 'cortext' )
							: __( 'Show sidebar', 'cortext' )
					}
					isPressed={ isSidebarOpen }
					onClick={ () =>
						isSidebarOpen
							? disableComplementaryArea( INSPECTOR_SCOPE )
							: enableComplementaryArea(
									INSPECTOR_SCOPE,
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
					label={ restoreReason }
					showTooltip
					accessibleWhenDisabled
					variant="primary"
					isBusy={ isRestoring }
					disabled={
						isReadOnly ||
						isPostLocked ||
						! canRestore ||
						isRestoring
					}
					onClick={ () => setIsConfirming( true ) }
					size="compact"
				>
					{ __( 'Restore', 'cortext' ) }
				</Button>
			</div>
			{ isConfirming ? (
				<ConfirmDialog
					onConfirm={ async () => {
						setIsConfirming( false );
						// restoreRevision raises its own error notice, and the
						// dialog drops whatever onConfirm returns.
						await restoreRevision().catch( () => {} );
					} }
					onCancel={ () => setIsConfirming( false ) }
					confirmButtonText={ __( 'Restore', 'cortext' ) }
					cancelButtonText={ __( 'Cancel', 'cortext' ) }
				>
					{ __(
						"Restore this revision? We'll keep the current version in history so you can return to it later.",
						'cortext'
					) }
					<RestoreSummary changes={ restoreChanges } />
				</ConfirmDialog>
			) : null }
		</div>
	);
}
