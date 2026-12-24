import { Button } from '@wordpress/components';
import { usePrevious } from '@wordpress/compose';
import { useDispatch, useSelect } from '@wordpress/data';
import { useEffect, useRef } from '@wordpress/element';
import { __, isRTL } from '@wordpress/i18n';
import {
	chevronLeft,
	chevronRight,
	close,
	cog,
	seen,
	unseen,
} from '@wordpress/icons';
import { store as interfaceStore } from '@wordpress/interface';

import useInspectorScope, {
	getInspectorScope,
} from '../hooks/useInspectorScope';
import usePhoneScreen, { usePhoneOnItsSide } from '../hooks/usePhoneScreen';
import { useRevisionControls } from '../hooks/useRevisions';
import { RevisionBarSlot } from './RevisionBar';
import { fullRevisionDate, shortRevisionDate } from '../utils/revisionDate';
import {
	DOCUMENT_INSPECTOR,
	REVISION_HISTORY_PANEL,
} from './editorPanelConstants';

export default function RevisionsHeader( {
	isReadOnly = false,
	postId,
	postType,
	versionList,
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
		isRestoring,
		isShowingRevisionDiff,
		previousRevision,
		restoreReason,
		restoreRevision,
		toggleDiff,
	} = useRevisionControls( { isReadOnly, postId, postType } );
	const revisionDate = currentRevision?.modified ?? currentRevision?.date;

	const isPhone = usePhoneScreen();
	const isOnItsSide = usePhoneOnItsSide();

	// There, the way out is one step at a time: from the version to the list
	// of versions, and from the list to the document.
	const isListOpen = versionList.isOpen;
	const wasListOpen = usePrevious( isListOpen );
	const backRef = useRef();
	useEffect( () => {
		if ( wasListOpen && ! isListOpen ) {
			backRef.current?.focus();
		}
	}, [ isListOpen, wasListOpen ] );
	const wayOut = isListOpen ? (
		<Button
			className="cortext-revisions-header__close"
			icon={ close }
			label={ __( 'Exit', 'cortext' ) }
			onClick={ exitRevisions }
		/>
	) : (
		<Button
			ref={ backRef }
			className="cortext-revisions-header__back"
			icon={ isRTL() ? chevronRight : chevronLeft }
			aria-label={ __( 'Back to History', 'cortext' ) }
			onClick={ versionList.open }
		>
			{ __( 'History', 'cortext' ) }
		</Button>
	);

	if ( ! isPhone ) {
		// VersionBar has the rest, over the document.
		return (
			<div className="cortext-revisions-header">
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
							? disableComplementaryArea( scope )
							: enableComplementaryArea(
									scope,
									REVISION_HISTORY_PANEL
							  )
					}
					size="compact"
				/>
			</div>
		);
	}

	return (
		<div className="cortext-revisions-header">
			{ wayOut }
			{ revisionDate && isListOpen ? (
				<span
					className="cortext-revisions-header__label"
					title={ fullRevisionDate( revisionDate ) }
				>
					{ shortRevisionDate( revisionDate ) }
				</span>
			) : null }
			{ isOnItsSide ? <RevisionBarSlot /> : null }
			<div className="cortext-revisions-header__actions">
				{ ! isListOpen && previousRevision ? (
					<Button
						className="cortext-revisions-header__changes"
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
				) : null }
				{ isCurrentVersion ? null : (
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
				) }
			</div>
		</div>
	);
}
