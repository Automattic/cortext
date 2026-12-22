/**
 * Tests for `useMentionItems`, the `@` list: the open row's properties come
 * first, then documents, then people, all filtered by what's typed now.
 */

import { act, renderHook } from '@testing-library/react';
import { renderToString } from '@wordpress/element';

jest.mock( '@wordpress/hooks', () => ( {
	addFilter: jest.fn(),
} ) );
// The real package pulls in ESM-only code Jest can't parse.
jest.mock( '@wordpress/editor', () => ( { store: 'core/editor' } ) );
jest.mock( '@wordpress/core-data', () => ( { store: 'core' } ) );

const mockFields = [
	{ id: 'field-12', recordId: 12, label: 'Author', cortextFieldType: 'text' },
	...[ 'Genre', 'Pages', 'Rating', 'Read', 'Rank', 'Reviews' ].map(
		( label, index ) => ( {
			id: `field-${ 20 + index }`,
			recordId: 20 + index,
			label,
			cortextFieldType: 'text',
		} )
	),
	{
		id: 'field-30',
		recordId: 30,
		label: 'Status',
		cortextFieldType: 'select',
		propertyTrait: { title: 'Tasks', icon: '' },
	},
	{ id: 'created_by', label: 'Created by' },
];
jest.mock( '@wordpress/data', () => ( {
	useSelect: ( callback ) =>
		callback( ( store ) =>
			store === 'core/editor'
				? {
						getCurrentPostId: () => 7,
						getCurrentPostType: () => mockPostType,
				  }
				: {
						getEditedEntityRecord: () => ( { id: 7 } ),
						// Places are read with a title-only query, which
						// the sidebar's records can answer.
						getEntityRecord: ( kind, name, id, query ) =>
							query?._fields === 'id,title'
								? mockRecords[ `${ kind }:${ id }` ]
								: undefined,
				  }
		),
} ) );
// Where documents live: page 3 is "Library", collection 4 is "Tasks".
const mockRecords = {
	'postType:3': { id: 3, title: { raw: 'Library' } },
	'postType:4': { id: 4, title: { raw: 'Tasks' } },
};
let mockIsRow = true;
jest.mock( '../../../src/utils/rowPropertyFields', () => ( {
	selectRowPropertyFields: () => ( mockIsRow ? mockFields : [] ),
} ) );
jest.mock( '../../../src/utils/propertyText', () => ( {
	SYSTEM_PROPERTY_KEYS: [
		'created_at',
		'created_by',
		'modified_at',
		'modified_by',
	],
	propertyKey: ( field ) =>
		field.recordId ? String( field.recordId ) : field.id,
} ) );
let mockPostType = 'crtxt_document';
jest.mock( '../../../src/components/mention/propertySnapshot', () => ( {
	propertyPlaceholder: ( field ) => ( {
		text: field.label,
		html: field.label,
		empty: true,
		placeholder: true,
	} ),
	propertySnapshot: ( field ) =>
		field.label === 'Genre'
			? {
					text: 'Fiction',
					html: '<span class="cortext-chip cortext-chip--blue">Fiction</span>',
					empty: false,
			  }
			: { text: field.label, html: field.label, empty: true },
} ) );
// The icons pull in the components package, which needs the real data store.
jest.mock( '../../../src/components/fields/fieldTypes', () => ( {
	FieldTypeIcon: () => null,
	SystemFieldIcon: () => null,
} ) );
jest.mock( '../../../src/components/DocumentIcon', () => () => null );
jest.mock( '@wordpress/components', () => ( {
	VisuallyHidden: ( { children } ) => children,
} ) );
jest.mock( '../../../src/components/fetchCortextLinkSuggestions', () => ( {
	fetchCortextLinkSuggestions: jest.fn(),
} ) );

jest.mock( '../../../src/components/mention/peopleDirectory', () => ( {
	searchPeople: jest.fn(),
} ) );

import { fetchCortextLinkSuggestions } from '../../../src/components/fetchCortextLinkSuggestions';
import { searchPeople } from '../../../src/components/mention/peopleDirectory';
import { useMentionItems } from '../../../src/components/mention/completer';

const keysOf = ( result ) => result.current[ 0 ].map( ( item ) => item.key );

async function flushSearch() {
	await act( async () => {
		jest.advanceTimersByTime( 300 );
		await Promise.resolve();
	} );
}

describe( 'useMentionItems', () => {
	beforeEach( () => {
		mockIsRow = true;
		jest.useFakeTimers();
		fetchCortextLinkSuggestions.mockReset();
		searchPeople.mockReset();
		searchPeople.mockResolvedValue( [] );
		mockPostType = 'crtxt_document';
	} );

	afterEach( () => {
		jest.useRealTimers();
	} );

	it( 'lists the row properties before documents', async () => {
		fetchCortextLinkSuggestions.mockResolvedValue( [
			{ id: 3, title: 'Authoring guide', url: '/guide' },
		] );

		const { result } = renderHook( () => useMentionItems( 'Aut' ) );
		await flushSearch();

		expect( keysOf( result ) ).toEqual( [ 'property-12', 'document-3' ] );
	} );

	it( 'shows a few properties for a bare @ and more for a search', async () => {
		fetchCortextLinkSuggestions.mockResolvedValue( [] );

		const { result, rerender } = renderHook(
			( { search } ) => useMentionItems( search ),
			{ initialProps: { search: '' } }
		);
		await flushSearch();

		expect( keysOf( result ) ).toEqual( [
			'property-12',
			'property-20',
			'property-21',
		] );

		// Four properties start with `r`: more than a bare @ shows.
		rerender( { search: 'r' } );
		await flushSearch();

		expect( keysOf( result ) ).toEqual( [
			'property-22',
			'property-23',
			'property-24',
			'property-25',
		] );
	} );

	it( 'names the collection of a property whose name collides', async () => {
		fetchCortextLinkSuggestions.mockResolvedValue( [] );

		const { result } = renderHook( () => useMentionItems( 'stat' ) );
		await flushSearch();

		const [ item ] = result.current[ 0 ];
		expect( item.key ).toBe( 'property-30' );
		expect( renderToString( item.label ) ).toMatch(
			/Status \(.*Tasks.*\)/
		);
	} );

	it( 'drops older document results that no longer match', async () => {
		fetchCortextLinkSuggestions.mockResolvedValueOnce( [
			{ id: 3, title: 'Authoring guide', url: '/guide' },
			{ id: 4, title: 'Author index', url: '/index' },
		] );
		// The next search never lands during this test.
		fetchCortextLinkSuggestions.mockReturnValueOnce(
			new Promise( () => {} )
		);

		const { result, rerender } = renderHook(
			( { search } ) => useMentionItems( search ),
			{ initialProps: { search: 'Aut' } }
		);
		await flushSearch();
		rerender( { search: 'Author i' } );

		expect( keysOf( result ) ).toEqual( [ 'document-4' ] );
	} );

	it( 'shows loading rows under the properties until documents and people arrive together', async () => {
		let resolveDocuments;
		fetchCortextLinkSuggestions.mockReturnValueOnce(
			new Promise( ( resolve ) => ( resolveDocuments = resolve ) )
		);
		let resolvePeople;
		searchPeople.mockReturnValueOnce(
			new Promise( ( resolve ) => ( resolvePeople = resolve ) )
		);

		const { result } = renderHook( () => useMentionItems( '' ) );

		// Before the search even starts, the menu has every group in place.
		expect( keysOf( result ) ).toEqual( [
			'property-12',
			'property-20',
			'property-21',
			'loading-documents',
			'loading-people',
		] );
		const loading = result.current[ 0 ].slice( -2 );
		expect( loading.every( ( item ) => item.isDisabled ) ).toBe( true );
		const documentsRow = renderToString( loading[ 0 ].label );
		expect( documentsRow ).toContain( 'Documents' );
		expect( documentsRow ).toContain( 'Loading…' );
		// The first search opens the menu at its full height.
		expect( documentsRow ).toContain( 'is-opening' );

		// Documents alone don't change the menu: it waits for people.
		await flushSearch();
		await act( async () => {
			resolveDocuments( [
				{ id: 3, title: 'Authoring guide', url: '/guide' },
			] );
		} );
		expect( keysOf( result ).slice( -2 ) ).toEqual( [
			'loading-documents',
			'loading-people',
		] );

		// A group that comes back empty leaves the menu.
		await act( async () => {
			resolvePeople( [] );
		} );
		expect( keysOf( result ).slice( -1 ) ).toEqual( [ 'document-3' ] );
	} );

	it( 'shows nothing until the first results in a document without properties', async () => {
		mockIsRow = false;
		fetchCortextLinkSuggestions.mockResolvedValue( [
			{ id: 3, title: 'Zebra notes', url: '/zebra' },
		] );

		const { result } = renderHook( () => useMentionItems( '' ) );

		expect( keysOf( result ) ).toEqual( [] );
		await flushSearch();
		expect( keysOf( result ) ).toEqual( [ 'document-3' ] );
	} );

	it( 'keeps the loading rows in a row when typing filters out its properties before the first results', async () => {
		fetchCortextLinkSuggestions.mockResolvedValue( [
			{ id: 3, title: 'Zebra notes', url: '/zebra' },
		] );

		const { result } = renderHook( () => useMentionItems( 'zeb' ) );

		expect( keysOf( result ) ).toEqual( [
			'loading-documents',
			'loading-people',
		] );
		expect( renderToString( result.current[ 0 ][ 0 ].label ) ).toContain(
			'is-opening'
		);
		await flushSearch();
		expect( keysOf( result ) ).toEqual( [ 'document-3' ] );
	} );

	it( 'keeps the menu open with loading rows when typing filters out every result', async () => {
		fetchCortextLinkSuggestions.mockResolvedValueOnce( [
			{ id: 3, title: 'Zebra notes', url: '/zebra' },
		] );
		// The next search never lands during this test.
		fetchCortextLinkSuggestions.mockReturnValueOnce(
			new Promise( () => {} )
		);

		const { result, rerender } = renderHook(
			( { search } ) => useMentionItems( search ),
			{ initialProps: { search: 'zeb' } }
		);
		await flushSearch();
		rerender( { search: 'zebx' } );

		expect( keysOf( result ) ).toEqual( [
			'loading-documents',
			'loading-people',
		] );
		// Later searches don't stretch the menu back to its full height.
		expect(
			renderToString( result.current[ 0 ][ 0 ].label )
		).not.toContain( 'is-opening' );
	} );

	it( 'stays closed once nothing matches', async () => {
		fetchCortextLinkSuggestions.mockResolvedValue( [] );

		const { result, rerender } = renderHook(
			( { search } ) => useMentionItems( search ),
			{ initialProps: { search: 'zq' } }
		);
		await flushSearch();
		expect( keysOf( result ) ).toEqual( [] );

		// The next letter doesn't bring the menu back with loading rows.
		rerender( { search: 'zqx' } );
		expect( keysOf( result ) ).toEqual( [] );
	} );

	it( 'heads each group and says where documents live', async () => {
		fetchCortextLinkSuggestions.mockResolvedValue( [
			{
				id: 5,
				title: 'Reading list',
				url: '/r',
				parent: 3,
				cortext_in_tree: true,
			},
			{
				id: 6,
				title: 'Refresh guide',
				url: '/g',
				collectionId: 4,
				cortext_in_tree: false,
			},
			// A page in the tree that also has a trait lives under its page.
			{
				id: 7,
				title: 'Release notes',
				url: '/n',
				parent: 3,
				collectionId: 4,
				cortext_in_tree: true,
			},
			{ id: 8, title: 'Roadmap', url: '/m', cortext_in_tree: true },
		] );

		const { result } = renderHook( () => useMentionItems( 'r' ) );
		await flushSearch();

		const html = result.current[ 0 ].map( ( item ) =>
			renderToString( item.label )
		);
		expect( html[ 0 ] ).toContain( 'Properties' );
		expect( html[ 0 ] ).toContain( 'Empty' );
		expect( html.slice( 1, 4 ).join() ).not.toContain( 'Properties' );
		const documents = html.slice( 4 );
		expect( documents[ 0 ] ).toContain( 'Documents' );
		expect( documents[ 0 ] ).toContain( 'in Library' );
		expect( documents[ 1 ] ).toContain( 'in Tasks' );
		expect( documents[ 2 ] ).toContain( 'in Library' );
		expect( documents[ 3 ] ).not.toContain( 'in ' );
		expect( documents.slice( 1 ).join() ).not.toContain( 'Documents' );
	} );

	it( 'heads people too, under a divider, with their avatars', async () => {
		fetchCortextLinkSuggestions.mockResolvedValue( [
			{ id: 5, title: 'Reading list', url: '/r', parent: 3 },
		] );
		searchPeople.mockResolvedValue( [
			{ id: 9, name: 'Rosa Parks', avatar: 'https://example.test/r' },
		] );

		const { result } = renderHook( () => useMentionItems( 'r' ) );
		await flushSearch();

		expect( keysOf( result ).slice( -2 ) ).toEqual( [
			'document-5',
			'person-9',
		] );
		const person = renderToString( result.current[ 0 ].at( -1 ).label );
		expect( person ).toContain( 'People' );
		expect( person ).toContain( 'is-divided' );
		expect( person ).toContain( 'src="https://example.test/r"' );
		expect( person ).toContain( 'Rosa Parks' );
	} );

	it( 'leaves out headings when only one group has results', async () => {
		fetchCortextLinkSuggestions.mockResolvedValue( [] );
		searchPeople.mockResolvedValue( [
			{ id: 9, name: 'Zoe Saldana', avatar: '' },
		] );

		const { result } = renderHook( () => useMentionItems( 'zoe' ) );
		await flushSearch();

		expect( keysOf( result ) ).toEqual( [ 'person-9' ] );
		expect(
			renderToString( result.current[ 0 ][ 0 ].label )
		).not.toContain( 'People' );
	} );

	it( 'shows a value the way it will look in the text', async () => {
		fetchCortextLinkSuggestions.mockResolvedValue( [] );

		const { result } = renderHook( () => useMentionItems( 'genre' ) );
		await flushSearch();

		expect( renderToString( result.current[ 0 ][ 0 ].label ) ).toContain(
			'<span class="cortext-chip cortext-chip--blue">Fiction</span>'
		);
	} );

	it( 'offers placeholders in a template, with no values', async () => {
		mockPostType = 'crtxt_template';
		fetchCortextLinkSuggestions.mockResolvedValue( [] );

		const { result } = renderHook( () => useMentionItems( 'genre' ) );
		await flushSearch();

		const [ item ] = result.current[ 0 ];
		expect( item.value ).toEqual(
			expect.objectContaining( {
				kind: 'property',
				text: 'Genre',
				placeholder: true,
			} )
		);
		const html = renderToString( item.label );
		expect( html ).not.toContain( 'Fiction' );
		expect( html ).not.toContain( 'Empty' );
	} );
} );
