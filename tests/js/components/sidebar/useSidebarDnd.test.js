/**
 * Tests for `src/components/sidebar/useSidebarDnd.js`: the move that shows in
 * the tree before it's saved.
 */
import { act, renderHook } from '@testing-library/react';

jest.mock( '../../../../src/documents', () => ( {
	__esModule: true,
	documentTitle: ( record ) => record?.title?.raw ?? '(untitled)',
} ) );

import useSidebarDnd from '../../../../src/components/sidebar/useSidebarDnd';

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

describe( 'useSidebarDnd moveDocument', () => {
	function renderDnd( overrides = {} ) {
		const props = {
			nodes: [],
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
