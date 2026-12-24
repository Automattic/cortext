/**
 * Tests for `src/components/subItemDrop.js`: where a row of a table with
 * sub-items can be dropped, with the pointer and with the keyboard, and what
 * each drop saves.
 */
import {
	dropTree,
	gapBeforeId,
	moveBack,
	moveForDrop,
	nextKeyboardPlace,
	ownPlace,
	placeAtPointer,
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
// The drop of a drag that goes through `path`, pointer positions as `[ x, y ]`
// from where it starts: 120px across, in the middle of the row.
const dragOf = ( tree, path, { sized = shown, isRtl = false } = {} ) => {
	let place = ownPlace( tree, 120 );
	for ( const [ x, y ] of path ) {
		place = placeAtPointer( { x: 120 + x, y, isRtl }, sized, tree, place );
	}
	return place.drop;
};
// How far down a row is, `at` a fraction of its height.
const over = ( id, at ) =>
	( rows.findIndex( ( row ) => row.id === id ) + at ) * 40;
const inside = ( targetId ) => ( { zone: 'inside', targetId } );
const after = ( targetId ) => ( { zone: 'after', targetId } );
const before = ( targetId ) => ( { zone: 'before', targetId } );

describe( 'placeAtPointer', () => {
	it( 'only goes between rows when moving up and down, past the middle of each', () => {
		const drops = ( id, target ) => {
			const found = Array.from( { length: 40 }, ( _, y ) =>
				dragOf( treeFor( id ), [ [ 0, over( target, 0 ) + y + 0.5 ] ] )
			);
			expect( found.some( ( { zone } ) => zone === 'inside' ) ).toBe(
				false
			);
			return found.map( ( { targetId } ) => targetId );
		};
		// Hiring, dragged down over Budget and up over Landing.
		expect( drops( 5, 6 ) ).toEqual( [
			...Array( 20 ).fill( 1 ),
			...Array( 20 ).fill( 6 ),
		] );
		expect( drops( 5, 4 ) ).toEqual( [
			...Array( 20 ).fill( 2 ),
			...Array( 20 ).fill( 1 ),
		] );
	} );

	it( 'goes inside the row above when moving to the deeper side', () => {
		const y = over( 5, 0.4 );
		expect( dragOf( treeFor( 6 ), [ [ 0, y ] ] ) ).toEqual( after( 1 ) );
		// One level at a time where a branch ends.
		const levels = [ 39, 40, 80, 400 ].map( ( x ) =>
			dragOf( treeFor( 6 ), [
				[ 0, y ],
				[ x, y ],
			] )
		);
		expect( levels ).toEqual( [
			after( 1 ),
			after( 4 ),
			inside( 4 ),
			inside( 4 ),
		] );
		expect(
			dragOf(
				treeFor( 6 ),
				[
					[ 0, y ],
					[ -80, y ],
				],
				{ isRtl: true }
			)
		).toEqual( inside( 4 ) );
		// In its own place too.
		expect( dragOf( treeFor( 6 ), [ [ 45, over( 6, 0.5 ) ] ] ) ).toEqual(
			inside( 5 )
		);
	} );

	it( 'counts the sideways distance again in each gap', () => {
		// 35px further to the right on each row it goes by, and 30px more.
		const down = [
			[ 0, over( 1, 0.5 ) ],
			[ 35, over( 5, 0.9 ) ],
			[ 70, over( 6, 0.9 ) ],
			[ 100, over( 6, 0.9 ) ],
		];
		expect( dragOf( treeFor( 5 ), down ) ).toEqual( after( 6 ) );
		expect(
			dragOf( treeFor( 5 ), [ ...down, [ 112, over( 6, 0.9 ) ] ] )
		).toEqual( inside( 6 ) );
		// A level picked in one gap doesn't carry over to the next.
		expect(
			dragOf( treeFor( 6 ), [
				[ 45, over( 6, 0.5 ) ],
				[ 45, over( 5, 0.4 ) ],
			] )
		).toEqual( after( 1 ) );
	} );

	it( 'keeps the level it can where a branch ends', () => {
		// Between Landing, the last under Launch, and Hiring.
		expect( dragOf( treeFor( 6 ), [ [ 0, over( 4, 0.9 ) ] ] ) ).toEqual(
			after( 1 )
		);
		expect( dragOf( treeFor( 3 ), [ [ 0, over( 4, 0.9 ) ] ] ) ).toEqual(
			after( 4 )
		);
		// And between top-level rows there is only one.
		expect( dragOf( treeFor( 2 ), [ [ 0, over( 4, 0.9 ) ] ] ) ).toEqual(
			after( 5 )
		);
	} );

	it( 'takes a row out of its parent when moving to the other side', () => {
		const out = ( id, x, y ) => dragOf( treeFor( id ), [ [ x, y ] ] );
		expect( out( 4, -45, over( 4, 0.5 ) ) ).toEqual( after( 1 ) );
		expect( out( 3, -45, over( 3, 0.5 ) ) ).toEqual( after( 2 ) );
		expect( out( 3, -85, over( 3, 0.5 ) ) ).toEqual( after( 1 ) );
		// From the middle of its siblings it goes under all of them, and
		// comes back when the pointer does.
		expect( out( 2, -45, over( 2, 0.5 ) ) ).toEqual( after( 1 ) );
		const tree = treeFor( 2 );
		expect(
			subItemDestination(
				dragOf( tree, [
					[ -45, over( 2, 0.5 ) ],
					[ -10, over( 2, 0.5 ) ],
				] ),
				tree
			)
		).toMatchObject( { isOrigin: true } );
	} );

	it( 'takes a row out with a finger that has little room to the side', () => {
		const tree = treeFor( 3 );
		const out = ( from, to, isRtl = false ) =>
			placeAtPointer(
				{ x: to, y: over( 3, 0.5 ), isRtl, screenWidth: 700 },
				shown,
				tree,
				ownPlace( tree, from )
			).drop;
		expect( out( 57, 35 ) ).toEqual( inside( 2 ) );
		expect( out( 57, 30 ) ).toEqual( after( 2 ) );
		expect( out( 57, 8 ) ).toEqual( after( 1 ) );
		expect( out( 643, 692, true ) ).toEqual( after( 1 ) );
		// With room, it's the same as with the mouse.
		expect( out( 300, 262 ) ).toEqual( inside( 2 ) );
		expect( out( 300, 260 ) ).toEqual( after( 2 ) );
	} );

	it( 'keeps its place over it, with a slight drift to the side', () => {
		for ( const { id } of rows ) {
			for ( const x of [ -39, 0, 39 ] ) {
				const tree = treeFor( id );
				expect(
					subItemDestination(
						dragOf( tree, [ [ x, over( id, 0.5 ) ] ] ),
						tree
					)
				).toMatchObject( { isOrigin: true } );
			}
		}
	} );

	it( 'has nowhere to go away from the rows', () => {
		expect( dragOf( treeFor( 1 ), [ [ 0, 400 ] ] ) ).toBeNull();
		expect( dragOf( treeFor( 1 ), [ [ 1100, 100 ] ] ) ).toBeNull();
	} );

	it( 'goes after the last row from anywhere below it, when nothing else is there', () => {
		const tree = treeFor( 1 );
		const drop = ( endReach ) =>
			placeAtPointer(
				{ x: 120, y: 900, endReach },
				shown,
				tree,
				ownPlace( tree, 120 )
			).drop;
		expect( drop() ).toBeNull();
		expect( drop( Infinity ) ).toEqual( after( 6 ) );
	} );

	it( 'opens no gap at what is among the rows without being one', () => {
		const withMore = [
			...shown,
			{
				rowId: 'more:0',
				rect: { top: 240, left: 100, width: 600, height: 40 },
			},
		];
		expect(
			dragOf( treeFor( 5 ), [ [ 0, 265 ] ], { sized: withMore } )
		).toEqual( after( 6 ) );
	} );

	it( 'goes around a row that can not receive it, and stays where it was among its sub-items', () => {
		const y = over( 5, 0.9 );
		expect(
			dragOf( treeFor( 6, { 5: { cortext_can_edit: false } } ), [
				[ 0, y ],
				[ 60, y ],
			] )
		).toEqual( after( 5 ) );
		expect(
			dragOf( treeFor( 6, { 1: { cortext_can_edit: false } } ), [
				[ 0, over( 2, 0.1 ) ],
			] )
		).toBeNull();
	} );

	it( 'stays among the sub-items of a row that opened during the drag', () => {
		// Budget held inside Press, which then shows Photos.
		const tree = treeFor( 6 );
		const place = {
			drop: inside( 2 ),
			beforeId: 4,
			fromX: 80,
			openedId: 2,
		};
		const at = ( y, x = 120 ) =>
			placeAtPointer( { x, y, isRtl: false }, shown, tree, place );
		expect( at( over( 3, 0.2 ) ).drop ).toEqual( before( 3 ) );
		expect( at( over( 3, 0.8 ), 80 ).drop ).toEqual( after( 3 ) );
		expect( at( over( 1, 0.8 ) ) ).toMatchObject( {
			drop: before( 2 ),
			openedId: null,
		} );
	} );

	it( 'does not change its mind while the pointer stays still, and never goes under itself', () => {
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
				for ( const drift of [ -3, -1, 0, 1, 3 ] ) {
					let place = ownPlace( tree, 120 );
					const go = ( x, y ) => {
						place = placeAtPointer(
							{ x, y, isRtl: false },
							sized,
							tree,
							place
						);
						return JSON.stringify( place );
					};
					const down = Array.from(
						{ length: top + 60 },
						( _, y ) => y - 30
					);
					[ ...down, ...down.reverse() ].forEach( ( y, index ) => {
						const x = 120 + ( ( index * drift ) % 200 );
						const first = go( x, y );
						expect( go( x, y ) ).toBe( first );
						const to =
							place.drop &&
							subItemDestination( place.drop, tree );
						expect( Boolean( to ) ).toBe( Boolean( place.drop ) );
						expect( tree.movingIds.has( to?.parent ) ).toBe(
							false
						);
					} );
				}
			}
		}
	} );
} );

describe( 'subItemDestination', () => {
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

	it( 'goes where its tree says it can', () => {
		const canGo = ( canChangeParent ) =>
			subItemDestination(
				inside( 5 ),
				dropTree( rows, depths, 6, canChangeParent )
			);
		expect( canGo( () => true ) ).not.toBeNull();
		expect( canGo( () => false ) ).toBeNull();
	} );

	it( 'keeps a locked row under its parent', () => {
		const tree = treeFor( 4, { 4: { cortext_frozen: { at: 1 } } } );
		expect( subItemDestination( inside( 5 ), tree ) ).toBeNull();
		expect(
			subItemDestination( { zone: 'before', targetId: 2 }, tree )
		).not.toBeNull();
	} );
} );

describe( 'nextKeyboardPlace', () => {
	const press = ( tree, ...directions ) =>
		directions.reduce(
			( place, direction ) =>
				place && nextKeyboardPlace( direction, place, tree ),
			ownPlace( tree )
		)?.drop;

	it( 'goes from gap to gap with up and down', () => {
		const tree = treeFor( 5 );
		const visited = [];
		let place = ownPlace( tree );
		while ( ( place = nextKeyboardPlace( 'up', place, tree ) ) ) {
			visited.push( place.drop );
		}
		expect( visited ).toEqual( [
			after( 2 ),
			before( 3 ),
			before( 2 ),
			before( 1 ),
		] );
		expect( press( tree, 'down' ) ).toEqual( after( 6 ) );
		expect( press( tree, 'down', 'down' ) ).toBeUndefined();
	} );

	it( 'changes level in a gap with in and out', () => {
		const tree = treeFor( 5 );
		expect( press( tree, 'in' ) ).toEqual( after( 4 ) );
		expect( press( tree, 'in', 'in' ) ).toEqual( inside( 4 ) );
		expect( press( tree, 'in', 'in', 'in' ) ).toBeUndefined();
		// Back where it was.
		expect( press( tree, 'in', 'out' ) ).toEqual( after( 1 ) );
		expect( press( tree, 'down', 'in' ) ).toEqual( inside( 6 ) );
		expect( press( treeFor( 2 ), 'out' ) ).toEqual( after( 1 ) );
		expect( press( tree, 'out' ) ).toBeUndefined();
		expect( press( treeFor( 1 ), 'in' ) ).toBeUndefined();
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

	it( 'opens the gap right under the row it goes inside of, once open', () => {
		expect( gapBeforeId( inside( 1 ), treeFor( 6 ) ) ).toBe( 2 );
		expect( gapBeforeId( inside( 5 ), treeFor( 6 ) ) ).toBeNull();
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
