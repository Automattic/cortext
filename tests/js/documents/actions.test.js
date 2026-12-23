/**
 * Tests for `src/documents/actions.js`.
 *
 * `createDocument` is a pure persist + invalidate action. Post-create UX
 * (navigation, auto-rename, picker selection) is the caller's responsibility.
 * `useCreateDocument` is the standalone hook that wires the core-data
 * dispatchers and binds them to `createDocument`.
 */

import { renderHook, act } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

jest.mock( '@wordpress/data', () => {
	const useDispatch = jest.fn();
	return { __esModule: true, useDispatch };
} );

import { useDispatch } from '@wordpress/data';
import apiFetch from '@wordpress/api-fetch';
import {
	archiveDocument,
	createDocument,
	duplicateDocument,
	emptyTrash,
	freezeDocument,
	renameDocument,
	restoreDocument,
	setHomeDocument,
	restoreDocuments,
	trashDocument,
	unarchiveDocument,
	unarchiveDocuments,
	unfreezeDocument,
	useCreateCollectionDocument,
	useCreateDocument,
} from '../../../src/documents/actions';
import { DOCUMENT_POST_TYPE } from '../../../src/collections';
import { afterDocumentTrash } from '../../../src/documents/invalidation';
import {
	POST_TYPE,
	PUBLISHED_DOCUMENTS_QUERY,
} from '../../../src/components/page-queries';
import { DOCUMENT_ARCHIVE_CHANGED_EVENT } from '../../../src/hooks/documentArchiveInvalidation';
import { DOCUMENT_TRASH_CHANGED_EVENT } from '../../../src/hooks/documentTrashInvalidation';

function makeCtx( overrides = {} ) {
	return {
		saveEntityRecord: jest.fn(),
		invalidateResolution: jest.fn(),
		receiveEntityRecords: jest.fn(),
		setFavorites: jest.fn().mockResolvedValue( undefined ),
		createErrorNotice: jest.fn(),
		createSuccessNotice: jest.fn(),
		...overrides,
	};
}

function expectLifecycleInvalidations( ctx ) {
	const lifecycleCalls = ctx.invalidateResolution.mock.calls.filter(
		( [ selector ] ) => selector !== 'getEntityRecord'
	);
	expect( lifecycleCalls ).toHaveLength( afterDocumentTrash.length );
	afterDocumentTrash.forEach( ( [ selector, args ], index ) => {
		expect( lifecycleCalls[ index ] ).toEqual( [ selector, args ] );
	} );
}

describe( 'createDocument', () => {
	it( 'persists with `status: draft` by default and returns the created record', async () => {
		const ctx = makeCtx();
		ctx.saveEntityRecord.mockResolvedValue( {
			id: 42,
			slug: 'untitled',
		} );

		const result = await createDocument( {}, ctx );

		expect( ctx.saveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			{ status: 'draft' },
			{ throwOnError: true }
		);
		expect( result ).toEqual( { id: 42, slug: 'untitled' } );
	} );

	it( 'merges the caller payload over the default status', async () => {
		const ctx = makeCtx();
		ctx.saveEntityRecord.mockResolvedValue( { id: 7 } );

		await createDocument(
			{ title: 'Untitled', status: 'private', parent: 3 },
			ctx
		);

		expect( ctx.saveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			{ title: 'Untitled', status: 'private', parent: 3 },
			{ throwOnError: true }
		);
	} );

	it( 'invalidates the same lists as trash/duplicate', async () => {
		const ctx = makeCtx();
		ctx.saveEntityRecord.mockResolvedValue( { id: 9 } );

		await createDocument( {}, ctx );

		expect( ctx.invalidateResolution ).toHaveBeenCalledTimes(
			afterDocumentTrash.length
		);
		afterDocumentTrash.forEach( ( [ selector, args ], index ) => {
			expect( ctx.invalidateResolution ).toHaveBeenNthCalledWith(
				index + 1,
				selector,
				args
			);
		} );
	} );

	it( 'skips invalidation when no id comes back', async () => {
		const ctx = makeCtx();
		ctx.saveEntityRecord.mockResolvedValue( null );

		const result = await createDocument( {}, ctx );

		expect( result ).toBeNull();
		expect( ctx.invalidateResolution ).not.toHaveBeenCalled();
	} );

	it( 'rejects without invalidating caches when saving fails', async () => {
		const error = new Error( 'save failed' );
		const ctx = makeCtx();
		ctx.saveEntityRecord.mockRejectedValue( error );

		await expect( createDocument( {}, ctx ) ).rejects.toBe( error );

		expect( ctx.invalidateResolution ).not.toHaveBeenCalled();
	} );
} );

describe( 'renameDocument', () => {
	it( 'rejects when the save fails, so the caller can say so', async () => {
		const ctx = makeCtx( {
			saveEntityRecord: jest.fn(
				async ( kind, name, record, options ) => {
					if ( options?.throwOnError ) {
						throw new Error( 'Rename failed.' );
					}
					return undefined;
				}
			),
			touchRecent: jest.fn(),
		} );

		await expect(
			renameDocument( { id: 7, status: 'private' }, 'New name', ctx )
		).rejects.toThrow( 'Rename failed.' );
		expect( ctx.touchRecent ).not.toHaveBeenCalled();
	} );
} );

describe( 'useCreateDocument', () => {
	beforeEach( () => {
		useDispatch.mockReset();
	} );

	it( 'binds core-data dispatchers and calls saveEntityRecord on invocation', async () => {
		const saveEntityRecord = jest
			.fn()
			.mockResolvedValue( { id: 11, slug: 'about' } );
		const invalidateResolution = jest.fn();
		useDispatch.mockReturnValue( {
			saveEntityRecord,
			invalidateResolution,
		} );

		const { result } = renderHook( () => useCreateDocument() );

		let created;
		await act( async () => {
			created = await result.current( { title: 'About' } );
		} );

		expect( useDispatch ).toHaveBeenCalledWith( 'core' );
		expect( saveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			{ status: 'draft', title: 'About' },
			{ throwOnError: true }
		);
		expect( invalidateResolution ).toHaveBeenCalledTimes(
			afterDocumentTrash.length
		);
		expect( created ).toEqual( { id: 11, slug: 'about' } );
	} );

	it( 'defaults input to an empty object', async () => {
		const saveEntityRecord = jest.fn().mockResolvedValue( { id: 5 } );
		const invalidateResolution = jest.fn();
		useDispatch.mockReturnValue( {
			saveEntityRecord,
			invalidateResolution,
		} );

		const { result } = renderHook( () => useCreateDocument() );

		await act( async () => {
			await result.current();
		} );

		expect( saveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			{ status: 'draft' },
			{ throwOnError: true }
		);
	} );
} );

describe( 'useCreateCollectionDocument', () => {
	beforeEach( () => {
		useDispatch.mockReset();
	} );

	it( 'adds cortext_collection to the caller payload', async () => {
		const saveEntityRecord = jest.fn().mockResolvedValue( { id: 21 } );
		const invalidateResolution = jest.fn();
		useDispatch.mockReturnValue( {
			saveEntityRecord,
			invalidateResolution,
		} );

		const { result } = renderHook( () => useCreateCollectionDocument() );

		await act( async () => {
			await result.current( { title: 'Tasks', parent: 3 } );
		} );

		expect( saveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			{
				status: 'draft',
				title: 'Tasks',
				parent: 3,
				cortext_collection: true,
			},
			{ throwOnError: true }
		);
	} );

	it( 'creates a draft with only the collection flag by default', async () => {
		const saveEntityRecord = jest.fn().mockResolvedValue( { id: 22 } );
		const invalidateResolution = jest.fn();
		useDispatch.mockReturnValue( {
			saveEntityRecord,
			invalidateResolution,
		} );

		const { result } = renderHook( () => useCreateCollectionDocument() );

		await act( async () => {
			await result.current();
		} );

		expect( saveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			{ status: 'draft', cortext_collection: true },
			{ throwOnError: true }
		);
	} );
} );

describe( 'document archive lifecycle', () => {
	beforeEach( () => {
		apiFetch.mockReset();
	} );

	it( 'archives through the dedicated endpoint without filtering favorites', async () => {
		const lifecycleFocusIntent = { token: 1 };
		const ctx = makeCtx( {
			captureLifecycleFocusIntent: jest
				.fn()
				.mockReturnValue( lifecycleFocusIntent ),
			flushActiveEditor: jest.fn().mockResolvedValue( true ),
			onAfterArchive: jest.fn(),
		} );
		const record = { id: 9 };
		const post = { id: 9, status: 'crtxt_archived' };
		apiFetch.mockResolvedValue( { archived: [ 9 ], post } );

		const response = await archiveDocument( record, ctx );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/9/archive',
			method: 'POST',
		} );
		expect( ctx.flushActiveEditor ).toHaveBeenCalledTimes( 1 );
		expect(
			ctx.flushActiveEditor.mock.invocationCallOrder[ 0 ]
		).toBeLessThan( apiFetch.mock.invocationCallOrder[ 0 ] );
		expect( ctx.receiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			[ post ]
		);
		expectLifecycleInvalidations( ctx );
		expect( ctx.invalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecords',
			[ 'postType', POST_TYPE, PUBLISHED_DOCUMENTS_QUERY ]
		);
		expect( ctx.setFavorites ).not.toHaveBeenCalled();
		expect( ctx.captureLifecycleFocusIntent ).toHaveBeenCalledWith(
			record
		);
		expect( ctx.onAfterArchive ).toHaveBeenCalledWith( {
			record,
			response,
			lifecycleFocusIntent,
		} );
		expect( response ).toEqual( { archived: [ 9 ], post } );
	} );

	it( 'aborts archive when the active editor cannot be saved', async () => {
		const lifecycleFocusIntent = { token: 1 };
		const ctx = makeCtx( {
			captureLifecycleFocusIntent: jest
				.fn()
				.mockReturnValue( lifecycleFocusIntent ),
			cancelLifecycleFocusIntent: jest.fn(),
			flushActiveEditor: jest.fn().mockResolvedValue( false ),
			onAfterArchive: jest.fn(),
		} );

		await expect( archiveDocument( { id: 9 }, ctx ) ).resolves.toBeNull();

		expect( apiFetch ).not.toHaveBeenCalled();
		expect( ctx.invalidateResolution ).not.toHaveBeenCalled();
		expect( ctx.receiveEntityRecords ).not.toHaveBeenCalled();
		expect( ctx.cancelLifecycleFocusIntent ).toHaveBeenCalledWith(
			lifecycleFocusIntent
		);
		expect( ctx.onAfterArchive ).not.toHaveBeenCalled();
		expect( ctx.createErrorNotice ).toHaveBeenCalledWith(
			"Couldn't save changes. Archive was canceled.",
			{
				id: 'cortext-document-archive-save-error',
				type: 'snackbar',
			}
		);
	} );

	it( 'cancels a captured focus intent when archiving fails', async () => {
		const lifecycleFocusIntent = { token: 1 };
		const error = new Error( 'Archive failed' );
		const ctx = makeCtx( {
			captureLifecycleFocusIntent: jest
				.fn()
				.mockReturnValue( lifecycleFocusIntent ),
			cancelLifecycleFocusIntent: jest.fn(),
			onAfterArchive: jest.fn(),
		} );
		apiFetch.mockRejectedValue( error );

		await expect( archiveDocument( { id: 9 }, ctx ) ).rejects.toBe( error );

		expect( ctx.cancelLifecycleFocusIntent ).toHaveBeenCalledWith(
			lifecycleFocusIntent
		);
		expect( ctx.onAfterArchive ).not.toHaveBeenCalled();
	} );

	it( 'invalidates individually cached descendants after a cascade archive', async () => {
		const ctx = makeCtx();
		apiFetch.mockResolvedValue( {
			archived: [ 9, 10, 11 ],
			post: { id: 9, status: 'crtxt_archived' },
		} );

		await archiveDocument( { id: 9 }, ctx );

		expect( ctx.invalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecord',
			[ 'postType', 'crtxt_document', 10 ]
		);
		expect( ctx.invalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecord',
			[ 'postType', 'crtxt_document', 11 ]
		);
	} );

	it( 'unarchives, invalidates lifecycle lists, and names the restored status', async () => {
		const ctx = makeCtx();
		const post = { id: 9, status: 'publish' };
		const onArchiveChanged = jest.fn();
		const onTrashChanged = jest.fn();
		window.addEventListener(
			DOCUMENT_ARCHIVE_CHANGED_EVENT,
			onArchiveChanged
		);
		window.addEventListener( DOCUMENT_TRASH_CHANGED_EVENT, onTrashChanged );
		apiFetch.mockResolvedValue( {
			restored: [ 9 ],
			published: [ 9 ],
			post,
		} );

		try {
			await unarchiveDocument( { id: 9 }, ctx );
		} finally {
			window.removeEventListener(
				DOCUMENT_ARCHIVE_CHANGED_EVENT,
				onArchiveChanged
			);
			window.removeEventListener(
				DOCUMENT_TRASH_CHANGED_EVENT,
				onTrashChanged
			);
		}

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/9/unarchive',
			method: 'POST',
		} );
		expectLifecycleInvalidations( ctx );
		expect( onArchiveChanged ).toHaveBeenCalledTimes( 1 );
		expect( onTrashChanged ).toHaveBeenCalledTimes( 1 );
		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'Document unarchived and is public again.',
			expect.objectContaining( {
				id: 'cortext-document-unarchive-success',
				type: 'snackbar',
			} )
		);
		expect( ctx.setFavorites ).not.toHaveBeenCalled();
	} );

	it.each( [
		[
			'a private root with one published descendant',
			{
				restored: [ 9, 10, 11 ],
				published: [ 10 ],
				post: { id: 9, status: 'private' },
			},
			'Document unarchived. 1 nested document is public again.',
		],
		[
			'a private root with several published descendants',
			{
				restored: [ 9, 10, 11 ],
				published: [ 10, 11 ],
				post: { id: 9, status: 'private' },
			},
			'Document unarchived. 2 nested documents are public again.',
		],
		[
			'a published root with published descendants',
			{
				restored: [ 9, 10, 11 ],
				published: [ 9, 10, 11 ],
				post: { id: 9, status: 'publish' },
			},
			'Document unarchived and is public again. 2 nested documents are public again.',
		],
		[
			'a root with no published descendants',
			{
				restored: [ 9, 10 ],
				published: [],
				post: { id: 9, status: 'private' },
			},
			'Document unarchived.',
		],
	] )(
		'says which unarchived documents are public again for %s',
		async ( _label, response, message ) => {
			const ctx = makeCtx();
			apiFetch.mockResolvedValue( response );

			await unarchiveDocument( { id: 9 }, ctx );

			expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
				message,
				expect.objectContaining( {
					id: 'cortext-document-unarchive-success',
					type: 'snackbar',
				} )
			);
		}
	);

	it( 'refreshes Archived when an archived document moves to Trash', async () => {
		const ctx = makeCtx();
		const previous = { id: 9, status: 'trash' };
		const onArchiveChanged = jest.fn();
		window.addEventListener(
			DOCUMENT_ARCHIVE_CHANGED_EVENT,
			onArchiveChanged
		);
		apiFetch.mockResolvedValue( {
			previous,
		} );

		try {
			await trashDocument( { id: 9, status: 'crtxt_archived' }, ctx );
		} finally {
			window.removeEventListener(
				DOCUMENT_ARCHIVE_CHANGED_EVENT,
				onArchiveChanged
			);
		}

		expect( onArchiveChanged ).toHaveBeenCalledTimes( 1 );
		expect( ctx.receiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			[ previous ]
		);
	} );

	it( 'syncs a real top-level soft DELETE response and invalidates descendants', async () => {
		const lifecycleFocusIntent = { token: 2 };
		const ctx = makeCtx( {
			captureLifecycleFocusIntent: jest
				.fn()
				.mockReturnValue( lifecycleFocusIntent ),
			onAfterTrash: jest.fn(),
		} );
		const record = { id: 9 };
		const deleted = {
			id: 9,
			status: 'trash',
			cascade_deleted: [ 10 ],
		};
		apiFetch.mockResolvedValue( deleted );

		await trashDocument( record, ctx );

		expect( ctx.receiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			[ deleted ]
		);
		expect( ctx.invalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecord',
			[ 'postType', 'crtxt_document', 10 ]
		);
		expect( ctx.invalidateResolution ).not.toHaveBeenCalledWith(
			'getEntityRecord',
			[ 'postType', 'crtxt_document', 9 ]
		);
		expect( ctx.onAfterTrash ).toHaveBeenCalledWith( {
			record,
			lifecycleFocusIntent,
		} );
	} );

	it( 'asks again until a large collection has moved, and says how far it is', async () => {
		const more = ( data ) => ( { code: 'cortext_more_to_move', data } );
		const ctx = makeCtx();
		const deleted = {
			id: 9,
			status: 'trash',
			cascade_deleted: [ 1, 2, 3 ],
		};
		apiFetch
			.mockRejectedValueOnce( more( { moved: [ 1, 2 ] } ) )
			.mockRejectedValueOnce( more( { moved: [ 3 ] } ) )
			.mockResolvedValueOnce( deleted );

		await expect( trashDocument( { id: 9 }, ctx ) ).resolves.toBe(
			deleted
		);

		expect( apiFetch ).toHaveBeenCalledTimes( 3 );
		expect(
			ctx.createSuccessNotice.mock.calls.map( ( [ text ] ) => text )
		).toEqual( [
			'Moving to Trash… 2 documents so far.',
			'Moving to Trash… 3 documents so far.',
			expect.stringContaining( 'moved to Trash' ),
		] );
		expect( ctx.createErrorNotice ).not.toHaveBeenCalled();
	} );

	it( 'adds up what each part of a large restore brought back', async () => {
		apiFetch
			.mockRejectedValueOnce( {
				code: 'cortext_more_to_move',
				data: { moved: [ 1, 2 ], published: [ 2 ] },
			} )
			.mockResolvedValueOnce( {
				restored: [ 9, 3 ],
				published: [],
				post: { id: 9, status: 'private' },
			} );

		await expect(
			restoreDocument( { id: 9 }, makeCtx() )
		).resolves.toMatchObject( {
			restored: [ 9, 3, 1, 2 ],
			published: [ 2 ],
		} );
	} );

	it( 'saves the open editors before moving a document to Trash', async () => {
		const unlock = jest.fn();
		const ctx = makeCtx( {
			lockEditors: jest.fn().mockReturnValue( unlock ),
			flushActiveEditor: jest.fn().mockResolvedValue( true ),
		} );
		const deleted = { id: 9, status: 'trash' };
		apiFetch.mockResolvedValue( deleted );

		await expect( trashDocument( { id: 9 }, ctx ) ).resolves.toBe(
			deleted
		);

		const lockOrder = ctx.lockEditors.mock.invocationCallOrder[ 0 ];
		const flushOrder = ctx.flushActiveEditor.mock.invocationCallOrder[ 0 ];
		const requestOrder = apiFetch.mock.invocationCallOrder[ 0 ];
		const syncOrder =
			ctx.receiveEntityRecords.mock.invocationCallOrder[ 0 ];
		expect( lockOrder ).toBeLessThan( flushOrder );
		expect( flushOrder ).toBeLessThan( requestOrder );
		// The trashed status reaches the store before the editors unlock.
		expect( syncOrder ).toBeLessThan(
			unlock.mock.invocationCallOrder[ 0 ]
		);
		expect( unlock ).toHaveBeenCalledTimes( 1 );
	} );

	it.each( [
		[ 'archive', archiveDocument, { archived: [ 9, 10 ] } ],
		[ 'trash', trashDocument, { id: 9, cascade_deleted: [ 10 ] } ],
	] )(
		'keeps the editors locked during the %s until open cascaded documents reload',
		async ( _name, action, response ) => {
			const unlock = jest.fn();
			let finishReload;
			const ctx = makeCtx( {
				lockEditors: jest.fn().mockReturnValue( unlock ),
				flushActiveEditor: jest.fn().mockResolvedValue( true ),
				waitForOpenDocuments: jest.fn(
					() =>
						new Promise( ( resolve ) => {
							finishReload = resolve;
						} )
				),
			} );
			apiFetch.mockResolvedValue( response );

			const result = action( { id: 9 }, ctx );
			await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );

			expect( ctx.waitForOpenDocuments ).toHaveBeenCalledWith(
				expect.arrayContaining( [ 10 ] )
			);
			expect( unlock ).not.toHaveBeenCalled();

			finishReload();
			await result;
			expect( unlock ).toHaveBeenCalledTimes( 1 );
		}
	);

	it( 'cancels Trash when the open editors cannot be saved', async () => {
		const lifecycleFocusIntent = { token: 3 };
		const unlock = jest.fn();
		const ctx = makeCtx( {
			captureLifecycleFocusIntent: jest
				.fn()
				.mockReturnValue( lifecycleFocusIntent ),
			cancelLifecycleFocusIntent: jest.fn(),
			lockEditors: jest.fn().mockReturnValue( unlock ),
			flushActiveEditor: jest.fn().mockResolvedValue( false ),
			onAfterTrash: jest.fn(),
		} );

		await expect( trashDocument( { id: 9 }, ctx ) ).resolves.toBeNull();

		expect( apiFetch ).not.toHaveBeenCalled();
		expect( ctx.setFavorites ).not.toHaveBeenCalled();
		expect( ctx.onAfterTrash ).not.toHaveBeenCalled();
		expect( ctx.cancelLifecycleFocusIntent ).toHaveBeenCalledWith(
			lifecycleFocusIntent
		);
		expect( ctx.createErrorNotice ).toHaveBeenCalledWith(
			"Couldn't save changes. Move to Trash was canceled.",
			{
				id: 'cortext-document-trash-save-error',
				type: 'snackbar',
			}
		);
		expect( unlock ).toHaveBeenCalledTimes( 1 );
	} );

	it.each( [
		[ 'archive', archiveDocument ],
		[ 'trash', trashDocument ],
	] )(
		'keeps the editors locked during the %s request and unlocks them when it fails',
		async ( _name, action ) => {
			const unlock = jest.fn();
			const ctx = makeCtx( {
				lockEditors: jest.fn().mockReturnValue( unlock ),
				flushActiveEditor: jest.fn().mockResolvedValue( true ),
			} );
			let rejectRequest;
			apiFetch.mockReturnValue(
				new Promise( ( resolve, reject ) => {
					rejectRequest = reject;
				} )
			);

			const result = action( { id: 9 }, ctx );
			await Promise.resolve();
			await Promise.resolve();
			expect( apiFetch ).toHaveBeenCalledTimes( 1 );
			expect( unlock ).not.toHaveBeenCalled();

			const error = new Error( 'offline' );
			rejectRequest( error );
			await expect( result ).rejects.toBe( error );
			expect( unlock ).toHaveBeenCalledTimes( 1 );
		}
	);

	it( 'refreshes Trash and Archived when restoring a trashed archived document', async () => {
		const ctx = makeCtx();
		const onArchiveChanged = jest.fn();
		const onTrashChanged = jest.fn();
		window.addEventListener(
			DOCUMENT_ARCHIVE_CHANGED_EVENT,
			onArchiveChanged
		);
		window.addEventListener( DOCUMENT_TRASH_CHANGED_EVENT, onTrashChanged );
		apiFetch.mockResolvedValue( {
			restored: [ 9 ],
			post: { id: 9, status: 'crtxt_archived' },
		} );

		try {
			await restoreDocument( { id: 9 }, ctx );
		} finally {
			window.removeEventListener(
				DOCUMENT_ARCHIVE_CHANGED_EVENT,
				onArchiveChanged
			);
			window.removeEventListener(
				DOCUMENT_TRASH_CHANGED_EVENT,
				onTrashChanged
			);
		}

		expect( onTrashChanged ).toHaveBeenCalledTimes( 1 );
		expect( onArchiveChanged ).toHaveBeenCalledTimes( 1 );
		expect( ctx.receiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			[ { id: 9, status: 'crtxt_archived' } ]
		);
		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'Document restored to Archived.',
			{
				id: 'cortext-document-restore-success',
				type: 'snackbar',
				actions: [ expect.objectContaining( { label: 'Undo' } ) ],
			}
		);
	} );

	it.each( [
		[
			'a private root with a published descendant',
			{
				restored: [ 9, 10 ],
				published: [ 10 ],
				post: { id: 9, status: 'private' },
			},
			'Document restored as private. 1 nested document is public again.',
		],
		[
			'a published root with published descendants',
			{
				restored: [ 9, 10, 11 ],
				published: [ 9, 10, 11 ],
				post: { id: 9, status: 'publish' },
			},
			'Document restored as published and is public again. 2 nested documents are public again.',
		],
		[
			'a root with no published descendants',
			{
				restored: [ 9, 10 ],
				published: [],
				post: { id: 9, status: 'draft' },
			},
			'Document restored as a draft.',
		],
	] )(
		'says which documents restored from Trash are public again for %s',
		async ( _label, response, message ) => {
			const ctx = makeCtx();
			apiFetch.mockResolvedValue( response );

			await restoreDocument( { id: 9 }, ctx );

			expect( ctx.createSuccessNotice ).toHaveBeenCalledWith( message, {
				id: 'cortext-document-restore-success',
				type: 'snackbar',
				actions: [ expect.objectContaining( { label: 'Undo' } ) ],
			} );
		}
	);

	it( 'invalidates every cached descendant restored from Trash', async () => {
		const ctx = makeCtx();
		apiFetch.mockResolvedValue( {
			restored: [ 9, 10, 11 ],
			post: { id: 9, status: 'private' },
		} );

		await restoreDocument( { id: 9 }, ctx );

		expect( ctx.invalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecord',
			[ 'postType', 'crtxt_document', 10 ]
		);
		expect( ctx.invalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecord',
			[ 'postType', 'crtxt_document', 11 ]
		);
	} );
} );

describe( 'Trash snackbars', () => {
	beforeEach( () => {
		apiFetch.mockReset();
	} );

	function undoFrom( notice ) {
		const [ , options ] = notice.mock.calls.at( -1 );
		return options.actions.find( ( action ) => action.label === 'Undo' );
	}

	it( 'says what moved to Trash and restores it on Undo', async () => {
		const ctx = makeCtx();
		apiFetch.mockResolvedValueOnce( {
			id: 9,
			status: 'trash',
			cascade_deleted: [ 10, 11 ],
		} );

		await trashDocument( { id: 9 }, ctx );

		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'Document and 2 nested documents moved to Trash.',
			expect.objectContaining( {
				id: 'cortext-document-trash-success',
				type: 'snackbar',
			} )
		);

		apiFetch.mockResolvedValueOnce( {
			restored: [ 9, 10, 11 ],
			post: { id: 9, status: 'private' },
		} );
		await act( () => undoFrom( ctx.createSuccessNotice ).onClick() );

		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/cortext/v1/documents/9/restore',
			method: 'POST',
		} );
	} );

	it( 'moves a restored document back to Trash on Undo', async () => {
		const ctx = makeCtx();
		apiFetch.mockResolvedValueOnce( {
			restored: [ 9 ],
			post: { id: 9, status: 'draft' },
		} );

		await restoreDocument( { id: 9 }, ctx );

		apiFetch.mockResolvedValueOnce( { id: 9, status: 'trash' } );
		await act( () => undoFrom( ctx.createSuccessNotice ).onClick() );

		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/wp/v2/crtxt_documents/9',
			method: 'DELETE',
		} );
	} );

	it( 'reports a failed Undo once, from the action it ran', async () => {
		const ctx = makeCtx();
		apiFetch.mockResolvedValueOnce( {
			restored: [ 9 ],
			post: { id: 9, status: 'draft' },
		} );
		await restoreDocument( { id: 9 }, ctx );

		apiFetch.mockRejectedValueOnce( new Error( 'Nope' ) );
		await act( () => undoFrom( ctx.createSuccessNotice ).onClick() );

		expect( ctx.createErrorNotice ).toHaveBeenCalledTimes( 1 );
		expect( ctx.createErrorNotice ).toHaveBeenCalledWith( 'Nope', {
			id: 'cortext-document-trash-error',
			type: 'snackbar',
		} );
	} );

	it( 'reports a failed move to Trash once, and lets the caller know', async () => {
		const ctx = makeCtx();
		apiFetch.mockRejectedValueOnce( new Error( 'Nope' ) );

		await expect( trashDocument( { id: 9 }, ctx ) ).rejects.toThrow(
			'Nope'
		);

		expect( ctx.createErrorNotice ).toHaveBeenCalledTimes( 1 );
		expect( ctx.createErrorNotice ).toHaveBeenCalledWith( 'Nope', {
			id: 'cortext-document-trash-error',
			type: 'snackbar',
		} );
	} );

	it( 'restores documents trashed together and refreshes the lists once', async () => {
		const ctx = makeCtx();
		const onTrashChanged = jest.fn();
		window.addEventListener( DOCUMENT_TRASH_CHANGED_EVENT, onTrashChanged );
		apiFetch.mockImplementation( ( { path } ) =>
			Promise.resolve( {
				restored: [],
				post: { id: Number( path.match( /\d+/ )[ 0 ] ) },
			} )
		);

		try {
			await restoreDocuments( [ { id: 1 }, { id: 2 }, { id: 3 } ], ctx );
		} finally {
			window.removeEventListener(
				DOCUMENT_TRASH_CHANGED_EVENT,
				onTrashChanged
			);
		}

		expect( apiFetch ).toHaveBeenCalledTimes( 3 );
		expect( onTrashChanged ).toHaveBeenCalledTimes( 1 );
		expectLifecycleInvalidations( ctx );
		expect( ctx.createSuccessNotice ).toHaveBeenCalledTimes( 1 );
		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'3 documents restored.',
			{ id: 'cortext-document-restore-success', type: 'snackbar' }
		);
	} );

	it( 'restores at most four documents at a time', async () => {
		const ctx = makeCtx();
		let inFlight = 0;
		let maxInFlight = 0;
		apiFetch.mockImplementation( async () => {
			inFlight++;
			maxInFlight = Math.max( maxInFlight, inFlight );
			await Promise.resolve();
			inFlight--;
			return { restored: [], post: null };
		} );

		await restoreDocuments(
			Array.from( { length: 10 }, ( _, index ) => ( { id: index + 1 } ) ),
			ctx
		);

		expect( apiFetch ).toHaveBeenCalledTimes( 10 );
		expect( maxInFlight ).toBe( 4 );
	} );

	it( 'says how many documents could not be restored', async () => {
		const ctx = makeCtx();
		apiFetch
			.mockResolvedValueOnce( { restored: [ 1 ], post: { id: 1 } } )
			.mockRejectedValueOnce( new Error( 'Nope' ) );

		await restoreDocuments( [ { id: 1 }, { id: 2 } ], ctx );

		expect( ctx.createSuccessNotice ).not.toHaveBeenCalled();
		expect( ctx.createErrorNotice ).toHaveBeenCalledWith(
			"1 of 2 documents couldn't be restored.",
			{ id: 'cortext-document-restore-success', type: 'snackbar' }
		);
	} );

	it( 'empties Trash and refreshes the lists', async () => {
		const ctx = makeCtx();
		const onTrashChanged = jest.fn();
		window.addEventListener( DOCUMENT_TRASH_CHANGED_EVENT, onTrashChanged );
		apiFetch.mockResolvedValueOnce( { deleted: [ 1, 2 ] } );

		let response;
		try {
			response = await emptyTrash( ctx );
		} finally {
			window.removeEventListener(
				DOCUMENT_TRASH_CHANGED_EVENT,
				onTrashChanged
			);
		}

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/empty-trash',
			method: 'POST',
		} );
		expect( response ).toEqual( { deleted: [ 1, 2 ] } );
		expect( onTrashChanged ).toHaveBeenCalledTimes( 1 );
		expectLifecycleInvalidations( ctx );
	} );
} );

describe( 'Archive snackbars', () => {
	beforeEach( () => {
		apiFetch.mockReset();
	} );

	function undoFrom( notice ) {
		const [ , options ] = notice.mock.calls.at( -1 );
		return options.actions.find( ( action ) => action.label === 'Undo' );
	}

	it( 'says what was archived and unarchives it on Undo', async () => {
		const ctx = makeCtx();
		apiFetch.mockResolvedValueOnce( {
			archived: [ 9, 10, 11 ],
			post: { id: 9, status: 'crtxt_archived' },
		} );

		await archiveDocument( { id: 9 }, ctx );

		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'Document and 2 nested documents archived.',
			expect.objectContaining( {
				id: 'cortext-document-archive-success',
				type: 'snackbar',
			} )
		);

		apiFetch.mockResolvedValueOnce( {
			restored: [ 9, 10, 11 ],
			post: { id: 9, status: 'draft' },
		} );
		await act( () => undoFrom( ctx.createSuccessNotice ).onClick() );

		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/cortext/v1/documents/9/unarchive',
			method: 'POST',
		} );
	} );

	it( 'archives an unarchived document again on Undo', async () => {
		const ctx = makeCtx();
		apiFetch.mockResolvedValueOnce( {
			restored: [ 9 ],
			post: { id: 9, status: 'draft' },
		} );

		await unarchiveDocument( { id: 9 }, ctx );

		apiFetch.mockResolvedValueOnce( {
			archived: [ 9 ],
			post: { id: 9, status: 'crtxt_archived' },
		} );
		await act( () => undoFrom( ctx.createSuccessNotice ).onClick() );

		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/cortext/v1/documents/9/archive',
			method: 'POST',
		} );
		expect( ctx.createSuccessNotice ).toHaveBeenLastCalledWith(
			'Document archived.',
			expect.objectContaining( {
				id: 'cortext-document-archive-success',
			} )
		);
	} );

	it( 'unarchives documents archived together and refreshes Archived once', async () => {
		const ctx = makeCtx();
		const onArchiveChanged = jest.fn();
		window.addEventListener(
			DOCUMENT_ARCHIVE_CHANGED_EVENT,
			onArchiveChanged
		);
		apiFetch.mockImplementation( ( { path } ) =>
			Promise.resolve( {
				restored: [],
				post: { id: Number( path.match( /\d+/ )[ 0 ] ) },
			} )
		);

		try {
			await unarchiveDocuments( [ { id: 1 }, { id: 2 } ], ctx );
		} finally {
			window.removeEventListener(
				DOCUMENT_ARCHIVE_CHANGED_EVENT,
				onArchiveChanged
			);
		}

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/1/unarchive',
			method: 'POST',
		} );
		expect( apiFetch ).toHaveBeenCalledTimes( 2 );
		expect( onArchiveChanged ).toHaveBeenCalledTimes( 1 );
		expectLifecycleInvalidations( ctx );
		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'2 documents unarchived.',
			{ id: 'cortext-document-restore-success', type: 'snackbar' }
		);
	} );

	it( 'says how many documents could not be unarchived', async () => {
		const ctx = makeCtx();
		apiFetch
			.mockResolvedValueOnce( { restored: [ 1 ], post: { id: 1 } } )
			.mockRejectedValueOnce( new Error( 'Nope' ) );

		await unarchiveDocuments( [ { id: 1 }, { id: 2 } ], ctx );

		expect( ctx.createSuccessNotice ).not.toHaveBeenCalled();
		expect( ctx.createErrorNotice ).toHaveBeenCalledWith(
			"1 of 2 documents couldn't be unarchived.",
			{ id: 'cortext-document-restore-success', type: 'snackbar' }
		);
	} );
} );

describe( 'document lock', () => {
	beforeEach( () => {
		apiFetch.mockReset();
	} );

	it.each( [
		[ 'lock', freezeDocument, "Couldn't save changes. Lock was canceled." ],
		[
			'unlock',
			unfreezeDocument,
			"Couldn't save changes. Unlock was canceled.",
		],
	] )(
		'names the %s that a failed save canceled',
		async ( _label, run, message ) => {
			const ctx = makeCtx( {
				flushActiveEditor: jest.fn().mockResolvedValue( false ),
			} );

			await run( { id: 9 }, ctx );

			expect( apiFetch ).not.toHaveBeenCalled();
			expect( ctx.createErrorNotice ).toHaveBeenCalledWith(
				message,
				expect.objectContaining( { type: 'snackbar' } )
			);
		}
	);
} );

describe( 'failure snackbars', () => {
	beforeEach( () => {
		apiFetch.mockReset();
	} );

	async function expectReportedOnce( run, ctx, id ) {
		await expect( run ).rejects.toThrow( 'Nope' );
		expect( ctx.createErrorNotice ).toHaveBeenCalledTimes( 1 );
		expect( ctx.createErrorNotice ).toHaveBeenCalledWith( 'Nope', {
			id,
			type: 'snackbar',
		} );
	}

	it( 'reports a failed rename', async () => {
		const ctx = makeCtx( {
			saveEntityRecord: jest
				.fn()
				.mockRejectedValue( new Error( 'Nope' ) ),
			touchRecent: jest.fn(),
		} );

		await expectReportedOnce(
			renameDocument( { id: 7, status: 'private' }, 'New name', ctx ),
			ctx,
			'cortext-document-rename-error'
		);
		expect( ctx.saveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			{ id: 7, title: 'New name' },
			{ throwOnError: true }
		);
		expect( ctx.touchRecent ).not.toHaveBeenCalled();
	} );

	it( 'reports a failed duplicate', async () => {
		const ctx = makeCtx( { navigate: jest.fn() } );
		apiFetch.mockRejectedValueOnce( new Error( 'Nope' ) );

		await expectReportedOnce(
			duplicateDocument( { id: 7 }, ctx ),
			ctx,
			'cortext-document-duplicate-error'
		);
		expect( ctx.navigate ).not.toHaveBeenCalled();
	} );

	it( 'reports a failed set as home', async () => {
		const ctx = makeCtx( {
			setHome: jest.fn().mockRejectedValue( new Error( 'Nope' ) ),
		} );

		await expectReportedOnce(
			setHomeDocument( { id: 7 }, ctx ),
			ctx,
			'cortext-document-home-error'
		);
	} );
} );
