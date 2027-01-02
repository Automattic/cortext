import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { useSelect, useDispatch, useRegistry } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { store as coreDataStore } from '@wordpress/core-data';
import { store as noticesStore } from '@wordpress/notices';
import { __ } from '@wordpress/i18n';

import keepEditsDuringSave from './keepEditsDuringSave';
import { useRecents } from './useRecents';
import { selectCurrentPostReadOnlyState } from '../documents/readOnlyStore';
import { DOCUMENT_CHANGED_ERROR } from '../folder/fileRevision';

const DEBOUNCE_MS = 800;
const MIN_SAVE_INTERVAL_MS = 2000;
// After a failed save, the same edits are tried again on their own, waiting
// twice as long each time so a server that's down isn't flooded.
const FIRST_RETRY_MS = 5000;
const MAX_RETRY_MS = 60000;
const AUTOSAVE_ERROR_NOTICE_ID = 'cortext-autosave-error';

// Whether the same save can work later. Most 4xx answers say it can't, such as
// when the person may no longer edit the document. An expired session is a 403
// too, but saving works again after logging in.
function canWorkLater( error ) {
	const status = error?.data?.status;
	return (
		! ( status >= 400 && status < 500 ) ||
		status === 408 ||
		status === 429 ||
		error.code === 'rest_cookie_invalid_nonce'
	);
}

function canSavePost( state ) {
	return (
		state.isDirty &&
		state.isSaveable &&
		! state.isSaving &&
		! state.isPostLocked &&
		! state.isReadOnlyPost &&
		! state.isPaused
	);
}

export default function useAutosave( options = {} ) {
	const debounceMs = options.debounceMs ?? DEBOUNCE_MS;
	const minSaveIntervalMs = options.minSaveIntervalMs ?? MIN_SAVE_INTERVAL_MS;
	// The same wait between the saves of one flush, when someone is leaving.
	const flushIntervalMs = options.flushIntervalMs ?? minSaveIntervalMs;
	// Nothing is saved while paused. What's unsaved stays that way.
	const isPaused = options.isPaused ?? false;
	const isPausedRef = useRef( isPaused );
	isPausedRef.current = isPaused;
	const recentId = options.recentTarget?.id ?? null;
	const recentCollectionId = options.recentTarget?.collectionId ?? null;
	const registry = useRegistry();
	const { savePost, editPost } = useDispatch( editorStore );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( noticesStore );
	const { touchRecent } = useRecents();

	const {
		isDirty,
		isSaveable,
		isSaving,
		didSucceed,
		didFail,
		saveError,
		editsReference,
		isPostLocked,
		isReadOnlyPost,
		postStatus,
		postTitle,
		currentPostId,
	} = useSelect( ( select ) => {
		const editor = select( editorStore );
		return {
			isDirty: editor.isEditedPostDirty(),
			isSaveable: editor.isEditedPostSaveable(),
			isSaving: editor.isSavingPost(),
			didSucceed: editor.didPostSaveRequestSucceed(),
			didFail: editor.didPostSaveRequestFail(),
			saveError: select( coreDataStore ).getLastEntitySaveError(
				'postType',
				editor.getCurrentPostType(),
				editor.getCurrentPostId()
			),
			isPostLocked: editor.isPostLocked?.() ?? false,
			isReadOnlyPost: selectCurrentPostReadOnlyState( select ) !== null,
			editsReference:
				select( coreDataStore ).getReferenceByDistinctEdits(),
			postStatus: editor.getEditedPostAttribute( 'status' ),
			postTitle: editor.getEditedPostAttribute( 'title' ),
			currentPostId: editor.getCurrentPostId(),
		};
	}, [] );

	const isRefused = saveError?.code === DOCUMENT_CHANGED_ERROR;
	const canRetry = canWorkLater( saveError );

	const [ status, setStatus ] = useState( 'idle' );
	const [ lastSavedAt, setLastSavedAt ] = useState( null );
	const [ retries, setRetries ] = useState( 0 );
	// Saves that failed since the last one that worked.
	const failuresRef = useRef( 0 );

	const debounceRef = useRef( null );
	const lastSaveAtRef = useRef( 0 );
	const savePromiseRef = useRef( null );
	const savingWaitersRef = useRef( [] );
	const prevIsSavingRef = useRef( isSaving );
	const savingTargetRef = useRef( null );
	// Track the beforeunload cases worth interrupting: the document still has
	// edits, and either the last save failed (even while it's tried again) or
	// saving is paused. Healthy saves still get a final flush and leave without
	// a prompt.
	const unsavedRiskRef = useRef( false );
	unsavedRiskRef.current =
		isDirty &&
		( ( isPaused && ! isPostLocked ) || failuresRef.current > 0 );
	// Show the failure snackbar once per failed-save streak. Background retries
	// can cycle through saving and error repeatedly; the next successful save
	// resets the latch.
	const errorNoticeShownRef = useRef( false );
	const failedEditsReferenceRef = useRef( null );

	const stateRef = useRef( {
		isDirty,
		isSaveable,
		isSaving,
		isPostLocked,
		isReadOnlyPost,
		savePost,
		editPost,
		postStatus,
		postTitle,
		currentPostId,
		editsReference,
	} );
	stateRef.current = {
		isDirty,
		isSaveable,
		isSaving,
		isPostLocked,
		isReadOnlyPost,
		savePost,
		editPost,
		postStatus,
		postTitle,
		currentPostId,
		editsReference,
	};

	const readCurrentSaveState = useCallback( () => {
		const editor = registry.select( editorStore );
		return {
			isDirty: editor.isEditedPostDirty(),
			isSaveable: editor.isEditedPostSaveable(),
			isSaving: editor.isSavingPost(),
			isPostLocked: editor.isPostLocked?.() ?? false,
			isReadOnlyPost:
				selectCurrentPostReadOnlyState( registry.select ) !== null,
			isPaused: isPausedRef.current,
			currentPostId: editor.getCurrentPostId(),
		};
	}, [ registry ] );

	// Promote draft to private once the user has given the page a real title,
	// so WP core regenerates post_name from the title on save.
	const maybePromoteStatus = useCallback( () => {
		const {
			editPost: edit,
			postStatus: s,
			postTitle: t,
		} = stateRef.current;
		if ( s === 'draft' && typeof t === 'string' && t.trim() !== '' ) {
			edit( { status: 'private' } );
		}
	}, [] );

	const saveCurrentPost = useCallback( () => {
		if ( savePromiseRef.current ) {
			return savePromiseRef.current;
		}

		async function performSave() {
			const saveState = readCurrentSaveState();
			if ( ! canSavePost( saveState ) ) {
				return { didSave: true, hasPendingEdits: false };
			}

			const savingPostId = saveState.currentPostId;
			const { savePost: save } = stateRef.current;

			maybePromoteStatus();
			lastSaveAtRef.current = Date.now();
			let editsAtRequestStart;
			let stopKeepingEdits;
			try {
				const request = save();
				// savePost() synchronously writes its serialized content before its
				// first await. Capture the edit reference after that internal write,
				// so only later client edits count as pending work.
				editsAtRequestStart = registry
					.select( coreDataStore )
					.getReferenceByDistinctEdits();
				stopKeepingEdits = keepEditsDuringSave( registry );
				await request;
			} catch {
				return { didSave: false, hasPendingEdits: false };
			} finally {
				stopKeepingEdits?.();
			}
			// Core resolves savePost() after REST failures. Read the result from
			// the editor store before treating the flush as successful.
			if ( registry.select( editorStore ).didPostSaveRequestFail() ) {
				return { didSave: false, hasPendingEdits: false };
			}

			const current = readCurrentSaveState();
			const hasPendingEdits =
				current.currentPostId === savingPostId &&
				registry
					.select( coreDataStore )
					.getReferenceByDistinctEdits() !== editsAtRequestStart;
			if (
				hasPendingEdits &&
				current.isSaveable &&
				! current.isPostLocked &&
				! current.isReadOnlyPost
			) {
				// tech-debt.md#td-autosave-save-completion: WordPress 7.1 may
				// mark a client edit made during this request as saved. Read the
				// content only at this boundary, then make that edit dirty again.
				const currentContent = registry
					.select( editorStore )
					.getEditedPostContent();
				stateRef.current.editPost?.(
					{ content: currentContent },
					{ undoIgnore: true }
				);
			}

			return { didSave: true, hasPendingEdits };
		}

		const savePromise = performSave();
		savePromiseRef.current = savePromise;
		savePromise.finally( () => {
			if ( savePromiseRef.current === savePromise ) {
				savePromiseRef.current = null;
			}
		} );

		return savePromise;
	}, [ maybePromoteStatus, readCurrentSaveState, registry ] );

	const waitForSavingToFinish = useCallback( () => {
		if ( ! readCurrentSaveState().isSaving ) {
			return Promise.resolve( true );
		}

		return new Promise( ( resolve ) => {
			savingWaitersRef.current.push( resolve );
		} );
	}, [ readCurrentSaveState ] );

	const waitForNextSaveWindow = useCallback( () => {
		const elapsed = Date.now() - lastSaveAtRef.current;
		const wait = Math.max( 0, flushIntervalMs - elapsed );
		return wait > 0
			? new Promise( ( resolve ) => setTimeout( resolve, wait ) )
			: Promise.resolve();
	}, [ flushIntervalMs ] );

	const flushNow = useCallback( async () => {
		if ( debounceRef.current ) {
			clearTimeout( debounceRef.current );
			debounceRef.current = null;
		}

		// Transitions unmount the editor once this returns true. Keep draining
		// client edits that land during a request; false is reserved for a real
		// save failure, where the caller can safely offer Retry or Discard.
		while ( true ) {
			if ( savePromiseRef.current ) {
				const activeSave = await savePromiseRef.current;
				if ( ! activeSave.didSave ) {
					return false;
				}
				if ( activeSave.hasPendingEdits ) {
					await waitForNextSaveWindow();
				}
			}

			const saveState = readCurrentSaveState();
			if ( saveState.isSaving ) {
				const didSave = await waitForSavingToFinish();
				if ( ! didSave ) {
					return false;
				}
				continue;
			}
			if ( ! canSavePost( saveState ) ) {
				return true;
			}

			const result = await saveCurrentPost();
			if ( ! result.didSave ) {
				return false;
			}
			if ( ! result.hasPendingEdits ) {
				return true;
			}

			await waitForNextSaveWindow();
		}
	}, [
		readCurrentSaveState,
		saveCurrentPost,
		waitForNextSaveWindow,
		waitForSavingToFinish,
	] );

	useEffect( () => {
		if ( isSaving || savingWaitersRef.current.length === 0 ) {
			return;
		}

		const waiters = savingWaitersRef.current;
		savingWaitersRef.current = [];
		waiters.forEach( ( resolve ) => resolve( ! didFail ) );
	}, [ didFail, isSaving ] );

	// A save that failed before the pause gets another try after it.
	useEffect( () => {
		if ( ! isPaused ) {
			failedEditsReferenceRef.current = null;
		}
	}, [ isPaused ] );

	useEffect( () => {
		if ( ! isDirty || ! isSaveable || isPostLocked || isPaused ) {
			return undefined;
		}
		// Trashed, archived and frozen documents are read-only in the canvas.
		// The UI is locked via `<Disabled>`, but a stray edit through any
		// other path (drag-drop, programmatic) shouldn't persist either.
		if ( isReadOnlyPost ) {
			return undefined;
		}
		if ( failedEditsReferenceRef.current === editsReference ) {
			return undefined;
		}
		const elapsed = Date.now() - lastSaveAtRef.current;
		const wait = Math.max( debounceMs, minSaveIntervalMs - elapsed );

		if ( debounceRef.current ) {
			clearTimeout( debounceRef.current );
		}
		debounceRef.current = setTimeout( () => {
			debounceRef.current = null;
			const {
				isDirty: d,
				isSaveable: s,
				isSaving: saving,
				isPostLocked: locked,
				isReadOnlyPost: readOnly,
				editsReference: editsRef,
			} = stateRef.current;
			if (
				d &&
				s &&
				! saving &&
				! locked &&
				! readOnly &&
				! isPausedRef.current &&
				failedEditsReferenceRef.current !== editsRef
			) {
				saveCurrentPost();
			}
		}, wait );

		return () => {
			if ( debounceRef.current ) {
				clearTimeout( debounceRef.current );
				debounceRef.current = null;
			}
		};
	}, [
		debounceMs,
		editsReference,
		isDirty,
		isPaused,
		isPostLocked,
		isReadOnlyPost,
		isSaveable,
		isSaving,
		minSaveIntervalMs,
		retries,
		saveCurrentPost,
	] );

	useEffect( () => {
		if ( status !== 'error' || ! isDirty || ! canRetry ) {
			return undefined;
		}
		const retry = () => {
			failedEditsReferenceRef.current = null;
			setRetries( ( count ) => count + 1 );
		};
		const timer = setTimeout(
			retry,
			Math.min(
				FIRST_RETRY_MS * 2 ** ( failuresRef.current - 1 ),
				MAX_RETRY_MS
			)
		);
		window.addEventListener( 'online', retry );
		return () => {
			clearTimeout( timer );
			window.removeEventListener( 'online', retry );
		};
	}, [ canRetry, isDirty, status ] );

	useEffect( () => {
		// tech-debt.md#td-autosave-save-completion: the editor store keeps didSucceed/didFail as level signals, but
		// the user-visible side effects below (status flip, Recents touch)
		// are edges: they should fire once per save that *this hook ran*.
		// Re-running the effect because recentTarget changed (the user opened
		// a different row) must not re-fire success against a stale flag.
		const wasSaving = prevIsSavingRef.current;
		prevIsSavingRef.current = isSaving;

		if ( isSaving ) {
			if ( ! wasSaving ) {
				// Latch the target at the moment the save starts. If the
				// user switches to a different row before this save resolves,
				// recentTarget will have moved on by completion time and we
				// would otherwise mark the new row as recent.
				savingTargetRef.current = recentId
					? {
							id: recentId,
							...( recentCollectionId
								? { collectionId: recentCollectionId }
								: {} ),
					  }
					: null;
			}
			setStatus( 'saving' );
		} else if ( didFail && wasSaving ) {
			// Row mutations share this core-data error flag, but they never
			// enter the editor's saving state. Only an editor save owns the
			// status, retry pause, and notice managed by this hook.
			savingTargetRef.current = null;
			failedEditsReferenceRef.current = editsReference;
			if ( isRefused ) {
				// The document changed somewhere else, which the lock's
				// notice asks about. Nothing failed.
				failuresRef.current = 0;
				setStatus( 'idle' );
				return;
			}
			failuresRef.current += 1;
			setStatus( 'error' );
			// Successful autosaves stay quiet, so failures need a clear notice.
			// Show it once when saving first fails; background retries would
			// otherwise open it every few seconds. `explicitDismiss` keeps it
			// around until the user closes it or the save recovers.
			if ( ! errorNoticeShownRef.current ) {
				createErrorNotice(
					__( "Couldn't save your changes.", 'cortext' ),
					{
						id: AUTOSAVE_ERROR_NOTICE_ID,
						type: 'snackbar',
						explicitDismiss: true,
					}
				);
				errorNoticeShownRef.current = true;
			}
		} else if ( didSucceed && wasSaving ) {
			const latchedTarget = savingTargetRef.current;
			savingTargetRef.current = null;
			failedEditsReferenceRef.current = null;
			failuresRef.current = 0;
			setStatus( 'saved' );
			setLastSavedAt( Date.now() );
			if ( errorNoticeShownRef.current ) {
				// Replace the failure notice with a short success message.
				// Reusing the notice id swaps it in place, and without
				// `explicitDismiss` SnackbarList fades it out.
				createSuccessNotice( __( 'All changes saved.', 'cortext' ), {
					id: AUTOSAVE_ERROR_NOTICE_ID,
					type: 'snackbar',
				} );
				errorNoticeShownRef.current = false;
			}
			if ( latchedTarget ) {
				touchRecent( latchedTarget );
			}
		}
	}, [
		isSaving,
		didSucceed,
		didFail,
		isRefused,
		editsReference,
		createErrorNotice,
		createSuccessNotice,
		recentId,
		recentCollectionId,
		touchRecent,
	] );

	// CanvasEditor stays mounted across post switches so the iframe survives,
	// which means our local status would otherwise carry a stale "Failed to
	// save" or "Saved" label into the next post. Skip the initial mount; the
	// status flags from the editor store are already authoritative there.
	const lastPostIdRef = useRef( currentPostId );
	useEffect( () => {
		if ( lastPostIdRef.current === currentPostId ) {
			return;
		}
		lastPostIdRef.current = currentPostId;
		failedEditsReferenceRef.current = null;
		failuresRef.current = 0;
		setStatus( 'idle' );
		setLastSavedAt( null );
	}, [ currentPostId ] );

	useEffect( () => {
		if (
			failedEditsReferenceRef.current &&
			failedEditsReferenceRef.current !== editsReference
		) {
			failedEditsReferenceRef.current = null;
		}
	}, [ editsReference ] );

	useEffect( () => {
		const onVisibilityChange = () => {
			if ( document.visibilityState === 'hidden' ) {
				flushNow();
			}
		};
		const onBlur = () => {
			flushNow();
		};
		const onBeforeUnload = ( event ) => {
			flushNow();
			if ( unsavedRiskRef.current ) {
				// Save is already failing, and the browser may unload before
				// flushNow finishes. Ask it to show the native leave-site
				// prompt so the user can stay put.
				event.preventDefault();
				event.returnValue = '';
			}
		};

		document.addEventListener( 'visibilitychange', onVisibilityChange );
		window.addEventListener( 'blur', onBlur );
		window.addEventListener( 'beforeunload', onBeforeUnload );

		return () => {
			document.removeEventListener(
				'visibilitychange',
				onVisibilityChange
			);
			window.removeEventListener( 'blur', onBlur );
			window.removeEventListener( 'beforeunload', onBeforeUnload );
			flushNow();
		};
	}, [ flushNow ] );

	return { status, lastSavedAt, flushNow, isDirty, isSaving };
}
