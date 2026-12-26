import { act, renderHook, waitFor } from '@testing-library/react';

jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: jest.fn(),
} ) );

import apiFetch from '@wordpress/api-fetch';
import useSubItemRows from '../../../src/hooks/useSubItemRows';

const queryArgs = {
	trait: 7,
	context: 'edit',
	parent: 0,
	page: 1,
	per_page: 25,
};
const topLevel = [
	{ id: 1, child_count: 2 },
	{ id: 4, child_count: 0 },
];
// Sub-items by parent, as the rows endpoint would list them.
let subItemsByParent;

function parentsOf( path ) {
	return new URL( path, 'http://test' ).searchParams
		.get( 'parent' )
		.split( ',' )
		.map( Number );
}

// The parents each request asked for.
function readParents() {
	return apiFetch.mock.calls.map( ( [ { path } ] ) => parentsOf( path ) );
}

function subItemsOf( parentIds ) {
	return parentIds.flatMap( ( parent ) =>
		( subItemsByParent[ parent ] ?? [] ).map( ( row ) => ( {
			...row,
			parent,
		} ) )
	);
}

function renderSubItems( props = {} ) {
	return renderHook( ( current ) => useSubItemRows( current ), {
		initialProps: {
			collectionId: 7,
			isNested: true,
			rows: topLevel,
			loadSeq: 1,
			queryArgs,
			...props,
		},
	} );
}

beforeEach( () => {
	jest.clearAllMocks();
	window.sessionStorage.clear();
	subItemsByParent = {
		1: [
			{ id: 2, child_count: 1 },
			{ id: 3, child_count: 0 },
		],
		2: [ { id: 5, child_count: 0 } ],
	};
	apiFetch.mockImplementation( async ( { path } ) => ( {
		rows: subItemsOf( parentsOf( path ) ),
		totalPages: 1,
	} ) );
} );

describe( 'useSubItemRows', () => {
	it( 'shows the page as it is while the view lists one level', () => {
		const { result } = renderSubItems( { isNested: false } );

		expect( result.current.rows ).toBe( topLevel );
		expect( apiFetch ).not.toHaveBeenCalled();
	} );

	it( 'reads the sub-items of a row when it opens and shows them after it', async () => {
		const { result } = renderSubItems();
		expect( result.current.rows.map( ( row ) => row.id ) ).toEqual( [
			1, 4,
		] );

		act( () => result.current.toggleRow( 1 ) );

		await waitFor( () =>
			expect( result.current.rows.map( ( row ) => row.id ) ).toEqual( [
				1, 2, 3, 4,
			] )
		);
		expect( readParents() ).toEqual( [ [ 1 ] ] );
		expect( apiFetch.mock.calls[ 0 ][ 0 ].path ).toContain(
			'per_page=100'
		);
		expect( result.current.depths.get( 2 ) ).toBe( 1 );
		expect( result.current.expandedIds.has( 1 ) ).toBe( true );
	} );

	it( 'closes a row without forgetting its sub-items', async () => {
		const { result } = renderSubItems();
		act( () => result.current.toggleRow( 1 ) );
		await waitFor( () => expect( result.current.rows ).toHaveLength( 4 ) );

		act( () => result.current.toggleRow( 1 ) );

		expect( result.current.rows.map( ( row ) => row.id ) ).toEqual( [
			1, 4,
		] );

		// Opening it again shows them at once, and reads them again.
		act( () => result.current.toggleRow( 1 ) );
		expect( result.current.rows ).toHaveLength( 4 );
		await waitFor( () =>
			expect( readParents() ).toEqual( [ [ 1 ], [ 1 ] ] )
		);
	} );

	it( 'remembers the open rows for the session, and reads them with the page', async () => {
		window.sessionStorage.setItem(
			'cortext.expandedSubItems.7',
			JSON.stringify( [ 1, 2 ] )
		);

		const { result } = renderSubItems();

		// The open row's sub-items, then its open sub-item's own.
		await waitFor( () =>
			expect( result.current.rows.map( ( row ) => row.id ) ).toEqual( [
				1, 2, 5, 3, 4,
			] )
		);
		expect( readParents() ).toEqual( [ [ 1 ], [ 2 ] ] );
		expect( result.current.depths.get( 5 ) ).toBe( 2 );

		act( () => result.current.toggleRow( 2 ) );
		expect(
			JSON.parse(
				window.sessionStorage.getItem( 'cortext.expandedSubItems.7' )
			)
		).toEqual( [ 1 ] );
	} );

	it( 'reads the open rows of a level in one request, every page of it', async () => {
		window.sessionStorage.setItem(
			'cortext.expandedSubItems.7',
			JSON.stringify( [ 1, 4 ] )
		);
		subItemsByParent[ 4 ] = [ { id: 6, child_count: 0 } ];
		apiFetch.mockImplementation( async ( { path } ) => {
			const all = subItemsOf( parentsOf( path ) );
			const page = Number(
				new URL( path, 'http://test' ).searchParams.get( 'page' )
			);
			return { rows: [ all[ page - 1 ] ], totalPages: all.length };
		} );

		const { result } = renderSubItems( {
			rows: [
				{ id: 1, child_count: 2 },
				{ id: 4, child_count: 1 },
			],
		} );

		await waitFor( () =>
			expect( result.current.rows.map( ( row ) => row.id ) ).toEqual( [
				1, 2, 3, 4, 6,
			] )
		);
		expect( readParents() ).toEqual( [
			[ 1, 4 ],
			[ 1, 4 ],
			[ 1, 4 ],
		] );
	} );

	it( 'asks for 100 parents at a time, and keeps what it had when one request fails', async () => {
		const ids = Array.from( { length: 101 }, ( _, index ) => index + 1000 );
		window.sessionStorage.setItem(
			'cortext.expandedSubItems.7',
			JSON.stringify( ids )
		);
		subItemsByParent = Object.fromEntries(
			ids.map( ( id ) => [ id, [ { id: id + 5000, child_count: 0 } ] ] )
		);
		const rows = ids.map( ( id ) => ( { id, child_count: 1 } ) );
		const onError = jest.fn();
		const { result, rerender } = renderSubItems( { rows, onError } );
		await waitFor( () =>
			expect( result.current.rows ).toHaveLength( 202 )
		);
		expect( readParents().map( ( asked ) => asked.length ) ).toEqual( [
			100, 1,
		] );

		apiFetch.mockRejectedValueOnce( new Error( 'offline' ) );
		rerender( {
			collectionId: 7,
			isNested: true,
			rows,
			loadSeq: 2,
			queryArgs,
			onError,
		} );

		await waitFor( () => expect( onError ).toHaveBeenCalledTimes( 1 ) );
		expect( result.current.rows ).toHaveLength( 202 );
	} );

	it( 'reads the open sub-items again each time the page is read', async () => {
		const { result, rerender } = renderSubItems();
		act( () => result.current.toggleRow( 1 ) );
		await waitFor( () => expect( result.current.rows ).toHaveLength( 4 ) );

		subItemsByParent[ 1 ] = [ { id: 3, child_count: 0 } ];
		rerender( {
			collectionId: 7,
			isNested: true,
			rows: [
				{ id: 1, child_count: 1 },
				{ id: 4, child_count: 0 },
			],
			loadSeq: 2,
			queryArgs,
		} );

		await waitFor( () =>
			expect( result.current.rows.map( ( row ) => row.id ) ).toEqual( [
				1, 3, 4,
			] )
		);
	} );

	it( 'drops the last sub-item when the page says its row has none left', async () => {
		const { result, rerender } = renderSubItems();
		act( () => result.current.toggleRow( 1 ) );
		await waitFor( () => expect( result.current.rows ).toHaveLength( 4 ) );

		rerender( {
			collectionId: 7,
			isNested: true,
			rows: [
				{ id: 1, child_count: 0 },
				{ id: 4, child_count: 0 },
			],
			loadSeq: 2,
			queryArgs,
		} );

		await waitFor( () =>
			expect( result.current.rows.map( ( row ) => row.id ) ).toEqual( [
				1, 4,
			] )
		);
	} );

	it( 'keeps a saved value when a read that started before it lands later', async () => {
		const { result, rerender } = renderSubItems();
		act( () => result.current.toggleRow( 1 ) );
		await waitFor( () => expect( result.current.rows ).toHaveLength( 4 ) );

		let land;
		apiFetch.mockReturnValueOnce(
			new Promise( ( resolve ) => {
				land = resolve;
			} )
		);
		rerender( {
			collectionId: 7,
			isNested: true,
			rows: topLevel,
			loadSeq: 2,
			queryArgs,
		} );
		act( () =>
			result.current.patchRow( {
				id: 3,
				title: { raw: 'Renamed' },
				meta: {},
			} )
		);
		await act( async () =>
			land( {
				rows: [
					{
						id: 3,
						parent: 1,
						title: { raw: 'Old' },
						child_count: 0,
					},
					{
						id: 6,
						parent: 1,
						title: { raw: 'New' },
						child_count: 0,
					},
				],
				totalPages: 1,
			} )
		);

		expect( result.current.rows.map( ( row ) => row.id ) ).toEqual( [
			1, 3, 6, 4,
		] );
		expect( result.current.rows[ 1 ].title.raw ).toBe( 'Renamed' );
	} );

	it( 'keeps a sub-item added while the page was being read again', async () => {
		window.sessionStorage.setItem(
			'cortext.expandedSubItems.7',
			JSON.stringify( [ 1, 3 ] )
		);
		// The page's own read of row 1 is slow, and says row 3 has none.
		let land;
		apiFetch.mockReturnValueOnce(
			new Promise( ( resolve ) => {
				land = resolve;
			} )
		);
		const { result } = renderSubItems();

		subItemsByParent[ 3 ] = [ { id: 9, child_count: 0 } ];
		await act( async () => result.current.expandRow( 3 ) );
		await act( async () =>
			land( { rows: subItemsOf( [ 1 ] ), totalPages: 1 } )
		);

		await waitFor( () =>
			expect( result.current.rows.map( ( row ) => row.id ) ).toEqual( [
				1, 2, 3, 9, 4,
			] )
		);
	} );

	it( 'ignores a read that lands after a newer one of the same row', async () => {
		const { result } = renderSubItems();
		let land;
		apiFetch.mockReturnValueOnce(
			new Promise( ( resolve ) => {
				land = resolve;
			} )
		);
		act( () => result.current.expandRow( 1 ) );
		await act( async () => result.current.expandRow( 1 ) );
		await waitFor( () => expect( result.current.rows ).toHaveLength( 4 ) );

		await act( async () => land( { rows: [], totalPages: 1 } ) );

		expect( result.current.rows ).toHaveLength( 4 );
	} );

	it( 'shows the saved record of a sub-item right away', async () => {
		const { result } = renderSubItems();
		act( () => result.current.toggleRow( 1 ) );
		await waitFor( () => expect( result.current.rows ).toHaveLength( 4 ) );

		act( () =>
			result.current.patchRow( {
				id: 3,
				title: { raw: 'Renamed' },
				meta: {},
			} )
		);

		const saved = result.current.rows.find( ( row ) => row.id === 3 );
		expect( saved.title.raw ).toBe( 'Renamed' );
		// What the record doesn't carry stays as the rows endpoint gave it.
		expect( saved.child_count ).toBe( 0 );
	} );

	it( "says so when a row's sub-items can't be read", async () => {
		const onError = jest.fn();
		apiFetch.mockRejectedValue( new Error( 'offline' ) );
		const { result } = renderSubItems( { onError } );

		act( () => result.current.toggleRow( 1 ) );

		await waitFor( () => expect( onError ).toHaveBeenCalledTimes( 1 ) );
		expect( result.current.rows.map( ( row ) => row.id ) ).toEqual( [
			1, 4,
		] );
	} );

	it( "starts another collection from its own open rows, without the first one's sub-items", async () => {
		const { result, rerender } = renderSubItems();
		act( () => result.current.toggleRow( 1 ) );
		await waitFor( () => expect( result.current.rows ).toHaveLength( 4 ) );

		rerender( {
			collectionId: 8,
			isNested: true,
			rows: topLevel,
			loadSeq: 2,
			queryArgs: { ...queryArgs, trait: 8 },
		} );

		expect( result.current.expandedIds.size ).toBe( 0 );
		expect( result.current.rows.map( ( row ) => row.id ) ).toEqual( [
			1, 4,
		] );
	} );

	it( 'moves a row into a closed one and opens it, whatever an older read says', async () => {
		const { result, rerender } = renderSubItems();
		act( () => result.current.toggleRow( 1 ) );
		await waitFor( () => expect( result.current.rows ).toHaveLength( 4 ) );

		// A read of the old parent is on its way when the row moves.
		let finishRead;
		apiFetch.mockImplementationOnce(
			() =>
				new Promise( ( resolve ) => {
					finishRead = () =>
						resolve( { rows: subItemsOf( [ 1 ] ), totalPages: 1 } );
				} )
		);
		act( () => {
			result.current.loadSubItems( 1 );
		} );

		let nextTopLevel;
		act( () => {
			nextTopLevel = result.current.moveRow( topLevel, {
				rowId: 3,
				parentId: 4,
				beforeId: null,
				afterId: null,
			} );
		} );
		rerender( {
			collectionId: 7,
			isNested: true,
			rows: nextTopLevel,
			loadSeq: 1,
			queryArgs,
		} );
		const shown = () => result.current.rows.map( ( row ) => row.id );
		expect( shown() ).toEqual( [ 1, 2, 4, 3 ] );
		expect( result.current.expandedIds.has( 4 ) ).toBe( true );

		await act( async () => finishRead?.() );
		expect( shown() ).toEqual( [ 1, 2, 4, 3 ] );
	} );
} );
