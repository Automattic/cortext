/**
 * Tests for `src/components/subItemDrop.js`: where a row of a table with
 * sub-items can be dropped, with the pointer and with the keyboard, and what
 * each drop saves.
 */
import {
	dropAtPointer,
	dropTree,
	gapBeforeId,
	moveBack,
	moveForDrop,
	nextKeyboardDrop,
	subItemDestination,
	subItemDropDepth,
} from '../../../src/components/subItemDrop';

// Rows 40px tall:
// 1 Launch
//   2 Press
//     3 Photos
//   4 Landing
// 5 Hiring
// 6 Budget
const rows = [
	{ id: 1, parent: 0, child_count: 2 },
	{ id: 2, parent: 1, child_count: 1 },
	{ id: 3, parent: 2, child_count: 0 },
	{ id: 4, parent: 1, child_count: 0 },
	{ id: 5, parent: 0, child_count: 0 },
	{ id: 6, parent: 0, child_count: 0 },
];
const depths = new Map( [
	[ 1, 0 ],
	[ 2, 1 ],
	[ 3, 2 ],
	[ 4, 1 ],
	[ 5, 0 ],
	[ 6, 0 ],
] );
const shown = rows.map( ( { id }, index ) => ( {
	rowId: id,
	rect: { top: index * 40, left: 100, width: 600, height: 40 },
} ) );
const treeFor = ( id, changes = {} ) =>
	dropTree(
		rows.map( ( row ) => ( { ...row, ...changes[ row.id ] } ) ),
		depths,
		id
	);
// Where a drag that just started goes from there, with the pointer over a
// row's place, `at` a fraction of its height.
const own = ( tree ) => ( { drop: null, beforeId: gapBeforeId( null, tree ) } );
const over = ( tree, id, at, shift = 0 ) =>
	dropAtPointer(
		{
			x: 120,
			y: ( rows.findIndex( ( row ) => row.id === id ) + at ) * 40,
			shift,
		},
		shown,
		tree,
		own( tree )
	);

describe( 'dropAtPointer', () => {
	it( 'goes before, inside and after a row', () => {
		const tree = treeFor( 6 );
		expect( over( tree, 4, 0.1 ) ).toEqual( {
			zone: 'after',
			targetId: 2,
		} );
		expect( over( tree, 4, 0.7 ) ).toEqual( {
			zone: 'inside',
			targetId: 4,
		} );
		expect( over( tree, 2, 0.1 ) ).toEqual( {
			zone: 'before',
			targetId: 2,
		} );
	} );

	it( 'goes past a row from its middle on, in both directions', () => {
		// Hiring, 40px tall, dragged down over Budget and up over Landing.
		const zones = ( id, pixels ) =>
			pixels.map( ( y ) => {
				const drop = over( treeFor( 5 ), id, ( y + 0.5 ) / 40 );
				return drop.zone === 'inside' ? 'inside' : drop.targetId;
			} );
		const pixels = Array.from( { length: 40 }, ( _, y ) => y );
		expect( zones( 6, pixels ) ).toEqual( [
			...Array( 8 ).fill( 1 ),
			...Array( 12 ).fill( 'inside' ),
			...Array( 20 ).fill( 6 ),
		] );
		expect( zones( 4, pixels ) ).toEqual( [
			...Array( 20 ).fill( 2 ),
			...Array( 12 ).fill( 'inside' ),
			...Array( 8 ).fill( 1 ),
		] );
	} );

	it( 'keeps the level it can where a branch ends, and goes in with the pointer', () => {
		// Below Landing, the last under Launch.
		expect( over( treeFor( 6 ), 4, 0.9 ) ).toEqual( {
			zone: 'after',
			targetId: 1,
		} );
		expect( over( treeFor( 6 ), 4, 0.9, 40 ) ).toEqual( {
			zone: 'after',
			targetId: 4,
		} );
		expect( over( treeFor( 3 ), 4, 0.9 ) ).toEqual( {
			zone: 'after',
			targetId: 4,
		} );
	} );

	it( 'takes a row out of its parent when it is dragged to the left', () => {
		expect( over( treeFor( 4 ), 4, 0.5, -40 ) ).toEqual( {
			zone: 'after',
			targetId: 1,
		} );
		// From the middle of its siblings too, and past the table's edge.
		expect(
			dropAtPointer(
				{ x: 60, y: 60, shift: -40 },
				shown,
				treeFor( 2 ),
				own( treeFor( 2 ) )
			)
		).toEqual( { zone: 'after', targetId: 1 } );
	} );

	it( 'takes a row out of its parent between top-level rows', () => {
		// Its sub-item is tucked in, so what follows shows a row higher.
		expect( over( treeFor( 2 ), 4, 0.9 ) ).toEqual( {
			zone: 'after',
			targetId: 5,
		} );
	} );

	it( 'keeps its place over it, with a slight drift to the side', () => {
		for ( const shift of [ 0, -20 ] ) {
			const tree = treeFor( 4 );
			expect(
				subItemDestination( over( tree, 4, 0.5, shift ), tree )
			).toMatchObject( { isOrigin: true } );
		}
	} );

	it( 'has nowhere to go away from the rows', () => {
		const tree = treeFor( 1 );
		const at = ( x, y ) =>
			dropAtPointer( { x, y, shift: 0 }, shown, tree, own( tree ) );
		expect( at( 120, 400 ) ).toBeNull();
		expect( at( 1200, 100 ) ).toBeNull();
	} );

	it( 'goes around a row that can not receive it, and stays where it was among its sub-items', () => {
		const tree = treeFor( 6, { 5: { cortext_can_edit: false } } );
		expect( over( tree, 5, 0.3 ) ).toEqual( {
			zone: 'after',
			targetId: 1,
		} );
		expect(
			over( treeFor( 6, { 1: { cortext_can_edit: false } } ), 2, 0.1 )
		).toBeNull();
	} );

	it( 'does not change its mind while the pointer stays still', () => {
		// Rows of several heights, and every row dragged: the gap a place
		// opens moves the rows, which must not lead to another place.
		for ( const height of [ 30, 41, 90, 300 ] ) {
			let top = 0;
			const sized = rows.map( ( { id }, index ) => {
				const rect = {
					top,
					left: 100,
					width: 600,
					height: index % 2 ? height : 40,
				};
				top += rect.height;
				return { rowId: id, rect };
			} );
			for ( const { id } of rows ) {
				const tree = treeFor( id, { 5: { cortext_can_edit: false } } );
				for ( const shift of [ -60, 0, 60 ] ) {
					let place = own( tree );
					const settle = ( y ) => {
						const drop = dropAtPointer(
							{ x: 120, y, shift },
							sized,
							tree,
							place
						);
						place = {
							drop,
							beforeId:
								drop?.zone === 'inside'
									? place.beforeId
									: gapBeforeId( drop, tree ),
						};
						return JSON.stringify( place );
					};
					const down = Array.from(
						{ length: top + 60 },
						( _, y ) => y - 30
					);
					const moved = [ ...down, ...down.reverse() ].filter(
						( y ) => settle( y ) !== settle( y )
					);
					expect( moved ).toEqual( [] );
				}
			}
		}
	} );
} );

describe( 'subItemDestination', () => {
	const inside = ( targetId ) => ( { zone: 'inside', targetId } );

	it( 'refuses loops', () => {
		expect( subItemDestination( inside( 1 ), treeFor( 1 ) ) ).toBeNull();
		expect( subItemDestination( inside( 3 ), treeFor( 1 ) ) ).toBeNull();
	} );

	it( 'counts the sub-items a row takes along against the depth cap', () => {
		const chain = Array.from( { length: 11 }, ( _, index ) => ( {
			id: index + 1,
			parent: index,
		} ) );
		const chainDepths = new Map(
			chain.map( ( { id } ) => [ id, id - 1 ] )
		);
		const destination = ( targetId, dragged ) =>
			subItemDestination(
				inside( targetId ),
				dropTree(
					[ ...chain, { id: 20, parent: 0, ...dragged } ],
					chainDepths,
					20
				)
			);
		expect( destination( 10 ) ).not.toBeNull();
		expect( destination( 11 ) ).toBeNull();
		expect( destination( 10, { child_count: 1 } ) ).toBeNull();
		expect( destination( 9, { child_count: 1 } ) ).not.toBeNull();
	} );

	it( 'lets a row leave a parent the user can not edit, and change places in it', () => {
		const tree = treeFor( 4, { 1: { cortext_can_edit: false } } );
		expect(
			subItemDestination( { zone: 'before', targetId: 2 }, tree )
		).toMatchObject( { parent: 1, index: 0 } );
		expect(
			subItemDestination( { zone: 'after', targetId: 1 }, tree )
		).toMatchObject( { parent: 0, index: 1 } );
	} );

	it( 'keeps a locked row under its parent', () => {
		const tree = treeFor( 4, { 4: { cortext_frozen: { at: 1 } } } );
		expect( subItemDestination( inside( 5 ), tree ) ).toBeNull();
		expect(
			subItemDestination( { zone: 'before', targetId: 2 }, tree )
		).not.toBeNull();
	} );
} );

describe( 'nextKeyboardDrop', () => {
	it( 'goes through every place, once each', () => {
		const tree = treeFor( 5 );
		const visited = [];
		let drop = null;
		while ( ( drop = nextKeyboardDrop( 'up', drop, tree ) ) ) {
			visited.push( `${ drop.zone }:${ drop.targetId }` );
		}
		expect( visited ).toEqual( [
			'after:4',
			'inside:4',
			'after:2',
			'after:3',
			'inside:3',
			'before:3',
			'before:2',
			'before:1',
		] );
		expect( nextKeyboardDrop( 'down', null, tree ) ).toEqual( {
			zone: 'inside',
			targetId: 6,
		} );
	} );

	it( 'goes in under the row before it, and out after its parent', () => {
		const tree = treeFor( 5 );
		const under = nextKeyboardDrop( 'in', null, tree );
		expect( under ).toEqual( { zone: 'inside', targetId: 1 } );
		// Back where it was.
		expect( nextKeyboardDrop( 'out', under, tree ) ).toEqual( {
			zone: 'after',
			targetId: 1,
		} );
		expect( nextKeyboardDrop( 'out', null, treeFor( 2 ) ) ).toEqual( {
			zone: 'after',
			targetId: 1,
		} );
		expect( nextKeyboardDrop( 'out', null, tree ) ).toBeNull();
		expect( nextKeyboardDrop( 'in', null, treeFor( 1 ) ) ).toBeNull();
	} );
} );

describe( 'what a drop shows and saves', () => {
	it( 'opens the gap under the whole branch it goes after, at its level', () => {
		const tree = treeFor( 6 );
		const drop = { zone: 'after', targetId: 1 };
		expect( gapBeforeId( drop, tree ) ).toBe( 5 );
		expect( gapBeforeId( null, tree ) ).toBeNull();
		expect( subItemDropDepth( drop, tree ) ).toBe( 0 );
		expect(
			subItemDropDepth( { zone: 'inside', targetId: 2 }, tree )
		).toBe( 2 );
	} );

	it( 'names the siblings on each side, and none inside a row', () => {
		const tree = treeFor( 6 );
		const save = ( drop ) =>
			moveForDrop( 6, drop, subItemDestination( drop, tree ) );
		expect( save( { zone: 'after', targetId: 2 } ) ).toEqual( {
			rowId: 6,
			parentId: 1,
			beforeId: 4,
			afterId: 2,
		} );
		expect( save( { zone: 'inside', targetId: 1 } ) ).toEqual( {
			rowId: 6,
			parentId: 1,
			beforeId: null,
			afterId: null,
		} );
	} );

	it( 'knows the way back', () => {
		expect( moveBack( treeFor( 2 ) ) ).toEqual( {
			rowId: 2,
			parentId: 1,
			beforeId: 4,
			afterId: null,
		} );
		expect( moveBack( treeFor( 6 ) ) ).toEqual( {
			rowId: 6,
			parentId: 0,
			beforeId: null,
			afterId: 5,
		} );
	} );
} );
