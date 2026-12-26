import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import {
	createRegistrySelector,
	useDispatch,
	useSelect,
} from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import { unlock } from '../lock-unlock';
import {
	READ_ONLY_ARCHIVED,
	READ_ONLY_FROZEN,
	READ_ONLY_TRASHED,
} from '../documents/readOnly';
import { selectCurrentPostReadOnlyState } from '../documents/readOnlyStore';
import { notifyBacklinksChanged } from './backlinksInvalidation';
import { notifyDocumentRecordChanged } from './documentRecordInvalidation';
import { notifyCollectionRowsChanged } from './rowInvalidation';
import { shortRevisionDate } from '../utils/revisionDate';
import {
	BASE_REVISION_FIELDS,
	carriesRevisionMeta,
	revisionIdentifier,
	revisionPropertyValues,
	revisionRecordQuery,
} from './revisionProperties';

function hasOwnProperty( object, key ) {
	return Object.prototype.hasOwnProperty.call( object ?? {}, key );
}

export function revisionMetaValue( revision, key, fallback = '' ) {
	const meta = revision?.meta;
	if ( ! meta || ! hasOwnProperty( meta, key ) ) {
		return fallback;
	}

	const value = meta[ key ];
	if ( Array.isArray( value ) ) {
		return value[ 0 ] ?? fallback;
	}

	return value ?? fallback;
}

export function revisionFeaturedMedia( revision, fallback = 0 ) {
	const value = hasOwnProperty( revision, 'featured_media' )
		? revision.featured_media
		: revisionMetaValue( revision, '_thumbnail_id', fallback );

	return Number( value ) || 0;
}

// Whether two revisions can be compared on their metadata: both exist and
// both kept it.
function canCompareMeta( currentRevision, previousRevision ) {
	return (
		Boolean( currentRevision && previousRevision ) &&
		carriesRevisionMeta( currentRevision ) &&
		carriesRevisionMeta( previousRevision )
	);
}

export function revisionIconChanged( currentRevision, previousRevision ) {
	if ( ! canCompareMeta( currentRevision, previousRevision ) ) {
		return false;
	}
	return (
		revisionMetaValue( currentRevision, 'cortext_document_icon', '' ) !==
		revisionMetaValue( previousRevision, 'cortext_document_icon', '' )
	);
}

export function revisionFeaturedMediaChanged(
	currentRevision,
	previousRevision
) {
	if ( ! canCompareMeta( currentRevision, previousRevision ) ) {
		return false;
	}
	return (
		revisionFeaturedMedia( currentRevision, 0 ) !==
		revisionFeaturedMedia( previousRevision, 0 )
	);
}

export function revisionTitleChanged( currentRevision, previousRevision ) {
	return (
		Boolean( currentRevision && previousRevision ) &&
		( currentRevision.title?.raw ?? '' ) !==
			( previousRevision.title?.raw ?? '' )
	);
}

export function revisionIdentityRecord(
	currentRevision,
	previousRevision,
	revisionDiffStatus
) {
	if ( revisionDiffStatus === 'removed' ) {
		return previousRevision ?? currentRevision;
	}

	return currentRevision;
}

function useRevisionRecord( { postId, postType, revisionId, revisionKey } ) {
	return useSelect(
		( select ) => {
			if ( ! postType || ! postId || ! revisionId ) {
				return null;
			}

			const core = select( coreStore );
			return (
				core.getRevision(
					'postType',
					postType,
					postId,
					revisionId,
					revisionRecordQuery( revisionKey )
				) ?? null
			);
		},
		[ postId, postType, revisionId, revisionKey ]
	);
}

export function useRevisionedDocumentIdentity( {
	postId,
	postType,
	meta,
	featuredId,
	revisionDiffStatus,
} = {} ) {
	const {
		currentRevision,
		currentRevisionId,
		isRevisionsMode,
		isShowingRevisionDiff,
		previousRevision,
		revisionKey,
	} = useRevisionControls( { postId, postType } );
	const currentRevisionRecord = useRevisionRecord( {
		postId,
		postType,
		revisionId:
			revisionIdentifier( currentRevision, revisionKey ) ??
			currentRevisionId,
		revisionKey,
	} );
	const effectiveCurrentRevision = currentRevisionRecord ?? currentRevision;
	// The list already holds everything the previous revision is read for.
	const effectivePreviousRevision = previousRevision;
	const identityRevision =
		isRevisionsMode && isShowingRevisionDiff
			? revisionIdentityRecord(
					effectiveCurrentRevision,
					effectivePreviousRevision,
					revisionDiffStatus
			  )
			: effectiveCurrentRevision;

	return {
		iconMeta: isRevisionsMode
			? revisionMetaValue( identityRevision, 'cortext_document_icon', '' )
			: meta?.cortext_document_icon ?? '',
		featuredId: isRevisionsMode
			? revisionFeaturedMedia( identityRevision, 0 )
			: featuredId,
		isRevisionsMode,
		currentRevision: effectiveCurrentRevision,
		previousRevision: effectivePreviousRevision,
		iconChanged:
			isRevisionsMode &&
			isShowingRevisionDiff &&
			revisionIconChanged(
				effectiveCurrentRevision,
				effectivePreviousRevision
			),
		titleChanged:
			isRevisionsMode &&
			isShowingRevisionDiff &&
			revisionTitleChanged(
				effectiveCurrentRevision,
				effectivePreviousRevision
			),
		featuredMediaChanged:
			isRevisionsMode &&
			isShowingRevisionDiff &&
			revisionFeaturedMediaChanged(
				effectiveCurrentRevision,
				effectivePreviousRevision
			),
	};
}

// The property values to show while a revision is previewed, as
// `revisionPropertyValues()` gives them, and, with changes shown, the values of
// the revision before it. Null outside a revision preview.
export function useRevisionedProperties( { postId, postType } = {} ) {
	const {
		currentRevision,
		currentRevisionId,
		isRevisionsMode,
		isShowingRevisionDiff,
		previousRevision,
		revisionKey,
	} = useRevisionControls( { postId, postType } );
	const record = useRevisionRecord( {
		postId,
		postType,
		revisionId:
			revisionIdentifier( currentRevision, revisionKey ) ??
			currentRevisionId,
		revisionKey,
	} );
	const revision = record ?? currentRevision;

	return useMemo( () => {
		const values = isRevisionsMode
			? revisionPropertyValues( revision )
			: null;
		if ( ! values ) {
			return null;
		}
		return {
			...values,
			previousMeta: isShowingRevisionDiff
				? revisionPropertyValues( previousRevision )?.meta ?? null
				: null,
		};
	}, [ isRevisionsMode, isShowingRevisionDiff, previousRevision, revision ] );
}

export function revisionQuery( revisionKey = 'id' ) {
	return {
		per_page: -1,
		context: 'edit',
		orderby: 'date',
		order: 'desc',
		_fields: [
			...new Set( [ ...BASE_REVISION_FIELDS, revisionKey ] ),
		].join(),
	};
}

let didRegisterRevisionSelectors = false;

function getEditorRevisionRecord( select, state, order ) {
	const revisionId = state?.revisionId;
	if ( ! revisionId ) {
		return undefined;
	}

	const postId = state?.postId;
	const postType = state?.postType;
	if ( ! postId || ! postType ) {
		return null;
	}

	const core = select( coreStore );
	const revisionKey =
		core.getEntityConfig( 'postType', postType )?.revisionKey || 'id';
	const revisions = core.getRevisions(
		'postType',
		postType,
		postId,
		revisionQuery( revisionKey )
	);
	if ( ! revisions ) {
		return null;
	}

	const currentIndex = revisions.findIndex(
		( revision ) =>
			String( revisionIdentifier( revision, revisionKey ) ) ===
			String( revisionId )
	);
	if ( order !== 'asc' ) {
		return currentIndex >= 0 ? revisions[ currentIndex ] : null;
	}

	return currentIndex >= 0 ? revisions[ currentIndex + 1 ] ?? null : null;
}

function registerRevisionSelectors() {
	if (
		didRegisterRevisionSelectors ||
		typeof createRegistrySelector !== 'function'
	) {
		return;
	}

	const editorPrivateStore = unlock( editorStore );
	if ( typeof editorPrivateStore?.registerPrivateSelectors !== 'function' ) {
		return;
	}

	// Core's revision selector can stay null after a server-side restore even
	// when core-data has the matching revision. Read from editor state and the
	// revisions collection directly so the preview canvas keeps rendering.
	editorPrivateStore.registerPrivateSelectors( {
		getCurrentRevision: createRegistrySelector(
			( select ) => ( state ) => getEditorRevisionRecord( select, state )
		),
		getPreviousRevision: createRegistrySelector(
			( select ) => ( state ) =>
				getEditorRevisionRecord( select, state, 'asc' )
		),
	} );
	didRegisterRevisionSelectors = true;
}

registerRevisionSelectors();

/**
 * Brings a document's latest version up to date with it while History is
 * open: as it opens and after each save. Saves within 10 minutes of the
 * latest version add none, so without this the one marked Current could
 * trail the document.
 *
 * @param {string} postType Document post type.
 * @param {number} postId   Document ID.
 * @return {boolean} Whether the document's versions were brought up to date
 *                   since History opened on it.
 */
export function useSettledRevisions( postType, postId ) {
	const modified = useSelect(
		( select ) =>
			postId
				? select( coreStore ).getEntityRecord(
						'postType',
						postType,
						postId
				  )?.modified
				: undefined,
		[ postType, postId ]
	);
	const { invalidateResolutionForStoreSelector } = useDispatch( coreStore );
	const [ settledPostId, setSettledPostId ] = useState( null );

	useEffect( () => {
		if ( ! postId || ! modified ) {
			return;
		}
		let isCurrent = true;
		apiFetch( {
			path: `/cortext/v1/documents/${ postId }/settle-revisions`,
			method: 'POST',
		} )
			.then( ( response ) => {
				if ( response?.saved ) {
					invalidateResolutionForStoreSelector( 'getRevisions' );
				}
			} )
			// Someone who can't edit the document reads its versions as they are.
			.catch( () => {} )
			.finally( () => {
				if ( isCurrent ) {
					setSettledPostId( postId );
				}
			} );
		return () => {
			isCurrent = false;
		};
	}, [ invalidateResolutionForStoreSelector, modified, postId ] );

	return settledPostId === postId;
}

export function useRevisions( postType, postId ) {
	const revisionState = useSelect(
		( select ) => {
			if ( ! postType || ! postId ) {
				return {
					data: [],
					isLoading: false,
					hasResolved: true,
					error: null,
					revisionKey: 'id',
				};
			}

			const core = select( coreStore );
			const entityConfig = core.getEntityConfig( 'postType', postType );
			const revisionKey = entityConfig?.revisionKey || 'id';
			const query = revisionQuery( revisionKey );
			const args = [ 'postType', postType, postId, query ];
			const data = core.getRevisions( ...args );
			const isLoading = core.isResolving( 'getRevisions', args );
			const hasResolved = core.hasFinishedResolution(
				'getRevisions',
				args
			);
			const resolutionError =
				core.getResolutionError( 'getRevisions', args ) ?? null;
			// Core-data deliberately swallows getRevisions API failures. A
			// finished resolution with no collection is therefore the only signal
			// that the request failed; a successful empty response is stored as [].
			const error =
				resolutionError ??
				( hasResolved && data === null
					? new Error(
							__( "Couldn't load the versions.", 'cortext' )
					  )
					: null );

			return {
				data: Array.isArray( data ) ? data : [],
				isLoading,
				hasResolved,
				error,
				revisionKey,
			};
		},
		[ postId, postType ]
	);
	return revisionState;
}

export function useRevisionAuthor( authorId ) {
	return useSelect(
		( select ) => {
			if ( ! authorId ) {
				return { user: null, isLoading: false };
			}
			const core = select( coreStore );
			const args = [ 'root', 'user', authorId ];
			return {
				user: core.getEntityRecord( ...args ),
				isLoading: core.isResolving( 'getEntityRecord', args ),
			};
		},
		[ authorId ]
	);
}

export function useRevisionControls( {
	isReadOnly = false,
	postId,
	postType,
} = {} ) {
	const [ isRestoring, setIsRestoring ] = useState( false );
	const {
		isRevisionsMode,
		isShowingRevisionDiff,
		currentRevisionId,
		currentRevision,
		previousRevision,
		readOnlyState,
		isDirty,
		isSaving,
		isPostLocked,
		latestRevisionId,
		revisionKey,
	} = useSelect(
		( select ) => {
			const editor = unlock( select( editorStore ) );
			const store = select( editorStore );
			const core = select( coreStore );
			const entityConfig = postType
				? core.getEntityConfig( 'postType', postType )
				: null;
			const key = entityConfig?.revisionKey || 'id';
			// Only a previewed version can be the latest one, and the list is
			// worth fetching only then: every open document uses these controls.
			const latest =
				postId && editor.getCurrentRevisionId()
					? core.getRevisions(
							'postType',
							postType,
							postId,
							revisionQuery( key )
					  )?.[ 0 ]
					: null;
			return {
				isRevisionsMode: editor.isRevisionsMode(),
				isShowingRevisionDiff: editor.isShowingRevisionDiff(),
				currentRevisionId: editor.getCurrentRevisionId(),
				currentRevision: editor.getCurrentRevision(),
				previousRevision: editor.getPreviousRevision(),
				readOnlyState: selectCurrentPostReadOnlyState( select ),
				isDirty: store.isEditedPostDirty(),
				isSaving: store.isSavingPost(),
				isPostLocked: store.isPostLocked(),
				latestRevisionId: revisionIdentifier( latest, key ) ?? null,
				revisionKey: key,
			};
		},
		[ postId, postType ]
	);
	// The latest version matches the document, so restoring it would change
	// nothing.
	const isCurrentVersion =
		currentRevisionId !== null &&
		currentRevisionId !== undefined &&
		String( currentRevisionId ) === String( latestRevisionId );
	// Restoring writes server-side and resets the editor, so block it while the
	// editor has unsaved edits (would be silently discarded) or a save is in
	// flight, and on trashed, archived or locked documents.
	const canRestore =
		! isCurrentVersion &&
		! isReadOnly &&
		! isPostLocked &&
		readOnlyState === null &&
		! isDirty &&
		! isSaving;
	// Why another version can't be restored now, if it can't.
	let restoreReason;
	if ( readOnlyState === READ_ONLY_TRASHED ) {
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
	const { setCurrentRevisionId, setShowRevisionDiff } = unlock(
		useDispatch( editorStore )
	);
	const {
		clearEntityRecordEdits,
		receiveEntityRecords,
		invalidateResolutionForStoreSelector,
	} = useDispatch( coreStore );
	const { createErrorNotice, createSuccessNotice } =
		useDispatch( noticesStore );
	const selectRevision = useCallback(
		( revisionId ) => {
			setCurrentRevisionId( revisionId );
		},
		[ setCurrentRevisionId ]
	);
	const exitRevisions = useCallback( () => {
		setCurrentRevisionId( null );
	}, [ setCurrentRevisionId ] );
	const toggleDiff = useCallback(
		( nextValue = ! isShowingRevisionDiff ) => {
			setShowRevisionDiff( nextValue );
		},
		[ isShowingRevisionDiff, setShowRevisionDiff ]
	);
	// The notice's Undo calls the latest restoreRevision, not the one from the
	// render the notice was created in.
	const restoreRevisionRef = useRef();
	const restoreRevision = useCallback(
		async ( revisionId = currentRevisionId, { isUndo = false } = {} ) => {
			if ( ! postId || ! postType || ! revisionId || ! canRestore ) {
				return null;
			}
			setIsRestoring( true );
			try {
				const response = await apiFetch( {
					path: `/cortext/v1/documents/${ postId }/restore-revision`,
					method: 'POST',
					data: { revision_id: revisionId },
				} );
				if ( response?.post ) {
					clearEntityRecordEdits( 'postType', postType, postId );
					receiveEntityRecords(
						'postType',
						postType,
						[ response.post ],
						undefined,
						true
					);
					notifyDocumentRecordChanged( {
						id: postId,
						postType,
						reason: 'revision-restore',
					} );
				}
				// Rows and backlinks live outside core-data, so receiving the
				// record above does not reach them. Restoring rewrites field
				// values, relation pointers and the links in post_content, so
				// both need their own nudge.
				notifyCollectionRowsChanged();
				notifyBacklinksChanged();
				// A restore adds revisions on the server, and core-data only
				// refreshes revisions lists after a save made from the client.
				// More than one list is cached: the history panel's, and the
				// one core's `useEntityProp` reads while a revision is on screen.
				invalidateResolutionForStoreSelector( 'getRevisions' );
				setCurrentRevisionId( null );
				const restoredDate =
					revisionId === currentRevisionId
						? currentRevision?.modified ?? currentRevision?.date
						: null;
				let message = __( 'Version restored.', 'cortext' );
				if ( isUndo ) {
					message = __( 'Restore undone.', 'cortext' );
				} else if ( response?.contentOnly ) {
					message = __(
						'Content restored. This version predates property history, so the icon, cover and properties were left as they are.',
						'cortext'
					);
				} else if ( restoredDate ) {
					message = sprintf(
						/* translators: %s: when the restored version was saved, e.g. "Dec 11, 11:22 PM". */
						__( 'Restored the version from %s.', 'cortext' ),
						shortRevisionDate( restoredDate )
					);
				}
				// The server saves the state it replaced as a version first;
				// restoring that one undoes the restore.
				const undoTarget = isUndo
					? 0
					: Number( response?.snapshot ) || 0;
				createSuccessNotice( message, {
					id: 'cortext-revision-restored',
					type: 'snackbar',
					actions: undoTarget
						? [
								{
									label: __( 'Undo', 'cortext' ),
									onClick: () =>
										restoreRevisionRef
											.current?.( undoTarget, {
												isUndo: true,
											} )
											.catch( () => {} ),
								},
						  ]
						: [],
				} );
				return response;
			} catch ( error ) {
				createErrorNotice(
					error?.message ??
						__( "Couldn't restore this version.", 'cortext' ),
					{
						id: 'cortext-revision-restore-error',
						type: 'snackbar',
					}
				);
				throw error;
			} finally {
				setIsRestoring( false );
			}
		},
		[
			canRestore,
			clearEntityRecordEdits,
			createErrorNotice,
			createSuccessNotice,
			currentRevision,
			currentRevisionId,
			invalidateResolutionForStoreSelector,
			postId,
			postType,
			receiveEntityRecords,
			setCurrentRevisionId,
		]
	);

	restoreRevisionRef.current = restoreRevision;

	return {
		isRevisionsMode,
		isShowingRevisionDiff,
		currentRevisionId,
		currentRevision,
		previousRevision,
		isCurrentVersion,
		canRestore,
		isRestoring,
		restoreReason,
		revisionKey,
		selectRevision,
		exitRevisions,
		toggleDiff,
		restoreRevision,
	};
}
