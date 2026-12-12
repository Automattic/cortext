/**
 * Tests for `src/components/mention/traitCompleter.js`: typing `#` in a row
 * offers the collections it doesn't carry yet, and picking one applies the
 * trait and leaves a mention of the collection.
 */

import { renderHook, waitFor } from '@testing-library/react';
import { renderToString } from '@wordpress/element';

jest.mock( '@wordpress/hooks', () => ( {
	addFilter: jest.fn(),
} ) );

// The `@` completer this one shares its markup with also reads row
// properties. None of that runs here, and the real modules need stores this
// test mocks away.
jest.mock( '@wordpress/editor', () => ( { store: 'core/editor' } ) );
jest.mock( '../../../src/utils/propertyText', () => ( {
	propertyKey: jest.fn(),
} ) );
jest.mock( '../../../src/utils/rowPropertyFields', () => ( {
	selectRowPropertyFields: jest.fn(),
} ) );
jest.mock( '../../../src/components/mention/propertySnapshot', () => ( {
	propertySnapshot: jest.fn(),
} ) );
jest.mock( '../../../src/components/fields/fieldTypes', () => ( {
	FieldTypeIcon: () => null,
	SystemFieldIcon: () => null,
} ) );
jest.mock( '@wordpress/components', () => ( {
	VisuallyHidden: ( { children } ) => children,
} ) );

jest.mock( '@wordpress/core-data', () => ( {
	store: 'core',
} ) );

jest.mock( '@wordpress/notices', () => ( {
	store: 'core/notices',
} ) );

const mockInvalidate = jest.fn();
const mockCreateErrorNotice = jest.fn();
const mockCreateSuccessNotice = jest.fn();
const mockRegistry = {};
const mockTyped = {
	clientId: 'block-1',
	attributeKey: 'content',
	text: '#Bo',
};
let mockRecord;
jest.mock( '@wordpress/data', () => ( {
	useSelect: ( callback ) =>
		callback( () => ( { getEntityRecord: () => mockRecord } ) ),
	useRegistry: () => mockRegistry,
	useDispatch: () => ( {
		invalidateResolution: mockInvalidate,
		createErrorNotice: mockCreateErrorNotice,
		createSuccessNotice: mockCreateSuccessNotice,
	} ),
} ) );

let mockRowId;
jest.mock( '../../../src/components/DocumentPropertiesContext', () => ( {
	useDocumentPropertiesContext: () =>
		mockRowId ? { rowId: mockRowId } : null,
} ) );

let mockTraits;
const mockUseDocumentTraits = jest.fn( () => mockTraits );
jest.mock( '../../../src/hooks/useDocumentTraits', () => ( {
	__esModule: true,
	default: ( ...args ) => mockUseDocumentTraits( ...args ),
} ) );

jest.mock( '../../../src/components/fetchCortextLinkSuggestions', () => ( {
	fetchCortextLinkSuggestions: jest.fn(),
} ) );

jest.mock( '../../../src/components/mention/revertMention', () => ( {
	revertMentionInBlock: jest.fn(),
	typedTrigger: () => mockTyped,
} ) );

jest.mock( '../../../src/documents/writeTraits', () => ( {
	addDocumentTrait: jest.fn(),
	undoTraitChange: jest.fn(),
} ) );

import { fetchCortextLinkSuggestions } from '../../../src/components/fetchCortextLinkSuggestions';
import {
	addDocumentTrait,
	undoTraitChange,
} from '../../../src/documents/writeTraits';
import { revertMentionInBlock } from '../../../src/components/mention/revertMention';
import {
	allowTraitContext,
	getTraitCompletion,
	isTraitSearch,
	traitCompleter,
	withCortextTraitCompleter,
} from '../../../src/components/mention/traitCompleter';

const books = { id: 3, title: 'Books', url: '/books-3', icon: '' };
const tasks = { id: 4, title: 'Tasks', url: '/tasks-4', icon: '' };

function renderItems( filterValue ) {
	return renderHook( () => traitCompleter.useItems( filterValue ) );
}

beforeEach( () => {
	mockRowId = 7;
	mockRecord = { id: 7, crtxt_trait: [ 4 ] };
	mockTraits = {
		collections: [ { id: 4, title: 'Tasks' } ],
		hasResolved: true,
	};
	mockUseDocumentTraits.mockClear();
	fetchCortextLinkSuggestions.mockReset();
	fetchCortextLinkSuggestions.mockResolvedValue( [ books, tasks ] );
	addDocumentTrait.mockReset();
	addDocumentTrait.mockResolvedValue( {
		collections: [ { id: 3, title: 'Books' } ],
		added: [ 3 ],
		removed: [],
	} );
	undoTraitChange.mockReset();
	undoTraitChange.mockResolvedValue( {} );
	mockCreateErrorNotice.mockReset();
	mockCreateSuccessNotice.mockReset();
	revertMentionInBlock.mockReset();
} );

describe( 'trait completer', () => {
	it( 'offers matching collections the row does not carry yet', async () => {
		const { result } = renderItems( 'Bo' );

		await waitFor( () => expect( result.current[ 0 ] ).toHaveLength( 1 ) );
		expect( fetchCortextLinkSuggestions ).toHaveBeenCalledWith( 'Bo', {
			perPage: 10,
			collectionsOnly: true,
		} );
		expect( result.current[ 0 ][ 0 ] ).toMatchObject( {
			key: 'trait-3',
			label: 'Books',
			value: { id: 3, kind: 'document' },
		} );
	} );

	it( 'names a trait by its singular name, leaving the title in the text', async () => {
		fetchCortextLinkSuggestions.mockResolvedValue( [
			{ ...books, singular_name: 'Book' },
		] );
		addDocumentTrait.mockResolvedValue( {
			collections: [ { ...books, singular_name: 'Book' } ],
			added: [ 3 ],
			removed: [],
		} );
		const { result } = renderItems( 'Bo' );
		await waitFor( () => expect( result.current[ 0 ] ).toHaveLength( 1 ) );

		expect( result.current[ 0 ][ 0 ].label ).toBe( 'Book' );
		const html = renderToString(
			getTraitCompletion( result.current[ 0 ][ 0 ].value )
		);
		expect( html ).toContain( '>Books</a>' );
		await waitFor( () =>
			expect( mockCreateSuccessNotice ).toHaveBeenCalled()
		);
		expect( mockCreateSuccessNotice.mock.calls[ 0 ][ 0 ] ).toBe(
			'Added “Book”.'
		);
	} );

	it.each( [
		[ 'outside a document', null, undefined ],
		[ 'on a page without traits', 7, { id: 7, crtxt_trait: [] } ],
	] )( 'does nothing %s', async ( _label, rowId, record ) => {
		mockRowId = rowId;
		mockRecord = record;
		const { result, rerender } = renderItems( 'Bo' );
		const first = result.current[ 0 ];

		await new Promise( ( resolve ) => setTimeout( resolve, 300 ) );
		rerender();
		expect( mockUseDocumentTraits ).toHaveBeenCalledWith( null );
		expect( fetchCortextLinkSuggestions ).not.toHaveBeenCalled();
		expect( result.current[ 0 ] ).toEqual( [] );
		expect( result.current[ 0 ] ).toBe( first );
	} );

	it( 'skips numbers without loading traits', async () => {
		const { result } = renderItems( '123' );

		await new Promise( ( resolve ) => setTimeout( resolve, 300 ) );
		expect( mockUseDocumentTraits ).toHaveBeenCalledWith( null );
		expect( fetchCortextLinkSuggestions ).not.toHaveBeenCalled();
		expect( result.current[ 0 ] ).toEqual( [] );
	} );

	it( 'applies the trait on top of the current memberships', async () => {
		const { result } = renderItems( 'Bo' );
		await waitFor( () => expect( result.current[ 0 ] ).toHaveLength( 1 ) );

		const html = renderToString(
			getTraitCompletion( result.current[ 0 ][ 0 ].value )
		);

		expect( addDocumentTrait ).toHaveBeenCalledWith( 7, 3, mockInvalidate );
		expect( html ).toContain( 'data-crtxt-mention="3"' );
		expect( html ).toContain( '>Books</a>' );
	} );

	it( 'confirms the trait and undoes it with the previous set', async () => {
		const response = {
			collections: [
				{ id: 3, title: 'Authors', singular_name: 'Author' },
				{ id: 8, title: 'People', singular_name: 'Person' },
			],
			added: [ 3, 8 ],
			removed: [],
		};
		addDocumentTrait.mockResolvedValue( response );
		const { result } = renderItems( 'Bo' );
		await waitFor( () => expect( result.current[ 0 ] ).toHaveLength( 1 ) );

		getTraitCompletion( result.current[ 0 ][ 0 ].value );
		await waitFor( () =>
			expect( mockCreateSuccessNotice ).toHaveBeenCalled()
		);
		const [ message, notice ] = mockCreateSuccessNotice.mock.calls[ 0 ];
		expect( message ).toBe(
			'Added “Author”. It comes with “Person”, since Authors are a kind of People.'
		);
		expect( notice.type ).toBe( 'snackbar' );

		expect( revertMentionInBlock ).not.toHaveBeenCalled();

		notice.actions[ 0 ].onClick();
		// The Undo takes off People too, which came with Authors.
		await waitFor( () =>
			expect( undoTraitChange ).toHaveBeenCalledWith(
				7,
				response,
				mockInvalidate
			)
		);
		await waitFor( () =>
			expect( revertMentionInBlock ).toHaveBeenCalledWith(
				mockRegistry,
				mockTyped,
				3
			)
		);
	} );

	it( 'shows a notice when the trait could not be added', async () => {
		addDocumentTrait.mockRejectedValue( new Error( 'nope' ) );
		const { result } = renderItems( 'Bo' );
		await waitFor( () => expect( result.current[ 0 ] ).toHaveLength( 1 ) );

		getTraitCompletion( result.current[ 0 ][ 0 ].value );

		await waitFor( () =>
			expect( mockCreateErrorNotice ).toHaveBeenCalledWith(
				"Couldn't add the trait.",
				expect.objectContaining( { type: 'snackbar' } )
			)
		);
		expect( revertMentionInBlock ).toHaveBeenCalledWith(
			mockRegistry,
			mockTyped,
			3
		);
	} );

	it( 'only starts at the start of a word', () => {
		expect( allowTraitContext( '' ) ).toBe( true );
		expect( allowTraitContext( 'Read ' ) ).toBe( true );
		expect( allowTraitContext( 'page' ) ).toBe( false );
		expect( allowTraitContext( 'C' ) ).toBe( false );
	} );

	it( 'treats empty and digit-only searches as no search', () => {
		expect( isTraitSearch( '' ) ).toBe( false );
		expect( isTraitSearch( '2026' ) ).toBe( false );
		expect( isTraitSearch( 'Q3' ) ).toBe( true );
	} );

	it( 'registers once, after the other completers', () => {
		const blockCompleter = { name: 'blocks', triggerPrefix: '/' };

		expect(
			withCortextTraitCompleter( [ traitCompleter, blockCompleter ] )
		).toEqual( [ blockCompleter, traitCompleter ] );
	} );
} );
