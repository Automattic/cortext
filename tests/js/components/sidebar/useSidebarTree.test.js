import { act, renderHook, waitFor } from '@testing-library/react';
import apiFetch from '@wordpress/api-fetch';
import { store as coreStore } from '@wordpress/core-data';
import { createRegistry, RegistryProvider } from '@wordpress/data';

import useSidebarTree, {
	applyRecordMoves,
	buildSidebarTreeBranchPath,
	buildSidebarTreeRecordPath,
	ROOT_PARENT_ID,
	SIDEBAR_TREE_PREFERENCES_PATH,
} from '../../../../src/components/sidebar/useSidebarTree';
import { SIDEBAR_TREE_CHANGED_EVENT } from '../../../../src/hooks/sidebarTreeInvalidation';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

function makeRecord( id, parent = 0, title = `Page ${ id }` ) {
	return {
		id,
		type: 'crtxt_document',
		parent,
		menu_order: id,
		status: 'private',
		slug: `page-${ id }`,
		title: { rendered: title, raw: title },
		meta: { cortext_document_icon: '' },
		cortext_defines_trait: false,
		cortext_has_tree_children: false,
		cortext_frozen: false,
		modified_gmt: '2026-01-01T10:00:00',
	};
}

function responsePage( records, total = records.length, totalPages = 1 ) {
	return {
		headers: {
			get: ( name ) => {
				if ( name === 'X-WP-Total' ) {
					return String( total );
				}
				if ( name === 'X-WP-TotalPages' ) {
					return String( totalPages );
				}
				return null;
			},
		},
		json: jest.fn().mockResolvedValue( records ),
	};
}

function parsedPath( path ) {
	return new URL( path, 'https://example.test' );
}

function createSidebarRegistry( records = [] ) {
	const registry = createRegistry();
	registry.register( coreStore );
	registry.dispatch( coreStore ).addEntities( [
		{
			kind: 'postType',
			name: 'crtxt_document',
			baseURL: '/wp/v2/crtxt_documents',
			key: 'id',
			rawAttributes: [ 'title', 'excerpt', 'content' ],
			mergedEdits: { meta: true },
			transientEdits: { blocks: true, selection: true },
		},
	] );
	records.forEach( ( record ) => {
		registry
			.dispatch( coreStore )
			.receiveEntityRecords( 'postType', 'crtxt_document', record );
		registry
			.dispatch( coreStore )
			.finishResolution( 'getEntityRecord', [
				'postType',
				'crtxt_document',
				record.id,
			] );
	} );
	return registry;
}

function registryWrapper( registry ) {
	return function Wrapper( { children } ) {
		return (
			<RegistryProvider value={ registry }>{ children }</RegistryProvider>
		);
	};
}

function renderTree( props, registry = createSidebarRegistry() ) {
	return renderHook( ( current ) => useSidebarTree( current ), {
		wrapper: registryWrapper( registry ),
		initialProps: {
			selectedId: null,
			selectedCollectionId: null,
			...props,
		},
	} );
}

describe( 'buildSidebarTreeBranchPath', () => {
	it( 'builds a request for one parent branch', () => {
		const url = parsedPath( buildSidebarTreeBranchPath( 12, 3 ) );

		expect( url.pathname ).toBe( '/wp/v2/crtxt_documents' );
		expect( url.searchParams.get( 'context' ) ).toBe( 'edit' );
		expect( url.searchParams.get( 'parent' ) ).toBe( '12' );
		expect( url.searchParams.get( 'page' ) ).toBe( '3' );
		expect( url.searchParams.get( 'per_page' ) ).toBe( '20' );
		expect( url.searchParams.get( 'cortext_in_tree' ) ).toBe( '1' );
		expect( url.searchParams.get( 'cortext_tree_order' ) ).toBe( '1' );
		expect( url.searchParams.get( 'orderby' ) ).toBe( 'menu_order' );
		expect( url.searchParams.get( '_fields' ) ).toContain(
			'cortext_defines_trait'
		);
		expect( url.searchParams.get( '_fields' ) ).toContain(
			'cortext_has_tree_children'
		);
	} );

	// The page preloads this exact query (test-admin-screen.php checks the
	// same values on the PHP side).
	it( 'asks for the root branch as the page preloads it', () => {
		const url = parsedPath( buildSidebarTreeBranchPath( 0 ) );

		expect( Object.fromEntries( url.searchParams ) ).toEqual( {
			context: 'edit',
			parent: '0',
			page: '1',
			per_page: '20',
			'status[0]': 'draft',
			'status[1]': 'private',
			'status[2]': 'publish',
			cortext_in_tree: '1',
			cortext_tree_order: '1',
			orderby: 'menu_order',
			order: 'asc',
			_fields:
				'id,type,parent,menu_order,status,slug,title,meta,cortext_defines_trait,cortext_has_tree_children,cortext_frozen,modified_gmt',
		} );
	} );
} );

describe( 'buildSidebarTreeRecordPath', () => {
	it( 'asks one record whether it is in the tree, as the page preloads it', () => {
		const url = parsedPath( buildSidebarTreeRecordPath( 7 ) );

		expect( url.pathname ).toBe( '/wp/v2/crtxt_documents/7' );
		expect( url.searchParams.get( '_fields' ) ).toBe(
			'id,type,parent,menu_order,status,slug,title,meta,cortext_defines_trait,cortext_has_tree_children,cortext_frozen,modified_gmt,cortext_in_tree'
		);
	} );
} );

describe( 'applyRecordMoves', () => {
	function branch( records, extra = {} ) {
		return {
			records,
			page: 1,
			total: records.length,
			totalPages: 1,
			isLoading: false,
			hasResolved: true,
			error: null,
			...extra,
		};
	}
	const ids = ( branches, key ) =>
		branches.get( key ).records.map( ( record ) => record.id );

	it( 'moves a record into another loaded branch, in order', () => {
		const branches = new Map( [
			[ 0, branch( [ makeRecord( 1 ), makeRecord( 2 ) ] ) ],
			[ 1, branch( [ makeRecord( 3, 1 ), makeRecord( 4, 1 ) ] ) ],
		] );
		const next = applyRecordMoves( branches, [
			{ id: 2, parent: 1, menu_order: 1 },
			{ id: 3, menu_order: 0 },
			{ id: 4, menu_order: 2 },
		] );

		expect( ids( next, 0 ) ).toEqual( [ 1 ] );
		expect( ids( next, 1 ) ).toEqual( [ 3, 2, 4 ] );
		expect( next.get( 1 ).records[ 1 ] ).toMatchObject( {
			id: 2,
			parent: 1,
			menu_order: 1,
		} );
		// The snapshots stay as they were.
		expect( ids( branches, 0 ) ).toEqual( [ 1, 2 ] );
	} );

	it( 'reorders a record among its siblings', () => {
		const branches = new Map( [
			[
				0,
				branch( [ makeRecord( 1 ), makeRecord( 2 ), makeRecord( 3 ) ] ),
			],
		] );
		const next = applyRecordMoves( branches, [
			{ id: 3, parent: 0, menu_order: 0 },
			{ id: 1, menu_order: 1 },
			{ id: 2, menu_order: 2 },
		] );

		expect( ids( next, 0 ) ).toEqual( [ 3, 1, 2 ] );
	} );

	it( 'takes a record out of its place when its new branch has not loaded', () => {
		const branches = new Map( [
			[ 0, branch( [ makeRecord( 1 ), makeRecord( 2 ) ] ) ],
		] );
		const next = applyRecordMoves( branches, [ { id: 2, parent: 1 } ] );

		expect( ids( next, 0 ) ).toEqual( [ 1 ] );
		expect( next.has( 1 ) ).toBe( false );
	} );

	it( 'starts the branch of a parent known to have no children', () => {
		const branches = new Map( [
			[ 0, branch( [ makeRecord( 1 ), makeRecord( 2 ) ] ) ],
		] );
		const next = applyRecordMoves(
			branches,
			[ { id: 2, parent: 1, menu_order: 0 } ],
			[ 1 ]
		);

		expect( ids( next, 1 ) ).toEqual( [ 2 ] );
		expect( next.get( 1 ).hasResolved ).toBe( true );
	} );
} );

describe( 'useSidebarTree', () => {
	beforeEach( () => {
		apiFetch.mockReset();
	} );

	function mockTreeRequests( {
		preferences = [],
		branches = {},
		records = {},
	} = {} ) {
		apiFetch.mockImplementation( ( request ) => {
			const { path, method } = request;
			if ( path === SIDEBAR_TREE_PREFERENCES_PATH ) {
				if ( method === 'PUT' ) {
					return Promise.resolve( {
						expanded: request.data?.expanded ?? [],
					} );
				}
				return Promise.resolve( { expanded: preferences } );
			}

			const url = parsedPath( path );
			const recordMatch = url.pathname.match(
				/^\/wp\/v2\/crtxt_documents\/(\d+)$/
			);
			if ( recordMatch ) {
				return Promise.resolve( records[ Number( recordMatch[ 1 ] ) ] );
			}

			const parent = Number( url.searchParams.get( 'parent' ) ?? 0 );
			const page = Number( url.searchParams.get( 'page' ) ?? 1 );
			const branch = branches[ `${ parent }:${ page }` ] ?? {
				records: [],
				total: 0,
				totalPages: 0,
			};
			return Promise.resolve(
				responsePage( branch.records, branch.total, branch.totalPages )
			);
		} );
	}

	it( 'loads the root branch, then appends the next page', async () => {
		mockTreeRequests( {
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 2,
					totalPages: 2,
				},
				'0:2': {
					records: [ makeRecord( 2 ) ],
					total: 2,
					totalPages: 2,
				},
			},
		} );

		const { result } = renderTree( {
			selectedId: null,
		} );

		await waitFor( () => expect( result.current.tree ).toHaveLength( 1 ) );

		expect( result.current.rootBranch.totalPages ).toBe( 2 );

		await act( async () => {
			await result.current.loadMore( ROOT_PARENT_ID );
		} );

		await waitFor( () =>
			expect(
				result.current.tree.map( ( node ) => node.page.id )
			).toEqual( [ 1, 2 ] )
		);
	} );

	it( 'loads children and saves the branch as expanded', async () => {
		mockTreeRequests( {
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 1,
					totalPages: 1,
				},
				'1:1': {
					records: [ makeRecord( 2, 1, 'Child' ) ],
					total: 1,
					totalPages: 1,
				},
			},
		} );

		const { result } = renderTree( {
			selectedId: null,
		} );

		await waitFor( () => expect( result.current.tree ).toHaveLength( 1 ) );

		await act( async () => {
			result.current.toggleExpand( 1 );
		} );

		await waitFor( () =>
			expect( result.current.tree[ 0 ].children[ 0 ].page.id ).toBe( 2 )
		);

		expect( apiFetch ).toHaveBeenCalledWith(
			expect.objectContaining( {
				path: SIDEBAR_TREE_PREFERENCES_PATH,
				method: 'PUT',
				data: { expanded: [ 1 ] },
			} )
		);
	} );

	it( 'reopens branches saved in user preferences', async () => {
		mockTreeRequests( {
			preferences: [ 1 ],
			records: {
				1: makeRecord( 1 ),
			},
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 1,
					totalPages: 1,
				},
				'1:1': {
					records: [ makeRecord( 2, 1, 'Child' ) ],
					total: 1,
					totalPages: 1,
				},
			},
		} );

		const { result } = renderTree( {
			selectedId: null,
		} );

		await waitFor( () =>
			expect( result.current.tree[ 0 ].children[ 0 ].page.id ).toBe( 2 )
		);

		expect( result.current.expandedIds.has( 1 ) ).toBe( true );
	} );

	it( 'reopens saved branches without asking for the root again', async () => {
		mockTreeRequests( {
			preferences: [ 1 ],
			records: { 1: makeRecord( 1 ) },
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 1,
					totalPages: 1,
				},
				'1:1': {
					records: [ makeRecord( 2, 1, 'Child' ) ],
					total: 1,
					totalPages: 1,
				},
			},
		} );

		const { result } = renderTree( {
			selectedId: null,
		} );

		await waitFor( () =>
			expect( result.current.isResolvingPages ).toBe( false )
		);
		const paths = apiFetch.mock.calls.map( ( [ request ] ) =>
			parsedPath( request.path )
		);
		expect(
			paths.filter( ( url ) => url.searchParams.get( 'parent' ) === '0' )
		).toHaveLength( 1 );
		expect(
			paths.filter( ( url ) =>
				/^\/wp\/v2\/crtxt_documents\/\d+$/.test( url.pathname )
			)
		).toHaveLength( 0 );
	} );

	it( 'asks once for a record that reopened branches share', async () => {
		mockTreeRequests( {
			preferences: [ 2, 3 ],
			records: {
				2: makeRecord( 2, 1, 'Child' ),
				3: makeRecord( 3, 2, 'Grandchild' ),
			},
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 1,
					totalPages: 1,
				},
			},
		} );

		const { result } = renderTree( { selectedId: null } );

		await waitFor( () =>
			expect( result.current.isResolvingPages ).toBe( false )
		);
		const recordRequests = () =>
			apiFetch.mock.calls.filter(
				( [ request ] ) =>
					parsedPath( request.path ).pathname ===
					'/wp/v2/crtxt_documents/2'
			);
		expect( recordRequests() ).toHaveLength( 1 );

		// Once the branches are back, a reveal reads the record fresh.
		await act( async () => {
			window.dispatchEvent(
				new CustomEvent( SIDEBAR_TREE_CHANGED_EVENT, {
					detail: { revealId: 2 },
				} )
			);
		} );
		await waitFor( () => expect( recordRequests() ).toHaveLength( 2 ) );
	} );

	it( 'keeps resolving until the reopened branches are back', async () => {
		mockTreeRequests( {
			preferences: [ 1 ],
			records: { 1: makeRecord( 1 ) },
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 1,
					totalPages: 1,
				},
			},
		} );
		const mockTree = apiFetch.getMockImplementation();
		let releaseBranch;
		apiFetch.mockImplementation( ( request ) =>
			parsedPath( request.path ).searchParams.get( 'parent' ) === '1'
				? new Promise( ( resolve ) => {
						releaseBranch = () =>
							resolve(
								responsePage(
									[ makeRecord( 2, 1, 'Child' ) ],
									1,
									1
								)
							);
				  } )
				: mockTree( request )
		);

		const { result } = renderTree( {
			selectedId: null,
		} );

		await waitFor( () => expect( releaseBranch ).toBeDefined() );
		expect( result.current.tree ).toHaveLength( 1 );
		expect( result.current.isResolvingPages ).toBe( true );

		await act( async () => releaseBranch() );

		await waitFor( () =>
			expect( result.current.isResolvingPages ).toBe( false )
		);
		expect( result.current.tree[ 0 ].children[ 0 ].page.id ).toBe( 2 );
	} );

	it( 'finds a top-level open document in the root branch, without asking for it', async () => {
		mockTreeRequests( {
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 1,
					totalPages: 1,
				},
			},
		} );

		const { result } = renderTree( { selectedId: 1 } );

		await waitFor( () =>
			expect( result.current.isResolvingPages ).toBe( false )
		);
		expect(
			apiFetch.mock.calls.filter( ( [ request ] ) =>
				/^\/wp\/v2\/crtxt_documents\/\d+$/.test(
					parsedPath( request.path ).pathname
				)
			)
		).toHaveLength( 0 );
	} );

	it( 'keeps resolving until the way down to the open document is back', async () => {
		mockTreeRequests( {
			records: { 1: makeRecord( 1 ), 2: makeRecord( 2, 1, 'Child' ) },
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 1,
					totalPages: 1,
				},
			},
		} );
		const mockTree = apiFetch.getMockImplementation();
		let releaseBranch;
		apiFetch.mockImplementation( ( request ) =>
			parsedPath( request.path ).searchParams.get( 'parent' ) === '1'
				? new Promise( ( resolve ) => {
						releaseBranch = () =>
							resolve(
								responsePage(
									[ makeRecord( 2, 1, 'Child' ) ],
									1,
									1
								)
							);
				  } )
				: mockTree( request )
		);

		const { result } = renderTree( { selectedId: 2 } );

		await waitFor( () => expect( releaseBranch ).toBeDefined() );
		expect( result.current.isResolvingPages ).toBe( true );

		await act( async () => releaseBranch() );

		await waitFor( () =>
			expect( result.current.isResolvingPages ).toBe( false )
		);
		expect( result.current.tree[ 0 ].children[ 0 ].page.id ).toBe( 2 );
	} );

	it( 'removes saved descendants when a parent branch is collapsed', async () => {
		mockTreeRequests( {
			preferences: [ 1, 2 ],
			records: {
				1: makeRecord( 1 ),
				2: makeRecord( 2, 1, 'Child' ),
			},
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 1,
					totalPages: 1,
				},
				'1:1': {
					records: [ makeRecord( 2, 1, 'Child' ) ],
					total: 1,
					totalPages: 1,
				},
				'2:1': {
					records: [ makeRecord( 3, 2, 'Grandchild' ) ],
					total: 1,
					totalPages: 1,
				},
			},
		} );

		const { result } = renderTree( {
			selectedId: null,
		} );

		await waitFor( () => {
			expect( result.current.expandedIds.has( 1 ) ).toBe( true );
			expect( result.current.expandedIds.has( 2 ) ).toBe( true );
		} );

		await waitFor( () =>
			expect( result.current.tree[ 0 ].children[ 0 ].page.id ).toBe( 2 )
		);

		await act( async () => {
			result.current.toggleExpand( 1 );
		} );

		expect( result.current.expandedIds.has( 1 ) ).toBe( false );
		expect( result.current.expandedIds.has( 2 ) ).toBe( false );
		expect( apiFetch ).toHaveBeenCalledWith(
			expect.objectContaining( {
				path: SIDEBAR_TREE_PREFERENCES_PATH,
				method: 'PUT',
				data: { expanded: [] },
			} )
		);
	} );

	it( 'reveals a restored active document after refreshing its branch', async () => {
		mockTreeRequests( {
			records: {
				2: makeRecord( 2 ),
			},
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 2,
					totalPages: 2,
				},
				'0:2': {
					records: [ makeRecord( 2 ) ],
					total: 2,
					totalPages: 2,
				},
			},
		} );

		const { result } = renderTree( {
			selectedId: null,
		} );

		await waitFor( () =>
			expect(
				result.current.tree.map( ( node ) => node.page.id )
			).toEqual( [ 1 ] )
		);

		await act( async () => {
			window.dispatchEvent(
				new CustomEvent( SIDEBAR_TREE_CHANGED_EVENT, {
					detail: { parentId: ROOT_PARENT_ID, revealId: 2 },
				} )
			);
		} );

		await waitFor( () =>
			expect(
				result.current.tree.map( ( node ) => node.page.id )
			).toEqual( [ 1, 2 ] )
		);
	} );

	it( 'opens the branch of a document when asked', async () => {
		mockTreeRequests( {
			branches: {
				'0:1': { records: [ makeRecord( 1 ) ] },
				'1:1': { records: [ makeRecord( 2, 1 ) ] },
			},
		} );
		const { result } = renderTree( { selectedId: null } );
		await waitFor( () => expect( result.current.tree ).toHaveLength( 1 ) );
		expect( result.current.expandedIds.has( 1 ) ).toBe( false );

		await act( async () => {
			window.dispatchEvent(
				new CustomEvent( SIDEBAR_TREE_CHANGED_EVENT, {
					detail: { parentId: ROOT_PARENT_ID, expandId: 1 },
				} )
			);
		} );

		await waitFor( () =>
			expect(
				result.current.tree[ 0 ].children.map(
					( node ) => node.page.id
				)
			).toEqual( [ 2 ] )
		);
		expect( result.current.expandedIds.has( 1 ) ).toBe( true );
	} );

	it( 'leaves the tree alone for a page under a row', async () => {
		mockTreeRequests( {
			records: {
				3: { ...makeRecord( 3 ), cortext_in_tree: false },
				5: makeRecord( 5, 3 ),
			},
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 2,
					totalPages: 2,
				},
				'0:2': {
					records: [ makeRecord( 2 ) ],
					total: 2,
					totalPages: 2,
				},
			},
		} );

		const { result } = renderTree( {
			selectedId: 5,
		} );

		await waitFor( () =>
			expect(
				apiFetch.mock.calls.some( ( [ request ] ) =>
					/\/crtxt_documents\/3\b/.test( request.path )
				)
			).toBe( true )
		);
		await act( async () => {} );

		expect( result.current.tree.map( ( node ) => node.page.id ) ).toEqual( [
			1,
		] );
		expect(
			apiFetch.mock.calls.some(
				( [ request ] ) =>
					parsedPath( request.path ).searchParams.get( 'page' ) ===
					'2'
			)
		).toBe( false );
		expect( result.current.expandedIds.has( 3 ) ).toBe( false );
	} );

	it( 'derives selected tree fields from core-data across stale branch refetches', async () => {
		const serverRecord = makeRecord( 1, 0, 'Old title' );
		serverRecord.meta.cortext_document_icon = 'old-icon';
		const registry = createSidebarRegistry( [ serverRecord ] );
		mockTreeRequests( {
			records: { 1: serverRecord },
			branches: {
				'0:1': {
					records: [ serverRecord ],
					total: 1,
					totalPages: 1,
				},
			},
		} );

		const { result } = renderTree(
			{
				selectedId: 1,
			},
			registry
		);

		await waitFor( () => expect( result.current.tree ).toHaveLength( 1 ) );

		act( () => {
			registry
				.dispatch( coreStore )
				.editEntityRecord( 'postType', 'crtxt_document', 1, {
					title: 'New title',
					meta: { cortext_document_icon: 'new-icon' },
					status: 'publish',
					slug: 'new-title',
				} );
		} );

		await waitFor( () =>
			expect( result.current.tree[ 0 ].page ).toMatchObject( {
				title: { raw: 'New title', rendered: 'New title' },
				meta: { cortext_document_icon: 'new-icon' },
				status: 'publish',
				slug: 'new-title',
			} )
		);

		await act( async () => {
			await result.current.refreshBranch( ROOT_PARENT_ID );
		} );

		expect( result.current.tree[ 0 ].page ).toMatchObject( {
			title: { raw: 'New title', rendered: 'New title' },
			meta: { cortext_document_icon: 'new-icon' },
			status: 'publish',
			slug: 'new-title',
		} );
		expect( serverRecord ).toMatchObject( {
			title: { raw: 'Old title', rendered: 'Old title' },
			meta: { cortext_document_icon: 'old-icon' },
			status: 'private',
			slug: 'page-1',
		} );
	} );

	it( 'keeps the edited fields on the row after selecting another document', async () => {
		const first = makeRecord( 1, 0, 'Old title' );
		const second = makeRecord( 2, 0, 'Second' );
		const registry = createSidebarRegistry( [ first, second ] );
		mockTreeRequests( {
			records: { 1: first, 2: second },
			branches: {
				'0:1': {
					records: [ first, second ],
					total: 2,
					totalPages: 1,
				},
			},
		} );

		const { result, rerender } = renderTree( { selectedId: 1 }, registry );

		await waitFor( () => expect( result.current.tree ).toHaveLength( 2 ) );

		// An edit with no save yet, like the debounced icon save that only
		// flushes once the picker unmounts.
		act( () => {
			registry
				.dispatch( coreStore )
				.editEntityRecord( 'postType', 'crtxt_document', 1, {
					title: 'New title',
					meta: { cortext_document_icon: 'new-icon' },
				} );
		} );
		await waitFor( () =>
			expect( result.current.tree[ 0 ].page.title.raw ).toBe(
				'New title'
			)
		);

		rerender( { selectedId: 2, selectedCollectionId: null } );

		await waitFor( () =>
			expect( result.current.tree[ 0 ].page ).toMatchObject( {
				title: { raw: 'New title', rendered: 'New title' },
				meta: { cortext_document_icon: 'new-icon' },
			} )
		);
		expect(
			result.current.pages.find( ( page ) => page.id === 1 ).title.raw
		).toBe( 'New title' );
		expect( result.current.tree[ 1 ].page ).toEqual( second );
	} );

	it( 'leaves an unedited record alone when its title is texturized', async () => {
		const serverRecord = makeRecord( 1, 0, 'Tom & Jerry' );
		serverRecord.title.rendered = 'Tom &#038; Jerry';
		const registry = createSidebarRegistry( [ serverRecord ] );
		mockTreeRequests( {
			records: { 1: serverRecord },
			branches: {
				'0:1': {
					records: [ serverRecord ],
					total: 1,
					totalPages: 1,
				},
			},
		} );

		const { result } = renderTree(
			{
				selectedId: 1,
			},
			registry
		);

		await waitFor( () => expect( result.current.tree ).toHaveLength( 1 ) );
		expect( result.current.tree[ 0 ].page ).toEqual( serverRecord );
	} );

	it( 'leaves snapshots untouched when the selected id is absent from core-data', async () => {
		const serverRecord = makeRecord( 1, 0, 'Server title' );
		const registry = createSidebarRegistry();
		mockTreeRequests( {
			branches: {
				'0:1': {
					records: [ serverRecord ],
					total: 1,
					totalPages: 1,
				},
			},
		} );

		const { result } = renderTree(
			{
				selectedId: 99,
			},
			registry
		);

		await waitFor( () => expect( result.current.tree ).toHaveLength( 1 ) );
		expect( result.current.tree[ 0 ].page ).toEqual( serverRecord );
		// The editor owns the full record fetch. The sidebar only reads what
		// is already loaded, so it never requests the record without
		// `_fields`.
		const fullRecordRequests = apiFetch.mock.calls.filter(
			( [ request ] ) => {
				const url = parsedPath( request.path );
				return (
					/^\/wp\/v2\/crtxt_documents\/99$/.test( url.pathname ) &&
					! url.searchParams.has( '_fields' )
				);
			}
		);
		expect( fullRecordRequests ).toEqual( [] );
	} );

	describe( 'with a branch still loading', () => {
		// Holds the root branch the next time it's asked for, and answers
		// with what the server had then.
		async function renderAndHoldBranch( registry, records, props ) {
			mockTreeRequests( {
				branches: {
					'0:1': { records, total: records.length, totalPages: 1 },
				},
			} );
			const { result } = renderTree( props, registry );
			await waitFor( () =>
				expect( result.current.tree ).toHaveLength( records.length )
			);
			const answerOthers = apiFetch.getMockImplementation();
			let answer;
			apiFetch.mockImplementation( ( request ) =>
				request.path.includes( 'cortext_tree_order' )
					? new Promise( ( resolve ) => {
							answer = () => resolve( responsePage( records ) );
					  } )
					: answerOthers( request )
			);
			let refreshed;
			act( () => {
				refreshed = result.current.refreshBranch( ROOT_PARENT_ID );
			} );
			return {
				result,
				answer: () =>
					act( async () => {
						answer();
						await refreshed;
					} ),
			};
		}
		const rowTitle = ( result ) => result.current.tree[ 0 ].page.title.raw;
		const save = ( registry, title ) =>
			act( () =>
				registry
					.dispatch( coreStore )
					.saveEntityRecord( 'postType', 'crtxt_document', {
						id: 1,
						title,
					} )
			);
		function mockSaves() {
			const held = apiFetch.getMockImplementation();
			apiFetch.mockImplementation( ( request ) =>
				request.method === 'PUT' &&
				request.path === '/wp/v2/crtxt_documents/1'
					? Promise.resolve( makeRecord( 1, 0, request.data.title ) )
					: held( request )
			);
		}

		it( 'saves without waiting for it, and keeps what was saved', async () => {
			const registry = createSidebarRegistry();
			const { result, answer } = await renderAndHoldBranch(
				registry,
				[ makeRecord( 1, 0, 'Old title' ) ],
				{}
			);
			mockSaves();

			await save( registry, 'First save' );
			expect( rowTitle( result ) ).toBe( 'First save' );
			await save( registry, 'Second save' );
			await answer();

			expect( rowTitle( result ) ).toBe( 'Second save' );
		} );

		it( 'keeps a save that is still on its way', async () => {
			const registry = createSidebarRegistry();
			const { result, answer } = await renderAndHoldBranch(
				registry,
				[ makeRecord( 1, 0, 'Old title' ) ],
				{}
			);
			const held = apiFetch.getMockImplementation();
			let finishSave;
			apiFetch.mockImplementation( ( request ) =>
				request.method === 'PUT'
					? new Promise( ( resolve ) => {
							finishSave = () =>
								resolve( makeRecord( 1, 0, 'New title' ) );
					  } )
					: held( request )
			);
			let saved;
			await act( async () => {
				saved = registry
					.dispatch( coreStore )
					.saveEntityRecord( 'postType', 'crtxt_document', {
						id: 1,
						title: 'New title',
					} );
			} );

			await answer();
			await act( async () => {
				finishSave();
				await saved;
			} );

			expect( rowTitle( result ) ).toBe( 'New title' );
		} );

		it( "leaves core-data alone when the answer doesn't change anything", async () => {
			const registry = createSidebarRegistry();
			const { answer } = await renderAndHoldBranch(
				registry,
				[ makeRecord( 1 ), makeRecord( 2 ) ],
				{}
			);
			const onChange = jest.fn();
			registry.subscribe( onChange, coreStore );

			await answer();

			expect( onChange ).not.toHaveBeenCalled();
		} );

		it( 'takes the answer when nothing changed here', async () => {
			const registry = createSidebarRegistry();
			const records = [ makeRecord( 1, 0, 'Old title' ) ];
			const { result, answer } = await renderAndHoldBranch(
				registry,
				records,
				{}
			);
			records[ 0 ] = makeRecord( 1, 0, 'Renamed elsewhere' );

			await answer();

			expect( rowTitle( result ) ).toBe( 'Renamed elsewhere' );
		} );
	} );

	it( 'shows the edit a failed save left, until it is undone', async () => {
		const registry = createSidebarRegistry( [
			makeRecord( 1, 0, 'Old title' ),
		] );
		mockTreeRequests( {
			branches: {
				'0:1': {
					records: [ makeRecord( 1, 0, 'Old title' ) ],
					total: 1,
					totalPages: 1,
				},
			},
		} );
		const { result } = renderTree( {}, registry );
		await waitFor( () => expect( result.current.tree ).toHaveLength( 1 ) );
		const answerOthers = apiFetch.getMockImplementation();
		apiFetch.mockImplementation( ( request ) =>
			request.path === '/wp/v2/crtxt_documents/1'
				? Promise.reject( new Error( 'offline' ) )
				: answerOthers( request )
		);
		const { editEntityRecord, saveEditedEntityRecord, undo } =
			registry.dispatch( coreStore );

		await act( async () => {
			await editEntityRecord( 'postType', 'crtxt_document', 1, {
				title: 'New title',
			} );
			await saveEditedEntityRecord( 'postType', 'crtxt_document', 1 );
			await result.current.refreshBranch( ROOT_PARENT_ID );
		} );
		expect( result.current.tree[ 0 ].page.title.raw ).toBe( 'New title' );

		await act( () => undo() );
		expect( result.current.tree[ 0 ].page.title.raw ).toBe( 'Old title' );
	} );

	it( 'takes a newer answer for a document opened before its branch loaded', async () => {
		const opened = makeRecord( 2, 1, 'Old title' );
		mockTreeRequests( {
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 1,
					totalPages: 1,
				},
				'1:1': {
					records: [
						{
							...makeRecord( 2, 1, 'Renamed elsewhere' ),
							modified_gmt: '2026-01-01T11:00:00',
						},
					],
					total: 1,
					totalPages: 1,
				},
			},
		} );
		const { result } = renderTree(
			{},
			createSidebarRegistry( [ opened ] )
		);
		await waitFor( () => expect( result.current.tree ).toHaveLength( 1 ) );

		await act( () => result.current.loadBranch( 1 ) );

		expect(
			result.current.pages.find( ( { id } ) => id === 2 ).title.raw
		).toBe( 'Renamed elsewhere' );
	} );

	it( 'takes a lock made elsewhere past the first page of a branch', async () => {
		const branches = {
			'0:1': { records: [ makeRecord( 1 ) ], total: 2, totalPages: 2 },
			'0:2': { records: [ makeRecord( 2 ) ], total: 2, totalPages: 2 },
		};
		mockTreeRequests( { branches } );
		const { result } = renderTree();
		await waitFor( () => expect( result.current.tree ).toHaveLength( 1 ) );
		await act( () => result.current.loadMore( ROOT_PARENT_ID ) );
		expect( result.current.tree ).toHaveLength( 2 );

		// A lock doesn't change when the document was modified.
		branches[ '0:2' ].records = [
			{ ...makeRecord( 2 ), cortext_frozen: true },
		];
		await act( () => result.current.refreshBranch( ROOT_PARENT_ID ) );

		expect( result.current.tree[ 1 ].page.cortext_frozen ).toBe( true );
	} );

	it( 'shows a rename when a branch starts loading right after it', async () => {
		mockTreeRequests( {
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ), makeRecord( 2 ) ],
					total: 2,
					totalPages: 1,
				},
				'1:1': { records: [], total: 0, totalPages: 0 },
			},
		} );
		const registry = createSidebarRegistry();
		const { result } = renderTree( {}, registry );
		await waitFor( () => expect( result.current.tree ).toHaveLength( 2 ) );

		act( () => {
			registry
				.dispatch( coreStore )
				.receiveEntityRecords(
					'postType',
					'crtxt_document',
					makeRecord( 2, 0, 'Renamed' )
				);
		} );
		await act( () => result.current.loadBranch( 1 ) );

		await waitFor( () =>
			expect( result.current.tree[ 1 ].page.title.raw ).toBe( 'Renamed' )
		);
	} );

	it( 'shows a rename while another document is being typed in', async () => {
		mockTreeRequests( {
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ), makeRecord( 2 ) ],
					total: 2,
					totalPages: 1,
				},
			},
		} );
		const registry = createSidebarRegistry();
		const { result } = renderTree( {}, registry );
		await waitFor( () => expect( result.current.tree ).toHaveLength( 2 ) );
		const { receiveEntityRecords, editEntityRecord } =
			registry.dispatch( coreStore );
		const entity = [ 'postType', 'crtxt_document' ];

		act( () => {
			receiveEntityRecords( ...entity, makeRecord( 2, 0, 'Renamed' ) );
		} );
		for ( let key = 0; key < 12; key++ ) {
			await act( async () => {
				editEntityRecord( ...entity, 1, {
					content: `Typing ${ key }`,
				} );
				await new Promise( ( resolve ) => setTimeout( resolve, 50 ) );
			} );
		}

		expect( result.current.tree[ 1 ].page.title.raw ).toBe( 'Renamed' );
	} );

	it( "never gives the editor the tree's partial record", async () => {
		const registry = createSidebarRegistry();
		mockTreeRequests( {
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 1,
					totalPages: 1,
				},
			},
		} );
		const { result } = renderTree( {}, registry );
		await waitFor( () => expect( result.current.tree ).toHaveLength( 1 ) );

		expect(
			registry
				.select( coreStore )
				.hasEntityRecord( 'postType', 'crtxt_document', 1 )
		).toBe( false );
	} );

	it( 'follows a record that something else loaded', async () => {
		apiFetch.mockImplementation( ( { path } ) =>
			Promise.resolve(
				path === SIDEBAR_TREE_PREFERENCES_PATH
					? { expanded: [] }
					: responsePage( [ makeRecord( 1 ) ] )
			)
		);
		const registry = createSidebarRegistry();
		const { result } = renderTree( {}, registry );
		await waitFor( () =>
			expect( result.current.pages[ 0 ]?.title.raw ).toBe( 'Page 1' )
		);

		act( () => {
			registry
				.dispatch( coreStore )
				.receiveEntityRecords(
					'postType',
					'crtxt_document',
					makeRecord( 1, 0, 'Changed elsewhere' )
				);
		} );

		await waitFor( () =>
			expect( result.current.pages[ 0 ].title.raw ).toBe(
				'Changed elsewhere'
			)
		);
	} );

	it( "doesn't render again for edits the tree doesn't show", async () => {
		const registry = createSidebarRegistry( [ makeRecord( 1 ) ] );
		mockTreeRequests( {
			branches: {
				'0:1': {
					records: [ makeRecord( 1 ) ],
					total: 1,
					totalPages: 1,
				},
			},
		} );
		const { result } = renderTree( {}, registry );
		await waitFor( () =>
			expect( result.current.isResolvingPages ).toBe( false )
		);
		const { tree } = result.current;

		await act( () =>
			registry
				.dispatch( coreStore )
				.editEntityRecord( 'postType', 'crtxt_document', 1, {
					content: 'Typing',
				} )
		);

		expect( result.current.tree ).toBe( tree );
	} );

	it( 'keeps a move in place while its save is on the way', async () => {
		const registry = createSidebarRegistry();
		const records = [ makeRecord( 1 ), makeRecord( 2 ) ];
		mockTreeRequests( {
			branches: { '0:1': { records, total: 2, totalPages: 1 } },
		} );
		const { result } = renderTree( {}, registry );
		await waitFor( () => expect( result.current.tree ).toHaveLength( 2 ) );
		const order = () => result.current.tree.map( ( { page } ) => page.id );

		act( () =>
			result.current.moveRecords( [
				{ id: 2, menu_order: 0 },
				{ id: 1, menu_order: 1 },
			] )
		);
		expect( order() ).toEqual( [ 2, 1 ] );

		// Another save answers with the order the server still has.
		act( () => {
			registry
				.dispatch( coreStore )
				.receiveEntityRecords( 'postType', 'crtxt_document', {
					...makeRecord( 2, 0, 'Renamed' ),
				} );
		} );
		await waitFor( () =>
			expect(
				result.current.pages.find( ( { id } ) => id === 2 ).title.raw
			).toBe( 'Renamed' )
		);
		expect( order() ).toEqual( [ 2, 1 ] );
		expect( result.current.tree[ 0 ].page.menu_order ).toBe( 0 );
	} );
} );
