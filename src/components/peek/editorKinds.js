// The editor side of each peek kind (see kinds.js). Kept apart so the
// autosave and editor imports stay in the lazy editor chunk.
import { useDispatch } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useCallback, useEffect, useRef } from '@wordpress/element';

import useAutosave from '../../hooks/useAutosave';
import useLiveDocument from '../../hooks/useLiveDocument';
import {
	PendingSavesScope,
	useScopedPendingSaves,
} from '../ActiveEditorContext';
import { notifyBacklinksChanged } from '../../hooks/backlinksInvalidation';
import { TEMPLATE_REFERENCES_CSS } from '../../templates/editorStyles';
import { DOCUMENT_PEEK_KIND, TEMPLATE_PEEK_KIND, getPeekKind } from './kinds';

// Saves the open document right away. Hands the peek { flush, discard,
// hasPendingEdits, postId, postType } through onApi while the pane is active;
// discarding drops the editor's unsaved changes. `flushMore` is any other
// save the peek must wait for before it leaves; `afterSave` runs after each
// save.
function PeekSaveBridge( {
	afterSave,
	flushMore,
	isActive = true,
	onApi,
	onSaved,
	postId,
	postType,
	recentTarget,
} ) {
	const { status, lastSavedAt, flushNow, isDirty, isSaving } = useAutosave( {
		debounceMs: 0,
		minSaveIntervalMs: 0,
		recentTarget,
	} );
	const { resetPost } = useDispatch( editorStore );
	const discard = useCallback( () => resetPost(), [ resetPost ] );
	const flushBoth = useCallback(
		async () =>
			( await flushNow() ) !== false && ( await flushMore() ) !== false,
		[ flushMore, flushNow ]
	);
	const flush = flushMore ? flushBoth : flushNow;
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
			flush,
			discard,
			hasPendingEdits,
			postId,
			postType,
		} );
		return () => onApi?.( null );
	}, [ discard, flush, hasPendingEdits, isActive, onApi, postId, postType ] );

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
		afterSave?.();
		onSaved?.();
	}, [ afterSave, isActive, lastSavedAt, onSaved, status ] );

	return null;
}

// A row also becomes a recent document of its collection, and a save may add
// or drop links to other documents. While its pane is active, the desktop app
// edits it live with the paired site.
function DocumentSaveBridge( { collectionId, rowId, ...props } ) {
	const { isActive = true, postId } = props;
	useLiveDocument( isActive ? postId : null );
	return (
		<PeekSaveBridge
			{ ...props }
			recentTarget={
				rowId && collectionId ? { id: rowId, collectionId } : null
			}
			afterSave={ notifyBacklinksChanged }
		/>
	);
}

// A template stays out of Recents, and leaving waits for the defaults its
// properties are saving: queued, in flight or failed, which the properties
// register with the pane's own scope.
function TemplateSaveBridge( { collectionId, rowId, ...props } ) {
	const flushPropertySaves = useScopedPendingSaves();
	return (
		<PeekSaveBridge
			{ ...props }
			recentTarget={ null }
			flushMore={ flushPropertySaves }
		/>
	);
}

export const DOCUMENT_PEEK_EDITOR_KIND = {
	// Whether /page is offered follows the document, as on a full page: a
	// new subpage opens in the peek, in place of the document.
	editorSettings: {},
	hasMentions: true,
	showIdentityActions: true,
	usesPostLock: true,
	SaveBridge: DocumentSaveBridge,
};

export const TEMPLATE_PEEK_EDITOR_KIND = {
	editorSettings: { canCreateChild: false },
	hasMentions: true,
	// A template has no icon or cover of its own.
	showIdentityActions: false,
	extraStyles: [ { css: TEMPLATE_REFERENCES_CSS } ],
	usesPostLock: false,
	SaveBridge: TemplateSaveBridge,
	PaneScope: PendingSavesScope,
};

export const PEEK_EDITOR_KINDS = {
	[ DOCUMENT_PEEK_KIND.postType ]: DOCUMENT_PEEK_EDITOR_KIND,
	[ TEMPLATE_PEEK_KIND.postType ]: TEMPLATE_PEEK_EDITOR_KIND,
};

export function getPeekEditorKind( postType ) {
	return PEEK_EDITOR_KINDS[ getPeekKind( postType ).postType ];
}
