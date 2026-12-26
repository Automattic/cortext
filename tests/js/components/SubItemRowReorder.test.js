import { act, render, screen, waitFor } from '@testing-library/react';

const mockApiFetch = jest.fn();
jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: ( ...args ) => mockApiFetch( ...args ),
} ) );

jest.mock( '@wordpress/components', () => {
	const { createElement } = require( '@wordpress/element' );
	return {
		__esModule: true,
		__experimentalConfirmDialog: ( { onConfirm, onCancel } ) =>
			createElement( 'div', { role: 'dialog' }, [
				createElement(
					'button',
					{ key: 'confirm', type: 'button', onClick: onConfirm },
					'Confirm'
				),
				createElement(
					'button',
					{ key: 'cancel', type: 'button', onClick: onCancel },
					'Cancel'
				),
			] ),
	};
} );

const mockCreateErrorNotice = jest.fn();
const mockCreateSuccessNotice = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	...jest.requireActual( '@wordpress/data' ),
	useDispatch: () => ( {
		createErrorNotice: mockCreateErrorNotice,
		createSuccessNotice: mockCreateSuccessNotice,
	} ),
} ) );

let mockDndProps;
const mockHandles = jest.fn();
jest.mock( '@dnd-kit/core', () => ( {
	...jest.requireActual( '@dnd-kit/core' ),
	DndContext: ( props ) => {
		mockDndProps = props;
		return props.children;
	},
	DragOverlay: ( { children } ) => children,
	useDroppable: () => ( { setNodeRef: () => {} } ),
} ) );
jest.mock( '../../../src/components/RowDragHandle', () => ( props ) => {
	mockHandles( props );
	return null;
} );

import SubItemRowReorder from '../../../src/components/SubItemRowReorder';

const rows = [
	{ id: 1, title: { raw: 'Launch' }, child_count: 2 },
	{ id: 2, title: { raw: 'Press kit' }, child_count: 0, parent: 1 },
	{ id: 3, title: { raw: 'Landing page' }, child_count: 0, parent: 1 },
	{ id: 4, title: { raw: 'Hiring' }, child_count: 1 },
	{ id: 5, title: { raw: 'Budget' }, child_count: 0 },
];
const depths = new Map( [
	[ 1, 0 ],
	[ 2, 1 ],
	[ 3, 1 ],
	[ 4, 0 ],
	[ 5, 0 ],
] );
const sort = { field: 'title', direction: 'asc' };

function createWrapper() {
	const wrapper = document.createElement( 'div' );
	wrapper.innerHTML = `<table class="dataviews-view-table"><tbody>${ rows
		.map( ( { title } ) => `<tr><td>${ title.raw }</td></tr>` )
		.join( '' ) }</tbody></table>`;
	wrapper.querySelectorAll( 'tr' ).forEach( ( row, index ) => {
		row.getClientRects = () => [ {} ];
		row.getBoundingClientRect = () => ( {
			top: index * 40,
			left: 10,
			width: 320,
			height: 40,
			right: 330,
			bottom: index * 40 + 40,
		} );
	} );
	document.body.appendChild( wrapper );
	return wrapper;
}

async function renderReorder( props = {} ) {
	const callbacks = {
		onChangeView: jest.fn(),
		onExpand: jest.fn(),
		onPreload: jest.fn(),
		onMove: jest.fn(),
		onMoved: jest.fn(),
	};
	render(
		<SubItemRowReorder
			wrapperRef={ { current: createWrapper() } }
			view={ { type: 'table', sort: null } }
			collectionId={ 7 }
			rows={ rows }
			depths={ depths }
			expandedIds={ new Set( [ 1 ] ) }
			{ ...callbacks }
			{ ...props }
		/>
	);
	await waitFor( () => expect( mockHandles ).toHaveBeenCalled() );
	return callbacks;
}

function pickUp( rowId ) {
	const { row } = mockHandles.mock.calls
		.map( ( [ props ] ) => props )
		.findLast( ( props ) => props.row.rowId === rowId );
	const active = { id: `row:${ rowId }`, data: { current: row } };
	act( () => mockDndProps.onDragStart( { active } ) );
	return active;
}

async function drag( rowId, place ) {
	const active = pickUp( rowId );
	const over = place ? { id: place } : null;
	act( () => mockDndProps.onDragOver( { active, over } ) );
	await act( async () => mockDndProps.onDragEnd( { active, over } ) );
}

const sent = () => mockApiFetch.mock.calls.at( -1 )[ 0 ];
const undo = () =>
	act( async () =>
		mockCreateSuccessNotice.mock.calls.at( -1 )[ 1 ].actions[ 0 ].onClick()
	);

beforeEach( () => {
	jest.clearAllMocks();
	mockApiFetch.mockResolvedValue( {} );
	window.ResizeObserver = class {
		observe() {}
		disconnect() {}
	};
	window.requestAnimationFrame = ( callback ) => {
		callback();
		return 1;
	};
} );

afterEach( () => {
	document.body.innerHTML = '';
	document.body.className = '';
} );

describe( 'SubItemRowReorder', () => {
	it( 'saves the parent and the place in one request, and undoes both', async () => {
		const { onMove, onMoved } = await renderReorder();

		await drag( 5, 'before:3' );

		const move = { rowId: 5, parentId: 1, beforeId: 3, afterId: 2 };
		expect( onMove ).toHaveBeenLastCalledWith(
			expect.objectContaining( move )
		);
		expect( mockApiFetch ).toHaveBeenCalledTimes( 1 );
		expect( sent().data ).toMatchObject( {
			parent_id: 1,
			before_id: 3,
			after_id: 2,
		} );
		expect( onMoved ).toHaveBeenCalledTimes( 1 );

		await undo();
		expect( onMove ).toHaveBeenLastCalledWith(
			expect.objectContaining( { rowId: 5, parentId: 0, afterId: 4 } )
		);
		expect( sent().data ).toMatchObject( { parent_id: 0, after_id: 4 } );
	} );

	it( 'opens a gap at the level the row lands on, and tucks its sub-items in', async () => {
		await renderReorder();
		const outline = ( name = '' ) => {
			const { left, top, width, height } = document.querySelector(
				`.cortext-row-drop-placeholder${ name }`
			).style;
			return [ left, top, width, height ].map( parseFloat );
		};
		const moves = () =>
			[ ...document.querySelectorAll( 'tr' ) ].map(
				( { style } ) =>
					Number( style.transform.match( /, (-?\d+)px/ )?.[ 1 ] ) || 0
			);

		const budget = pickUp( 5 );
		const goOver = ( active, id ) =>
			act( () => mockDndProps.onDragOver( { active, over: { id } } ) );
		expect( outline() ).toEqual( [ 10, 160, 320, 40 ] );
		goOver( budget, 'before:3' );
		expect( outline() ).toEqual( [ 34, 80, 296, 40 ] );
		expect( moves() ).toEqual( [ 0, 0, 40, 40, 0 ] );
		// Inside a row: the gap opens under it, and it gets an outline too.
		goOver( budget, 'inside:2' );
		expect( outline() ).toEqual( [ 58, 80, 272, 40 ] );
		expect( outline( '--parent' ) ).toEqual( [ 10, 40, 320, 40 ] );
		expect( moves() ).toEqual( [ 0, 0, 40, 40, 0 ] );
		await act( async () =>
			mockDndProps.onDragCancel( { active: budget } )
		);
		expect( moves() ).toEqual( [ 0, 0, 0, 0, 0 ] );

		const launch = pickUp( 1 );
		expect( moves() ).toEqual( [ 0, 0, 0, -80, -80 ] );
		goOver( launch, 'after:4' );
		expect( outline() ).toEqual( [ 10, 40, 320, 40 ] );
		expect( moves() ).toEqual( [ 0, 0, 0, -120, -80 ] );
	} );

	it( 'takes a sub-item out of its parent', async () => {
		await renderReorder();
		await drag( 3, 'after:1' );
		expect( sent().data ).toMatchObject( {
			parent_id: 0,
			before_id: 4,
			after_id: 1,
		} );
	} );

	it( 'puts the row back when saving fails', async () => {
		mockApiFetch.mockRejectedValue( { code: 'internal_server_error' } );
		const { onMove, onMoved } = await renderReorder();

		await drag( 5, 'inside:1' );

		expect( onMove ).toHaveBeenCalledTimes( 2 );
		expect( onMove ).toHaveBeenLastCalledWith(
			expect.objectContaining( { rowId: 5, parentId: 0, afterId: 4 } )
		);
		expect( onMoved ).not.toHaveBeenCalled();
		expect( mockCreateErrorNotice ).toHaveBeenCalledWith(
			"Couldn't move the document, so it's back where it was.",
			expect.anything()
		);
		expect( mockCreateSuccessNotice ).not.toHaveBeenCalled();
	} );

	it( 'does nothing under the row itself, one of its own, or one the user can’t edit', async () => {
		const { onMove } = await renderReorder( {
			rows: rows.map( ( row ) =>
				row.id === 4 ? { ...row, cortext_can_edit: false } : row
			),
		} );

		await drag( 1, 'inside:1' );
		await drag( 1, 'inside:2' );
		await drag( 5, 'inside:4' );
		await drag( 5, null );

		expect( onMove ).not.toHaveBeenCalled();
		expect( mockApiFetch ).not.toHaveBeenCalled();
		expect(
			mockHandles.mock.calls.findLast(
				( [ { row } ] ) => row.rowId === 4
			)[ 0 ].disabled
		).toBe( true );
	} );

	it( 'asks before a drop between rows clears the sort, and undo brings it back', async () => {
		const { onChangeView, onMove } = await renderReorder( {
			view: { type: 'table', sort },
		} );

		await drag( 5, 'before:4' );
		expect( onMove ).not.toHaveBeenCalled();
		act( () => screen.getByText( 'Cancel' ).click() );
		expect( mockApiFetch ).not.toHaveBeenCalled();

		await drag( 5, 'before:4' );
		await act( async () => screen.getByText( 'Confirm' ).click() );
		expect( onChangeView.mock.calls.at( -1 )[ 0 ].sort ).toBeNull();
		expect( sent().data.before_id ).toBe( 4 );

		await undo();
		expect( onChangeView.mock.calls.at( -1 )[ 0 ].sort ).toEqual( sort );
	} );

	it( 'brings the sort back when saving fails', async () => {
		mockApiFetch.mockRejectedValue( {} );
		const { onChangeView } = await renderReorder( {
			view: { type: 'table', sort },
		} );
		await drag( 5, 'before:4' );
		await act( async () => screen.getByText( 'Confirm' ).click() );
		expect( onChangeView.mock.calls.at( -1 )[ 0 ].sort ).toEqual( sort );
	} );

	it( 'keeps the sort, and sends no place, for a drop inside a row', async () => {
		const { onChangeView } = await renderReorder( {
			view: { type: 'table', sort },
		} );

		await drag( 5, 'inside:1' );

		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		expect( onChangeView ).not.toHaveBeenCalled();
		expect( sent().data ).toMatchObject( {
			parent_id: 1,
			before_id: null,
			after_id: null,
		} );
	} );

	it( 'opens a closed row the drag rests on', async () => {
		const { onExpand, onPreload } = await renderReorder();
		jest.useFakeTimers();
		try {
			const active = pickUp( 5 );
			act( () =>
				mockDndProps.onDragOver( { active, over: { id: 'inside:4' } } )
			);
			expect( onPreload ).toHaveBeenCalledWith( 4 );
			expect( onExpand ).not.toHaveBeenCalled();
			act( () => jest.runOnlyPendingTimers() );
			expect( onExpand ).toHaveBeenCalledWith( 4 );
		} finally {
			jest.useRealTimers();
		}
	} );
} );
