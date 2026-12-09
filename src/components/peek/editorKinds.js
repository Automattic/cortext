// The editor side of each peek kind (see kinds.js). Kept apart so the
// autosave and editor imports stay in the lazy editor chunk.
import { useDispatch } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useCallback, useEffect, useRef } from '@wordpress/element';

import useAutosave from '../../hooks/useAutosave';
import { notifyBacklinksChanged } from '../../hooks/backlinksInvalidation';
import { DOCUMENT_PEEK_KIND, getPeekKind } from './kinds';

// Saves the row right away and records it as a recent document of its
// collection. Hands the peek { flush, discard, hasPendingEdits, postId,
// postType } through onApi while the pane is active; discarding drops the
// editor's unsaved changes.
function DocumentSaveBridge( {
	collectionId,
	isActive = true,
	onApi,
	onSaved,
	postId,
	postType,
	rowId,
} ) {
	const { status, lastSavedAt, flushNow, isDirty, isSaving } = useAutosave( {
		debounceMs: 0,
		minSaveIntervalMs: 0,
		recentTarget:
			rowId && collectionId ? { id: rowId, collectionId } : null,
	} );
	const { resetPost } = useDispatch( editorStore );
	const discard = useCallback( () => resetPost(), [ resetPost ] );
	const lastNotifiedSaveRef = useRef( null );
	const autosaveStateRef = useRef( { isDirty, isSaving } );
	autosaveStateRef.current = { isDirty, isSaving };
	const hasPendingEdits = useCallback(
		() =>
			autosaveStateRef.current.isDirty ||
			autosaveStateRef.current.isSaving,
		[]
	);

	useEffect( () => {
		if ( ! isActive ) {
			return undefined;
		}
		onApi?.( {
			flush: flushNow,
			discard,
			hasPendingEdits,
			postId,
			postType,
		} );
		return () => onApi?.( null );
	}, [
		discard,
		flushNow,
		hasPendingEdits,
		isActive,
		onApi,
		postId,
		postType,
	] );

	useEffect( () => {
		if (
			! isActive ||
			status !== 'saved' ||
			! lastSavedAt ||
			lastNotifiedSaveRef.current === lastSavedAt
		) {
			return;
		}
		lastNotifiedSaveRef.current = lastSavedAt;
		// A saved row may add or drop links to other documents.
		notifyBacklinksChanged();
		onSaved?.();
	}, [ isActive, lastSavedAt, onSaved, status ] );

	return null;
}

export const DOCUMENT_PEEK_EDITOR_KIND = {
	// Rows can't hold pages, and a page open in a peek would have to leave
	// the peek to open its new subpage, so /page stays out.
	editorSettings: { canCreateChild: false },
	hasMentions: true,
	showIdentityActions: true,
	usesPostLock: true,
	SaveBridge: DocumentSaveBridge,
};

export const PEEK_EDITOR_KINDS = {
	[ DOCUMENT_PEEK_KIND.postType ]: DOCUMENT_PEEK_EDITOR_KIND,
};

export function getPeekEditorKind( postType ) {
	return PEEK_EDITOR_KINDS[ getPeekKind( postType ).postType ];
}
