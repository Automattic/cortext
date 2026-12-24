import { __, _n, sprintf } from '@wordpress/i18n';
import apiFetch from '@wordpress/api-fetch';
import { useCallback } from '@wordpress/element';
import { dispatch, select, useDispatch } from '@wordpress/data';

import { runAbility } from '../abilities/runAbility';
import { DOCUMENT_POST_TYPE } from '../collections';
import allSettledWithConcurrency from '../components/allSettledWithConcurrency';
import { computeDocumentUri } from '../router/useResolveEntity';
import { notifyDocumentArchiveChanged } from '../hooks/documentArchiveInvalidation';
import { notifyDocumentTrashChanged } from '../hooks/documentTrashInvalidation';
import { notifyCollectionRowsChanged } from '../hooks/rowInvalidation';
import { notifySidebarTreeChanged } from '../hooks/sidebarTreeInvalidation';
import { useRecents } from '../hooks/useRecents';
import { instantiateTemplate } from '../templates/actions';
import { countFeature } from '../usageStats';
import {
	DOCUMENT_CREATED_EVENT,
	notifyProductEvent,
} from '../hooks/productEvents';
import { isInTree } from './capabilities';
import { cascadeFavorites } from './favorites';
import {
	afterDocumentPublish,
	afterDocumentTrash,
	applyInvalidationPack,
} from './invalidation';
import {
	duplicateDocumentRecord,
	fetchDocumentRecord,
	receiveCanonicalDocumentRecord,
} from './mutations';

function collectCascadeIds( record, cascade ) {
	const ids = new Set( [ Number( record.id ) ] );
	if ( Array.isArray( cascade ) ) {
		cascade.forEach( ( id ) => ids.add( Number( id ) ) );
	}
	return ids;
}

function lifecyclePostFromResponse( response ) {
	if ( response?.post?.id ) {
		return response.post;
	}
	if ( response?.previous?.id ) {
		return response.previous;
	}
	return response?.id ? response : null;
}

function receiveLifecyclePost( response, ctx ) {
	const post = lifecyclePostFromResponse( response );
	if ( post?.id ) {
		ctx.receiveEntityRecords?.( 'postType', DOCUMENT_POST_TYPE, [ post ] );
	}
	return post;
}

export function syncLifecycleEntityRecords( response, ctx, cascadeKey ) {
	const post = receiveLifecyclePost( response, ctx );
	const rootId = Number( post?.id ?? 0 );
	const cascadeIds = Array.isArray( response?.[ cascadeKey ] )
		? response[ cascadeKey ]
		: [];
	cascadeIds.forEach( ( id ) => {
		const documentId = Number( id );
		if ( ! documentId || documentId === rootId ) {
			return;
		}
		ctx.invalidateResolution?.( 'getEntityRecord', [
			'postType',
			DOCUMENT_POST_TYPE,
			documentId,
		] );
	} );
}

// Syncs the lifecycle response and waits for the open editors among the
// cascaded documents to reload, so none of them unlocks on its old status.
async function syncLifecycleRecordsForEditors( response, ctx, cascadeKey ) {
	syncLifecycleEntityRecords( response, ctx, cascadeKey );
	const cascadeIds = response?.[ cascadeKey ];
	if ( Array.isArray( cascadeIds ) && cascadeIds.length > 0 ) {
		await ctx.waitForOpenDocuments?.( cascadeIds );
	}
}

function invalidateDocumentLifecycle( ctx ) {
	applyInvalidationPack( ctx.invalidateResolution, afterDocumentTrash );
	notifySidebarTreeChanged();
	notifyCollectionRowsChanged();
}

export function restoredDocumentStatusMessage(
	status,
	publicDescendantCount = 0,
	rootMessage = restoredRootStatusMessage
) {
	const message = rootMessage( status );
	if ( publicDescendantCount < 1 ) {
		return message;
	}

	return `${ message } ${ sprintf(
		/* translators: %d: number of nested documents that are public again */
		_n(
			'%d nested document is public again.',
			'%d nested documents are public again.',
			publicDescendantCount,
			'cortext'
		),
		publicDescendantCount
	) }`;
}

function restoredRootStatusMessage( status ) {
	if ( status === 'crtxt_archived' ) {
		return __( 'Document restored to Archived.', 'cortext' );
	}

	if ( status === 'publish' ) {
		return __(
			'Document restored as published and is public again.',
			'cortext'
		);
	}

	switch ( status ) {
		case 'private':
			return __( 'Document restored as private.', 'cortext' );
		case 'draft':
			return __( 'Document restored as a draft.', 'cortext' );
		default:
			return __( 'Document restored.', 'cortext' );
	}
}

function unarchivedRootStatusMessage( status ) {
	return status === 'publish'
		? __( 'Document unarchived and is public again.', 'cortext' )
		: __( 'Document unarchived.', 'cortext' );
}

function notifyRestored( response, ctx, noticeId, actions, rootMessage ) {
	const publicDescendantCount = ( response?.published ?? [] ).filter(
		( id ) => id !== response?.post?.id
	).length;
	ctx.createSuccessNotice?.(
		restoredDocumentStatusMessage(
			response?.post?.status,
			publicDescendantCount,
			rootMessage
		),
		{
			id: noticeId,
			type: 'snackbar',
			...( actions ? { actions } : {} ),
		}
	);
}

// Snackbar action that reverses a lifecycle change. A failed undo reports
// itself in the same snackbar slot, since the snackbar that offered it is gone.
// Undos that run an action with its own failure snackbar (trash, archive,
// lock) swallow the error, so the failure shows once.
export function undoAction( ctx, run, noticeId ) {
	return [
		{
			label: __( 'Undo', 'cortext' ),
			onClick: () =>
				run().catch( ( error ) =>
					ctx.createErrorNotice?.(
						error?.message ?? __( "Couldn't undo.", 'cortext' ),
						{ id: noticeId, type: 'snackbar' }
					)
				),
		},
	];
}

// A document action that fails says so in one snackbar, whichever surface
// ran it. The error still reaches the caller, so it can reset its own state.
function reportFailure( ctx, noticeId, fallbackMessage ) {
	return ( error ) => {
		ctx.createErrorNotice?.( error?.message ?? fallbackMessage, {
			id: noticeId,
			type: 'snackbar',
		} );
		throw error;
	};
}

// How many requests run at once when undoing a bulk trash or archive,
// matching the cap the bulk actions themselves use.
const RESTORE_CONCURRENCY = 4;

// Abilities that bring a document back, with the documents that went with it.
const BRING_BACK_ABILITIES = {
	restore: 'cortext/document-restore',
	unarchive: 'cortext/document-unarchive',
};

// Brings back documents trashed or archived together, such as a bulk row
// selection. The lists refresh and the snackbar reports once for the whole
// batch, and a row that fails does not hide the ones that came back. The
// documents that came back reload when they are next shown, instead of
// fetching each one here.
async function restoreDocumentBatch(
	records,
	ctx,
	{ action, failureMessage, successMessage, count = records.length }
) {
	const results = await allSettledWithConcurrency(
		records,
		RESTORE_CONCURRENCY,
		( record ) =>
			runAbility( BRING_BACK_ABILITIES[ action ], { id: record.id } )
	);
	results.forEach( ( result ) => {
		if ( result.status === 'fulfilled' ) {
			syncLifecycleEntityRecords( result.value, ctx, 'restored' );
		}
	} );
	applyInvalidationPack( ctx.invalidateResolution, afterDocumentTrash );
	notifySidebarTreeChanged();
	notifyDocumentTrashChanged();
	notifyDocumentArchiveChanged( { action } );
	notifyCollectionRowsChanged();

	const failed = results.filter(
		( result ) => result.status === 'rejected'
	).length;
	if ( failed > 0 ) {
		ctx.createErrorNotice?.( failureMessage( failed, records.length ), {
			id: 'cortext-document-restore-success',
			type: 'snackbar',
		} );
		return;
	}
	ctx.createSuccessNotice?.( successMessage( count ), {
		id: 'cortext-document-restore-success',
		type: 'snackbar',
	} );
}

// Restores documents trashed together. `restoredCount` is how many come back when
// that's more than the records asked for.
export function restoreDocuments( records, ctx, restoredCount ) {
	return restoreDocumentBatch( records, ctx, {
		count: restoredCount,
		action: 'restore',
		failureMessage: ( failed, total ) =>
			sprintf(
				/* translators: 1: number of documents that could not be restored, 2: number of documents in the batch */
				__( "%1$d of %2$d documents couldn't be restored.", 'cortext' ),
				failed,
				total
			),
		successMessage: ( count ) =>
			sprintf(
				/* translators: %d: number of documents restored from Trash */
				_n(
					'%d document restored.',
					'%d documents restored.',
					count,
					'cortext'
				),
				count
			),
	} );
}

// Unarchives documents archived together.
export function unarchiveDocuments( records, ctx, restoredCount ) {
	return restoreDocumentBatch( records, ctx, {
		count: restoredCount,
		action: 'unarchive',
		failureMessage: ( failed, total ) =>
			sprintf(
				/* translators: 1: number of documents that could not be unarchived, 2: number of documents in the batch */
				__(
					"%1$d of %2$d documents couldn't be unarchived.",
					'cortext'
				),
				failed,
				total
			),
		successMessage: ( count ) =>
			sprintf(
				/* translators: %d: number of documents unarchived */
				_n(
					'%d document unarchived.',
					'%d documents unarchived.',
					count,
					'cortext'
				),
				count
			),
	} );
}

export function movedToTrashMessage( nestedCount = 0 ) {
	if ( nestedCount < 1 ) {
		return __( 'Document moved to Trash.', 'cortext' );
	}
	return sprintf(
		/* translators: %d: number of nested documents moved to Trash along with the document */
		_n(
			'Document and %d nested document moved to Trash.',
			'Document and %d nested documents moved to Trash.',
			nestedCount,
			'cortext'
		),
		nestedCount
	);
}

export function archivedMessage( nestedCount = 0 ) {
	if ( nestedCount < 1 ) {
		return __( 'Document archived.', 'cortext' );
	}
	return sprintf(
		/* translators: %d: number of nested documents archived along with the document */
		_n(
			'Document and %d nested document archived.',
			'Document and %d nested documents archived.',
			nestedCount,
			'cortext'
		),
		nestedCount
	);
}

export function archiveSaveFailureMessage() {
	return __( "Couldn't save changes. Archive was canceled.", 'cortext' );
}

export function trashSaveFailureMessage() {
	return __(
		"Couldn't save changes. Move to Trash was canceled.",
		'cortext'
	);
}

// Saves the open editors, then runs `request` while they stay read-only, so
// nothing typed during an archive or trash is lost when the status changes.
// Resolves false without running `request` when the save fails.
export async function runWithEditorsLocked( ctx, request ) {
	const unlock = ctx.lockEditors?.();
	try {
		if ( ( await ctx.flushActiveEditor?.() ) === false ) {
			return false;
		}
		return await request();
	} finally {
		unlock?.();
	}
}

// Fetches the full record of a document an ability changed and puts it in
// the core-data cache, since abilities answer with a short summary.
async function receiveChangedDocument( id, ctx ) {
	const record = await fetchDocumentRecord( id );
	return receiveCanonicalDocumentRecord( record, ctx.receiveEntityRecords );
}

function refreshDocumentLists( ctx, parentId ) {
	applyInvalidationPack( ctx.invalidateResolution, afterDocumentTrash );
	notifySidebarTreeChanged( { parentId: Number( parentId ) } );
}

async function createInTree( ability, input, ctx ) {
	const created = await runAbility( ability, input );
	const record = await receiveChangedDocument( created.id, ctx );
	refreshDocumentLists( ctx, created.parent );
	notifyProductEvent( DOCUMENT_CREATED_EVENT );
	return record;
}

// Pure create: saves the new document and refreshes the lists. Post-create
// UX (navigation, auto-rename, selection in a block picker) belongs to the
// caller; this function only owns the persistence and cache invalidation.
// Resolves the full record of the new document.
//
// `input` takes `title`, `content` and `parent`. A document without a title
// starts as a draft.
export function createDocument( input, ctx ) {
	return createInTree( 'cortext/document-create', input, ctx );
}

// Creates an empty collection, with its own view, the way `createDocument`
// creates a page. `input` takes `title` and `parent`.
export function createCollection( input, ctx ) {
	return createInTree( 'cortext/collection-create', input, ctx );
}

// Creates a document in a collection, with optional property values keyed
// by property (`field-<id>`), and resolves its full record. Refreshing the
// collection's views is up to the caller, since the table that creates
// rows refreshes its own page.
export async function createRowDocument( { collectionId, title, meta }, ctx ) {
	const created = await runAbility( 'cortext/collection-document-create', {
		collection: collectionId,
		...( title ? { title } : {} ),
		...( meta && Object.keys( meta ).length ? { properties: meta } : {} ),
	} );
	return receiveChangedDocument( created.id, ctx );
}

// Returns a row creator that also records the new row in Recents. Pass
// `recordRecent: false` when the row opens right away, since the router
// records that visit.
export function useCreateRowDocument() {
	const { receiveEntityRecords } = useDispatch( 'core' );
	const { touchRecent } = useRecents();
	return useCallback(
		async ( { recordRecent = true, ...input } ) => {
			const created = await createRowDocument( input, {
				receiveEntityRecords,
			} );
			if ( recordRecent ) {
				touchRecent( { id: created.id } );
			}
			return created;
		},
		[ receiveEntityRecords, touchRecent ]
	);
}

// Returns a function that creates a row from a template, without opening
// it, and records it in Recents.
export function useCreateRowFromTemplate() {
	const { touchRecent } = useRecents();
	return useCallback(
		async ( templateId, data ) => {
			const created = await instantiateTemplate( templateId, data );
			touchRecent( { id: created?.id } );
			return created;
		},
		[ touchRecent ]
	);
}

// Standalone hook for `createDocument`. Any component (sidebar, blocks, etc.)
// can call this without going through `DocumentsProvider`; the hook wires
// the core-data dispatchers itself.
export function useCreateDocument() {
	const { receiveEntityRecords, invalidateResolution } =
		useDispatch( 'core' );
	return useCallback(
		( input = {} ) =>
			createDocument( input, {
				receiveEntityRecords,
				invalidateResolution,
			} ),
		[ receiveEntityRecords, invalidateResolution ]
	);
}

// Standalone hook for `createCollection`, like `useCreateDocument`.
export function useCreateCollectionDocument() {
	const { receiveEntityRecords, invalidateResolution } =
		useDispatch( 'core' );
	return useCallback(
		( input = {} ) =>
			createCollection( input, {
				receiveEntityRecords,
				invalidateResolution,
			} ),
		[ receiveEntityRecords, invalidateResolution ]
	);
}

// Naming a draft makes it private on the server, so its address follows the
// new title.
export async function renameDocument( record, title, ctx ) {
	const updated = await runAbility( 'cortext/document-rename', {
		id: record.id,
		title,
	} ).catch(
		reportFailure(
			ctx,
			'cortext-document-rename-error',
			__( "Couldn't rename this document.", 'cortext' )
		)
	);
	await receiveChangedDocument( record.id, ctx );
	notifySidebarTreeChanged( {
		parentId: Number( updated?.parent ?? record.parent ?? 0 ),
	} );
	await ctx.touchRecent?.( { id: record.id } );
}

// Destination for "Move to…" that takes documents out of the page tree, so
// they live only in their collections.
export const OUTSIDE_TREE = 'outside-tree';

function moveNotice( records, destination, collectionTitle ) {
	const count = records.length;
	if ( collectionTitle ) {
		return sprintf(
			/* translators: %s: collection title */
			_n(
				'Document placed under %s. It wasn’t added to the collection.',
				'Documents placed under %s. They weren’t added to the collection.',
				count,
				'cortext'
			),
			collectionTitle
		);
	}
	if ( destination === OUTSIDE_TREE ) {
		return count === 1
			? __( 'Document now lives only in its collections.', 'cortext' )
			: sprintf(
					/* translators: %d: number of documents taken out of the page tree */
					_n(
						'%d document now lives only in its collections.',
						'%d documents now live only in their collections.',
						count,
						'cortext'
					),
					count
			  );
	}
	if ( records.some( ( record ) => ! isInTree( record ) ) ) {
		return count === 1
			? __(
					'Document moved. It stays in its collections too.',
					'cortext'
			  )
			: sprintf(
					/* translators: %d: number of documents moved */
					_n(
						'%d document moved. It stays in its collections too.',
						'%d documents moved. They stay in their collections too.',
						count,
						'cortext'
					),
					count
			  );
	}
	return count === 1
		? __( 'Document moved.', 'cortext' )
		: sprintf(
				/* translators: %d: number of documents moved */
				_n(
					'%d document moved.',
					'%d documents moved.',
					count,
					'cortext'
				),
				count
		  );
}

// Puts a document under `destination` (a page ID, or 0 for the top level)
// or, with `OUTSIDE_TREE`, takes it out of the tree.
function placeDocument( id, destination ) {
	return destination === OUTSIDE_TREE
		? runAbility( 'cortext/document-tree-remove', { id } )
		: runAbility( 'cortext/document-move', { id, parent: destination } );
}

// Where a document was before a move, so Undo can put it back there.
function previousPlace( record ) {
	return isInTree( record ) ? Number( record.parent ?? 0 ) : OUTSIDE_TREE;
}

// Places each document one at a time, since each goes last in its new
// branch. The ones that moved refresh even when others fail. Resolves the
// documents that moved, their fresh records, and an error saying how many
// didn't, if any.
async function placeDocuments( moves, ctx ) {
	const placed = [];
	let firstError = null;
	for ( const move of moves ) {
		try {
			await placeDocument( move.record.id, move.destination );
			placed.push( move.record );
		} catch ( error ) {
			firstError ??= error;
		}
	}

	const records = await Promise.all(
		placed.map( ( record ) => receiveChangedDocument( record.id, ctx ) )
	);
	if ( placed.length > 0 ) {
		applyInvalidationPack( ctx.invalidateResolution, afterDocumentTrash );
		// Collection tables read their rows outside core-data.
		notifyCollectionRowsChanged();
		// Open the new parent in the sidebar, so a document that went into
		// the tree shows where it went.
		const intoTree = moves.find(
			( move ) =>
				move.destination !== OUTSIDE_TREE &&
				placed.includes( move.record )
		);
		notifySidebarTreeChanged(
			intoTree ? { revealId: Number( intoTree.record.id ) } : undefined
		);
	}

	let error = firstError;
	if ( firstError && moves.length > 1 ) {
		const failed = moves.length - placed.length;
		error = new Error(
			sprintf(
				/* translators: 1: number of documents not moved, 2: reason */
				_n(
					"%1$d document couldn't be moved: %2$s",
					"%1$d documents couldn't be moved: %2$s",
					failed,
					'cortext'
				),
				failed,
				firstError?.message ?? ''
			)
		);
	}
	return { placed, records, error };
}

// Moves documents under another one, to the top level with parent 0, or out
// of the tree with `OUTSIDE_TREE`. A document that lives only in collections
// gets a place in the tree and stays in them; one that leaves the tree keeps
// its traits. Documents already outside the tree stay as they are when the
// destination is `OUTSIDE_TREE`. Undo puts each one back where it was, last
// in its branch. Throws when some couldn't move, after the rest did.
export async function moveDocuments(
	records,
	destination,
	ctx,
	{ collectionTitle } = {}
) {
	const targets =
		destination === OUTSIDE_TREE ? records.filter( isInTree ) : records;
	const {
		placed,
		records: moved,
		error,
	} = await placeDocuments(
		targets.map( ( record ) => ( { record, destination } ) ),
		ctx
	);

	if ( placed.length > 0 ) {
		const noticeId = 'cortext-document-move-success';
		ctx.createSuccessNotice?.(
			moveNotice( placed, destination, collectionTitle ),
			{
				id: noticeId,
				type: 'snackbar',
				actions: undoAction(
					ctx,
					async () => {
						const undone = await placeDocuments(
							placed.map( ( record ) => ( {
								record,
								destination: previousPlace( record ),
							} ) ),
							ctx
						);
						if ( undone.error ) {
							throw undone.error;
						}
					},
					noticeId
				),
			}
		);
	}
	if ( error ) {
		throw error;
	}
	return moved;
}

export async function moveDocument( record, parentId, ctx ) {
	const [ moved ] = await moveDocuments( [ record ], parentId, ctx );
	return moved;
}

export async function duplicateDocument( record, ctx ) {
	const created = await duplicateDocumentRecord(
		record,
		ctx.receiveEntityRecords
	).catch(
		reportFailure(
			ctx,
			'cortext-document-duplicate-error',
			__( "Couldn't duplicate this document.", 'cortext' )
		)
	);
	applyInvalidationPack( ctx.invalidateResolution, afterDocumentTrash );
	notifySidebarTreeChanged( {
		parentId: Number( created?.parent ?? record.parent ?? 0 ),
	} );
	const skipped = Array.isArray( created?.skipped_fields )
		? created.skipped_fields
		: [];
	const hiddenLinks = skipped.filter(
		( field ) => field?.reason === 'hidden_collection'
	);
	if ( hiddenLinks.length > 0 && hiddenLinks.length === skipped.length ) {
		ctx.onDuplicateNotice?.(
			sprintf(
				/* translators: %d: number of properties whose links weren't copied. */
				_n(
					"The copy leaves out %d property's links, since they point to a collection you can't open.",
					"The copy leaves out %d properties' links, since they point to collections you can't open.",
					hiddenLinks.length,
					'cortext'
				),
				hiddenLinks.length
			)
		);
	} else if ( skipped.length > 0 ) {
		ctx.onDuplicateNotice?.(
			sprintf(
				/* translators: %d: number of properties skipped while duplicating a collection. */
				_n(
					"%d property wasn't copied to the new collection. Add it again if you need it.",
					"%d properties weren't copied to the new collection. Add them again if you need them.",
					skipped.length,
					'cortext'
				),
				skipped.length
			)
		);
	} else {
		ctx.onDuplicateNotice?.( null );
	}
	if ( created?.id ) {
		ctx.onAutoRename?.( { id: created.id } );
		ctx.navigate?.( {
			to: '/$',
			params: { _splat: computeDocumentUri( created ) },
		} );
		// The router records the copy when it opens.
		if ( ! ctx.navigate ) {
			ctx.touchRecent( { id: created.id } );
		}
	}
	return created;
}

// Saves and locks the open editors, runs `request`, and syncs its response.
// Resolves the response, or null after telling the user when the save fails.
// A failed request is reported too, then rethrown. `ctx.beforeRequest` runs
// once the editors are saved and cancels like a failed save when it resolves
// false, as when a document open in a peek can't close.
async function runDocumentLifecycle(
	record,
	ctx,
	{
		request,
		cascadeKey,
		saveFailureMessage,
		noticeId,
		failureMessage,
		failureNoticeId,
	}
) {
	const lifecycleFocusIntent =
		ctx.captureLifecycleFocusIntent?.( record ) ?? null;
	try {
		const response = await runWithEditorsLocked( ctx, async () => {
			if ( ( await ctx.beforeRequest?.() ) === false ) {
				return false;
			}
			const result = await request();
			await syncLifecycleRecordsForEditors( result, ctx, cascadeKey );
			return result;
		} );
		if ( response === false ) {
			ctx.cancelLifecycleFocusIntent?.( lifecycleFocusIntent );
			ctx.createErrorNotice?.( saveFailureMessage, {
				id: noticeId,
				type: 'snackbar',
			} );
			return null;
		}
		return { response, lifecycleFocusIntent };
	} catch ( error ) {
		ctx.cancelLifecycleFocusIntent?.( lifecycleFocusIntent );
		reportFailure( ctx, failureNoticeId, failureMessage )( error );
	}
}

// Soft-delete: server trashes descendants. Avoid `deleteEntityRecord` so
// core-data does not drop the open record before the editor finishes its
// block selection writes.
export async function trashDocument( record, ctx ) {
	const result = await runDocumentLifecycle( record, ctx, {
		// The ability lists the document first, then what went with it.
		request: async () => {
			const { trashed } = await runAbility( 'cortext/document-trash', {
				id: record.id,
			} );
			const post = await fetchDocumentRecord( record.id );
			return { ...post, cascade_deleted: trashed.slice( 1 ) };
		},
		cascadeKey: 'cascade_deleted',
		saveFailureMessage: trashSaveFailureMessage(),
		noticeId: 'cortext-document-trash-save-error',
		failureMessage: __(
			"Couldn't move this document to Trash.",
			'cortext'
		),
		failureNoticeId: 'cortext-document-trash-error',
	} );
	if ( ! result ) {
		return null;
	}
	const { response: deleted, lifecycleFocusIntent } = result;
	applyInvalidationPack( ctx.invalidateResolution, afterDocumentTrash );
	notifySidebarTreeChanged();
	notifyDocumentTrashChanged();
	notifyDocumentArchiveChanged( { action: 'trash' } );
	notifyCollectionRowsChanged();
	await cascadeFavorites(
		ctx,
		collectCascadeIds( record, deleted?.cascade_deleted ),
		__(
			"Document moved to Trash, but Favorites couldn't be updated.",
			'cortext'
		)
	);
	ctx.onAfterTrash?.( { record, lifecycleFocusIntent } );
	ctx.createSuccessNotice?.(
		movedToTrashMessage( deleted?.cascade_deleted?.length ?? 0 ),
		{
			id: 'cortext-document-trash-success',
			type: 'snackbar',
			actions: undoAction(
				ctx,
				() => restoreDocument( record, ctx ),
				'cortext-document-trash-success'
			),
		}
	);
	return deleted;
}

// Runs the ability that brings a document back and fetches its full record,
// in the shape the restore and unarchive routes answer with.
async function bringBackDocument( action, record ) {
	const { restored, published } = await runAbility(
		BRING_BACK_ABILITIES[ action ],
		{ id: record.id }
	);
	const post = await fetchDocumentRecord( record.id );
	return { restored, published, post };
}

export async function restoreDocument( record, ctx ) {
	const response = await bringBackDocument( 'restore', record );
	syncLifecycleEntityRecords( response, ctx, 'restored' );
	applyInvalidationPack( ctx.invalidateResolution, afterDocumentTrash );
	notifySidebarTreeChanged();
	notifyDocumentTrashChanged();
	notifyDocumentArchiveChanged( { action: 'restore' } );
	notifyCollectionRowsChanged();
	notifyRestored(
		response,
		ctx,
		'cortext-document-restore-success',
		undoAction(
			ctx,
			() => trashDocument( record, ctx ).catch( () => {} ),
			'cortext-document-restore-success'
		)
	);
	return response;
}

export async function archiveDocument( record, ctx ) {
	const result = await runDocumentLifecycle( record, ctx, {
		request: async () => {
			const { archived } = await runAbility( 'cortext/document-archive', {
				id: record.id,
			} );
			const post = await fetchDocumentRecord( record.id );
			return { archived, post };
		},
		cascadeKey: 'archived',
		saveFailureMessage: archiveSaveFailureMessage(),
		noticeId: 'cortext-document-archive-save-error',
		failureMessage: __( "Couldn't archive this document.", 'cortext' ),
		failureNoticeId: 'cortext-document-archive-error',
	} );
	if ( ! result ) {
		return null;
	}
	const { response, lifecycleFocusIntent } = result;
	invalidateDocumentLifecycle( ctx );
	notifyDocumentArchiveChanged( { action: 'archive' } );
	ctx.onAfterArchive?.( { record, response, lifecycleFocusIntent } );
	// The response lists the root along with its cascade.
	const archivedCount = response?.archived?.length ?? 1;
	ctx.createSuccessNotice?.( archivedMessage( archivedCount - 1 ), {
		id: 'cortext-document-archive-success',
		type: 'snackbar',
		actions: undoAction(
			ctx,
			() => unarchiveDocument( record, ctx ),
			'cortext-document-archive-success'
		),
	} );
	return response;
}

export async function unarchiveDocument( record, ctx ) {
	const response = await bringBackDocument( 'unarchive', record );
	syncLifecycleEntityRecords( response, ctx, 'restored' );
	invalidateDocumentLifecycle( ctx );
	// Unarchiving a collection also brings back rows trashed with another one.
	notifyDocumentTrashChanged();
	notifyDocumentArchiveChanged( { action: 'unarchive' } );
	notifyRestored(
		response,
		ctx,
		'cortext-document-unarchive-success',
		undoAction(
			ctx,
			() => archiveDocument( record, ctx ).catch( () => {} ),
			'cortext-document-unarchive-success'
		),
		unarchivedRootStatusMessage
	);
	return response;
}

export async function emptyTrash( ctx ) {
	const response = await apiFetch( {
		path: '/cortext/v1/documents/empty-trash',
		method: 'POST',
	} );
	applyInvalidationPack( ctx.invalidateResolution, afterDocumentTrash );
	notifySidebarTreeChanged();
	notifyDocumentTrashChanged();
	notifyCollectionRowsChanged();
	return response;
}

export async function permanentlyDeleteDocument( record, ctx ) {
	const response = await apiFetch( {
		path: `/cortext/v1/documents/${ record.id }/permanent-delete`,
		method: 'POST',
	} );
	applyInvalidationPack( ctx.invalidateResolution, afterDocumentTrash );
	notifySidebarTreeChanged();
	notifyDocumentTrashChanged();
	notifyCollectionRowsChanged();
	ctx.createSuccessNotice?.(
		__( 'Document deleted permanently.', 'cortext' ),
		{ id: 'cortext-document-delete-success', type: 'snackbar' }
	);
	return response;
}

// Makes a document the workspace home. `ctx.setHome` is the setter from
// `useWorkspaceHome()`.
export function setHomeDocument( ident, ctx ) {
	return ctx
		.setHome( ident )
		.catch(
			reportFailure(
				ctx,
				'cortext-document-home-error',
				__( "Couldn't set as home.", 'cortext' )
			)
		);
}

const FREEZE_NOTICE_ID = 'cortext-document-freeze';

// Locks or unlocks a document. Open editors save first, so nothing typed
// right before locking is lost, then pick up the read-only state from the
// returned record.
async function setDocumentFrozen( record, ctx, frozen ) {
	// Apply the returned record while the editors are still held, so they go
	// straight from the brief lock to the new state without a flash between.
	const response = await runWithEditorsLocked( ctx, async () => {
		await runAbility(
			frozen ? 'cortext/document-lock' : 'cortext/document-unlock',
			{ id: record.id }
		);
		const result = { post: await fetchDocumentRecord( record.id ) };
		receiveLifecyclePost( result, ctx );
		return result;
	} ).catch(
		reportFailure(
			ctx,
			FREEZE_NOTICE_ID,
			__( "Couldn't change the lock on this document.", 'cortext' )
		)
	);
	if ( response === false ) {
		ctx.createErrorNotice?.(
			frozen
				? __( "Couldn't save changes. Lock was canceled.", 'cortext' )
				: __(
						"Couldn't save changes. Unlock was canceled.",
						'cortext'
				  ),
			{ id: FREEZE_NOTICE_ID, type: 'snackbar' }
		);
		return null;
	}
	notifySidebarTreeChanged();
	notifyCollectionRowsChanged();
	ctx.createSuccessNotice?.(
		frozen
			? __( 'Document locked.', 'cortext' )
			: __( 'Document unlocked.', 'cortext' ),
		{
			id: FREEZE_NOTICE_ID,
			type: 'snackbar',
			actions: undoAction(
				ctx,
				() =>
					setDocumentFrozen( record, ctx, ! frozen ).catch(
						() => {}
					),
				FREEZE_NOTICE_ID
			),
		}
	);
	return response;
}

export function freezeDocument( record, ctx ) {
	return setDocumentFrozen( record, ctx, true );
}

export function unfreezeDocument( record, ctx ) {
	return setDocumentFrozen( record, ctx, false );
}

export const PUBLISH_NOTICE_ID = 'cortext-document-publish';

function publishedMessage( collectionCount = 0 ) {
	if ( collectionCount < 1 ) {
		return __( 'Document published.', 'cortext' );
	}
	return sprintf(
		/* translators: %d: number of collections published along with the document */
		_n(
			'Document published, along with %d collection it shows.',
			'Document published, along with %d collections it shows.',
			collectionCount,
			'cortext'
		),
		collectionCount
	);
}

// Publishes or unpublishes a document. Publishing also publishes the
// collections the saved content shows, so the open editors save first, then
// pick up the new status and address from the returned record.
async function setDocumentPublished( record, ctx, published ) {
	const response = await runWithEditorsLocked( ctx, async () => {
		const result = await runAbility(
			published
				? 'cortext/document-publish'
				: 'cortext/document-unpublish',
			{ id: record.id }
		);
		const post = await fetchDocumentRecord( record.id );
		receiveLifecyclePost( { post }, ctx );
		( result?.collections ?? [] ).forEach( ( id ) =>
			ctx.invalidateResolution?.( 'getEntityRecord', [
				'postType',
				DOCUMENT_POST_TYPE,
				Number( id ),
			] )
		);
		return { ...result, post };
	} );
	if ( response === false ) {
		ctx.createErrorNotice?.(
			published
				? __(
						"Couldn't save changes. Publishing was canceled.",
						'cortext'
				  )
				: __(
						"Couldn't save changes. Unpublishing was canceled.",
						'cortext'
				  ),
			{ id: PUBLISH_NOTICE_ID, type: 'snackbar' }
		);
		return null;
	}
	applyInvalidationPack( ctx.invalidateResolution, afterDocumentPublish );
	ctx.createSuccessNotice?.(
		published
			? publishedMessage( response.collections?.length ?? 0 )
			: __( 'Document unpublished.', 'cortext' ),
		{
			id: PUBLISH_NOTICE_ID,
			type: 'snackbar',
			actions: undoAction(
				ctx,
				() => setDocumentPublished( record, ctx, ! published ),
				PUBLISH_NOTICE_ID
			),
		}
	);
	return response;
}

export async function publishDocument( record, ctx ) {
	const response = await setDocumentPublished( record, ctx, true );
	if ( response ) {
		countFeature( 'publish' );
	}
	return response;
}

export function unpublishDocument( record, ctx ) {
	return setDocumentPublished( record, ctx, false );
}

const ICON_NOTICE_ID = 'cortext-document-icon-notice';
const COVER_NOTICE_ID = 'cortext-document-cover-notice';

// The editor open on the document keeps its own copy of the blocks, so a
// removed icon or cover takes its block out there too, the way the editor's
// own Remove buttons do. An added one gets its block from the editor itself.
function removeOpenEditorBlock( postId, blockName ) {
	if ( select( 'core/editor' ).getCurrentPostId() !== postId ) {
		return;
	}
	const block = select( 'core/block-editor' )
		.getBlocks()
		.find( ( candidate ) => candidate.name === blockName );
	if ( ! block ) {
		return;
	}
	const { removeBlock, updateBlockAttributes } =
		dispatch( 'core/block-editor' );
	updateBlockAttributes( block.clientId, { lock: {} } );
	removeBlock( block.clientId, false );
}

function parseStoredIcon( value ) {
	try {
		return value ? JSON.parse( value ) : null;
	} catch {
		return null;
	}
}

// Changes the icon, given in the shape the document stores it, or removes it
// with `null`.
export async function setDocumentIcon( record, icon, ctx ) {
	const previous = record.meta?.cortext_document_icon ?? '';
	await runAbility( 'cortext/document-icon-update', { id: record.id, icon } );
	const updated = await receiveChangedDocument( record.id, ctx );
	if ( ! icon ) {
		removeOpenEditorBlock( record.id, 'cortext/document-icon' );
	}
	notifySidebarTreeChanged( { parentId: Number( record.parent ?? 0 ) } );
	notifyCollectionRowsChanged();
	ctx.createSuccessNotice?.(
		icon
			? __( 'Icon changed.', 'cortext' )
			: __( 'Icon removed.', 'cortext' ),
		{
			id: ICON_NOTICE_ID,
			type: 'snackbar',
			actions: undoAction(
				ctx,
				() =>
					setDocumentIcon(
						updated,
						parseStoredIcon( previous ),
						ctx
					),
				ICON_NOTICE_ID
			),
		}
	);
	return updated;
}

// Changes the cover to an image from the media library, or removes it with 0.
export async function setDocumentCover( record, cover, ctx ) {
	const previous = record.featured_media ?? 0;
	await runAbility( 'cortext/document-cover-update', {
		id: record.id,
		cover,
	} );
	const updated = await receiveChangedDocument( record.id, ctx );
	if ( ! cover ) {
		removeOpenEditorBlock( record.id, 'cortext/document-cover' );
	}
	notifyCollectionRowsChanged();
	ctx.createSuccessNotice?.(
		cover
			? __( 'Cover changed.', 'cortext' )
			: __( 'Cover removed.', 'cortext' ),
		{
			id: COVER_NOTICE_ID,
			type: 'snackbar',
			actions: undoAction(
				ctx,
				() => setDocumentCover( updated, previous, ctx ),
				COVER_NOTICE_ID
			),
		}
	);
	return updated;
}
