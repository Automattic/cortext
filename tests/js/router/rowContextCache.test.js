import {
	makeRowDocumentContext,
	rememberRowDocumentContext,
	rowDocumentContextForEditorPost,
} from '../../../src/router/rowContextCache';

describe( 'row document context cache', () => {
	it( 'keeps the mounted row context while another document is resolving', () => {
		const cache = new Map();
		const mountedRowContext = makeRowDocumentContext( {
			documentId: 20,
			collectionId: 10,
			fields: [ { id: 'title' }, { id: 'field-11' } ],
			allFields: [ { id: 'title' }, { id: 'field-11' } ],
			detailLayoutEntries: [ { field: 'field-11', visible: true } ],
			row: { id: 20, title: { raw: 'Gabriel Garcia Marquez' } },
			isResolving: false,
		} );
		rememberRowDocumentContext( cache, mountedRowContext );

		const resolvingTargetContext = makeRowDocumentContext( {
			documentId: 21,
			collectionId: 10,
			fields: [ { id: 'title' }, { id: 'field-11' } ],
			allFields: [ { id: 'title' }, { id: 'field-11' } ],
			detailLayoutEntries: [ { field: 'field-11', visible: true } ],
			row: { id: 21, title: { raw: 'Jorge Luis Borges' } },
			isResolving: true,
		} );

		expect(
			rowDocumentContextForEditorPost( cache, 20, resolvingTargetContext )
		).toBe( mountedRowContext );
	} );

	it( 'keeps the collection a painted row was opened from while the next document resolves', () => {
		const cache = new Map();
		rememberRowDocumentContext(
			cache,
			makeRowDocumentContext( {
				documentId: 20,
				collectionId: 10,
				openedFromCollectionId: 10,
				row: { id: 20 },
			} )
		);
		const nextContext = makeRowDocumentContext( {
			documentId: 21,
			collectionId: 12,
			row: { id: 21 },
			isResolving: true,
		} );

		expect(
			rowDocumentContextForEditorPost( cache, 20, nextContext )
				.openedFromCollectionId
		).toBe( 10 );
		expect( nextContext.openedFromCollectionId ).toBeNull();
	} );

	it( 'uses the current context once it matches the mounted editor post', () => {
		const cache = new Map();
		const currentContext = makeRowDocumentContext( {
			documentId: 21,
			collectionId: 10,
			fields: [ { id: 'title' } ],
			allFields: [ { id: 'title' } ],
			detailLayoutEntries: [],
			row: { id: 21 },
			isResolving: true,
		} );

		expect(
			rowDocumentContextForEditorPost( cache, 21, currentContext )
		).toBe( currentContext );
		expect( currentContext.isResolving ).toBe( true );
	} );

	it( 'returns null for non-row documents', () => {
		expect(
			makeRowDocumentContext( {
				documentId: 30,
				collectionId: null,
			} )
		).toBeNull();
		expect(
			rowDocumentContextForEditorPost( new Map(), 30, null )
		).toBeNull();
	} );

	it( 'keeps the rendered row context when the mounted target becomes a non-row document', () => {
		const cache = new Map();
		const renderedRowContext = makeRowDocumentContext( {
			documentId: 20,
			collectionId: 10,
			fields: [ { id: 'title' }, { id: 'field-11' } ],
			allFields: [ { id: 'title' }, { id: 'field-11' } ],
			detailLayoutEntries: [ { field: 'field-11', visible: true } ],
			row: { id: 20 },
			isResolving: false,
		} );
		rememberRowDocumentContext( cache, renderedRowContext );

		expect( rowDocumentContextForEditorPost( cache, 20, null ) ).toBe(
			renderedRowContext
		);
	} );

	it( 'drops the old context once the shown document has no collection left', () => {
		const cache = new Map();
		rememberRowDocumentContext(
			cache,
			makeRowDocumentContext( {
				documentId: 20,
				collectionId: 10,
				fields: [ { id: 'title' } ],
				row: { id: 20 },
			} )
		);

		expect( rowDocumentContextForEditorPost( cache, 20, null, 20 ) ).toBe(
			null
		);
		expect(
			rowDocumentContextForEditorPost( cache, 20, null, 30 )
		).not.toBeNull();
	} );
} );
