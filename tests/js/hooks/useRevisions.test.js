/**
 * Unit tests for the pure query builder in `src/hooks/useRevisions.js`.
 *
 * The hooks themselves lean on `@wordpress/data` + the private editor store, so
 * the WordPress modules are mocked to keep `revisionQuery` importable in
 * isolation. The query identity is load-bearing: `getRevisions` resolution and
 * `invalidateResolution` deep-match on these args, so the shape must stay
 * stable.
 */
import { act, renderHook, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );
jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	store: 'core',
} ) );
jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	useSelect: jest.fn(),
	useDispatch: jest.fn( () => ( {} ) ),
} ) );
jest.mock( '@wordpress/editor', () => ( {
	__esModule: true,
	store: 'editor',
} ) );
jest.mock( '@wordpress/notices', () => ( {
	__esModule: true,
	store: 'notices',
} ) );
jest.mock( '@wordpress/i18n', () => ( {
	__esModule: true,
	__: ( text ) => text,
	sprintf: ( text, value ) => text.replace( '%s', value ),
} ) );
jest.mock( '../../../src/utils/revisionDate', () => ( {
	shortRevisionDate: ( date ) => `short ${ date }`,
} ) );
jest.mock( '../../../src/lock-unlock', () => ( {
	__esModule: true,
	unlock: ( value ) => value,
} ) );

import apiFetch from '@wordpress/api-fetch';
import { useDispatch, useSelect } from '@wordpress/data';

import {
	revisionFeaturedMedia,
	revisionFeaturedMediaChanged,
	revisionIdentityRecord,
	revisionIconChanged,
	revisionMetaValue,
	revisionQuery,
	useRevisionedProperties,
	useRevisionControls,
	useRevisions,
	useSettledRevisions,
} from '../../../src/hooks/useRevisions';
import { revisionRecordQuery } from '../../../src/hooks/revisionProperties';

beforeEach( () => {
	apiFetch.mockReset();
	useDispatch.mockReset();
	useDispatch.mockReturnValue( {} );
	useSelect.mockReset();
} );

describe( 'revisionQuery', () => {
	it( 'builds a stable edit-context query ordered newest first', () => {
		const query = revisionQuery();

		expect( query.per_page ).toBe( -1 );
		expect( query.context ).toBe( 'edit' );
		expect( query.orderby ).toBe( 'date' );
		expect( query.order ).toBe( 'desc' );
	} );

	it( 'requests the fields the history list and property diff need', () => {
		const fields = revisionQuery()._fields.split( ',' );

		expect( fields ).toEqual(
			expect.arrayContaining( [
				'id',
				'date',
				'modified',
				'author',
				'meta',
				'featured_media',
				'cortext_carries_meta',
				'cortext_restored_from',
				'cortext_before_restore',
				'title.raw',
				'excerpt.raw',
				'content.raw',
			] )
		);
	} );

	it( 'adds the entity revision key once', () => {
		const idFields = revisionQuery( 'id' )._fields.split( ',' );
		expect( idFields.filter( ( field ) => field === 'id' ) ).toHaveLength(
			1
		);

		const customFields = revisionQuery( 'custom_key' )._fields.split( ',' );
		expect( customFields ).toContain( 'custom_key' );
	} );

	it( 'builds a single-revision query with document identity fields', () => {
		expect( revisionRecordQuery( 'custom_key' ) ).toEqual( {
			context: 'edit',
			_fields:
				'id,date,modified,author,meta,featured_media,cortext_carries_meta,cortext_restored_from,cortext_before_restore,title.raw,excerpt.raw,content.raw,cortext_hydrated_meta,custom_key',
		} );
	} );
} );

describe( 'revision identity helpers', () => {
	it( 'reads scalar and array revision meta values', () => {
		expect(
			revisionMetaValue(
				{ meta: { cortext_document_icon: '{"type":"emoji"}' } },
				'cortext_document_icon'
			)
		).toBe( '{"type":"emoji"}' );

		expect(
			revisionMetaValue(
				{ meta: { cortext_document_icon: [ 'first', 'second' ] } },
				'cortext_document_icon'
			)
		).toBe( 'first' );
	} );

	it( 'falls back when revision meta is missing', () => {
		expect( revisionMetaValue( { meta: {} }, 'missing', 'fallback' ) ).toBe(
			'fallback'
		);
	} );

	it( 'uses featured_media before the legacy thumbnail meta key', () => {
		expect(
			revisionFeaturedMedia( {
				featured_media: 45,
				meta: { _thumbnail_id: '22' },
			} )
		).toBe( 45 );
		expect(
			revisionFeaturedMedia( { meta: { _thumbnail_id: '22' } } )
		).toBe( 22 );
	} );

	it( 'detects changed document identity fields', () => {
		expect(
			revisionIconChanged(
				{ meta: { cortext_document_icon: 'new' } },
				{ meta: { cortext_document_icon: 'old' } }
			)
		).toBe( true );
		expect(
			revisionIconChanged(
				{ meta: { cortext_document_icon: 'same' } },
				{ meta: { cortext_document_icon: 'same' } }
			)
		).toBe( false );
		expect(
			revisionFeaturedMediaChanged(
				{ featured_media: 45 },
				{ meta: { _thumbnail_id: '22' } }
			)
		).toBe( true );
	} );

	it( 'compares no identity with a revision saved before it was kept', () => {
		const older = {
			cortext_carries_meta: false,
			featured_media: 0,
			meta: { cortext_document_icon: '' },
		};
		const newer = {
			featured_media: 45,
			meta: { cortext_document_icon: 'emoji:🧳' },
		};

		expect( revisionIconChanged( newer, older ) ).toBe( false );
		expect( revisionFeaturedMediaChanged( newer, older ) ).toBe( false );
	} );

	it( 'uses the previous identity for removed diff blocks', () => {
		const current = { id: 20, featured_media: 0 };
		const previous = { id: 10, featured_media: 45 };

		expect( revisionIdentityRecord( current, previous, 'removed' ) ).toBe(
			previous
		);
		expect( revisionIdentityRecord( current, previous, 'modified' ) ).toBe(
			current
		);
	} );
} );

describe( 'useRevisions', () => {
	function mockRevisionEntity( {
		data = [],
		error = null,
		hasResolved = true,
		isLoading = false,
	} = {} ) {
		useSelect.mockImplementation( ( callback ) =>
			callback( () => ( {
				getEntityConfig: () => ( {
					revisionKey: 'id',
				} ),
				getRevisions: () => data,
				getResolutionError: () => error,
				hasFinishedResolution: () => hasResolved,
				isResolving: () => isLoading,
			} ) )
		);
	}

	it( 'surfaces swallowed REST errors instead of treating them as empty history', () => {
		mockRevisionEntity( { data: null } );
		useDispatch.mockReturnValue( { invalidateResolution: jest.fn() } );

		const { result } = renderHook( () => useRevisions( 'page', 7 ) );

		expect( result.current.error ).toEqual(
			new Error( "Couldn't load the versions." )
		);
		expect( result.current.data ).toEqual( [] );
	} );

	it( 'keeps a successful empty response distinct from an error', () => {
		mockRevisionEntity( { data: [] } );
		useDispatch.mockReturnValue( { invalidateResolution: jest.fn() } );

		const { result } = renderHook( () => useRevisions( 'page', 7 ) );

		expect( result.current.error ).toBeNull();
		expect( result.current.data ).toEqual( [] );
	} );

	it( 'reads the revisions from core-data', () => {
		const revisions = [ { id: 20 }, { id: 10 } ];
		mockRevisionEntity( { data: revisions } );

		const { result } = renderHook( () => useRevisions( 'page', 7 ) );

		expect( result.current.data ).toBe( revisions );
	} );
} );

describe( 'useRevisionControls', () => {
	function mockEditorStores( {
		editor = {},
		core = {},
		coreSelect = {},
	} = {} ) {
		const setCurrentRevisionId = jest.fn();
		const editorSelectors = {
			getCurrentRevisionId: () => null,
			isRevisionsMode: () => false,
			isShowingRevisionDiff: () => false,
			getCurrentRevision: () => null,
			getPreviousRevision: () => null,
			getCurrentPostAttribute: ( attribute ) =>
				attribute === 'status' ? 'publish' : undefined,
			isEditedPostDirty: () => false,
			isSavingPost: () => false,
			isPostLocked: () => false,
			...editor,
		};
		const coreSelectors = {
			getEntityConfig: () => ( {
				revisionKey: 'id',
				getRevisionsUrl: () => '/wp/v2/pages/7/revisions',
			} ),
			getRevision: () => null,
			getRevisions: () => [ { id: 99 } ],
			...coreSelect,
		};
		const notices = {
			createErrorNotice: jest.fn(),
			createSuccessNotice: jest.fn(),
		};
		const coreActions = {
			clearEntityRecordEdits: jest.fn(),
			invalidateResolutionForStoreSelector: jest.fn(),
			receiveEntityRecords: jest.fn(),
			...core,
		};
		useSelect.mockImplementation( ( callback ) =>
			callback( ( store ) =>
				store === 'editor' ? editorSelectors : coreSelectors
			)
		);
		useDispatch.mockImplementation( ( store ) => {
			if ( store === 'editor' ) {
				return { setCurrentRevisionId, setShowRevisionDiff: jest.fn() };
			}
			if ( store === 'notices' ) {
				return notices;
			}
			return coreActions;
		} );

		return { coreActions, notices, setCurrentRevisionId };
	}

	it( 'commits rapid revision selections synchronously without refetching history', () => {
		const { setCurrentRevisionId } = mockEditorStores();

		const { result } = renderHook( () =>
			useRevisionControls( { postId: 7, postType: 'page' } )
		);

		act( () => {
			result.current.selectRevision( 10 );
			result.current.selectRevision( 20 );
		} );

		expect( setCurrentRevisionId.mock.calls ).toEqual( [ [ 10 ], [ 20 ] ] );
		expect( result.current.canRestore ).toBe( true );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it.each( [
		[
			'trashed',
			{ status: 'trash' },
			'Take this document out of Trash before restoring a version.',
		],
		[
			'archived',
			{ status: 'crtxt_archived' },
			'Unarchive this document before restoring a version.',
		],
		[
			'locked',
			{ status: 'publish', cortext_frozen: { frozen_at: 1 } },
			'Unlock this document before restoring a version.',
		],
	] )(
		'blocks restoring a version of a %s document and says why',
		async ( _, post, reason ) => {
			mockEditorStores( {
				editor: {
					getCurrentRevisionId: () => 20,
					isRevisionsMode: () => true,
					getCurrentPostAttribute: ( attribute ) => post[ attribute ],
				},
			} );

			const { result } = renderHook( () =>
				useRevisionControls( { postId: 7, postType: 'page' } )
			);

			expect( result.current.canRestore ).toBe( false );
			expect( result.current.restoreReason ).toBe( reason );
			await act( async () => {
				await result.current.restoreRevision();
			} );
			expect( apiFetch ).not.toHaveBeenCalled();
		}
	);

	it.each( [
		[
			'someone else is editing the document',
			{ isPostLocked: () => true },
			{},
			'This document is read-only. Resolve the editing lock before restoring a version.',
		],
		[
			'the document is read-only',
			{},
			{ isReadOnly: true },
			'This document is read-only. Resolve the editing lock before restoring a version.',
		],
		[
			'there are unsaved changes',
			{ isEditedPostDirty: () => true },
			{},
			'Save your changes first, then restore the version.',
		],
		[
			'a save is in progress',
			{ isSavingPost: () => true },
			{},
			'Save your changes first, then restore the version.',
		],
	] )(
		'blocks restoring while %s and says why',
		( _, editor, args, reason ) => {
			mockEditorStores( {
				editor: {
					getCurrentRevisionId: () => 20,
					isRevisionsMode: () => true,
					...editor,
				},
			} );

			const { result } = renderHook( () =>
				useRevisionControls( { postId: 7, postType: 'page', ...args } )
			);

			expect( result.current.canRestore ).toBe( false );
			expect( result.current.restoreReason ).toBe( reason );
		}
	);

	it( 'reads the versions only while one is previewed, since every open document uses these controls', () => {
		const getRevisions = jest.fn( () => [ { id: 20 } ] );
		mockEditorStores( { coreSelect: { getRevisions } } );

		const { result } = renderHook( () =>
			useRevisionControls( { postId: 7, postType: 'page' } )
		);

		expect( getRevisions ).not.toHaveBeenCalled();
		expect( result.current.isCurrentVersion ).toBe( false );
	} );

	it( 'blocks restoring the latest version, which matches the document', async () => {
		mockEditorStores( {
			editor: {
				getCurrentRevisionId: () => 20,
				isRevisionsMode: () => true,
			},
			coreSelect: { getRevisions: () => [ { id: 20 }, { id: 10 } ] },
		} );

		const { result } = renderHook( () =>
			useRevisionControls( { postId: 7, postType: 'page' } )
		);

		expect( result.current.isCurrentVersion ).toBe( true );
		expect( result.current.canRestore ).toBe( false );
		await act( async () => {
			await result.current.restoreRevision();
		} );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'gives a previewed revision its property values, and the previous ones with changes shown', () => {
		mockEditorStores( {
			editor: {
				getCurrentRevisionId: () => 20,
				isRevisionsMode: () => true,
				isShowingRevisionDiff: () => true,
				getCurrentRevision: () => ( {
					id: 20,
					meta: {
						'field-7': 'Idea',
						'place-coords-9': '38.7,-9.1',
						cortext_document_icon: '',
					},
				} ),
				getPreviousRevision: () => ( {
					id: 10,
					meta: { 'field-7': 'Planning' },
				} ),
			},
		} );

		const { result } = renderHook( () =>
			useRevisionedProperties( { postId: 7, postType: 'page' } )
		);

		expect( result.current ).toEqual( {
			meta: { 'field-7': 'Idea', 'place-coords-9': '38.7,-9.1' },
			hydratedMeta: {},
			previousMeta: { 'field-7': 'Planning' },
		} );
	} );

	it( 'leaves property values alone for revisions saved before properties were kept', () => {
		mockEditorStores( {
			editor: {
				getCurrentRevisionId: () => 20,
				isRevisionsMode: () => true,
				isShowingRevisionDiff: () => true,
				getCurrentRevision: () => ( {
					id: 20,
					cortext_carries_meta: false,
					meta: { 'field-7': '' },
				} ),
			},
		} );

		const { result } = renderHook( () =>
			useRevisionedProperties( { postId: 7, postType: 'page' } )
		);

		expect( result.current ).toBeNull();
	} );

	it( 'marks no changes against a revision saved before properties were kept', () => {
		mockEditorStores( {
			editor: {
				getCurrentRevisionId: () => 20,
				isRevisionsMode: () => true,
				isShowingRevisionDiff: () => true,
				getCurrentRevision: () => ( {
					id: 20,
					meta: { 'field-7': 'Idea' },
				} ),
				getPreviousRevision: () => ( {
					id: 10,
					cortext_carries_meta: false,
					meta: { 'field-7': '' },
				} ),
			},
		} );

		const { result } = renderHook( () =>
			useRevisionedProperties( { postId: 7, postType: 'page' } )
		);

		expect( result.current.previousMeta ).toBeNull();
	} );

	it( 'leaves property values alone outside a revision preview', () => {
		mockEditorStores();

		const { result } = renderHook( () =>
			useRevisionedProperties( { postId: 7, postType: 'page' } )
		);

		expect( result.current ).toBeNull();
	} );

	it( 'drops every cached revisions list after a restore', async () => {
		const { coreActions, setCurrentRevisionId } = mockEditorStores( {
			editor: {
				getCurrentRevisionId: () => 20,
				isRevisionsMode: () => true,
			},
		} );
		apiFetch.mockResolvedValue( { post: { id: 7 }, contentOnly: false } );

		const { result } = renderHook( () =>
			useRevisionControls( { postId: 7, postType: 'page' } )
		);

		await act( async () => {
			await result.current.restoreRevision();
		} );

		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/7/restore-revision',
			method: 'POST',
			data: { revision_id: 20 },
		} );
		// One query would miss the list core's `useEntityProp` keeps for the
		// revision preview, so the whole selector is invalidated.
		expect(
			coreActions.invalidateResolutionForStoreSelector
		).toHaveBeenCalledWith( 'getRevisions' );
		expect( setCurrentRevisionId ).toHaveBeenCalledWith( null );
	} );

	it( 'restores at once and offers to undo it, back to the version it replaced', async () => {
		const { notices } = mockEditorStores( {
			editor: {
				getCurrentRevisionId: () => 20,
				getCurrentRevision: () => ( { id: 20, date: '2026-12-11' } ),
				isRevisionsMode: () => true,
			},
		} );
		apiFetch.mockResolvedValue( { post: { id: 7 }, snapshot: 31 } );

		const { result } = renderHook( () =>
			useRevisionControls( { postId: 7, postType: 'page' } )
		);
		await act( async () => {
			await result.current.restoreRevision();
		} );

		const [ message, options ] =
			notices.createSuccessNotice.mock.calls[ 0 ];
		expect( message ).toBe( 'Restored the version from short 2026-12-11.' );
		expect( options.actions.map( ( action ) => action.label ) ).toEqual( [
			'Undo',
		] );

		await act( async () => {
			await options.actions[ 0 ].onClick();
		} );

		expect( apiFetch ).toHaveBeenLastCalledWith( {
			path: '/cortext/v1/documents/7/restore-revision',
			method: 'POST',
			data: { revision_id: 31 },
		} );
		const [ undoMessage, undoOptions ] =
			notices.createSuccessNotice.mock.calls[ 1 ];
		expect( undoMessage ).toBe( 'Restore undone.' );
		expect( undoOptions.actions ).toEqual( [] );
	} );

	it( 'offers no Undo when the server saved nothing to go back to', async () => {
		const { notices } = mockEditorStores( {
			editor: {
				getCurrentRevisionId: () => 20,
				isRevisionsMode: () => true,
			},
		} );
		apiFetch.mockResolvedValue( { post: { id: 7 }, snapshot: 0 } );

		const { result } = renderHook( () =>
			useRevisionControls( { postId: 7, postType: 'page' } )
		);
		await act( async () => {
			await result.current.restoreRevision();
		} );

		expect(
			notices.createSuccessNotice.mock.calls[ 0 ][ 1 ].actions
		).toEqual( [] );
	} );
} );

describe( 'useSettledRevisions', () => {
	it( 'brings the latest version up to date as History opens, and reloads the list when one was saved', async () => {
		useSelect.mockImplementation( ( callback ) =>
			callback( () => ( {
				getEntityRecord: () => ( { modified: '2026-12-15T22:00:00' } ),
			} ) )
		);
		const invalidateResolutionForStoreSelector = jest.fn();
		useDispatch.mockReturnValue( { invalidateResolutionForStoreSelector } );
		apiFetch.mockResolvedValue( { saved: true } );

		const { result } = renderHook( () =>
			useSettledRevisions( 'crtxt_document', 7 )
		);

		expect( result.current ).toBe( false );
		await waitFor( () => expect( result.current ).toBe( true ) );
		expect( apiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/7/settle-revisions',
			method: 'POST',
		} );
		expect( invalidateResolutionForStoreSelector ).toHaveBeenCalledWith(
			'getRevisions'
		);
	} );

	it( 'leaves the list alone when the latest version already matched', async () => {
		useSelect.mockImplementation( ( callback ) =>
			callback( () => ( {
				getEntityRecord: () => ( { modified: '2026-12-15T22:00:00' } ),
			} ) )
		);
		const invalidateResolutionForStoreSelector = jest.fn();
		useDispatch.mockReturnValue( { invalidateResolutionForStoreSelector } );
		apiFetch.mockResolvedValue( { saved: false } );

		const { result } = renderHook( () =>
			useSettledRevisions( 'crtxt_document', 7 )
		);

		await waitFor( () => expect( result.current ).toBe( true ) );
		expect( invalidateResolutionForStoreSelector ).not.toHaveBeenCalled();
	} );
} );
