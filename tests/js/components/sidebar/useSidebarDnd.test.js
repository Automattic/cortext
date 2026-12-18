/**
 * Tests for `src/components/sidebar/useSidebarDnd.js`: where a drop over a
 * row's zone lands, the places a keyboard drag steps through, and the move
 * that shows in the tree before it's saved.
 */
import { act, renderHook } from '@testing-library/react';

jest.mock( '../../../../src/documents', () => ( {
	__esModule: true,
	documentTitle: ( record ) => record?.title?.raw ?? '(untitled)',
} ) );

import useSidebarDnd, {
	dropDepth,
	keyboardPlaces,
	resolveDrop,
	treeCollisionDetection,
} from '../../../../src/components/sidebar/useSidebarDnd';

function makeRecord( id, parent = 0, menuOrder = 0 ) {
	return {
		id,
		type: 'crtxt_document',
		parent,
		menu_order: menuOrder,
		title: { raw: `Page ${ id }` },
	};
}

// 1
//   2
//   3
// 4
const records = [
	makeRecord( 1, 0, 0 ),
	makeRecord( 2, 1, 0 ),
	makeRecord( 3, 1, 1 ),
	makeRecord( 4, 0, 1 ),
];

describe( 'resolveDrop', () => {
	it( 'lands below an open row with children above its first child', () => {
		expect(
			resolveDrop(
				{ zone: 'after', targetId: 1 },
				4,
				records,
				new Set( [ 1 ] )
			)
		).toEqual( { zone: 'before', targetId: 2 } );
	} );

	it( 'skips the dragged document when it is the first child', () => {
		expect(
			resolveDrop(
				{ zone: 'after', targetId: 1 },
				2,
				records,
				new Set( [ 1 ] )
			)
		).toEqual( { zone: 'before', targetId: 3 } );
	} );

	it( 'keeps a drop below a closed row after it', () => {
		const drop = { zone: 'after', targetId: 1 };
		expect( resolveDrop( drop, 4, records, new Set() ) ).toBe( drop );
	} );
} );

describe( 'dropDepth', () => {
	it( 'gives the depth the document lands at', () => {
		expect( dropDepth( { zone: 'before', targetId: 4 }, records ) ).toBe(
			0
		);
		expect( dropDepth( { zone: 'after', targetId: 2 }, records ) ).toBe(
			1
		);
		expect( dropDepth( { zone: 'inside', targetId: 2 }, records ) ).toBe(
			2
		);
		expect( dropDepth( { zone: 'inside', targetId: 0 }, records ) ).toBe(
			0
		);
	} );
} );

describe( 'keyboardPlaces', () => {
	// Rows 32px tall, in order 1, 2, 3, 4, each with before/inside/after
	// zones over its top quarter, middle half and bottom quarter.
	function zonesFor( order ) {
		const containers = [];
		const rects = new Map();
		order.forEach( ( id, index ) => {
			const top = index * 32;
			[
				[ 'before', top, 8 ],
				[ 'inside', top + 8, 16 ],
				[ 'after', top + 24, 8 ],
			].forEach( ( [ zone, zoneTop, height ] ) => {
				const zoneId = `${ zone }:${ id }`;
				containers.push( { id: zoneId } );
				rects.set( zoneId, { top: zoneTop, height } );
			} );
		} );
		return { containers, rects };
	}

	it( 'steps through each place once, leaving out the document and its children', () => {
		const { containers, rects } = zonesFor( [ 1, 2, 3, 4 ] );
		const places = keyboardPlaces( containers, rects, {
			draggedId: 1,
			records,
			expandedIds: new Set( [ 1 ] ),
		} );

		expect( places.map( ( place ) => place.id ) ).toEqual( [
			'before:4',
			'inside:4',
			'after:4',
		] );
	} );

	it( 'counts a place reached from two zones once', () => {
		const { containers, rects } = zonesFor( [ 1, 2, 3, 4 ] );
		const places = keyboardPlaces( containers, rects, {
			draggedId: 4,
			records,
			expandedIds: new Set( [ 1 ] ),
		} );

		// `after:1` and `before:2` both land above 2, and `after:2` and
		// `before:3` both land between 2 and 3.
		expect( places.map( ( place ) => place.id ) ).toEqual( [
			'before:1',
			'inside:1',
			'after:1',
			'inside:2',
			'after:2',
			'inside:3',
			'after:3',
		] );
	} );
} );

describe( 'treeCollisionDetection', () => {
	const droppableContainers = [ { id: 'before:1' }, { id: 'inside:1' } ];
	const droppableRects = new Map( [
		[
			'before:1',
			{ top: 0, left: 0, width: 100, height: 8, bottom: 8, right: 100 },
		],
		[
			'inside:1',
			{ top: 8, left: 0, width: 100, height: 16, bottom: 24, right: 100 },
		],
	] );

	it( 'takes the zone centered under a keyboard drag', () => {
		const collisions = treeCollisionDetection( {
			droppableContainers,
			droppableRects,
			collisionRect: { top: 0, left: 0, width: 100, height: 32 },
			pointerCoordinates: null,
		} );

		expect( collisions[ 0 ].id ).toBe( 'inside:1' );
	} );

	it( 'takes the zone under the pointer', () => {
		const collisions = treeCollisionDetection( {
			droppableContainers,
			droppableRects,
			collisionRect: { top: 0, left: 0, width: 100, height: 32 },
			pointerCoordinates: { x: 10, y: 4 },
		} );

		expect( collisions.map( ( collision ) => collision.id ) ).toEqual( [
			'before:1',
		] );
	} );
} );

describe( 'useSidebarDnd moveDocument', () => {
	function renderDnd( overrides = {} ) {
		const props = {
			pages: records,
			expandedIds: new Set( [ 1 ] ),
			expand: jest.fn(),
			loadBranch: jest.fn(),
			loadWholeBranch: jest.fn(),
			moveRecords: jest.fn(),
			refreshBranch: jest.fn(),
			getBranch: () => ( { hasResolved: true, page: 1, totalPages: 1 } ),
			saveEntityRecord: jest.fn().mockResolvedValue( {} ),
			createErrorNotice: jest.fn(),
			...overrides,
		};
		const { result } = renderHook( () => useSidebarDnd( props ) );
		return { props, result };
	}

	it( 'shows the move in the tree before saving it', async () => {
		let resolveSave;
		const saveEntityRecord = jest.fn(
			() => new Promise( ( resolve ) => ( resolveSave = resolve ) )
		);
		const { props, result } = renderDnd( { saveEntityRecord } );

		let move;
		act( () => {
			move = result.current.moveDocument( 4, {
				zone: 'inside',
				targetId: 1,
			} );
		} );

		expect( move.shown ).toBe( true );
		expect( props.moveRecords ).toHaveBeenCalledWith(
			[ { id: 4, parent: 1, menu_order: 2 } ],
			undefined
		);
		expect( props.expand ).toHaveBeenCalledWith( 1 );
		expect( saveEntityRecord ).toHaveBeenCalledWith(
			'postType',
			'crtxt_document',
			{ id: 4, parent: 1, menu_order: 2 },
			{ throwOnError: true }
		);

		await act( async () => {
			resolveSave( {} );
			await move.saved;
		} );
		expect( props.createErrorNotice ).not.toHaveBeenCalled();
		expect( props.refreshBranch ).toHaveBeenCalledWith( 0 );
		expect( props.refreshBranch ).toHaveBeenCalledWith( 1 );
	} );

	it( 'puts the document back and says so when the move fails to save', async () => {
		const { props, result } = renderDnd( {
			saveEntityRecord: jest.fn().mockRejectedValue( new Error( 'no' ) ),
		} );

		let saved;
		await act( async () => {
			saved = await result.current.moveDocument( 4, {
				zone: 'before',
				targetId: 1,
			} ).saved;
		} );

		expect( saved ).toBe( false );
		expect( props.moveRecords ).toHaveBeenLastCalledWith( [
			{ id: 4, parent: 0, menu_order: 1 },
			{ id: 1, parent: 0, menu_order: 0 },
		] );
		expect( props.createErrorNotice ).toHaveBeenCalledWith(
			expect.any( String ),
			expect.objectContaining( { type: 'snackbar' } )
		);
	} );

	it( 'refuses a place inside its own branch', () => {
		const { props, result } = renderDnd();

		expect(
			result.current.moveDocument( 1, { zone: 'inside', targetId: 2 } )
		).toBeNull();
		expect( props.moveRecords ).not.toHaveBeenCalled();
	} );

	it( 'keeps the document in place until an unloaded branch loads, then moves it', async () => {
		const loaded = {
			hasResolved: true,
			page: 1,
			totalPages: 1,
			records: [ makeRecord( 5, 4, 0 ) ],
		};
		const { props, result } = renderDnd( {
			pages: [
				...records.slice( 0, 3 ),
				{ ...records[ 3 ], cortext_has_tree_children: true },
			],
			getBranch: ( parent ) =>
				parent === 4
					? undefined
					: { hasResolved: true, page: 1, totalPages: 1 },
			loadWholeBranch: jest.fn().mockResolvedValue( loaded ),
		} );

		let move;
		act( () => {
			move = result.current.moveDocument( 2, {
				zone: 'inside',
				targetId: 4,
			} );
		} );
		expect( move.shown ).toBe( false );
		expect( props.moveRecords ).not.toHaveBeenCalled();

		await act( async () => {
			await move.saved;
		} );
		expect( props.moveRecords ).toHaveBeenCalledTimes( 1 );
		expect( props.moveRecords ).toHaveBeenCalledWith( [
			{ id: 2, parent: 4, menu_order: 1 },
		] );
	} );

	it( 'leaves the document in place and says so when the branch fails to load', async () => {
		const { props, result } = renderDnd( {
			pages: [
				...records.slice( 0, 3 ),
				{ ...records[ 3 ], cortext_has_tree_children: true },
			],
			getBranch: ( parent ) =>
				parent === 4
					? undefined
					: { hasResolved: true, page: 1, totalPages: 1 },
			loadWholeBranch: jest
				.fn()
				.mockResolvedValue( { hasResolved: true, error: true } ),
		} );

		let move;
		act( () => {
			move = result.current.moveDocument( 2, {
				zone: 'inside',
				targetId: 4,
			} );
		} );
		let saved;
		await act( async () => {
			saved = await move.saved;
		} );

		expect( saved ).toBe( false );
		expect( props.moveRecords ).not.toHaveBeenCalled();
		expect( props.createErrorNotice ).toHaveBeenCalledWith(
			"Couldn't move the document, so it's back where it was.",
			expect.anything()
		);
	} );
} );
