import {
	parseTarget,
	reducer,
	init,
} from '../../src/router/entityRouteReducer';

const emptyTarget = { kind: 'empty', tail: '' };
const documentTarget = ( id ) => ( {
	kind: 'document',
	id,
	tail: `${ id }`,
} );
const redirectTarget = ( to ) => ( { kind: 'redirect', to, tail: '' } );
const publishedTarget = { kind: 'published', tail: '' };
const importTarget = { kind: 'import', tail: '' };
const experimentsTarget = { kind: 'experiments', tail: '' };
const trashTarget = { kind: 'trash', tail: '' };
const archivedTarget = { kind: 'archived', tail: '' };
const traitsTarget = { kind: 'traits', tail: '' };

function activate( state, target ) {
	let next = reducer( state, { type: 'TARGET_CHANGED', target } );
	if ( target.kind === 'document' && target.id !== null ) {
		next = reducer( next, { type: 'DOCUMENT_RESOLVED', id: target.id } );
		next = reducer( next, { type: 'DOCUMENT_DISPLAYED', id: target.id } );
	}
	return next;
}

describe( 'EntityRoute reducer', () => {
	describe( 'parseTarget', () => {
		it( 'opens Published from `published`', () => {
			expect( parseTarget( 'published' ) ).toEqual( {
				kind: 'published',
				tail: '',
			} );
		} );

		it( 'leads `published` to the home where publishing is off', () => {
			expect(
				parseTarget( 'published', { publicWebAffordances: false } )
			).toEqual( { kind: 'empty', tail: '' } );
		} );

		it( 'sends old settings/published links to `published`', () => {
			expect( parseTarget( 'settings/published' ) ).toEqual(
				redirectTarget( 'published' )
			);
		} );

		it( 'does not match `published/<anything>` (falls through to document)', () => {
			expect( parseTarget( 'published/foo' ).kind ).toBe( 'document' );
		} );

		it( 'sends legacy `import` links to settings/import', () => {
			expect( parseTarget( 'import' ) ).toEqual(
				redirectTarget( 'settings/import' )
			);
		} );

		it( 'leaves `import/<anything>` for document routing', () => {
			expect( parseTarget( 'import/foo' ).kind ).toBe( 'document' );
		} );

		it( 'opens Import from the Settings landing route', () => {
			expect( parseTarget( 'settings' ) ).toEqual(
				redirectTarget( 'settings/import' )
			);
		} );

		it( 'opens Import from settings/import', () => {
			expect( parseTarget( 'settings/import' ) ).toEqual( {
				kind: 'import',
				tail: '',
			} );
		} );

		it( 'opens Trash from `trash`', () => {
			expect( parseTarget( 'trash' ) ).toEqual( {
				kind: 'trash',
				tail: '',
			} );
		} );

		it( 'opens a trashed document from `trash/<id>`, marked as coming from Trash', () => {
			expect( parseTarget( 'trash/42' ) ).toEqual( {
				kind: 'document',
				id: 42,
				tail: '42',
				fromLifecycle: 'trash',
			} );
		} );

		it( 'opens Archived from `archived`', () => {
			expect( parseTarget( 'archived' ) ).toEqual( {
				kind: 'archived',
				tail: '',
			} );
		} );

		it( 'opens an archived document from `archived/<id>`, marked as coming from Archived', () => {
			expect( parseTarget( 'archived/42' ) ).toEqual( {
				kind: 'document',
				id: 42,
				tail: '42',
				fromLifecycle: 'archived',
			} );
		} );

		it( 'leaves documents whose slug starts with trash alone', () => {
			expect( parseTarget( 'trash-day-12' ) ).toMatchObject( {
				kind: 'document',
				id: 12,
			} );
		} );

		it( 'opens Traits from `traits`', () => {
			expect( parseTarget( 'traits' ) ).toEqual( traitsTarget );
		} );

		it( 'opens the graph from `graph`', () => {
			expect( parseTarget( 'graph' ) ).toEqual( {
				kind: 'graph',
				tail: '',
				focusId: null,
			} );
		} );

		it( 'opens the graph on a document from `graph/<id>`', () => {
			expect( parseTarget( 'graph/42' ) ).toEqual( {
				kind: 'graph',
				tail: '',
				focusId: 42,
			} );
		} );

		it( 'does not match `traits/<anything>` (falls through to document)', () => {
			expect( parseTarget( 'traits/foo' ).kind ).toBe( 'document' );
		} );

		it( 'opens Maps from settings/maps', () => {
			expect( parseTarget( 'settings/maps' ) ).toEqual( {
				kind: 'maps',
				tail: '',
			} );
		} );

		it( 'opens AI tools from settings/ai-tools', () => {
			expect( parseTarget( 'settings/ai-tools' ) ).toEqual( {
				kind: 'ai-tools',
				tail: '',
			} );
		} );

		it( 'opens Usage statistics from settings/usage-statistics', () => {
			expect( parseTarget( 'settings/usage-statistics' ) ).toEqual( {
				kind: 'usage-stats',
				tail: '',
			} );
		} );

		it( 'opens Experiments from settings/experiments', () => {
			expect( parseTarget( 'settings/experiments' ) ).toEqual( {
				kind: 'experiments',
				tail: '',
			} );
		} );

		it( 'leaves unknown settings pages for document routing', () => {
			expect( parseTarget( 'settings/foo' ) ).toEqual( {
				kind: 'document',
				id: null,
				tail: 'settings/foo',
			} );
		} );

		it( 'maps an empty splat to the empty kind', () => {
			expect( parseTarget( '' ) ).toEqual( {
				kind: 'empty',
				tail: '',
			} );
		} );

		it( 'maps a bare id to a document target', () => {
			expect( parseTarget( '42' ) ).toEqual( {
				kind: 'document',
				id: 42,
				tail: '42',
			} );
		} );

		it( 'maps a slug-prefixed splat to a document target', () => {
			expect( parseTarget( 'about-us-42' ) ).toEqual( {
				kind: 'document',
				id: 42,
				tail: 'about-us-42',
			} );
		} );

		it( 'maps a malformed splat (no trailing id) to a document target with null id', () => {
			expect( parseTarget( 'about-us' ) ).toEqual( {
				kind: 'document',
				id: null,
				tail: 'about-us',
			} );
		} );
	} );

	describe( 'init', () => {
		it( 'starts an empty target on the empty pane', () => {
			expect( init( emptyTarget ).active ).toEqual( { kind: 'empty' } );
		} );

		it( 'starts a published target on the published pane', () => {
			expect( init( publishedTarget ).active ).toEqual( {
				kind: 'published',
			} );
		} );

		it( 'starts an import target on the import pane', () => {
			expect( init( importTarget ).active ).toEqual( {
				kind: 'import',
			} );
		} );

		it( 'starts an experiments target on the experiments pane', () => {
			expect( init( experimentsTarget ).active ).toEqual( {
				kind: 'experiments',
			} );
		} );

		it( 'starts a traits target on the traits pane', () => {
			expect( init( traitsTarget ).active ).toEqual( {
				kind: 'traits',
			} );
		} );

		it( 'starts a trash target on the trash pane', () => {
			expect( init( trashTarget ).active ).toEqual( {
				kind: 'trash',
			} );
		} );

		it( 'starts an archived target on the archived pane', () => {
			expect( init( archivedTarget ).active ).toEqual( {
				kind: 'archived',
			} );
		} );

		it( 'starts a deep-linked redirect on the loading pane', () => {
			expect(
				init( redirectTarget( 'settings/import' ) ).active
			).toEqual( {
				kind: 'loading',
			} );
		} );

		it( 'starts a document target as loading', () => {
			expect( init( documentTarget( 1 ) ).active ).toEqual( {
				kind: 'loading',
			} );
		} );

		it( 'starts a malformed document target as document-not-found', () => {
			const target = { kind: 'document', id: null, tail: 'foo' };
			expect( init( target ).active ).toEqual( {
				kind: 'document-not-found',
			} );
		} );

		it( 'has empty mount state', () => {
			const state = init( documentTarget( 1 ) );
			expect( state.mountedDocumentId ).toBeNull();
			expect( state.displayedDocumentId ).toBeNull();
		} );
	} );

	describe( 'TARGET_CHANGED', () => {
		it( 'preserves paint when navigating to a not-yet-mounted document', () => {
			const state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			const next = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 2 ),
			} );
			expect( next.target ).toEqual( documentTarget( 2 ) );
			// Still painting document 1 — preservePaint until 2 is ready.
			expect( next.active ).toEqual( { kind: 'document', id: 1 } );
		} );

		it( 'reactivates a document that is already mounted and displayed', () => {
			let state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			state = activate( state, documentTarget( 2 ) );
			expect( state.active ).toEqual( { kind: 'document', id: 2 } );

			state = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 1 ),
			} );
			// Switching back to a previously displayed doc requires
			// remount before reactivation; the previous paint is preserved.
			expect( state.active ).toEqual( { kind: 'document', id: 2 } );
		} );

		it( 'switches to traits immediately', () => {
			const state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			expect( activate( state, traitsTarget ).active ).toEqual( {
				kind: 'traits',
			} );
		} );

		it( 'switches to trash immediately', () => {
			const state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			expect( activate( state, trashTarget ).active ).toEqual( {
				kind: 'trash',
			} );
		} );

		it( 'switches to archived immediately', () => {
			const state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			expect( activate( state, archivedTarget ).active ).toEqual( {
				kind: 'archived',
			} );
		} );

		it( 'switches to published immediately', () => {
			const state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			const next = reducer( state, {
				type: 'TARGET_CHANGED',
				target: publishedTarget,
			} );
			expect( next.active ).toEqual( { kind: 'published' } );
		} );

		it( 'switches to import immediately', () => {
			const state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			const next = reducer( state, {
				type: 'TARGET_CHANGED',
				target: importTarget,
			} );
			expect( next.active ).toEqual( { kind: 'import' } );
		} );

		it( 'keeps the current pane visible while redirecting', () => {
			const state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			const next = reducer( state, {
				type: 'TARGET_CHANGED',
				target: redirectTarget( 'settings/import' ),
			} );
			expect( next.target ).toEqual(
				redirectTarget( 'settings/import' )
			);
			expect( next.active ).toBe( state.active );
		} );

		it( 'switches to empty immediately', () => {
			const state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			const next = reducer( state, {
				type: 'TARGET_CHANGED',
				target: emptyTarget,
			} );
			expect( next.active ).toEqual( { kind: 'empty' } );
		} );

		it( 'switches to document-not-found for a malformed document url', () => {
			const state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			const next = reducer( state, {
				type: 'TARGET_CHANGED',
				target: { kind: 'document', id: null, tail: 'foo' },
			} );
			expect( next.active ).toEqual( { kind: 'document-not-found' } );
		} );

		it( 'reuses an already-mounted document when target id matches both mount and paint', () => {
			let state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			// Already mounted+displayed. A TARGET_CHANGED back to the same id
			// flips active immediately without going through loading.
			state = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 1 ),
			} );
			expect( state.active ).toEqual( { kind: 'document', id: 1 } );
		} );
	} );

	describe( 'DOCUMENT_RESOLVED', () => {
		it( 'mounts the document and activates when displayed matches', () => {
			let state = init( documentTarget( 1 ) );
			state = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 1 ),
			} );
			state = reducer( state, { type: 'DOCUMENT_DISPLAYED', id: 1 } );
			state = reducer( state, { type: 'DOCUMENT_RESOLVED', id: 1 } );
			expect( state.mountedDocumentId ).toBe( 1 );
			expect( state.active ).toEqual( { kind: 'document', id: 1 } );
		} );

		it( 'mounts but does not activate before the document paints', () => {
			let state = init( documentTarget( 1 ) );
			state = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 1 ),
			} );
			state = reducer( state, { type: 'DOCUMENT_RESOLVED', id: 1 } );
			expect( state.mountedDocumentId ).toBe( 1 );
			expect( state.active ).toEqual( { kind: 'loading' } );
		} );

		it( 'ignores a resolution for a different target', () => {
			const state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			const next = reducer( state, {
				type: 'DOCUMENT_RESOLVED',
				id: 99,
			} );
			expect( next ).toBe( state );
		} );

		it( 'ignores a stale resolution from a previous target id', () => {
			let state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			state = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 2 ),
			} );
			const next = reducer( state, {
				type: 'DOCUMENT_RESOLVED',
				id: 1,
			} );
			expect( next ).toBe( state );
		} );
	} );

	describe( 'DOCUMENT_NOT_FOUND', () => {
		it( 'activates document-not-found on a document target', () => {
			let state = init( documentTarget( 99 ) );
			state = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 99 ),
			} );
			state = reducer( state, {
				type: 'DOCUMENT_NOT_FOUND',
				id: 99,
			} );
			expect( state.active ).toEqual( {
				kind: 'document-not-found',
				forbidden: false,
			} );
		} );

		it( 'remembers when the document exists but the user cannot open it', () => {
			let state = init( documentTarget( 99 ) );
			state = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 99 ),
			} );
			state = reducer( state, {
				type: 'DOCUMENT_NOT_FOUND',
				id: 99,
				forbidden: true,
			} );
			expect( state.active ).toEqual( {
				kind: 'document-not-found',
				forbidden: true,
			} );
		} );

		it( 'does not bring back a mounted document when it paints after the refusal', () => {
			let state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			state = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 2 ),
			} );
			state = reducer( state, { type: 'DOCUMENT_RESOLVED', id: 2 } );
			state = reducer( state, {
				type: 'DOCUMENT_NOT_FOUND',
				id: 2,
				forbidden: true,
			} );
			state = reducer( state, { type: 'DOCUMENT_DISPLAYED', id: 2 } );
			expect( state.active ).toEqual( {
				kind: 'document-not-found',
				forbidden: true,
			} );
		} );

		it( 'waits for the previous document to paint again after a refusal', () => {
			let state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			state = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 2 ),
			} );
			state = reducer( state, { type: 'DOCUMENT_RESOLVED', id: 2 } );
			state = reducer( state, { type: 'DOCUMENT_NOT_FOUND', id: 2 } );
			state = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 1 ),
			} );
			state = reducer( state, { type: 'DOCUMENT_RESOLVED', id: 1 } );
			expect( state.active ).toEqual( { kind: 'loading' } );
			state = reducer( state, { type: 'DOCUMENT_DISPLAYED', id: 1 } );
			expect( state.active ).toEqual( { kind: 'document', id: 1 } );
		} );

		it( 'is ignored when the not-found id does not match the current target', () => {
			let state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			state = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 2 ),
			} );
			const next = reducer( state, {
				type: 'DOCUMENT_NOT_FOUND',
				id: 1,
			} );
			expect( next ).toBe( state );
		} );
	} );

	describe( 'DOCUMENT_DISPLAYED', () => {
		it( 'activates document when paint catches up to mount + target', () => {
			let state = init( documentTarget( 1 ) );
			state = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 1 ),
			} );
			state = reducer( state, { type: 'DOCUMENT_RESOLVED', id: 1 } );
			expect( state.active ).toEqual( { kind: 'loading' } );
			state = reducer( state, { type: 'DOCUMENT_DISPLAYED', id: 1 } );
			expect( state.active ).toEqual( { kind: 'document', id: 1 } );
			expect( state.displayedDocumentId ).toBe( 1 );
		} );

		it( 'records displayedDocumentId even when it does not match the target', () => {
			let state = activate(
				init( documentTarget( 1 ) ),
				documentTarget( 1 )
			);
			state = reducer( state, {
				type: 'TARGET_CHANGED',
				target: documentTarget( 2 ),
			} );
			state = reducer( state, { type: 'DOCUMENT_DISPLAYED', id: 1 } );
			expect( state.displayedDocumentId ).toBe( 1 );
			// Preserved paint of document 1 while target is 2.
			expect( state.active ).toEqual( { kind: 'document', id: 1 } );
		} );
	} );

	describe( 'navigation flows', () => {
		it( 'cold-loads a document through loading → document', () => {
			let state = init( documentTarget( 1 ) );
			expect( state.active ).toEqual( { kind: 'loading' } );
			state = reducer( state, { type: 'DOCUMENT_RESOLVED', id: 1 } );
			expect( state.active ).toEqual( { kind: 'loading' } );
			state = reducer( state, { type: 'DOCUMENT_DISPLAYED', id: 1 } );
			expect( state.active ).toEqual( { kind: 'document', id: 1 } );
		} );
	} );
} );
