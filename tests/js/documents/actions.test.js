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

const mockCountFeature = jest.fn();
jest.mock( '../../../src/usageStats', () => ( {
	countFeature: ( ...args ) => mockCountFeature( ...args ),
} ) );

const mockTouchRecent = jest.fn();
jest.mock( '../../../src/hooks/useRecents', () => ( {
	useRecents: () => ( { touchRecent: mockTouchRecent } ),
} ) );
jest.mock( '../../../src/templates/actions', () => ( {
	instantiateTemplate: jest.fn(),
} ) );

jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	dispatch: jest.fn(),
	select: jest.fn(),
	useDispatch: jest.fn(),
} ) );

import { dispatch, select, useDispatch } from '@wordpress/data';
import apiFetch from '@wordpress/api-fetch';
import { runAbility } from '../../../src/abilities/runAbility';
import {
	archiveDocument,
	createDocument,
	createRowDocument,
	duplicateDocument,
	emptyTrash,
	freezeDocument,
	moveDocument,
	moveDocuments,
	OUTSIDE_TREE,
	publishDocument,
	renameDocument,
	restoreDocument,
	setHomeDocument,
	restoreDocuments,
	setDocumentCover,
	setDocumentIcon,
	trashDocument,
	unarchiveDocument,
	unarchiveDocuments,
	unfreezeDocument,
	unpublishDocument,
	useCreateCollectionDocument,
	useCreateDocument,
	useCreateRowDocument,
	useCreateRowFromTemplate,
} from '../../../src/documents/actions';
import { DOCUMENT_POST_TYPE } from '../../../src/collections';
import { instantiateTemplate } from '../../../src/templates/actions';
import { afterDocumentTrash } from '../../../src/documents/invalidation';
import {
	POST_TYPE,
	PUBLISHED_DOCUMENTS_QUERY,
} from '../../../src/components/page-queries';
import { DOCUMENT_ARCHIVE_CHANGED_EVENT } from '../../../src/hooks/documentArchiveInvalidation';
import { DOCUMENT_TRASH_CHANGED_EVENT } from '../../../src/hooks/documentTrashInvalidation';
import { SIDEBAR_TREE_CHANGED_EVENT } from '../../../src/hooks/sidebarTreeInvalidation';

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

// The ability answers with `output`; the full record fetched afterwards is
// `post`.
function mockAbility( output, post ) {
	runAbility.mockResolvedValueOnce( output );
	apiFetch.mockResolvedValueOnce( post );
}

function expectRecordFetched( id ) {
	expect( apiFetch ).toHaveBeenCalledWith( {
		path: `/wp/v2/crtxt_documents/${ id }?context=edit`,
	} );
}

beforeEach( () => {
	apiFetch.mockReset();
} );

function expectLifecycleInvalidations( ctx ) {
	const lifecycleCalls = ctx.invalidateResolution.mock.calls.filter(
		( [ selector ] ) => selector !== 'getEntityRecord'
	);
	expect( lifecycleCalls ).toHaveLength( afterDocumentTrash.length );
	afterDocumentTrash.forEach( ( [ selector, args ], index ) => {
		expect( lifecycleCalls[ index ] ).toEqual( [ selector, args ] );
	} );
}

describe( 'freezeDocument and unfreezeDocument', () => {
	function lockingCtx( calls ) {
		return makeCtx( {
			lockEditors: jest.fn( () => () => calls.push( 'unlock' ) ),
			flushActiveEditor: jest.fn().mockResolvedValue( true ),
			receiveEntityRecords: jest.fn( () => calls.push( 'receive' ) ),
		} );
	}

	it.each( [
		[ 'cortext/document-lock', freezeDocument ],
		[ 'cortext/document-unlock', unfreezeDocument ],
	] )(
		'runs %s and applies the record before the editors unlock',
		async ( ability, action ) => {
			const calls = [];
			const ctx = lockingCtx( calls );
			const post = { id: 9, cortext_frozen: true };
			mockAbility( { id: 9 }, post );

			await action( { id: 9 }, ctx );

			expect( runAbility ).toHaveBeenCalledWith( ability, { id: 9 } );
			expectRecordFetched( 9 );
			expect( ctx.receiveEntityRecords ).toHaveBeenCalledWith(
				'postType',
				DOCUMENT_POST_TYPE,
				[ post ]
			);
			expect( calls ).toEqual( [ 'receive', 'unlock' ] );
		}
	);

	it( 'skips the ability when the open editor could not save', async () => {
		const calls = [];
		const ctx = lockingCtx( calls );
		ctx.flushActiveEditor.mockResolvedValue( false );

		await expect( freezeDocument( { id: 9 }, ctx ) ).resolves.toBeNull();

		expect( runAbility ).not.toHaveBeenCalled();
		expect( ctx.createErrorNotice ).toHaveBeenCalled();
		expect( calls ).toEqual( [ 'unlock' ] );
	} );
} );

describe( 'createDocument', () => {
	it( 'creates through the ability and returns the full record', async () => {
		const ctx = makeCtx();
		const record = { id: 42, slug: 'untitled', parent: 3 };
		mockAbility( { id: 42, parent: 3 }, record );

		const result = await createDocument(
			{ title: 'Notes', parent: 3 },
			ctx
		);

		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-create', {
			title: 'Notes',
			parent: 3,
		} );
		expectRecordFetched( 42 );
		expect( ctx.receiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			[ record ],
			undefined,
			false
		);
		expect( result ).toEqual( record );
	} );

	it( 'invalidates the same lists as trash/duplicate', async () => {
		const ctx = makeCtx();
		mockAbility( { id: 9, parent: 0 }, { id: 9 } );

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

	it( 'rejects without invalidating caches when the ability fails', async () => {
		const error = new Error( 'create failed' );
		const ctx = makeCtx();
		runAbility.mockRejectedValue( error );

		await expect( createDocument( {}, ctx ) ).rejects.toBe( error );

		expect( apiFetch ).not.toHaveBeenCalled();
		expect( ctx.invalidateResolution ).not.toHaveBeenCalled();
	} );
} );

describe( 'renameDocument', () => {
	it( 'rejects when the save fails, so the caller can say so', async () => {
		const ctx = makeCtx( { touchRecent: jest.fn() } );
		runAbility.mockRejectedValueOnce( new Error( 'Rename failed.' ) );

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

	it( 'binds core-data dispatchers and creates through the ability', async () => {
		const receiveEntityRecords = jest.fn();
		const invalidateResolution = jest.fn();
		useDispatch.mockReturnValue( {
			receiveEntityRecords,
			invalidateResolution,
		} );
		mockAbility( { id: 11, parent: 0 }, { id: 11, slug: 'about' } );

		const { result } = renderHook( () => useCreateDocument() );

		let created;
		await act( async () => {
			created = await result.current( { title: 'About' } );
		} );

		expect( useDispatch ).toHaveBeenCalledWith( 'core' );
		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-create', {
			title: 'About',
		} );
		expect( invalidateResolution ).toHaveBeenCalledTimes(
			afterDocumentTrash.length
		);
		expect( created ).toEqual( { id: 11, slug: 'about' } );
	} );

	it( 'defaults input to an empty object', async () => {
		useDispatch.mockReturnValue( {
			receiveEntityRecords: jest.fn(),
			invalidateResolution: jest.fn(),
		} );
		mockAbility( { id: 5, parent: 0 }, { id: 5 } );

		const { result } = renderHook( () => useCreateDocument() );

		await act( async () => {
			await result.current();
		} );

		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/document-create',
			{}
		);
	} );
} );

describe( 'renameDocument and moveDocument', () => {
	it( 'renames through the ability and caches the renamed record', async () => {
		const ctx = makeCtx( { touchRecent: jest.fn() } );
		const record = { id: 9, title: 'Roadmap', parent: 2 };
		mockAbility( { id: 9, title: 'Roadmap', parent: 2 }, record );

		await renameDocument( { id: 9, parent: 2 }, 'Roadmap', ctx );

		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-rename', {
			id: 9,
			title: 'Roadmap',
		} );
		expect( ctx.receiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			[ record ],
			undefined,
			false
		);
		expect( ctx.touchRecent ).toHaveBeenCalledWith( { id: 9 } );
	} );

	it( 'moves through the ability, refreshes the lists and says so', async () => {
		const ctx = makeCtx();
		const onTreeChanged = jest.fn();
		window.addEventListener( SIDEBAR_TREE_CHANGED_EVENT, onTreeChanged, {
			once: true,
		} );
		const record = { id: 9, parent: 4 };
		mockAbility( { id: 9, parent: 4 }, record );

		const moved = await moveDocument( { id: 9, parent: 0 }, 4, ctx );

		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-move', {
			id: 9,
			parent: 4,
		} );
		expectRecordFetched( 9 );
		expect( moved ).toEqual( record );
		expectLifecycleInvalidations( ctx );
		// The new parent may be closed in the sidebar.
		expect( onTreeChanged.mock.calls[ 0 ][ 0 ].detail ).toEqual( {
			revealId: 9,
		} );
		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'Document moved.',
			expect.objectContaining( {
				id: 'cortext-document-move-success',
				type: 'snackbar',
			} )
		);
	} );
} );

describe( 'moveDocuments', () => {
	beforeEach( () => {
		runAbility.mockClear();
	} );

	it( 'moves rows one at a time and says they stay in their collections', async () => {
		const ctx = makeCtx();
		runAbility.mockResolvedValueOnce( {} ).mockResolvedValueOnce( {} );
		apiFetch
			.mockResolvedValueOnce( { id: 9, parent: 4 } )
			.mockResolvedValueOnce( { id: 10, parent: 4 } );

		await moveDocuments(
			[
				{ id: 9, parent: 0, cortext_in_tree: false },
				{ id: 10, parent: 0, cortext_in_tree: false },
			],
			4,
			ctx
		);

		expect( runAbility.mock.calls ).toEqual( [
			[ 'cortext/document-move', { id: 9, parent: 4 } ],
			[ 'cortext/document-move', { id: 10, parent: 4 } ],
		] );
		expectRecordFetched( 9 );
		expectRecordFetched( 10 );
		expectLifecycleInvalidations( ctx );
		expect( ctx.createSuccessNotice ).toHaveBeenCalledTimes( 1 );
		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'2 documents moved. They stay in their collections too.',
			expect.objectContaining( {
				id: 'cortext-document-move-success',
				type: 'snackbar',
			} )
		);
	} );

	it( 'refreshes for the documents that moved and says how many did not', async () => {
		const ctx = makeCtx();
		runAbility
			.mockResolvedValueOnce( {} )
			.mockRejectedValueOnce( new Error( 'Not there.' ) );
		apiFetch.mockResolvedValueOnce( { id: 9, parent: 4 } );

		await expect(
			moveDocuments(
				[
					{ id: 9, parent: 0 },
					{ id: 10, parent: 0 },
				],
				4,
				ctx
			)
		).rejects.toThrow( "1 document couldn't be moved: Not there." );

		expectRecordFetched( 9 );
		expect( apiFetch ).toHaveBeenCalledTimes( 1 );
		expectLifecycleInvalidations( ctx );
		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'Document moved.',
			expect.objectContaining( {
				id: 'cortext-document-move-success',
				type: 'snackbar',
			} )
		);
	} );

	it( 'rethrows the error of a single document', async () => {
		const ctx = makeCtx();
		const error = new Error( 'Not there.' );
		runAbility.mockRejectedValueOnce( error );

		await expect(
			moveDocuments( [ { id: 9, parent: 0 } ], 4, ctx )
		).rejects.toBe( error );
		expect( ctx.createSuccessNotice ).not.toHaveBeenCalled();
	} );

	it( 'takes only the pages out of the tree and says they live in their collections', async () => {
		const ctx = makeCtx();
		runAbility.mockResolvedValueOnce( {} );
		apiFetch.mockResolvedValueOnce( { id: 8, cortext_in_tree: false } );

		await moveDocuments(
			[
				{ id: 8, parent: 3, cortext_in_tree: true },
				{ id: 9, parent: 0, cortext_in_tree: false },
			],
			OUTSIDE_TREE,
			ctx
		);

		expect( runAbility.mock.calls ).toEqual( [
			[ 'cortext/document-tree-remove', { id: 8 } ],
		] );
		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'Document now lives only in its collections.',
			expect.objectContaining( { id: 'cortext-document-move-success' } )
		);
	} );

	it( 'puts each document back where it was on Undo', async () => {
		const ctx = makeCtx();
		runAbility.mockResolvedValue( {} );
		apiFetch.mockResolvedValue( {} );

		await moveDocuments(
			[
				{ id: 8, parent: 3, cortext_in_tree: true },
				{ id: 9, parent: 0, cortext_in_tree: false },
			],
			5,
			ctx
		);
		runAbility.mockClear();
		const [ , notice ] = ctx.createSuccessNotice.mock.calls[ 0 ];
		await notice.actions[ 0 ].onClick();
		await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );

		expect( runAbility.mock.calls ).toEqual( [
			[ 'cortext/document-move', { id: 8, parent: 3 } ],
			[ 'cortext/document-tree-remove', { id: 9 } ],
		] );
		expect( ctx.createErrorNotice ).not.toHaveBeenCalled();
		runAbility.mockReset();
		apiFetch.mockReset();
	} );

	it( 'says when Undo fails, and opens the sidebar only for documents that went into the tree', async () => {
		const ctx = makeCtx();
		const treeChanges = [];
		const rowChanges = jest.fn();
		const onTreeChange = ( event ) => treeChanges.push( event.detail );
		window.addEventListener( 'cortext:sidebar-tree-changed', onTreeChange );
		window.addEventListener(
			'cortext:collection-rows-changed',
			rowChanges
		);
		runAbility
			.mockResolvedValueOnce( {} )
			.mockRejectedValueOnce( new Error( 'Not now.' ) );
		apiFetch.mockResolvedValue( {} );

		await moveDocuments(
			[ { id: 8, parent: 3, cortext_in_tree: true } ],
			OUTSIDE_TREE,
			ctx
		);
		const [ , notice ] = ctx.createSuccessNotice.mock.calls[ 0 ];
		notice.actions[ 0 ].onClick();
		await new Promise( ( resolve ) => setTimeout( resolve, 0 ) );

		expect( treeChanges ).toEqual( [ {} ] );
		expect( rowChanges ).toHaveBeenCalledTimes( 1 );
		expect( ctx.createErrorNotice ).toHaveBeenCalledWith(
			'Not now.',
			expect.objectContaining( { id: 'cortext-document-move-success' } )
		);
		window.removeEventListener(
			'cortext:sidebar-tree-changed',
			onTreeChange
		);
		window.removeEventListener(
			'cortext:collection-rows-changed',
			rowChanges
		);
		apiFetch.mockReset();
	} );

	it( 'says a single row stays in its collections', async () => {
		const ctx = makeCtx();
		mockAbility( {}, { id: 9, parent: 0 } );

		await moveDocuments(
			[ { id: 9, parent: 0, cortext_in_tree: false } ],
			0,
			ctx
		);

		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'Document moved. It stays in its collections too.',
			expect.objectContaining( {
				id: 'cortext-document-move-success',
				type: 'snackbar',
			} )
		);
	} );
} );

describe( 'useCreateCollectionDocument', () => {
	beforeEach( () => {
		useDispatch.mockReset();
	} );

	it( 'creates through the ability and refreshes the lists', async () => {
		const receiveEntityRecords = jest.fn();
		const invalidateResolution = jest.fn();
		useDispatch.mockReturnValue( {
			receiveEntityRecords,
			invalidateResolution,
		} );
		const record = { id: 21, slug: 'tasks', parent: 3 };
		mockAbility( { id: 21, parent: 3 }, record );

		const { result } = renderHook( () => useCreateCollectionDocument() );

		let created;
		await act( async () => {
			created = await result.current( { title: 'Tasks', parent: 3 } );
		} );

		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/collection-create',
			{ title: 'Tasks', parent: 3 }
		);
		expectRecordFetched( 21 );
		expect( receiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			[ record ],
			undefined,
			false
		);
		expect( invalidateResolution ).toHaveBeenCalledTimes(
			afterDocumentTrash.length
		);
		expect( created ).toEqual( record );
	} );

	it( 'creates an untitled collection at the top level by default', async () => {
		useDispatch.mockReturnValue( {
			receiveEntityRecords: jest.fn(),
			invalidateResolution: jest.fn(),
		} );
		mockAbility( { id: 22, parent: 0 }, { id: 22 } );

		const { result } = renderHook( () => useCreateCollectionDocument() );

		await act( async () => {
			await result.current();
		} );

		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/collection-create',
			{}
		);
	} );
} );

describe( 'createRowDocument', () => {
	it( 'creates through the ability with its property values and caches the record', async () => {
		const ctx = makeCtx();
		const record = { id: 44, title: { raw: 'New Ada' } };
		mockAbility( { id: 44 }, record );

		const created = await createRowDocument(
			{
				collectionId: 9,
				title: 'New Ada',
				meta: { 'field-3': 'high' },
			},
			ctx
		);

		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/collection-document-create',
			{
				collection: 9,
				title: 'New Ada',
				properties: { 'field-3': 'high' },
			}
		);
		expectRecordFetched( 44 );
		expect( ctx.receiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			[ record ],
			undefined,
			false
		);
		expect( created ).toEqual( record );
	} );

	it( 'leaves out an empty title and empty property values', async () => {
		mockAbility( { id: 45 }, { id: 45 } );

		await createRowDocument( { collectionId: 9, meta: {} }, makeCtx() );

		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/collection-document-create',
			{
				collection: 9,
			}
		);
	} );

	it( 'rejects without fetching when the ability fails', async () => {
		const error = new Error( 'Save failed.' );
		runAbility.mockRejectedValueOnce( error );

		await expect(
			createRowDocument( { collectionId: 9 }, makeCtx() )
		).rejects.toBe( error );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'binds the core-data dispatcher in its hook', async () => {
		const receiveEntityRecords = jest.fn();
		useDispatch.mockReturnValue( { receiveEntityRecords } );
		mockAbility( { id: 46 }, { id: 46 } );

		const { result } = renderHook( () => useCreateRowDocument() );

		await act( async () => {
			await result.current( { collectionId: 9, title: 'Grace' } );
		} );

		expect( useDispatch ).toHaveBeenCalledWith( 'core' );
		expect( receiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			DOCUMENT_POST_TYPE,
			[ { id: 46 } ],
			undefined,
			false
		);
	} );
} );

describe( 'recording new rows in Recents', () => {
	beforeEach( () => {
		mockTouchRecent.mockReset();
		useDispatch.mockReturnValue( { receiveEntityRecords: jest.fn() } );
	} );

	it( 'records a new row', async () => {
		mockAbility( { id: 46 }, { id: 46 } );
		const { result } = renderHook( () => useCreateRowDocument() );

		await result.current( { collectionId: 9 } );

		expect( mockTouchRecent ).toHaveBeenCalledTimes( 1 );
		expect( mockTouchRecent ).toHaveBeenCalledWith( { id: 46 } );
	} );

	it( 'leaves it to the router when the row opens', async () => {
		mockAbility( { id: 46 }, { id: 46 } );
		const { result } = renderHook( () => useCreateRowDocument() );

		const created = await result.current( {
			collectionId: 9,
			recordRecent: false,
		} );

		expect( created ).toEqual( { id: 46 } );
		expect( mockTouchRecent ).not.toHaveBeenCalled();
	} );

	it( 'leaves Recents alone when the row is not created', async () => {
		const error = new Error( 'Save failed.' );
		runAbility.mockRejectedValueOnce( error );
		const { result } = renderHook( () => useCreateRowDocument() );

		await expect( result.current( { collectionId: 9 } ) ).rejects.toBe(
			error
		);
		expect( mockTouchRecent ).not.toHaveBeenCalled();
	} );

	it( 'records a row created from a template', async () => {
		instantiateTemplate.mockResolvedValue( { id: 47 } );
		const { result } = renderHook( () => useCreateRowFromTemplate() );

		const created = await result.current( 10, { field_values: {} } );

		expect( instantiateTemplate ).toHaveBeenCalledWith( 10, {
			field_values: {},
		} );
		expect( created ).toEqual( { id: 47 } );
		expect( mockTouchRecent ).toHaveBeenCalledTimes( 1 );
		expect( mockTouchRecent ).toHaveBeenCalledWith( { id: 47 } );
	} );
} );

describe( 'document archive lifecycle', () => {
	beforeEach( () => {
		apiFetch.mockReset();
	} );

	it( 'archives through the ability without filtering favorites', async () => {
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
		mockAbility( { archived: [ 9 ] }, post );

		const response = await archiveDocument( record, ctx );

		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-archive', {
			id: 9,
		} );
		expectRecordFetched( 9 );
		expect( ctx.flushActiveEditor ).toHaveBeenCalledTimes( 1 );
		expect(
			ctx.flushActiveEditor.mock.invocationCallOrder[ 0 ]
		).toBeLessThan( runAbility.mock.invocationCallOrder[ 0 ] );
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

		expect( runAbility ).not.toHaveBeenCalled();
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
		runAbility.mockRejectedValue( error );

		await expect( archiveDocument( { id: 9 }, ctx ) ).rejects.toBe( error );

		expect( ctx.cancelLifecycleFocusIntent ).toHaveBeenCalledWith(
			lifecycleFocusIntent
		);
		expect( ctx.onAfterArchive ).not.toHaveBeenCalled();
	} );

	it( 'invalidates individually cached descendants after a cascade archive', async () => {
		const ctx = makeCtx();
		mockAbility(
			{ archived: [ 9, 10, 11 ] },
			{ id: 9, status: 'crtxt_archived' }
		);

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
		mockAbility(
			{ restored: [ 9 ], published: [ 9 ], status: 'publish' },
			post
		);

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

		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/document-unarchive',
			{ id: 9 }
		);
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
		async ( _label, { restored, published, post }, message ) => {
			const ctx = makeCtx();
			mockAbility( { restored, published, status: post.status }, post );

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
		mockAbility( { trashed: [ 9 ] }, previous );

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
			[ { ...previous, cascade_deleted: [] } ]
		);
	} );

	it( 'caches the trashed record and invalidates descendants', async () => {
		const lifecycleFocusIntent = { token: 2 };
		const ctx = makeCtx( {
			captureLifecycleFocusIntent: jest
				.fn()
				.mockReturnValue( lifecycleFocusIntent ),
			onAfterTrash: jest.fn(),
		} );
		const record = { id: 9 };
		mockAbility( { trashed: [ 9, 10 ] }, { id: 9, status: 'trash' } );

		await trashDocument( record, ctx );

		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-trash', {
			id: 9,
		} );
		expect( ctx.receiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			[ { id: 9, status: 'trash', cascade_deleted: [ 10 ] } ]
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

	it( 'saves the open editors before moving a document to Trash', async () => {
		const unlock = jest.fn();
		const ctx = makeCtx( {
			lockEditors: jest.fn().mockReturnValue( unlock ),
			flushActiveEditor: jest.fn().mockResolvedValue( true ),
		} );
		mockAbility( { trashed: [ 9 ] }, { id: 9, status: 'trash' } );

		await expect( trashDocument( { id: 9 }, ctx ) ).resolves.toEqual( {
			id: 9,
			status: 'trash',
			cascade_deleted: [],
		} );

		const lockOrder = ctx.lockEditors.mock.invocationCallOrder[ 0 ];
		const flushOrder = ctx.flushActiveEditor.mock.invocationCallOrder[ 0 ];
		const requestOrder = runAbility.mock.invocationCallOrder[ 0 ];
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
		[ 'trash', trashDocument, { trashed: [ 9, 10 ] } ],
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
			mockAbility( response, { id: 9 } );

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

		expect( runAbility ).not.toHaveBeenCalled();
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
			runAbility.mockReturnValue(
				new Promise( ( resolve, reject ) => {
					rejectRequest = reject;
				} )
			);

			const result = action( { id: 9 }, ctx );
			await Promise.resolve();
			await Promise.resolve();
			expect( runAbility ).toHaveBeenCalledTimes( 1 );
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
		mockAbility(
			{ restored: [ 9 ], published: [], status: 'crtxt_archived' },
			{ id: 9, status: 'crtxt_archived' }
		);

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

		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-restore', {
			id: 9,
		} );
		expectRecordFetched( 9 );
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
		async ( _label, { restored, published, post }, message ) => {
			const ctx = makeCtx();
			mockAbility( { restored, published, status: post.status }, post );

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
		mockAbility(
			{ restored: [ 9, 10, 11 ], published: [], status: 'private' },
			{ id: 9, status: 'private' }
		);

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
		mockAbility( { trashed: [ 9, 10, 11 ] }, { id: 9, status: 'trash' } );

		await trashDocument( { id: 9 }, ctx );

		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'Document and 2 nested documents moved to Trash.',
			expect.objectContaining( {
				id: 'cortext-document-trash-success',
				type: 'snackbar',
			} )
		);

		mockAbility(
			{ restored: [ 9, 10, 11 ], published: [], status: 'private' },
			{ id: 9, status: 'private' }
		);
		await act( () => undoFrom( ctx.createSuccessNotice ).onClick() );

		expect( runAbility ).toHaveBeenLastCalledWith(
			'cortext/document-restore',
			{ id: 9 }
		);
	} );

	it( 'moves a restored document back to Trash on Undo', async () => {
		const ctx = makeCtx();
		mockAbility(
			{ restored: [ 9 ], published: [], status: 'draft' },
			{ id: 9, status: 'draft' }
		);

		await restoreDocument( { id: 9 }, ctx );

		mockAbility( { trashed: [ 9 ] }, { id: 9, status: 'trash' } );
		await act( () => undoFrom( ctx.createSuccessNotice ).onClick() );

		expect( runAbility ).toHaveBeenLastCalledWith(
			'cortext/document-trash',
			{
				id: 9,
			}
		);
	} );

	it( 'reports a failed Undo once, from the action it ran', async () => {
		const ctx = makeCtx();
		mockAbility(
			{ restored: [ 9 ], published: [], status: 'draft' },
			{ id: 9, status: 'draft' }
		);
		await restoreDocument( { id: 9 }, ctx );

		runAbility.mockRejectedValueOnce( new Error( 'Nope' ) );
		await act( () => undoFrom( ctx.createSuccessNotice ).onClick() );

		expect( ctx.createErrorNotice ).toHaveBeenCalledTimes( 1 );
		expect( ctx.createErrorNotice ).toHaveBeenCalledWith( 'Nope', {
			id: 'cortext-document-trash-error',
			type: 'snackbar',
		} );
	} );

	it( 'reports a failed move to Trash once, and lets the caller know', async () => {
		const ctx = makeCtx();
		runAbility.mockRejectedValueOnce( new Error( 'Nope' ) );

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
		runAbility.mockImplementation( ( _name, { id } ) =>
			Promise.resolve( { restored: [ id ], published: [] } )
		);

		try {
			await restoreDocuments( [ { id: 1 }, { id: 2 }, { id: 3 } ], ctx );
		} finally {
			window.removeEventListener(
				DOCUMENT_TRASH_CHANGED_EVENT,
				onTrashChanged
			);
		}

		expect( runAbility ).toHaveBeenCalledTimes( 3 );
		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-restore', {
			id: 2,
		} );
		expect( apiFetch ).not.toHaveBeenCalled();
		expect( ctx.invalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecord',
			[ 'postType', 'crtxt_document', 2 ]
		);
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
		runAbility.mockImplementation( async () => {
			inFlight++;
			maxInFlight = Math.max( maxInFlight, inFlight );
			await Promise.resolve();
			inFlight--;
			return { restored: [], published: [] };
		} );

		await restoreDocuments(
			Array.from( { length: 10 }, ( _, index ) => ( { id: index + 1 } ) ),
			ctx
		);

		expect( runAbility ).toHaveBeenCalledTimes( 10 );
		expect( maxInFlight ).toBe( 4 );
	} );

	it( 'says how many documents could not be restored', async () => {
		const ctx = makeCtx();
		runAbility
			.mockResolvedValueOnce( { restored: [ 1 ], published: [] } )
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
		mockAbility(
			{ archived: [ 9, 10, 11 ] },
			{ id: 9, status: 'crtxt_archived' }
		);

		await archiveDocument( { id: 9 }, ctx );

		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'Document and 2 nested documents archived.',
			expect.objectContaining( {
				id: 'cortext-document-archive-success',
				type: 'snackbar',
			} )
		);

		mockAbility(
			{ restored: [ 9, 10, 11 ], published: [], status: 'draft' },
			{ id: 9, status: 'draft' }
		);
		await act( () => undoFrom( ctx.createSuccessNotice ).onClick() );

		expect( runAbility ).toHaveBeenLastCalledWith(
			'cortext/document-unarchive',
			{ id: 9 }
		);
	} );

	it( 'archives an unarchived document again on Undo', async () => {
		const ctx = makeCtx();
		mockAbility(
			{ restored: [ 9 ], published: [], status: 'draft' },
			{ id: 9, status: 'draft' }
		);

		await unarchiveDocument( { id: 9 }, ctx );

		mockAbility( { archived: [ 9 ] }, { id: 9, status: 'crtxt_archived' } );
		await act( () => undoFrom( ctx.createSuccessNotice ).onClick() );

		expect( runAbility ).toHaveBeenLastCalledWith(
			'cortext/document-archive',
			{ id: 9 }
		);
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
		runAbility.mockImplementation( ( _name, { id } ) =>
			Promise.resolve( { restored: [ id ], published: [] } )
		);

		try {
			await unarchiveDocuments( [ { id: 1 }, { id: 2 } ], ctx );
		} finally {
			window.removeEventListener(
				DOCUMENT_ARCHIVE_CHANGED_EVENT,
				onArchiveChanged
			);
		}

		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/document-unarchive',
			{ id: 1 }
		);
		expect( runAbility ).toHaveBeenCalledTimes( 2 );
		expect( onArchiveChanged ).toHaveBeenCalledTimes( 1 );
		expectLifecycleInvalidations( ctx );
		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'2 documents unarchived.',
			{ id: 'cortext-document-restore-success', type: 'snackbar' }
		);
	} );

	it( 'says how many documents could not be unarchived', async () => {
		const ctx = makeCtx();
		runAbility
			.mockResolvedValueOnce( { restored: [ 1 ], published: [] } )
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
		const ctx = makeCtx( { touchRecent: jest.fn() } );
		runAbility.mockRejectedValueOnce( new Error( 'Nope' ) );

		await expectReportedOnce(
			renameDocument( { id: 7, status: 'private' }, 'New name', ctx ),
			ctx,
			'cortext-document-rename-error'
		);
		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-rename', {
			id: 7,
			title: 'New name',
		} );
		expect( apiFetch ).not.toHaveBeenCalled();
		expect( ctx.touchRecent ).not.toHaveBeenCalled();
	} );

	it( 'reports a failed duplicate', async () => {
		const ctx = makeCtx( { navigate: jest.fn() } );
		runAbility.mockRejectedValueOnce( new Error( 'Nope' ) );

		await expectReportedOnce(
			duplicateDocument( { id: 7 }, ctx ),
			ctx,
			'cortext-document-duplicate-error'
		);
		expect( ctx.navigate ).not.toHaveBeenCalled();
	} );

	it( 'records a copy in Recents only when nothing opens it', async () => {
		const touchRecent = jest.fn();
		const copy = { id: 8, slug: 'copy' };
		mockAbility( { id: 8 }, copy );
		mockAbility( { id: 8 }, copy );

		await duplicateDocument(
			{ id: 7 },
			makeCtx( { navigate: jest.fn(), touchRecent } )
		);
		expect( touchRecent ).not.toHaveBeenCalled();

		await duplicateDocument( { id: 7 }, makeCtx( { touchRecent } ) );
		expect( touchRecent ).toHaveBeenCalledTimes( 1 );
		expect( touchRecent ).toHaveBeenCalledWith( { id: 8 } );
	} );

	it( 'says which links a row copy leaves out', async () => {
		const onDuplicateNotice = jest.fn();
		const ctx = makeCtx( { navigate: jest.fn(), onDuplicateNotice } );
		mockAbility(
			{
				id: 8,
				skipped_fields: [
					{ id: 3, title: 'Owner', reason: 'hidden_collection' },
				],
			},
			{ id: 8, slug: 'copy' }
		);

		await duplicateDocument( { id: 7 }, ctx );

		expect( onDuplicateNotice ).toHaveBeenCalledWith(
			expect.stringContaining( "collection you can't open" )
		);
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

describe( 'publishDocument and unpublishDocument', () => {
	it( 'saves the editor, publishes through the ability and refreshes the records', async () => {
		const ctx = makeCtx( {
			flushActiveEditor: jest.fn().mockResolvedValue( true ),
		} );
		const post = { id: 9, status: 'publish', link: 'https://x.test/a/' };
		mockAbility( { id: 9, status: 'publish', collections: [ 4 ] }, post );

		const response = await publishDocument( { id: 9 }, ctx );

		expect( runAbility ).toHaveBeenCalledWith( 'cortext/document-publish', {
			id: 9,
		} );
		expect( mockCountFeature ).toHaveBeenCalledWith( 'publish' );
		expect(
			ctx.flushActiveEditor.mock.invocationCallOrder[ 0 ]
		).toBeLessThan( runAbility.mock.invocationCallOrder[ 0 ] );
		expectRecordFetched( 9 );
		expect( ctx.receiveEntityRecords ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			[ post ]
		);
		expect( ctx.invalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecord',
			[ 'postType', DOCUMENT_POST_TYPE, 4 ]
		);
		expect( ctx.invalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecords',
			[ 'postType', POST_TYPE, PUBLISHED_DOCUMENTS_QUERY ]
		);
		expect( ctx.createSuccessNotice ).toHaveBeenCalledWith(
			'Document published, along with 1 collection it shows.',
			expect.objectContaining( {
				id: 'cortext-document-publish',
				type: 'snackbar',
			} )
		);
		expect( response.post ).toBe( post );
	} );

	it( 'publishes, and Undo unpublishes', async () => {
		const ctx = makeCtx();
		mockAbility(
			{ id: 9, status: 'publish' },
			{ id: 9, status: 'publish' }
		);

		await publishDocument( { id: 9 }, ctx );

		const [ , options ] = ctx.createSuccessNotice.mock.calls[ 0 ];
		mockAbility(
			{ id: 9, status: 'private' },
			{ id: 9, status: 'private' }
		);
		await options.actions[ 0 ].onClick();
		expect( runAbility ).toHaveBeenLastCalledWith(
			'cortext/document-unpublish',
			{ id: 9 }
		);
	} );

	it( 'unpublishes, and Undo publishes again', async () => {
		const ctx = makeCtx();
		mockAbility(
			{ id: 9, status: 'private' },
			{ id: 9, status: 'private' }
		);

		await unpublishDocument( { id: 9 }, ctx );

		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/document-unpublish',
			{ id: 9 }
		);
		const [ message, options ] = ctx.createSuccessNotice.mock.calls[ 0 ];
		expect( message ).toBe( 'Document unpublished.' );

		mockAbility(
			{ id: 9, status: 'publish' },
			{ id: 9, status: 'publish' }
		);
		await options.actions[ 0 ].onClick();
		await Promise.resolve();
		expect( runAbility ).toHaveBeenLastCalledWith(
			'cortext/document-publish',
			{ id: 9 }
		);
	} );

	it( 'does not publish when the editor cannot save', async () => {
		const ctx = makeCtx( {
			flushActiveEditor: jest.fn().mockResolvedValue( false ),
		} );

		const response = await publishDocument( { id: 9 }, ctx );

		expect( response ).toBeNull();
		expect( runAbility ).not.toHaveBeenCalled();
		expect( ctx.createErrorNotice ).toHaveBeenCalledWith(
			"Couldn't save changes. Publishing was canceled.",
			{ id: 'cortext-document-publish', type: 'snackbar' }
		);
	} );

	it( 'passes on why the ability refused', async () => {
		const ctx = makeCtx();
		runAbility.mockRejectedValueOnce(
			new Error( "Couldn't publish this document." )
		);

		await expect( publishDocument( { id: 9 }, ctx ) ).rejects.toThrow(
			"Couldn't publish this document."
		);
		expect( apiFetch ).not.toHaveBeenCalled();
		expect( ctx.createSuccessNotice ).not.toHaveBeenCalled();
	} );
} );

describe( 'setDocumentIcon and setDocumentCover', () => {
	const blockEditor = {
		removeBlock: jest.fn(),
		updateBlockAttributes: jest.fn(),
	};

	// The editor shows document `openId` with these top-level blocks.
	function openInEditor( openId, blocks ) {
		select.mockImplementation( ( store ) =>
			store === 'core/editor'
				? { getCurrentPostId: () => openId }
				: { getBlocks: () => blocks }
		);
		dispatch.mockReturnValue( blockEditor );
	}

	beforeEach( () => {
		select.mockReset();
		dispatch.mockReset();
		blockEditor.removeBlock.mockReset();
		blockEditor.updateBlockAttributes.mockReset();
	} );

	it( 'changes the icon through the ability and offers to undo it', async () => {
		const ctx = makeCtx();
		const before = {
			id: 9,
			parent: 2,
			meta: { cortext_document_icon: '{"type":"emoji","value":"📘"}' },
		};
		const after = {
			id: 9,
			parent: 2,
			meta: { cortext_document_icon: '{"type":"emoji","value":"🚀"}' },
		};
		openInEditor( 9, [] );
		mockAbility( { id: 9 }, after );

		const updated = await setDocumentIcon(
			before,
			{ type: 'emoji', value: '🚀' },
			ctx
		);

		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/document-icon-update',
			{
				id: 9,
				icon: { type: 'emoji', value: '🚀' },
			}
		);
		expectRecordFetched( 9 );
		expect( updated ).toEqual( after );
		expect( blockEditor.removeBlock ).not.toHaveBeenCalled();
		const [ message, options ] = ctx.createSuccessNotice.mock.calls[ 0 ];
		expect( message ).toBe( 'Icon changed.' );
		expect( options ).toMatchObject( {
			id: 'cortext-document-icon-notice',
			type: 'snackbar',
		} );

		mockAbility( { id: 9 }, before );
		await options.actions[ 0 ].onClick();

		expect( runAbility ).toHaveBeenLastCalledWith(
			'cortext/document-icon-update',
			{ id: 9, icon: { type: 'emoji', value: '📘' } }
		);
	} );

	it( 'removes the icon and its block from the editor open on the document', async () => {
		const ctx = makeCtx();
		openInEditor( 9, [
			{ name: 'cortext/document-cover', clientId: 'cover' },
			{ name: 'cortext/document-icon', clientId: 'icon' },
		] );
		mockAbility(
			{ id: 9 },
			{ id: 9, meta: { cortext_document_icon: '' } }
		);

		await setDocumentIcon(
			{
				id: 9,
				meta: {
					cortext_document_icon: '{"type":"emoji","value":"📘"}',
				},
			},
			null,
			ctx
		);

		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/document-icon-update',
			{
				id: 9,
				icon: null,
			}
		);
		expect( blockEditor.updateBlockAttributes ).toHaveBeenCalledWith(
			'icon',
			{ lock: {} }
		);
		expect( blockEditor.removeBlock ).toHaveBeenCalledWith( 'icon', false );
		expect( ctx.createSuccessNotice.mock.calls[ 0 ][ 0 ] ).toBe(
			'Icon removed.'
		);
	} );

	it( 'leaves the editor alone when it shows another document', async () => {
		openInEditor( 4, [
			{ name: 'cortext/document-cover', clientId: 'c' },
		] );
		mockAbility( { id: 9 }, { id: 9, featured_media: 0 } );

		await setDocumentCover( { id: 9, featured_media: 12 }, 0, makeCtx() );

		expect( blockEditor.removeBlock ).not.toHaveBeenCalled();
	} );

	it( 'changes the cover and undoes back to the previous one', async () => {
		const ctx = makeCtx();
		openInEditor( 9, [
			{ name: 'cortext/document-cover', clientId: 'c' },
		] );
		mockAbility( { id: 9 }, { id: 9, featured_media: 30 } );

		await setDocumentCover( { id: 9, featured_media: 12 }, 30, ctx );

		expect( runAbility ).toHaveBeenCalledWith(
			'cortext/document-cover-update',
			{ id: 9, cover: 30 }
		);
		expect( blockEditor.removeBlock ).not.toHaveBeenCalled();
		const [ message, options ] = ctx.createSuccessNotice.mock.calls[ 0 ];
		expect( message ).toBe( 'Cover changed.' );
		expect( options.id ).toBe( 'cortext-document-cover-notice' );

		mockAbility( { id: 9 }, { id: 9, featured_media: 12 } );
		await options.actions[ 0 ].onClick();

		expect( runAbility ).toHaveBeenLastCalledWith(
			'cortext/document-cover-update',
			{ id: 9, cover: 12 }
		);
	} );
} );
