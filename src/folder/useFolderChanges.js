import apiFetch from '@wordpress/api-fetch';
import { useDispatch, useRegistry } from '@wordpress/data';
import { useEffect, useRef } from '@wordpress/element';
import { store as coreStore } from '@wordpress/core-data';

import { DOCUMENT_POST_TYPE } from '../collections';
import { notifyBacklinksChanged } from '../hooks/backlinksInvalidation';
import { notifyDocumentArchiveChanged } from '../hooks/documentArchiveInvalidation';
import { notifyDocumentTrashChanged } from '../hooks/documentTrashInvalidation';
import { notifyCollectionRowsChanged } from '../hooks/rowInvalidation';
import { notifySidebarTreeChanged } from '../hooks/sidebarTreeInvalidation';
import { registerFileRevisionMiddleware } from './fileRevision';

// The block editor counts typing as an edit once it stops for a second.
const TYPING_PAUSE_MS = 1100;

// The desktop app sends this when files in the documents folder changed and
// Cortext read them in. `detail.documents` lists the documents whose content
// changed.
export const FOLDER_CHANGED_EVENT = 'cortext-folder-changed';

/**
 * Loads a document again from the server and drops the edits the editor
 * holds, so a document open while its file changed shows the file's
 * version and the next autosave doesn't write the old one back. The same
 * way a lock takeover loads the post.
 *
 * @param {number}   id                  Document id.
 * @param {Object}   dispatchers         core-data dispatchers.
 * @param {Function} dispatchers.clear   `clearEntityRecordEdits`.
 * @param {Function} dispatchers.receive `receiveEntityRecords`.
 * @param {Function} dispatchers.isStale Whether to leave the document alone
 *                                       after all, asked once it's loaded.
 * @return {Promise<Object|null>} The fresh record, or null.
 */
export async function reloadDocument(
	id,
	{ clear, receive, isStale = () => false }
) {
	try {
		const record = await apiFetch( {
			path: `/wp/v2/crtxt_documents/${ id }?context=edit`,
		} );
		if ( isStale() ) {
			return null;
		}
		clear( 'postType', DOCUMENT_POST_TYPE, id );
		receive( 'postType', DOCUMENT_POST_TYPE, [ record ], undefined, true );
		return record;
	} catch {
		// Gone, or not readable: the lists below catch up without it.
		return null;
	}
}

/**
 * What to do with a document whose file changed: load the file's version
 * when nothing is being edited, or hold the file when there are unsaved
 * edits, so they aren't dropped and the person picks a side.
 *
 * @param {number}   id                Document id.
 * @param {Object}   options
 * @param {Function} options.hasEdits  Whether the editor has unsaved edits now.
 * @param {Function} options.getBlocks The blocks the editor holds now, or
 *                                     undefined when nothing was typed.
 * @param {Function} options.clear     `clearEntityRecordEdits`.
 * @param {Function} options.receive   `receiveEntityRecords`.
 * @return {Promise<string>} `reloaded`, `held`, or `kept` when the file
 *                           couldn't be held.
 */
export async function applyFileChange(
	id,
	{ hasEdits, getBlocks, clear, receive }
) {
	if ( ! hasEdits() ) {
		const blocks = getBlocks();
		if ( blocks ) {
			// What's being typed doesn't count as an edit yet: give it time to.
			await new Promise( ( resolve ) =>
				setTimeout( resolve, TYPING_PAUSE_MS )
			);
		}
		// Something typed meanwhile isn't dropped: hold instead.
		let isEdited = false;
		await reloadDocument( id, {
			clear,
			isStale: () => {
				isEdited = hasEdits() || getBlocks() !== blocks;
				return isEdited;
			},
			receive,
		} );
		if ( ! isEdited ) {
			return 'reloaded';
		}
	}
	try {
		await apiFetch( {
			path: `/cortext/v1/folder/hold/${ id }`,
			method: 'POST',
		} );
	} catch {
		// Loading the record now would bring the file's current revision, and
		// the next save would go over the file. With the old one the server
		// refuses that save and holds the file itself.
		return 'kept';
	}
	// The record loads again so the notice shows; the edits stay on top.
	await reloadDocument( id, { clear: () => {}, receive } );
	return 'held';
}

/**
 * Brings the app up to date with what the documents folder changed: each
 * changed document loads again, unless it has unsaved edits, and every
 * list that may show it refreshes.
 */
export default function useFolderChanges() {
	const registry = useRegistry();
	const { clearEntityRecordEdits, receiveEntityRecords } =
		useDispatch( coreStore );
	// Every event lists all conflicts; only new ones need loading again.
	const knownConflicts = useRef( new Set() );

	useEffect( () => {
		if ( typeof window === 'undefined' ) {
			return undefined;
		}
		registerFileRevisionMiddleware( FOLDER_CHANGED_EVENT );
		const onChanged = async ( event ) => {
			const ids = ( event?.detail?.documents ?? [] )
				.map( Number )
				.filter( ( id ) => Number.isFinite( id ) && id > 0 );
			// Documents now in conflict load again too, so the banner shows,
			// but keep their edits: nothing was decided yet.
			const current = ( event?.detail?.conflicts ?? [] )
				.map( ( conflict ) => Number( conflict?.id ) )
				.filter( ( id ) => id > 0 );
			const conflicted = current.filter(
				( id ) =>
					! ids.includes( id ) && ! knownConflicts.current.has( id )
			);
			knownConflicts.current = new Set( current );
			await Promise.all( [
				...ids.map( ( id ) =>
					applyFileChange( id, {
						hasEdits: () =>
							registry
								.select( coreStore )
								.hasEditsForEntityRecord(
									'postType',
									DOCUMENT_POST_TYPE,
									id
								),
						getBlocks: () =>
							registry
								.select( coreStore )
								.getEntityRecordEdits(
									'postType',
									DOCUMENT_POST_TYPE,
									id
								)?.blocks,
						clear: clearEntityRecordEdits,
						receive: receiveEntityRecords,
					} )
				),
				...conflicted.map( ( id ) =>
					reloadDocument( id, {
						clear: () => {},
						receive: receiveEntityRecords,
					} )
				),
			] );
			notifySidebarTreeChanged();
			notifyCollectionRowsChanged();
			notifyDocumentTrashChanged();
			notifyDocumentArchiveChanged();
			notifyBacklinksChanged();
		};
		window.addEventListener( FOLDER_CHANGED_EVENT, onChanged );
		return () =>
			window.removeEventListener( FOLDER_CHANGED_EVENT, onChanged );
	}, [ registry, clearEntityRecordEdits, receiveEntityRecords ] );
}
