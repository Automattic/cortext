// `EditorBody.js` carries a `collectDuplicateHeaderClientIds` invariant: a
// schema-bearing document's body owns one self-referencing `cortext/data-view`,
// and anything else at the root (foreign data-views or extra copies) must
// surface as a duplicate so the layout effect can drop it. The cleanup catches
// the race where a document switch leaves the previous document's blocks in
// the editor store before the new entity's blocks hydrate.

const mockUseSettings = jest.fn( () => [] );
jest.mock( '@wordpress/block-editor', () => ( {
	__esModule: true,
	BlockCanvas: () => null,
	BlockList: () => null,
	store: {},
	useSettings: ( ...args ) => mockUseSettings( ...args ),
} ) );

jest.mock( '@wordpress/components', () => ( {
	__esModule: true,
	Button: () => null,
	Disabled: () => null,
	Notice: () => null,
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	__esModule: true,
	useEntityProp: () => [ null, () => {} ],
	useEntityRecord: () => ( { record: null } ),
} ) );

jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	useDispatch: () => ( {} ),
	useSelect: () => null,
} ) );

jest.mock( '@wordpress/editor', () => ( {
	__esModule: true,
	store: {},
} ) );

jest.mock( '@wordpress/notices', () => ( {
	__esModule: true,
	store: {},
} ) );

jest.mock( '@wordpress/blocks', () => ( {
	__esModule: true,
	createBlock: () => null,
} ) );

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: () => Promise.resolve(),
} ) );

jest.mock( '../../../src/blocks/bookmark/PasteAsMenu', () => ( {
	__esModule: true,
	default: () => null,
} ) );
jest.mock( '../../../src/components/NotionPaste', () => ( {
	__esModule: true,
	default: () => null,
} ) );
jest.mock( '../../../src/components/DocumentIdentityControls', () => ( {
	__esModule: true,
	default: () => null,
} ) );

jest.mock( '../../../src/components/DocumentPropertiesContext', () => ( {
	__esModule: true,
	useDocumentPropertiesContext: () => null,
} ) );

jest.mock( '../../../src/components/CanvasOwnerInspector', () => ( {
	__esModule: true,
	findCanvasOwnerBlock: () => null,
	getCanvasOwnerBlockNameForRecord: () => null,
	getCanvasOwnerInitialAttributesForRecord: () => null,
} ) );

jest.mock( '../../../src/components/MediaPicker', () => ( {
	__esModule: true,
	default: () => null,
	MediaUploadCheck: () => null,
} ) );

const mockAfterNextPaint = jest.fn();
jest.mock( '../../../src/hooks/afterNextPaint', () => ( {
	__esModule: true,
	default: ( ...args ) => mockAfterNextPaint( ...args ),
} ) );

const {
	areCanvasReadyRequirementsMet,
	collectCollectionBodyClientIdsToRemove,
	collectDuplicateHeaderClientIds,
	collectHeaderGuardLists,
	getDocumentSurfaceFocusClientId,
	getEditorBodyMutationPermissions,
	isEditorPostReadyForHeaderRepair,
	listenToCanvasKeydown,
	scheduleDocumentSurfaceFocus,
	useCanvasLayout,
	useEditorBodyStyles,
	waitForImageReady,
} = require( '../../../src/components/EditorBody' );
const projectIframeRectToParent =
	require( '../../../src/components/projectIframeRectToParent' ).default;
const { renderHook } = require( '@testing-library/react' );

const COLLECTION_ID = 7;
const OWNER = 'cortext/data-view';

describe( 'isEditorPostReadyForHeaderRepair', () => {
	it( 'waits until core/editor has hydrated the target post', () => {
		expect( isEditorPostReadyForHeaderRepair( null, 42 ) ).toBe( false );
		expect( isEditorPostReadyForHeaderRepair( 41, 42 ) ).toBe( false );
		expect( isEditorPostReadyForHeaderRepair( '42', 42 ) ).toBe( true );
	} );

	it( 'waits until the block list has been synced into the block editor', () => {
		expect(
			isEditorPostReadyForHeaderRepair( 42, 42, {
				storeBlockCount: 0,
				editorBlockCount: 2,
			} )
		).toBe( false );
		expect(
			isEditorPostReadyForHeaderRepair( 42, 42, {
				storeBlockCount: 2,
				editorBlockCount: 2,
			} )
		).toBe( true );
		// The document has new blocks that aren't on screen yet.
		expect(
			isEditorPostReadyForHeaderRepair( 42, 42, {
				storeBlockCount: 2,
				editorBlockCount: 2,
				hasLatestBlocks: false,
			} )
		).toBe( false );
		// A document that is really empty still gets its header.
		expect(
			isEditorPostReadyForHeaderRepair( 42, 42, {
				storeBlockCount: 0,
				editorBlockCount: 0,
			} )
		).toBe( true );
	} );
} );

function ownerBlock( clientId, collectionId ) {
	return {
		clientId,
		name: OWNER,
		attributes: { collectionId },
	};
}

function namedBlock( clientId, name, attributes = {} ) {
	return { clientId, name, attributes };
}

describe( 'getDocumentSurfaceFocusClientId', () => {
	const headerBlocks = [
		namedBlock( 'cover', 'cortext/document-cover' ),
		namedBlock( 'icon', 'cortext/document-icon' ),
		namedBlock( 'title', 'core/post-title' ),
		namedBlock( 'properties', 'cortext/document-properties' ),
	];

	it.each( [ '', '   ', '\n\t' ] )(
		'focuses the title when its content is %j',
		( title ) => {
			expect(
				getDocumentSurfaceFocusClientId( {
					blocks: [
						...headerBlocks,
						namedBlock( 'body', 'core/paragraph' ),
					],
					title,
				} )
			).toBe( 'title' );
		}
	);

	it( 'skips document headers and focuses the first root body block', () => {
		expect(
			getDocumentSurfaceFocusClientId( {
				blocks: [
					...headerBlocks,
					namedBlock( 'first-body', 'core/heading' ),
					namedBlock( 'second-body', 'core/paragraph' ),
				],
				title: 'Titled document',
			} )
		).toBe( 'first-body' );
	} );

	it( 'falls back to the title when a titled document has no body block', () => {
		expect(
			getDocumentSurfaceFocusClientId( {
				blocks: headerBlocks,
				title: 'Titled document',
			} )
		).toBe( 'title' );
	} );

	it( 'returns no page target for collections', () => {
		expect(
			getDocumentSurfaceFocusClientId( {
				blocks: headerBlocks,
				title: '',
				ownerBlockName: OWNER,
			} )
		).toBeNull();
	} );
} );

describe( 'scheduleDocumentSurfaceFocus', () => {
	function setup() {
		let resolvePaint;
		const ownerWindow = {};
		const selectBlock = jest.fn();
		const completeSurfaceFocus = jest.fn( ( token, onConsume ) => {
			onConsume();
			return true;
		} );
		mockAfterNextPaint.mockReset();
		mockAfterNextPaint.mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					resolvePaint = resolve;
				} )
		);

		return {
			completeSurfaceFocus,
			ownerWindow,
			runPaint: async () => {
				resolvePaint();
				await Promise.resolve();
			},
			selectBlock,
		};
	}

	it( 'clears the selection, then revalidates and places the caret after paint', async () => {
		const state = setup();
		scheduleDocumentSurfaceFocus( {
			clientId: 'body',
			completeSurfaceFocus: state.completeSurfaceFocus,
			originIsCurrent: () => true,
			ownerWindow: state.ownerWindow,
			requestIsCurrent: () => true,
			selectBlock: state.selectBlock,
			token: 9,
		} );

		expect( state.selectBlock ).toHaveBeenCalledWith( 'body', null );
		expect( state.completeSurfaceFocus ).not.toHaveBeenCalled();

		await state.runPaint();

		expect( state.completeSurfaceFocus ).toHaveBeenCalledWith(
			9,
			expect.any( Function )
		);
		expect( state.selectBlock ).toHaveBeenLastCalledWith( 'body', 0 );
	} );

	it( 'stops if the request is cancelled before the next paint', async () => {
		const state = setup();
		let requestIsCurrent = true;
		scheduleDocumentSurfaceFocus( {
			clientId: 'body',
			completeSurfaceFocus: state.completeSurfaceFocus,
			originIsCurrent: () => true,
			ownerWindow: state.ownerWindow,
			requestIsCurrent: () => requestIsCurrent,
			selectBlock: state.selectBlock,
			token: 9,
		} );
		requestIsCurrent = false;

		await state.runPaint();

		expect( state.completeSurfaceFocus ).not.toHaveBeenCalled();
		expect( state.selectBlock ).toHaveBeenCalledTimes( 1 );
	} );
} );

describe( 'projectIframeRectToParent', () => {
	it( 'accounts for iframe borders and scaling and clips the result to the viewport', () => {
		const frameElement = {
			clientHeight: 50,
			clientLeft: 5,
			clientTop: 5,
			clientWidth: 100,
			getBoundingClientRect: () => ( {
				left: 10,
				top: 20,
				width: 220,
				height: 120,
			} ),
			offsetHeight: 60,
			offsetWidth: 110,
		};

		expect(
			projectIframeRectToParent(
				{ left: -25, top: 10, right: 250, bottom: 120 },
				frameElement,
				{ innerWidth: 100, innerHeight: 50 }
			)
		).toEqual( { left: 20, top: 50, right: 220, bottom: 130 } );
	} );

	it( 'returns null while the frame has no layout box', () => {
		const frameElement = {
			getBoundingClientRect: () => ( { width: 0, height: 0 } ),
			offsetHeight: 0,
			offsetWidth: 0,
		};

		expect(
			projectIframeRectToParent(
				{ left: 0, top: 0, right: 10, bottom: 10 },
				frameElement,
				{}
			)
		).toBeNull();
	} );
} );

describe( 'collectDuplicateHeaderClientIds', () => {
	it( 'returns nothing when the only data-view is self-referencing', () => {
		const blocks = [
			namedBlock( 'title', 'core/post-title' ),
			ownerBlock( 'self', COLLECTION_ID ),
		];

		expect(
			collectDuplicateHeaderClientIds( blocks, OWNER, COLLECTION_ID )
		).toEqual( [] );
	} );

	it( 'marks a foreign data-view as duplicate so it gets removed', () => {
		// Simulates the document-switch race: editor still holds the old
		// document's data-view (pointing at a different collection) while
		// EnsureHeaderBlocks already runs against the new postId.
		const blocks = [
			namedBlock( 'title', 'core/post-title' ),
			ownerBlock( 'stale', 9999 ),
			ownerBlock( 'self', COLLECTION_ID ),
		];

		expect(
			collectDuplicateHeaderClientIds( blocks, OWNER, COLLECTION_ID )
		).toEqual( [ 'stale' ] );
	} );

	it( 'marks foreign data-views even when no self-referencing block is present yet', () => {
		// The transient window before the owner-insertion effect runs: only the
		// stale block is at the root. It still has to be removed.
		const blocks = [
			namedBlock( 'title', 'core/post-title' ),
			ownerBlock( 'stale', 9999 ),
		];

		expect(
			collectDuplicateHeaderClientIds( blocks, OWNER, COLLECTION_ID )
		).toEqual( [ 'stale' ] );
	} );

	it( 'keeps only the first self-referencing data-view when duplicates land at the root', () => {
		const blocks = [
			ownerBlock( 'first', COLLECTION_ID ),
			ownerBlock( 'second', COLLECTION_ID ),
		];

		expect(
			collectDuplicateHeaderClientIds( blocks, OWNER, COLLECTION_ID )
		).toEqual( [ 'second' ] );
	} );

	it( 'leaves foreign data-views alone on pages (no owner block)', () => {
		// Pages have `ownerBlockName === null`; their root may legitimately
		// embed data-views for any collection.
		const blocks = [
			namedBlock( 'title', 'core/post-title' ),
			ownerBlock( 'embed-a', 100 ),
			ownerBlock( 'embed-b', 200 ),
		];

		expect(
			collectDuplicateHeaderClientIds( blocks, null, COLLECTION_ID )
		).toEqual( [] );
	} );

	it( 'still dedupes singletons (cover, icon, title, properties)', () => {
		const blocks = [
			namedBlock( 'cover-1', 'cortext/document-cover' ),
			namedBlock( 'cover-2', 'cortext/document-cover' ),
			namedBlock( 'title-1', 'core/post-title' ),
			namedBlock( 'title-2', 'core/post-title' ),
			ownerBlock( 'self', COLLECTION_ID ),
		];

		expect(
			collectDuplicateHeaderClientIds( blocks, OWNER, COLLECTION_ID )
		).toEqual( [ 'cover-2', 'title-2' ] );
	} );
} );

describe( 'collectHeaderGuardLists', () => {
	const headerLock = { move: true, remove: true };
	const bodyLock = { move: true, remove: true, edit: true };

	it( 'lists duplicates, lock repairs and collection body blocks', () => {
		const blocks = [
			namedBlock( 'title', 'core/post-title' ),
			namedBlock( 'title-2', 'core/post-title', { lock: headerLock } ),
			ownerBlock( 'stale', 9999 ),
			namedBlock( 'locked-body', 'core/paragraph', { lock: bodyLock } ),
			namedBlock( 'new-body', 'core/paragraph' ),
		];

		expect(
			collectHeaderGuardLists( blocks, OWNER, null, COLLECTION_ID )
		).toEqual( {
			duplicateHeaderIds: [ 'title-2', 'stale' ],
			protectedLockRepairs: [
				{ clientId: 'title', lock: headerLock },
				{ clientId: 'new-body', lock: bodyLock },
			],
			collectionBodyClientIds: [ 'locked-body', 'new-body' ],
			lockedCollectionBodyClientIds: [ 'locked-body' ],
		} );
	} );

	it( 'lists nothing on a page whose header is in order', () => {
		const blocks = [
			namedBlock( 'title', 'core/post-title', { lock: headerLock } ),
			namedBlock( 'body', 'core/paragraph' ),
		];

		expect(
			collectHeaderGuardLists( blocks, null, null, COLLECTION_ID )
		).toEqual( {
			duplicateHeaderIds: [],
			protectedLockRepairs: [],
			collectionBodyClientIds: [],
			lockedCollectionBodyClientIds: [],
		} );
	} );

	it( 'gives the same key for the same blocks', () => {
		const blocks = [
			namedBlock( 'title', 'core/post-title' ),
			namedBlock( 'body', 'core/paragraph' ),
		];
		const copy = blocks.map( ( block ) => ( {
			...block,
			attributes: { ...block.attributes, content: 'typed' },
		} ) );

		expect(
			JSON.stringify(
				collectHeaderGuardLists( copy, OWNER, null, COLLECTION_ID )
			)
		).toBe(
			JSON.stringify(
				collectHeaderGuardLists( blocks, OWNER, null, COLLECTION_ID )
			)
		);
	} );
} );

describe( 'listenToCanvasKeydown', () => {
	function pressIn( doc ) {
		doc.dispatchEvent(
			new doc.defaultView.KeyboardEvent( 'keydown', { key: 'd' } )
		);
	}

	it( 'follows the canvas iframe to its new document', () => {
		const canvasRoot = document.createElement( 'div' );
		document.body.appendChild( canvasRoot );
		const firstFrame = document.createElement( 'iframe' );
		canvasRoot.appendChild( firstFrame );
		const firstDocument = firstFrame.contentDocument;
		const onKeyDown = jest.fn();

		const stop = listenToCanvasKeydown( canvasRoot, onKeyDown );
		pressIn( firstDocument );
		expect( onKeyDown ).toHaveBeenCalledTimes( 1 );

		firstFrame.remove();
		const nextFrame = document.createElement( 'iframe' );
		canvasRoot.appendChild( nextFrame );
		nextFrame.dispatchEvent( new Event( 'load' ) );
		pressIn( nextFrame.contentDocument );
		expect( onKeyDown ).toHaveBeenCalledTimes( 2 );

		stop();
		pressIn( nextFrame.contentDocument );
		pressIn( document );
		expect( onKeyDown ).toHaveBeenCalledTimes( 2 );
		canvasRoot.remove();
	} );
} );

describe( 'collectCollectionBodyClientIdsToRemove', () => {
	it( 'skips a data view already removed as a duplicate', () => {
		const collectionBodyClientIds = [
			'new-collection',
			'new-paragraph',
			'legacy-paragraph',
		];
		const snapshotClientIds = new Set( [ 'legacy-paragraph' ] );
		const removedClientIds = new Set( [ 'new-collection' ] );

		expect(
			collectCollectionBodyClientIdsToRemove(
				collectionBodyClientIds,
				snapshotClientIds,
				removedClientIds
			)
		).toEqual( [ 'new-paragraph' ] );
	} );
} );

describe( 'getEditorBodyMutationPermissions', () => {
	it( 'keeps lock-safe structural maintenance active during an external post lock', () => {
		expect(
			getEditorBodyMutationPermissions( { isLocked: true } )
		).toEqual( {
			canMaintainBodyStructure: true,
			canRepairUnlockedStructure: false,
		} );
	} );

	it( 'prevents every body mutation while previewing a revision', () => {
		expect(
			getEditorBodyMutationPermissions( {
				isLocked: true,
				isRevisionsMode: true,
			} )
		).toEqual( {
			canMaintainBodyStructure: false,
			canRepairUnlockedStructure: false,
		} );
	} );

	it( 'prevents every body mutation for read-only documents', () => {
		expect(
			getEditorBodyMutationPermissions( { isReadOnlyDocument: true } )
		).toEqual( {
			canMaintainBodyStructure: false,
			canRepairUnlockedStructure: false,
		} );
	} );
} );

describe( 'areCanvasReadyRequirementsMet', () => {
	it( 'waits for row properties when a schema-bearing row is rendering', () => {
		expect(
			areCanvasReadyRequirementsMet( {
				hasTitle: true,
				needsProperties: true,
				hasProperties: false,
			} )
		).toBe( false );

		expect(
			areCanvasReadyRequirementsMet( {
				hasTitle: true,
				needsProperties: true,
				hasProperties: true,
			} )
		).toBe( true );
	} );

	it( 'waits for collection owner content when a collection owns the body', () => {
		expect(
			areCanvasReadyRequirementsMet( {
				hasTitle: true,
				needsOwner: true,
				hasOwner: true,
				isOwnerContentReady: false,
			} )
		).toBe( false );

		expect(
			areCanvasReadyRequirementsMet( {
				hasTitle: true,
				needsOwner: true,
				hasOwner: true,
				isOwnerContentReady: true,
			} )
		).toBe( true );
	} );

	it( 'does not mark a row ready while its property schema is resolving', () => {
		expect(
			areCanvasReadyRequirementsMet( {
				hasTitle: true,
				isPropertiesResolving: true,
			} )
		).toBe( false );
	} );

	it( 'does not wait for missing header blocks when the header cannot be repaired', () => {
		expect(
			areCanvasReadyRequirementsMet( {
				hasTitle: true,
				needsCover: true,
				needsIcon: true,
				needsProperties: true,
				needsOwner: true,
				canRepairHeader: false,
			} )
		).toBe( true );
	} );

	it( 'shows a read-only document without a title once its blocks are in', () => {
		expect(
			areCanvasReadyRequirementsMet( {
				hasTitle: false,
				canRepairHeader: false,
				isEditorPostReady: false,
			} )
		).toBe( false );

		expect(
			areCanvasReadyRequirementsMet( {
				hasTitle: false,
				canRepairHeader: false,
				isEditorPostReady: true,
			} )
		).toBe( true );
	} );

	it( 'waits for the title when the header can be repaired', () => {
		expect(
			areCanvasReadyRequirementsMet( {
				hasTitle: false,
				isEditorPostReady: true,
			} )
		).toBe( false );
	} );

	it( 'still waits for owner content that is present', () => {
		expect(
			areCanvasReadyRequirementsMet( {
				hasTitle: true,
				needsOwner: true,
				hasOwner: true,
				isOwnerContentReady: false,
				canRepairHeader: false,
			} )
		).toBe( false );
	} );
} );

describe( 'waitForImageReady', () => {
	afterEach( () => {
		jest.useRealTimers();
	} );

	it( 'gives up on an image that never loads instead of decoding it', async () => {
		jest.useFakeTimers();
		const image = document.createElement( 'img' );
		image.decode = jest.fn( () => new Promise( () => {} ) );

		const ready = waitForImageReady( image );
		jest.advanceTimersByTime( 8000 );

		await expect( ready ).resolves.toBeUndefined();
		expect( image.decode ).not.toHaveBeenCalled();
	} );
} );

describe( 'useEditorBodyStyles', () => {
	it( 'keeps the merged styles reference stable while its inputs are unchanged', () => {
		const baseStyles = [ { css: '.base {}' } ];
		const extraStyles = [ { css: '.extra {}' } ];
		const { result, rerender } = renderHook(
			( props ) =>
				useEditorBodyStyles(
					props.baseStyles,
					props.extraStyles,
					props.isDocumentCanvas
				),
			{
				initialProps: {
					baseStyles,
					extraStyles,
					isDocumentCanvas: true,
				},
			}
		);
		const firstResult = result.current;

		rerender( { baseStyles, extraStyles, isDocumentCanvas: true } );

		expect( result.current ).toBe( firstResult );
	} );

	it( 'rebuilds the merged styles when extra styles change', () => {
		const baseStyles = [ { css: '.base {}' } ];
		const extraStyles = [ { css: '.extra {}' } ];
		const { result, rerender } = renderHook(
			( props ) =>
				useEditorBodyStyles(
					props.baseStyles,
					props.extraStyles,
					props.isDocumentCanvas
				),
			{
				initialProps: {
					baseStyles,
					extraStyles,
					isDocumentCanvas: true,
				},
			}
		);
		const firstResult = result.current;

		rerender( {
			baseStyles,
			extraStyles: [ { css: '.next-extra {}' } ],
			isDocumentCanvas: true,
		} );

		expect( result.current ).not.toBe( firstResult );
	} );
} );

describe( 'useCanvasLayout', () => {
	afterEach( () => mockUseSettings.mockImplementation( () => [] ) );

	it( 'keeps the same object between renders, so blocks do not redraw', () => {
		const layout = { contentSize: '720px' };
		// `useSettings` returns a new array on each render.
		mockUseSettings.mockImplementation( () => [ layout ] );
		const { result, rerender } = renderHook(
			( isSupported ) => useCanvasLayout( isSupported ),
			{ initialProps: true }
		);
		const firstResult = result.current;
		expect( firstResult ).toEqual( {
			type: 'constrained',
			contentSize: '720px',
		} );

		rerender( true );
		expect( result.current ).toBe( firstResult );

		rerender( false );
		expect( result.current ).toEqual( { type: 'default' } );
	} );
} );
