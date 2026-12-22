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
 * @return {Promise<Object|null>} The fresh record, or null.
 */
export async function reloadDocument( id, { clear, receive } ) {
	try {
		const record = await apiFetch( {
			path: `/wp/v2/crtxt_documents/${ id }?context=edit`,
		} );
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
 * @param {number}   id               Document id.
 * @param {Object}   options
 * @param {boolean}  options.hasEdits Whether the editor has unsaved edits.
 * @param {Function} options.clear    `clearEntityRecordEdits`.
 * @param {Function} options.receive  `receiveEntityRecords`.
 * @return {Promise<string>} `reloaded` or `held`.
 */
export async function applyFileChange( id, { hasEdits, clear, receive } ) {
	if ( ! hasEdits ) {
		await reloadDocument( id, { clear, receive } );
		return 'reloaded';
	}
	try {
		await apiFetch( {
			path: `/cortext/v1/folder/hold/${ id }`,
			method: 'POST',
		} );
	} catch {
		// Without the hold the edits are still kept; the notice just won't
		// show until the next change.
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
						hasEdits: registry
							.select( coreStore )
							.hasEditsForEntityRecord(
								'postType',
								DOCUMENT_POST_TYPE,
								id
							),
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
