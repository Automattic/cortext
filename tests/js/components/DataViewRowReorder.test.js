import {
	act,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from '@testing-library/react';

const mockApiFetch = jest.fn();
jest.mock( '@wordpress/api-fetch', () => ( {
	__esModule: true,
	default: ( ...args ) => mockApiFetch( ...args ),
} ) );

jest.mock( '@wordpress/components', () => {
	const { createElement } = require( '@wordpress/element' );

	const ConfirmDialog = ( {
		children,
		onConfirm,
		onCancel,
		confirmButtonText,
	} ) =>
		createElement( 'div', { role: 'dialog' }, [
			children,
			createElement(
				'button',
				{ key: 'confirm', type: 'button', onClick: onConfirm },
				confirmButtonText
			),
			createElement(
				'button',
				{ key: 'cancel', type: 'button', onClick: onCancel },
				'Cancel'
			),
		] );

	return {
		__esModule: true,
		__experimentalConfirmDialog: ConfirmDialog,
	};
} );

const mockCreateErrorNotice = jest.fn();
jest.mock( '@wordpress/data', () => ( {
	__esModule: true,
	useDispatch: () => ( { createErrorNotice: mockCreateErrorNotice } ),
} ) );

jest.mock( '@wordpress/notices', () => ( {
	__esModule: true,
	store: {},
} ) );

let mockDndProps;
let mockDragOverlayProps;
let mockDraggableListeners;
let mockDraggableAttributes;
let mockDraggableRefs;
let mockResizeObserverInstances;
jest.mock( '@dnd-kit/core', () => {
	const { createElement } = require( '@wordpress/element' );

	return {
		__esModule: true,
		DndContext: ( props ) => {
			mockDndProps = props;
			return createElement(
				'div',
				{ 'data-testid': 'dnd-context' },
				props.children
			);
		},
		DragOverlay: ( props ) => {
			mockDragOverlayProps = props;
			return createElement(
				'div',
				{
					'data-testid': 'drag-overlay',
					style: { zIndex: props.zIndex },
				},
				props.children
			);
		},
		KeyboardSensor: Object.assign( jest.fn(), {
			activators: [
				{ eventName: 'onKeyDown', handler: jest.fn( () => true ) },
			],
		} ),
		PointerSensor: Object.assign( jest.fn(), {
			activators: [
				{ eventName: 'onPointerDown', handler: jest.fn( () => true ) },
			],
		} ),
		closestCenter: jest.fn(),
		defaultKeyboardCoordinateGetter: jest.fn(),
		getScrollableAncestors: jest.fn( () => [] ),
		pointerWithin: jest.fn(),
		useSensor: jest.fn( () => ( {} ) ),
		useSensors: jest.fn( ( ...sensors ) => sensors ),
		useDraggable: jest.fn( ( options ) => {
			const refs = {
				setActivatorNodeRef: jest.fn(),
				setNodeRef: jest.fn(),
			};
			mockDraggableRefs[ options.id ] = refs;
			return {
				attributes: mockDraggableAttributes,
				listeners: mockDraggableListeners,
				setActivatorNodeRef: refs.setActivatorNodeRef,
				setNodeRef: refs.setNodeRef,
				isDragging: false,
			};
		} ),
		useDroppable: jest.fn( () => ( {
			setNodeRef: jest.fn(),
			isOver: false,
		} ) ),
	};
} );

import { KeyboardSensor, useDraggable, useSensor } from '@dnd-kit/core';

import DataViewRowReorder, {
	gridKeyboardCoordinates,
} from '../../../src/components/DataViewRowReorder';

const rows = [
	{ id: 1, title: { raw: 'One' } },
	{ id: 2, title: { raw: 'Two' } },
	{ id: 3, title: { raw: 'Three' } },
];

beforeEach( () => {
	mockApiFetch.mockReset();
	mockApiFetch.mockResolvedValue( { reseeded: false } );
	mockCreateErrorNotice.mockClear();
	useDraggable.mockClear();
	useSensor.mockClear();
	mockDndProps = null;
	mockDragOverlayProps = null;
	mockDraggableListeners = {};
	mockDraggableAttributes = {};
	mockDraggableRefs = {};
	mockResizeObserverInstances = [];
	window.ResizeObserver = class {
		constructor( callback ) {
			this.callback = callback;
			this.observe = jest.fn();
			this.disconnect = jest.fn();
			mockResizeObserverInstances.push( this );
		}
	};
	window.requestAnimationFrame = ( callback ) => {
		callback();
		return 1;
	};
	window.cancelAnimationFrame = jest.fn();
} );

afterEach( () => {
	document.body.innerHTML = '';
	document.body.classList.remove(
		'cortext-row-dragging',
		'cortext-row-reorder-suppress-hover',
		'cortext-row-reorder-no-transition'
	);
} );

function createWrapper( heights = [ 40, 40, 40 ], ownerDocument = document ) {
	const wrapper = ownerDocument.createElement( 'div' );
	wrapper.innerHTML = `
		<table class="dataviews-view-table">
			<tbody>
				<tr><td>One</td></tr>
				<tr><td>Two</td></tr>
				<tr><td>Three</td></tr>
			</tbody>
		</table>
	`;
	let top = 0;
	Array.from( wrapper.querySelectorAll( 'tr' ) ).forEach( ( row, index ) => {
		const height = heights[ index ] ?? 40;
		const rowTop = top;
		top += height;
		row.getClientRects = () => [ {} ];
		row.getBoundingClientRect = () => ( {
			top: rowTop,
			left: 10,
			width: 320,
			height,
			right: 330,
			bottom: rowTop + height,
		} );
	} );
	ownerDocument.body.appendChild( wrapper );
	return wrapper;
}

function createListWrapper( heights = [ 88, 88, 88 ], rowRole = 'row' ) {
	const wrapper = document.createElement( 'div' );
	wrapper.innerHTML = `
		<div class="dataviews-view-list">
			<div role="${ rowRole }">
				<div class="dataviews-view-list__item-wrapper">
					<div role="gridcell">
						<button class="dataviews-view-list__item" type="button"></button>
					</div>
					<div class="dataviews-view-list__field-wrapper">One</div>
				</div>
			</div>
			<div role="${ rowRole }">
				<div class="dataviews-view-list__item-wrapper">
					<div role="gridcell">
						<button class="dataviews-view-list__item" type="button"></button>
					</div>
					<div class="dataviews-view-list__field-wrapper">Two</div>
				</div>
			</div>
			<div role="${ rowRole }">
				<div class="dataviews-view-list__item-wrapper">
					<div role="gridcell">
						<button class="dataviews-view-list__item" type="button"></button>
					</div>
					<div class="dataviews-view-list__field-wrapper">Three</div>
				</div>
			</div>
		</div>
	`;
	let top = 0;
	Array.from( wrapper.querySelectorAll( `[role="${ rowRole }"]` ) ).forEach(
		( row, index ) => {
			const height = heights[ index ] ?? 88;
			const rowTop = top;
			top += height;
			row.getClientRects = () => [ {} ];
			row.getBoundingClientRect = () => ( {
				top: rowTop,
				left: 10,
				width: 520,
				height,
				right: 530,
				bottom: rowTop + height,
			} );
		}
	);
	document.body.appendChild( wrapper );
	return wrapper;
}

function createGridWrapper(
	rects = [
		{ top: 10, left: 10, width: 180, height: 220 },
		{ top: 10, left: 210, width: 180, height: 220 },
		{ top: 250, left: 10, width: 180, height: 220 },
	]
) {
	const wrapper = document.createElement( 'div' );
	wrapper.innerHTML = `
		<div class="dataviews-view-grid">
			<div class="dataviews-view-grid__row">
				<div class="dataviews-view-grid__row__gridcell dataviews-view-grid__card" role="gridcell" tabindex="0">
					<div class="dataviews-view-grid__title-field">One</div>
				</div>
				<div class="dataviews-view-grid__row__gridcell dataviews-view-grid__card" role="gridcell" tabindex="-1">
					<div class="dataviews-view-grid__title-field">Two</div>
				</div>
				<div class="dataviews-view-grid__row__gridcell dataviews-view-grid__card" role="gridcell" tabindex="-1">
					<div class="dataviews-view-grid__title-field">Three</div>
				</div>
			</div>
		</div>
	`;
	Array.from(
		wrapper.querySelectorAll( '.dataviews-view-grid__card' )
	).forEach( ( card, index ) => {
		const rect = rects[ index ];
		card.getClientRects = () => [ {} ];
		card.getBoundingClientRect = () => ( {
			...rect,
			right: rect.left + rect.width,
			bottom: rect.top + rect.height,
		} );
	} );
	document.body.appendChild( wrapper );
	return wrapper;
}

function draggableDataFor( rowId ) {
	return (
		[ ...useDraggable.mock.calls ]
			.reverse()
			.find( ( [ options ] ) => options?.id === `row:${ rowId }` )?.[ 0 ]
			?.data ?? { rowId, label: `Row ${ rowId }` }
	);
}

async function renderReorder( props = {}, options = {} ) {
	const wrapperRef = {
		current:
			options.wrapper ??
			createWrapper( options.rowHeights, options.ownerDocument ),
	};
	const onChangeView = jest.fn();
	const onReordered = jest.fn();
	const mutateRows = jest.fn();
	const componentProps = {
		wrapperRef,
		view: {
			type: 'table',
			sort: null,
		},
		onChangeView,
		collectionId: 7,
		rows,
		data: rows,
		mutateRows,
		onReordered,
		...props,
	};
	const renderResult = render( <DataViewRowReorder { ...componentProps } /> );
	await waitFor( () =>
		expect( screen.getByTestId( 'dnd-context' ) ).toBeInTheDocument()
	);
	return {
		onChangeView,
		onReordered,
		mutateRows,
		wrapperRef,
		rerender: ( nextProps = {} ) =>
			renderResult.rerender(
				<DataViewRowReorder { ...componentProps } { ...nextProps } />
			),
	};
}

async function renderReorderInParent( parentProps = {} ) {
	const wrapperRef = { current: createWrapper() };
	render(
		<div { ...parentProps }>
			<DataViewRowReorder
				wrapperRef={ wrapperRef }
				view={ {
					type: 'table',
					sort: null,
				} }
				onChangeView={ jest.fn() }
				collectionId={ 7 }
				rows={ rows }
				onReordered={ jest.fn() }
			/>
		</div>
	);
	await waitFor( () =>
		expect( screen.getByTestId( 'dnd-context' ) ).toBeInTheDocument()
	);
}

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise( ( promiseResolve, promiseReject ) => {
		resolve = promiseResolve;
		reject = promiseReject;
	} );
	return { promise, resolve, reject };
}

function gapDrop( insertionIndex, beforeId, afterId ) {
	return {
		type: 'gap',
		insertionIndex,
		beforeId,
		afterId,
	};
}

function itemDrop( rowId ) {
	return {
		type: 'item',
		rowId,
	};
}

function dragEnd( draggedId, drop ) {
	const draggableData = draggableDataFor( draggedId );
	act( () => {
		mockDndProps.onDragStart( {
			active: {
				data: { current: draggableData },
			},
		} );
	} );
	act( () => {
		mockDndProps.onDragEnd( {
			active: {
				data: { current: draggableData },
			},
			over: {
				data: {
					current: drop,
				},
			},
		} );
	} );
}

function dragStart( draggedId ) {
	act( () => {
		mockDndProps.onDragStart( {
			active: {
				data: {
					current: { rowId: draggedId, label: `Row ${ draggedId }` },
				},
			},
		} );
	} );
}

function dragOver( drop, draggedId = null ) {
	act( () => {
		mockDndProps.onDragOver( {
			active: draggedId
				? {
						data: {
							current: {
								rowId: draggedId,
								label: `Row ${ draggedId }`,
							},
						},
				  }
				: undefined,
			over: {
				data: {
					current: drop,
				},
			},
		} );
	} );
}

describe( 'DataViewRowReorder', () => {
	it( 'decorates outer list rows, not the internal DataViews buttons', async () => {
		const wrapper = createListWrapper();

		render(
			<DataViewRowReorder
				wrapperRef={ { current: wrapper } }
				view={ {
					type: 'list',
					sort: null,
				} }
				onChangeView={ jest.fn() }
				collectionId={ 7 }
				rows={ rows }
				onReordered={ jest.fn() }
			/>
		);

		await waitFor( () =>
			expect( screen.getByTestId( 'dnd-context' ) ).toBeInTheDocument()
		);
		await waitFor( () =>
			expect( useDraggable ).toHaveBeenCalledTimes( 3 )
		);

		const listRows = wrapper.querySelectorAll(
			'.dataviews-view-list > [role="row"]'
		);
		const itemButtons = wrapper.querySelectorAll(
			'.dataviews-view-list__item'
		);
		expect( listRows ).toHaveLength( 3 );
		expect( itemButtons ).toHaveLength( 3 );
		expect( listRows[ 0 ] ).toHaveClass( 'cortext-row-reorder-target' );
		expect( listRows[ 1 ] ).toHaveClass( 'cortext-row-reorder-target' );
		expect( listRows[ 2 ] ).toHaveClass( 'cortext-row-reorder-target' );
		expect( itemButtons[ 0 ] ).not.toHaveClass(
			'cortext-row-reorder-target'
		);
		expect( itemButtons[ 1 ] ).not.toHaveClass(
			'cortext-row-reorder-target'
		);
		expect( itemButtons[ 2 ] ).not.toHaveClass(
			'cortext-row-reorder-target'
		);
		const handles = screen.getAllByLabelText( /^Reorder:/ );
		expect( handles ).toHaveLength( 3 );
		expect( handles[ 0 ] ).toHaveAttribute( 'tabindex', '-1' );
	} );

	it( 'moves a grid keyboard drag to the card below', () => {
		const rect = ( top, left ) => ( {
			top,
			left,
			width: 130,
			height: 220,
			right: left + 130,
			bottom: top + 220,
		} );
		const right = rect( 0, 162 );
		const below = rect( 252, 0 );
		const containers = [
			{
				id: 'row-item:2',
				data: { current: { type: 'item', rowId: 2 } },
			},
			{
				id: 'row-item:3',
				data: { current: { type: 'item', rowId: 3 } },
			},
		];
		const coordinates = gridKeyboardCoordinates(
			{ code: 'ArrowDown' },
			{
				currentCoordinates: { x: 0, y: 0 },
				context: {
					collisionRect: rect( 0, 0 ),
					droppableContainers: {
						getEnabled: () => containers,
					},
					droppableRects: new Map( [
						[ 'row-item:2', right ],
						[ 'row-item:3', below ],
					] ),
				},
			}
		);

		expect( coordinates ).toEqual( { x: 0, y: 252 } );
	} );

	it( 'wires the directional grid getter into the keyboard sensor', async () => {
		await renderReorder(
			{ view: { type: 'grid', sort: null } },
			{ wrapper: createGridWrapper() }
		);

		const [ keyboardSensor ] = useSensor.mock.calls.find(
			( [ , options ] ) =>
				options.coordinateGetter === gridKeyboardCoordinates
		);
		expect( keyboardSensor.prototype ).toBeInstanceOf( KeyboardSensor );
	} );

	it( 'shows a row preview while dragging', async () => {
		await renderReorder();

		const titleSource = document.createElement( 'td' );
		titleSource.className = 'dataviews-view-table__cell';
		titleSource.textContent = 'Two';
		const statusSource = document.createElement( 'td' );
		statusSource.className = 'status-cell';
		statusSource.innerHTML =
			'<span class="cortext-test-status-chip">Published</span>';

		act( () => {
			mockDndProps.onDragStart( {
				active: {
					data: {
						current: {
							rowId: 2,
							label: 'Two',
							previewCells: [
								{ source: titleSource, text: 'Two' },
								{ source: statusSource, text: 'Published' },
							],
							previewDensity: 'comfortable',
							rect: { width: 480 },
						},
					},
				},
			} );
		} );

		const overlay = screen.getByTestId( 'drag-overlay' );
		expect( overlay ).toHaveStyle( {
			zIndex: '100002',
		} );
		expect( mockDragOverlayProps.dropAnimation ).toEqual(
			expect.any( Function )
		);
		expect(
			overlay.querySelector( '.cortext-row-drag-preview' )
		).toHaveClass( 'cortext-row-drag-preview--comfortable' );
		expect(
			overlay.querySelector( '.cortext-row-drag-preview__table' )
		).not.toBeInTheDocument();
		expect(
			within( overlay )
				.getByText( 'Two' )
				.closest( '.cortext-row-drag-preview__cell' )
		).toHaveClass( 'cortext-row-drag-preview__cell--primary' );
		expect( within( overlay ).getByText( 'Published' ) ).toHaveClass(
			'cortext-test-status-chip'
		);
		expect(
			within( overlay )
				.getByText( 'Published' )
				.closest( '.cortext-row-drag-preview__cell' )
		).toBeInTheDocument();
	} );

	it( 'builds the table preview from visible row cells and blank chrome', async () => {
		// Mirrors the real DataViews DOM: a checkbox column, visible fields,
		// off-screen cells that still exist in the table, and a sticky actions
		// cell at the right edge. The preview should clone checkbox + field
		// content, but keep sticky chrome as blank width so the row underneath
		// never shows through.
		const wrapper = document.createElement( 'div' );
		wrapper.innerHTML = `
			<div class="dataviews-wrapper">
				<table class="dataviews-view-table">
					<tbody>
						<tr>
							<td class="dataviews-view-table__checkbox-column"><input type="checkbox" /></td>
							<td><span>Title</span></td>
							<td><span>Status</span></td>
							<td><span>Owner</span></td>
							<td><span>Updated</span></td>
							<td><span>Notes</span></td>
							<td><span>Rock</span></td>
							<td>0</td>
							<td>Hidden description</td>
							<td class="dataviews-view-table__actions-column dataviews-view-table__actions-column--sticky"><button type="button">0</button></td>
						</tr>
					</tbody>
				</table>
			</div>
		`;
		const dataviewsWrapper = wrapper.querySelector( '.dataviews-wrapper' );
		// The dataviews-wrapper owns the scroll; cells past its right edge
		// are scrolled out of view and should not appear in the preview.
		dataviewsWrapper.getBoundingClientRect = () => ( {
			top: 0,
			left: 10,
			width: 712,
			height: 40,
			right: 722,
			bottom: 40,
		} );
		const rowElement = wrapper.querySelector( 'tr' );
		rowElement.getClientRects = () => [ {} ];
		rowElement.getBoundingClientRect = () => ( {
			top: 0,
			left: 10,
			width: 1200,
			height: 40,
			right: 1210,
			bottom: 40,
		} );
		const rects = [
			[ 10, 32 ],
			[ 42, 118 ],
			[ 160, 122 ],
			[ 282, 126 ],
			[ 408, 130 ],
			[ 538, 134 ],
			[ 672, 90 ],
			[ 760, 100 ],
			[ 860, 200 ],
			[ 682, 41 ],
		];
		rects.forEach( ( [ left, width ], index ) => {
			const cell = rowElement.children[ index ];
			cell.getBoundingClientRect = () => ( {
				top: 0,
				left,
				width,
				height: 40,
				right: left + width,
				bottom: 40,
			} );
		} );
		document.body.appendChild( wrapper );

		render(
			<DataViewRowReorder
				wrapperRef={ { current: wrapper } }
				view={ {
					type: 'table',
					sort: null,
					fields: [
						'title',
						'status',
						'owner',
						'updated',
						'notes',
						'genre',
						'length',
					],
				} }
				onChangeView={ jest.fn() }
				collectionId={ 7 }
				rows={ [ rows[ 0 ] ] }
				onReordered={ jest.fn() }
			/>
		);
		await waitFor( () =>
			expect( screen.getByTestId( 'dnd-context' ) ).toBeInTheDocument()
		);

		act( () => {
			mockDndProps.onDragStart( {
				active: {
					data: { current: draggableDataFor( 1 ) },
				},
			} );
		} );

		const preview = screen
			.getByTestId( 'drag-overlay' )
			.querySelector( '.cortext-row-drag-preview' );
		const previewCells = preview.querySelectorAll(
			'.cortext-row-drag-preview__cell'
		);

		expect( preview ).toHaveStyle( { width: '712px' } );
		expect( previewCells ).toHaveLength( 8 );
		expect( previewCells[ 0 ] ).toHaveClass(
			'cortext-row-drag-preview__cell--checkbox'
		);
		expect( previewCells[ 0 ] ).toHaveStyle( { flex: '0 0 32px' } );
		expect(
			previewCells[ 0 ].querySelector( 'input[type="checkbox"]' )
		).toBeInTheDocument();
		expect( previewCells[ 1 ] ).toHaveClass(
			'cortext-row-drag-preview__cell--primary'
		);
		expect( previewCells[ 1 ] ).toHaveStyle( { flex: '0 0 118px' } );
		expect( previewCells[ 1 ] ).toHaveTextContent( 'Title' );
		expect( previewCells[ 5 ] ).toHaveStyle( { flex: '0 0 134px' } );
		expect( previewCells[ 5 ] ).toHaveTextContent( 'Notes' );
		expect( previewCells[ 6 ] ).toHaveClass(
			'cortext-row-drag-preview__cell--spacer'
		);
		expect( previewCells[ 6 ] ).toHaveStyle( { flex: '0 0 10px' } );
		expect( previewCells[ 7 ] ).toHaveClass(
			'cortext-row-drag-preview__cell--actions'
		);
		expect( previewCells[ 7 ] ).toHaveStyle( { flex: '0 0 40px' } );
		expect( previewCells[ 7 ] ).toBeEmptyDOMElement();
		expect( preview.querySelector( 'button' ) ).not.toBeInTheDocument();
		expect( preview.textContent ).toContain( 'Notes' );
		expect( preview.textContent ).not.toContain( 'Hidden description' );
		expect( preview.textContent ).not.toContain( 'Rock' );
		expect( preview.textContent ).not.toMatch( /^0|0$/ );
	} );

	it( 'keeps the row\u2019s columns and padding in the table preview', async () => {
		// The checkbox draws a pixel after the row's edge, and the field cells
		// set their own padding. The preview has to keep both, or its content
		// sits to one side of the row's.
		const wrapper = document.createElement( 'div' );
		wrapper.innerHTML = `
			<div class="dataviews-wrapper">
				<table class="dataviews-view-table">
					<tbody>
						<tr>
							<td class="dataviews-view-table__checkbox-column"><input type="checkbox" /></td>
							<td style="padding-inline-start: 30px; padding-inline-end: 8px"><span>Title</span></td>
							<td style="padding-inline-start: 0px; padding-inline-end: 8px"><span>Status</span></td>
						</tr>
					</tbody>
				</table>
			</div>
		`;
		wrapper.querySelector( '.dataviews-wrapper' ).getBoundingClientRect =
			() => ( {
				top: 0,
				left: 10,
				width: 600,
				height: 40,
				right: 610,
				bottom: 40,
			} );
		const rowElement = wrapper.querySelector( 'tr' );
		rowElement.getClientRects = () => [ {} ];
		rowElement.getBoundingClientRect = () => ( {
			top: 0,
			left: 10,
			width: 600,
			height: 40,
			right: 610,
			bottom: 40,
		} );
		[
			[ 11, 32 ],
			[ 43, 300 ],
			[ 343, 200 ],
		].forEach( ( [ left, width ], index ) => {
			rowElement.children[ index ].getBoundingClientRect = () => ( {
				top: 0,
				left,
				width,
				height: 40,
				right: left + width,
				bottom: 40,
			} );
		} );
		document.body.appendChild( wrapper );

		const { unmount } = render(
			<DataViewRowReorder
				wrapperRef={ { current: wrapper } }
				view={ {
					type: 'table',
					sort: null,
					fields: [ 'title', 'status' ],
				} }
				onChangeView={ jest.fn() }
				collectionId={ 7 }
				rows={ [ rows[ 0 ] ] }
				onReordered={ jest.fn() }
			/>
		);
		try {
			await waitFor( () =>
				expect(
					screen.getByTestId( 'dnd-context' )
				).toBeInTheDocument()
			);
			act( () => {
				mockDndProps.onDragStart( {
					active: { data: { current: draggableDataFor( 1 ) } },
				} );
			} );

			const previewCells = screen
				.getByTestId( 'drag-overlay' )
				.querySelectorAll( '.cortext-row-drag-preview__cell' );
			expect( previewCells[ 0 ] ).toHaveClass(
				'cortext-row-drag-preview__cell--spacer'
			);
			expect( previewCells[ 0 ] ).not.toHaveClass(
				'cortext-row-drag-preview__cell--primary'
			);
			expect( previewCells[ 0 ] ).toHaveStyle( { flex: '0 0 1px' } );
			expect( previewCells[ 2 ] ).toHaveTextContent( 'Title' );
			expect( previewCells[ 2 ] ).toHaveStyle( {
				paddingInlineStart: '30px',
				paddingInlineEnd: '8px',
			} );
			expect( previewCells[ 3 ] ).toHaveTextContent( 'Status' );
			expect( previewCells[ 3 ] ).toHaveStyle( {
				paddingInlineStart: '0px',
				paddingInlineEnd: '8px',
			} );
		} finally {
			unmount();
			wrapper.remove();
		}
	} );

	it( 'keeps a title cut by a narrow table in the preview', async () => {
		// With the inspector open, the visible part of the table can be
		// narrower than the title column, which runs under the sticky actions.
		const wrapper = document.createElement( 'div' );
		wrapper.innerHTML = `
			<div class="dataviews-wrapper">
				<table class="dataviews-view-table">
					<tbody>
						<tr>
							<td class="dataviews-view-table__checkbox-column"><input type="checkbox" /></td>
							<td><span>Title</span></td>
							<td><span>Status</span></td>
							<td class="dataviews-view-table__actions-column dataviews-view-table__actions-column--sticky"><button type="button">0</button></td>
						</tr>
					</tbody>
				</table>
			</div>
		`;
		wrapper.querySelector( '.dataviews-wrapper' ).getBoundingClientRect =
			() => ( {
				top: 0,
				left: 10,
				width: 390,
				height: 40,
				right: 400,
				bottom: 40,
			} );
		const rowElement = wrapper.querySelector( 'tr' );
		rowElement.getClientRects = () => [ {} ];
		rowElement.getBoundingClientRect = () => ( {
			top: 0,
			left: 10,
			width: 1000,
			height: 40,
			right: 1010,
			bottom: 40,
		} );
		[
			[ 10, 32 ],
			[ 42, 358 ],
			[ 400, 220 ],
			[ 356, 44 ],
		].forEach( ( [ left, width ], index ) => {
			rowElement.children[ index ].getBoundingClientRect = () => ( {
				top: 0,
				left,
				width,
				height: 40,
				right: left + width,
				bottom: 40,
			} );
		} );
		document.body.appendChild( wrapper );

		const { unmount } = render(
			<DataViewRowReorder
				wrapperRef={ { current: wrapper } }
				view={ {
					type: 'table',
					sort: null,
					fields: [ 'title', 'status' ],
				} }
				onChangeView={ jest.fn() }
				collectionId={ 7 }
				rows={ [ rows[ 0 ] ] }
				onReordered={ jest.fn() }
			/>
		);
		try {
			await waitFor( () =>
				expect(
					screen.getByTestId( 'dnd-context' )
				).toBeInTheDocument()
			);
			act( () => {
				mockDndProps.onDragStart( {
					active: { data: { current: draggableDataFor( 1 ) } },
				} );
			} );

			const primary = screen
				.getByTestId( 'drag-overlay' )
				.querySelector( '.cortext-row-drag-preview__cell--primary' );
			expect( primary ).toHaveTextContent( 'Title' );
			// Cut where the actions chrome begins, as the row is.
			expect( primary ).toHaveStyle( { flex: '0 0 310px' } );
		} finally {
			unmount();
			wrapper.remove();
		}
	} );

	it( 'keeps a title cut by a narrow right-to-left table in the preview', async () => {
		// With the inspector open, the visible part of the table can be
		// narrower than the title column, which runs under the sticky actions.
		const wrapper = document.createElement( 'div' );
		wrapper.innerHTML = `
			<div class="dataviews-wrapper">
				<table class="dataviews-view-table">
					<tbody>
						<tr style="direction: rtl">
							<td class="dataviews-view-table__checkbox-column"><input type="checkbox" /></td>
							<td><span>Title</span></td>
							<td><span>Status</span></td>
							<td class="dataviews-view-table__actions-column dataviews-view-table__actions-column--sticky"><button type="button">0</button></td>
						</tr>
					</tbody>
				</table>
			</div>
		`;
		wrapper.querySelector( '.dataviews-wrapper' ).getBoundingClientRect =
			() => ( {
				top: 0,
				left: 10,
				width: 390,
				height: 40,
				right: 400,
				bottom: 40,
			} );
		const rowElement = wrapper.querySelector( 'tr' );
		rowElement.getClientRects = () => [ {} ];
		rowElement.getBoundingClientRect = () => ( {
			top: 0,
			left: 10,
			width: 1000,
			height: 40,
			right: 1010,
			bottom: 40,
		} );
		[
			[ 368, 32 ],
			[ 10, 358 ],
			[ -210, 220 ],
			[ 10, 44 ],
		].forEach( ( [ left, width ], index ) => {
			rowElement.children[ index ].getBoundingClientRect = () => ( {
				top: 0,
				left,
				width,
				height: 40,
				right: left + width,
				bottom: 40,
			} );
		} );
		document.body.appendChild( wrapper );

		const { unmount } = render(
			<DataViewRowReorder
				wrapperRef={ { current: wrapper } }
				view={ {
					type: 'table',
					sort: null,
					fields: [ 'title', 'status' ],
				} }
				onChangeView={ jest.fn() }
				collectionId={ 7 }
				rows={ [ rows[ 0 ] ] }
				onReordered={ jest.fn() }
			/>
		);
		try {
			await waitFor( () =>
				expect(
					screen.getByTestId( 'dnd-context' )
				).toBeInTheDocument()
			);
			act( () => {
				mockDndProps.onDragStart( {
					active: { data: { current: draggableDataFor( 1 ) } },
				} );
			} );

			const primary = screen
				.getByTestId( 'drag-overlay' )
				.querySelector( '.cortext-row-drag-preview__cell--primary' );
			expect( primary ).toHaveTextContent( 'Title' );
			// Cut where the actions chrome begins on the left, as the row is.
			expect( primary ).toHaveStyle( { flex: '0 0 310px' } );
		} finally {
			unmount();
			wrapper.remove();
		}
	} );

	it( 'outlines where a dragged row will land', async () => {
		await renderReorder();
		const placeholder = () =>
			document.querySelector( '.cortext-row-drop-placeholder' );
		expect( placeholder() ).toBeNull();

		act( () => {
			mockDndProps.onDragStart( {
				active: { data: { current: draggableDataFor( 1 ) } },
			} );
		} );
		// Before the row moves, its own place is where it would land.
		expect( placeholder() ).toHaveStyle( { top: '0px', height: '40px' } );

		dragOver( gapDrop( 3, null, 3 ), 1 );
		await waitFor( () =>
			expect( placeholder() ).toHaveStyle( { top: '80px' } )
		);
		expect( placeholder() ).not.toHaveClass(
			'cortext-row-drop-placeholder--card'
		);

		act( () => {
			mockDndProps.onDragCancel( {
				active: { data: { current: draggableDataFor( 1 ) } },
			} );
		} );
		expect( placeholder() ).toBeNull();
	} );

	it( 'builds the table preview in RTL inline order', async () => {
		const wrapper = document.createElement( 'div' );
		wrapper.innerHTML = `
			<div class="dataviews-wrapper">
				<table class="dataviews-view-table">
					<tbody>
						<tr style="direction: rtl">
							<td class="dataviews-view-table__checkbox-column"><input type="checkbox" /></td>
							<td><span>Title</span></td>
							<td><span>Status</span></td>
							<td class="dataviews-view-table__actions-column dataviews-view-table__actions-column--sticky"><button type="button">0</button></td>
						</tr>
					</tbody>
				</table>
			</div>
		`;
		const dataviewsWrapper = wrapper.querySelector( '.dataviews-wrapper' );
		dataviewsWrapper.getBoundingClientRect = () => ( {
			top: 0,
			left: 10,
			width: 400,
			height: 40,
			right: 410,
			bottom: 40,
		} );
		const rowElement = wrapper.querySelector( 'tr' );
		rowElement.getClientRects = () => [ {} ];
		rowElement.getBoundingClientRect = () => ( {
			top: 0,
			left: 10,
			width: 400,
			height: 40,
			right: 410,
			bottom: 40,
		} );
		[
			[ 378, 32 ],
			[ 260, 118 ],
			[ 138, 122 ],
			[ 10, 41 ],
		].forEach( ( [ left, width ], index ) => {
			const cell = rowElement.children[ index ];
			cell.getBoundingClientRect = () => ( {
				top: 0,
				left,
				width,
				height: 40,
				right: left + width,
				bottom: 40,
			} );
		} );
		document.body.appendChild( wrapper );

		const { unmount } = render(
			<DataViewRowReorder
				wrapperRef={ { current: wrapper } }
				view={ {
					type: 'table',
					sort: null,
					fields: [ 'title', 'status' ],
				} }
				onChangeView={ jest.fn() }
				collectionId={ 7 }
				rows={ [ rows[ 0 ] ] }
				onReordered={ jest.fn() }
			/>
		);

		try {
			await waitFor( () =>
				expect(
					screen.getByTestId( 'dnd-context' )
				).toBeInTheDocument()
			);
			act( () => {
				mockDndProps.onDragStart( {
					active: {
						data: { current: draggableDataFor( 1 ) },
					},
				} );
			} );

			const preview = screen
				.getByTestId( 'drag-overlay' )
				.querySelector( '.cortext-row-drag-preview' );
			const previewCells = preview.querySelectorAll(
				'.cortext-row-drag-preview__cell'
			);

			expect( preview ).toHaveAttribute( 'dir', 'rtl' );
			expect( preview ).toHaveStyle( { width: '400px' } );
			expect( previewCells ).toHaveLength( 5 );
			expect( previewCells[ 0 ] ).toHaveClass(
				'cortext-row-drag-preview__cell--checkbox'
			);
			expect( previewCells[ 1 ] ).toHaveClass(
				'cortext-row-drag-preview__cell--primary'
			);
			expect( previewCells[ 1 ] ).toHaveTextContent( 'Title' );
			expect( previewCells[ 2 ] ).toHaveTextContent( 'Status' );
			expect( previewCells[ 3 ] ).toHaveClass(
				'cortext-row-drag-preview__cell--spacer'
			);
			expect( previewCells[ 3 ] ).toHaveStyle( { flex: '0 0 87px' } );
			expect( previewCells[ 4 ] ).toHaveClass(
				'cortext-row-drag-preview__cell--actions'
			);
			expect( previewCells[ 4 ] ).toHaveStyle( { flex: '0 0 41px' } );
		} finally {
			unmount();
			wrapper.remove();
		}
	} );

	it( 'remeasures rows after the embedded block is resized', async () => {
		const originalRequestAnimationFrame = window.requestAnimationFrame;
		const frames = [];
		window.requestAnimationFrame = ( callback ) => {
			frames.push( callback );
			return frames.length;
		};
		const wrapper = document.createElement( 'div' );
		wrapper.innerHTML = `
			<div class="dataviews-wrapper">
				<table class="dataviews-view-table">
					<tbody>
						<tr>
							<td><span>Title</span></td>
							<td><span>Author</span></td>
							<td class="dataviews-view-table__actions-column"><button type="button">0</button></td>
						</tr>
					</tbody>
				</table>
			</div>
		`;
		const dataviewsWrapper = wrapper.querySelector( '.dataviews-wrapper' );
		let wrapperWidth = 720;
		dataviewsWrapper.getBoundingClientRect = () => ( {
			top: 0,
			left: 10,
			width: wrapperWidth,
			height: 40,
			right: 10 + wrapperWidth,
			bottom: 40,
		} );
		const rowElement = wrapper.querySelector( 'tr' );
		rowElement.getClientRects = () => [ {} ];
		rowElement.getBoundingClientRect = () => ( {
			top: 0,
			left: 10,
			width: 1200,
			height: 40,
			right: 1210,
			bottom: 40,
		} );
		[
			[ 10, 280 ],
			[ 290, 220 ],
			[ 650, 80 ],
		].forEach( ( [ left, width ], index ) => {
			const cell = rowElement.children[ index ];
			cell.getBoundingClientRect = () => ( {
				top: 0,
				left,
				width,
				height: 40,
				right: left + width,
				bottom: 40,
			} );
		} );
		document.body.appendChild( wrapper );

		render(
			<DataViewRowReorder
				wrapperRef={ { current: wrapper } }
				view={ {
					type: 'table',
					sort: null,
					fields: [ 'title', 'author' ],
				} }
				onChangeView={ jest.fn() }
				collectionId={ 7 }
				rows={ [ rows[ 0 ] ] }
				onReordered={ jest.fn() }
			/>
		);
		act( () => {
			frames.splice( 0 ).forEach( ( callback ) => callback() );
		} );
		await waitFor( () =>
			expect( draggableDataFor( 1 ).previewWidth ).toBe( 720 )
		);

		act( () => {
			wrapperWidth = 420;
			for ( const observer of mockResizeObserverInstances ) {
				observer.callback();
			}
		} );
		act( () => {
			frames.splice( 0 ).forEach( ( callback ) => callback() );
		} );

		await waitFor( () =>
			expect( draggableDataFor( 1 ).previewWidth ).toBe( 420 )
		);
		expect( draggableDataFor( 1 ).rect ).toEqual(
			expect.objectContaining( {
				left: 10,
				width: 420,
			} )
		);
		window.requestAnimationFrame = originalRequestAnimationFrame;
	} );

	it( 'follows the rows when they move during a drag', async () => {
		// Let rAF queue up so each `sync()` clears its frame guard when we flush
		// it. The default synchronous mock would hide the re-measure path this
		// test cares about.
		const originalRequestAnimationFrame = window.requestAnimationFrame;
		const frames = [];
		window.requestAnimationFrame = ( callback ) => {
			frames.push( callback );
			return frames.length;
		};
		const flush = () =>
			act( () => {
				frames.splice( 0 ).forEach( ( callback ) => callback() );
			} );

		// Render directly instead of using `renderReorder`: with deferred rAF,
		// that helper would wait forever before the first gap render.
		const wrapper = createWrapper( [ 40, 40, 40 ] );
		const wrapperRef = { current: wrapper };
		render(
			<DataViewRowReorder
				wrapperRef={ wrapperRef }
				view={ { type: 'table', sort: null } }
				onChangeView={ jest.fn() }
				collectionId={ 7 }
				rows={ rows }
				data={ rows }
				mutateRows={ jest.fn() }
				onReordered={ jest.fn() }
			/>
		);
		flush();
		await waitFor( () =>
			expect( screen.getByTestId( 'dnd-context' ) ).toBeInTheDocument()
		);

		dragStart( 2 );

		const gapBoxes = () =>
			[
				...document.querySelectorAll(
					'.cortext-row-drop-indicator--gap'
				),
			].map( ( gap ) => `${ gap.style.top }/${ gap.style.height }` );
		const before = gapBoxes();
		expect( before.length ).toBeGreaterThan( 0 );

		const observe = () => {
			act( () => {
				for ( const observer of mockResizeObserverInstances ) {
					observer.callback();
				}
			} );
			flush();
		};
		const moveRows = ( distance ) =>
			wrapper.querySelectorAll( 'tr' ).forEach( ( row ) => {
				const { top, left, width, height } =
					row.getBoundingClientRect();
				row.getBoundingClientRect = () => ( {
					top: top + distance,
					left,
					width,
					height,
					right: left + width,
					bottom: top + distance + height,
				} );
			} );

		// A row that steps aside for the gap keeps its place.
		const lastRow = wrapper.querySelectorAll( 'tr' )[ 2 ];
		const { getBoundingClientRect } = lastRow;
		const rect = lastRow.getBoundingClientRect();
		lastRow.style.transform = 'translate3d(0px, 40px, 0)';
		lastRow.getBoundingClientRect = () => ( {
			...rect,
			top: rect.top + 40,
			bottom: rect.top + 40 + rect.height,
		} );
		observe();
		expect( gapBoxes() ).toEqual( before );
		lastRow.style.transform = '';
		lastRow.getBoundingClientRect = getBoundingClientRect;

		// The page scrolls.
		moveRows( -30 );
		observe();
		expect( gapBoxes() ).toEqual(
			before.map( ( box ) => {
				const [ top, height ] = box.split( '/' );
				return `${ parseInt( top, 10 ) - 30 }px/${ height }`;
			} )
		);
		window.requestAnimationFrame = originalRequestAnimationFrame;
	} );

	it( 'mounts row drag handles inside the row cell', async () => {
		await renderReorder();

		const handle = screen.getByRole( 'button', {
			name: 'Reorder: One',
		} );

		expect( handle.parentElement?.tagName ).toBe( 'TD' );
		expect( handle.parentElement ).toHaveClass(
			'cortext-row-reorder-cell'
		);
	} );

	it( 'uses the row as the draggable node and the handle as the activator', async () => {
		await renderReorder();

		const handle = screen.getByRole( 'button', {
			name: 'Reorder: One',
		} );
		const renderedTableRows = document.querySelectorAll( 'tr' );

		expect( mockDraggableRefs[ 'row:1' ].setNodeRef ).toHaveBeenCalledWith(
			renderedTableRows[ 0 ]
		);
		expect(
			mockDraggableRefs[ 'row:1' ].setActivatorNodeRef
		).toHaveBeenCalledWith( handle );
	} );

	it( 'uses linear gap drop zones for table rows', async () => {
		await renderReorder();

		expect(
			document.querySelectorAll( '.cortext-row-drop-indicator--gap' )
		).toHaveLength( 4 );
		expect(
			document.querySelectorAll( '.cortext-row-drop-indicator--before' )
		).toHaveLength( 0 );

		dragStart( 2 );

		await waitFor( () =>
			expect(
				document.querySelectorAll( '.cortext-row-drop-indicator--gap' )
			).toHaveLength( 2 )
		);
	} );

	it( 'caps gap hitboxes next to tall rows', async () => {
		await renderReorder( {}, { rowHeights: [ 40, 160, 40 ] } );

		const gapBetweenShortAndTall = document.querySelectorAll(
			'.cortext-row-drop-indicator--gap'
		)[ 1 ];

		expect( gapBetweenShortAndTall ).toHaveStyle( {
			top: '20px',
			height: '60px',
		} );
	} );

	it( 'extends edge gap hitboxes beyond the first and last rows', async () => {
		await renderReorder( {}, { rowHeights: [ 40, 40, 40 ] } );

		const gaps = document.querySelectorAll(
			'.cortext-row-drop-indicator--gap'
		);

		expect( gaps[ 0 ] ).toHaveStyle( {
			top: '-40px',
			height: '60px',
		} );
		expect( gaps[ 3 ] ).toHaveStyle( {
			top: '100px',
			height: '60px',
		} );
	} );

	it( 'covers balanced row gaps without leaving a dead band', async () => {
		await renderReorder( {}, { rowHeights: [ 64, 64, 64 ] } );

		const gapBetweenBalancedRows = document.querySelectorAll(
			'.cortext-row-drop-indicator--gap'
		)[ 1 ];

		expect( gapBetweenBalancedRows ).toHaveStyle( {
			top: '32px',
			height: '64px',
		} );
	} );

	it( 'uses the visible table wrapper width for gap hitboxes', async () => {
		const wrapper = document.createElement( 'div' );
		wrapper.className = 'dataviews-wrapper';
		wrapper.innerHTML = `
			<table class="dataviews-view-table">
				<tbody>
					<tr><td>One</td></tr>
					<tr><td>Two</td></tr>
					<tr><td>Three</td></tr>
				</tbody>
			</table>
		`;
		wrapper.getBoundingClientRect = () => ( {
			top: 0,
			left: 0,
			width: 500,
			height: 120,
			right: 500,
			bottom: 120,
		} );
		Array.from( wrapper.querySelectorAll( 'tr' ) ).forEach(
			( row, index ) => {
				const top = index * 40;
				row.getClientRects = () => [ {} ];
				row.getBoundingClientRect = () => ( {
					top,
					left: 44,
					width: 320,
					height: 40,
					right: 364,
					bottom: top + 40,
				} );
			}
		);
		document.body.appendChild( wrapper );

		render(
			<DataViewRowReorder
				wrapperRef={ { current: wrapper } }
				view={ { type: 'table', sort: null } }
				onChangeView={ jest.fn() }
				collectionId={ 7 }
				rows={ rows }
				onReordered={ jest.fn() }
			/>
		);
		await waitFor( () =>
			expect( screen.getByTestId( 'dnd-context' ) ).toBeInTheDocument()
		);

		const gapBetweenRows = document.querySelectorAll(
			'.cortext-row-drop-indicator--gap'
		)[ 1 ];

		expect( gapBetweenRows ).toHaveStyle( {
			left: '0px',
			width: '500px',
		} );
	} );

	it( 'displaces rows to open a gap while dragging upward', async () => {
		await renderReorder();
		const renderedTableRows = document.querySelectorAll( 'tr' );
		const originalRequestAnimationFrame = window.requestAnimationFrame;
		const frames = [];
		window.requestAnimationFrame = ( callback ) => {
			frames.push( callback );
			return frames.length;
		};

		try {
			dragStart( 3 );
			dragOver( gapDrop( 0, 1, null ) );

			expect( renderedTableRows[ 0 ] ).toHaveStyle( {
				transform: 'translate3d(0, 0, 0)',
			} );

			act( () => {
				frames.splice( 0 ).forEach( ( callback ) => callback() );
			} );

			await waitFor( () =>
				expect( renderedTableRows[ 0 ] ).toHaveStyle( {
					transform: 'translate3d(0, 40px, 0)',
				} )
			);
		} finally {
			window.requestAnimationFrame = originalRequestAnimationFrame;
		}

		expect( renderedTableRows[ 1 ] ).toHaveStyle( {
			transform: 'translate3d(0, 40px, 0)',
		} );
		expect( renderedTableRows[ 2 ] ).toHaveClass(
			'cortext-row-reorder-target--active'
		);

		act( () => {
			mockDndProps.onDragCancel();
		} );

		await waitFor( () =>
			expect( renderedTableRows[ 0 ].style.transform ).toBe( '' )
		);
		expect( renderedTableRows[ 0 ] ).not.toHaveClass(
			'cortext-row-reorder-target--displaced'
		);
		expect( renderedTableRows[ 2 ] ).not.toHaveClass(
			'cortext-row-reorder-target--active'
		);
	} );

	it( 'displaces rows to open a gap while dragging downward', async () => {
		await renderReorder();
		const renderedTableRows = document.querySelectorAll( 'tr' );

		dragStart( 1 );
		dragOver( gapDrop( 3, null, 3 ) );

		await waitFor( () =>
			expect( renderedTableRows[ 1 ] ).toHaveStyle( {
				transform: 'translate3d(0, -40px, 0)',
			} )
		);
		expect( renderedTableRows[ 2 ] ).toHaveStyle( {
			transform: 'translate3d(0, -40px, 0)',
		} );
		expect( renderedTableRows[ 0 ] ).toHaveClass(
			'cortext-row-reorder-target--active'
		);
	} );

	it( 'uses the dragged row height when displacing taller rows', async () => {
		await renderReorder( {}, { rowHeights: [ 40, 100, 40 ] } );
		const renderedTableRows = document.querySelectorAll( 'tr' );

		dragStart( 3 );
		dragOver( gapDrop( 0, 1, null ) );

		await waitFor( () =>
			expect( renderedTableRows[ 0 ] ).toHaveStyle( {
				transform: 'translate3d(0, 40px, 0)',
			} )
		);
		expect( renderedTableRows[ 1 ] ).toHaveStyle( {
			transform: 'translate3d(0, 40px, 0)',
		} );
	} );

	it( 'applies an optimistic reorder so the new order is visible immediately', async () => {
		// `mutateRows` reorders `data` synchronously before the API responds.
		// The component no longer freezes transforms; the DOM reorder via the
		// parent's new `rows` prop is what the user sees.
		let resolveRequest;
		mockApiFetch.mockReturnValueOnce(
			new Promise( ( resolve ) => {
				resolveRequest = resolve;
			} )
		);
		const { onReordered, mutateRows } = await renderReorder();

		dragEnd( 1, gapDrop( 3, null, 3 ) );

		expect( mutateRows ).toHaveBeenCalledTimes( 1 );
		const nextData = mutateRows.mock.calls[ 0 ][ 0 ];
		expect( nextData.map( ( r ) => r.id ) ).toEqual( [ 2, 3, 1 ] );
		expect( document.body ).not.toHaveClass( 'cortext-row-dragging' );
		expect( onReordered ).not.toHaveBeenCalled();

		await act( async () => {
			resolveRequest( { reseeded: false } );
			await Promise.resolve();
		} );
		expect( onReordered ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'ignores another move while the first reorder is saving', async () => {
		const request = deferred();
		mockApiFetch.mockReturnValueOnce( request.promise );
		const { mutateRows } = await renderReorder();

		dragEnd( 1, gapDrop( 3, null, 3 ) );
		dragEnd( 3, gapDrop( 0, 1, null ) );

		expect( mutateRows ).toHaveBeenCalledTimes( 1 );
		expect( mockApiFetch ).toHaveBeenCalledTimes( 1 );
		await waitFor( () =>
			expect(
				useDraggable.mock.calls
					.slice( -rows.length )
					.every( ( [ options ] ) => options.disabled === true )
			).toBe( true )
		);

		await act( async () => {
			request.resolve( { reseeded: false } );
			await request.promise;
		} );
	} );

	it( 'locks the sensors while a drop lands and handles a stale drag start', async () => {
		const originalAnimate = window.Element.prototype.animate;
		const request = deferred();
		window.Element.prototype.animate = jest.fn( () => ( {
			finished: Promise.resolve(),
			cancel: jest.fn(),
		} ) );
		mockApiFetch.mockReturnValueOnce( request.promise );

		try {
			const { mutateRows } = await renderReorder();

			const canStartDrag = () =>
				useSensor.mock.calls
					.slice( -2 )
					.map( ( [ Sensor, options ] ) =>
						Sensor.activators[ 0 ].handler( {}, options, {} )
					);
			expect( canStartDrag() ).toEqual( [ true, true ] );

			dragEnd( 1, gapDrop( 3, null, 3 ) );

			expect( mutateRows ).not.toHaveBeenCalled();
			expect( canStartDrag() ).toEqual( [ false, false ] );
			// The lock leaves the handles as they are: changing `disabled`
			// would restyle every handle in the table on release.
			expect(
				useDraggable.mock.calls
					.slice( -rows.length )
					.every( ( [ options ] ) => options.disabled === false )
			).toBe( true );

			const secondRow = draggableDataFor( 2 );
			// dnd-kit should stop at the locked sensors. Invoke the callback
			// directly to cover a drag start that was already queued before the
			// drop locked them.
			act( () => {
				mockDndProps.onDragStart( {
					active: { data: { current: secondRow } },
				} );
			} );

			expect( mutateRows ).toHaveBeenCalledTimes( 1 );
			expect( canStartDrag() ).toEqual( [ true, true ] );
			expect(
				within( screen.getByTestId( 'drag-overlay' ) ).getByText(
					'Two'
				)
			).toBeInTheDocument();
			expect( window.Element.prototype.animate ).not.toHaveBeenCalled();
			await waitFor( () =>
				expect(
					useDraggable.mock.calls
						.slice( -rows.length )
						.every( ( [ options ] ) => options.disabled === true )
				).toBe( true )
			);

			await act( async () => {
				request.resolve( { reseeded: false } );
				await request.promise;
			} );
			await waitFor( () =>
				expect(
					useDraggable.mock.calls
						.slice( -rows.length )
						.every( ( [ options ] ) => options.disabled === false )
				).toBe( true )
			);
		} finally {
			if ( originalAnimate ) {
				window.Element.prototype.animate = originalAnimate;
			} else {
				delete window.Element.prototype.animate;
			}
		}
	} );

	it( 'settles the overlay into the open gap before committing the reorder', async () => {
		const originalAnimate = window.Element.prototype.animate;
		const animationSteps = [];
		let overlay = null;
		window.Element.prototype.animate = jest.fn(
			function ( keyframes, options ) {
				const completion = deferred();
				const animation = {
					finished: completion.promise,
					cancel: jest.fn( completion.resolve ),
				};
				animationSteps.push( {
					...completion,
					animation,
					keyframes,
					options,
					target: this,
				} );
				return animation;
			}
		);

		try {
			const { mutateRows, onReordered, rerender } = await renderReorder();
			const draggableData = draggableDataFor( 1 );

			dragEnd( 1, gapDrop( 3, null, 3 ) );
			expect( mutateRows ).not.toHaveBeenCalled();

			overlay = document.createElement( 'div' );
			const preview = document.createElement( 'div' );
			preview.className = 'cortext-row-drag-preview';
			overlay.appendChild( preview );
			overlay.getBoundingClientRect = () => ( {
				left: 90,
				top: 30,
				width: 320,
				height: 40,
				right: 410,
				bottom: 70,
			} );
			document.body.appendChild( overlay );
			const animationPromise = mockDragOverlayProps.dropAnimation( {
				active: {
					id: 'row:1',
					data: { current: draggableData },
				},
				dragOverlay: { node: overlay },
				transform: { x: 80, y: 30, scaleX: 1, scaleY: 1 },
			} );

			expect( animationSteps ).toHaveLength( 1 );
			expect( animationSteps[ 0 ].options ).toMatchObject( {
				duration: 80,
				fill: 'forwards',
			} );
			expect( animationSteps[ 0 ].keyframes[ 1 ].transform ).toBe(
				'translate3d(0px, 80px, 0) scaleX(1) scaleY(1)'
			);
			expect( mutateRows ).not.toHaveBeenCalled();

			const refreshedData = [
				rows[ 0 ],
				rows[ 1 ],
				{ id: 4, title: { raw: 'Four' } },
				rows[ 2 ],
			];
			rerender( { data: refreshedData } );

			await act( async () => {
				animationSteps[ 0 ].resolve();
				await Promise.resolve();
			} );
			await waitFor( () => expect( animationSteps ).toHaveLength( 2 ) );
			expect( mutateRows ).toHaveBeenCalledTimes( 1 );
			expect(
				mutateRows.mock.calls[ 0 ][ 0 ].map( ( row ) => row.id )
			).toEqual( [ 2, 4, 3, 1 ] );
			// Only the lifted look fades; the preview's content stays opaque over
			// the placed row.
			expect( animationSteps[ 1 ].target ).toBe( preview );
			expect( animationSteps[ 1 ].keyframes ).toEqual( [
				{ opacity: 1 },
				{ opacity: 0 },
			] );
			expect( animationSteps[ 1 ].options ).toMatchObject( {
				duration: 100,
				fill: 'forwards',
				pseudoElement: '::after',
			} );

			await act( async () => {
				animationSteps[ 1 ].resolve();
				await animationPromise;
			} );
			await waitFor( () =>
				expect( onReordered ).toHaveBeenCalledTimes( 1 )
			);
		} finally {
			overlay?.remove();
			if ( originalAnimate ) {
				window.Element.prototype.animate = originalAnimate;
			} else {
				delete window.Element.prototype.animate;
			}
		}
	} );

	it.each( [
		[
			'it is dropped over its own slot',
			( draggableData ) =>
				mockDndProps.onDragEnd( {
					active: { data: { current: draggableData } },
					over: { data: { current: gapDrop( 0, 1, null ) } },
				} ),
		],
		[
			'it is dropped outside the rows',
			( draggableData ) =>
				mockDndProps.onDragEnd( {
					active: { data: { current: draggableData } },
					over: null,
				} ),
		],
		[
			'the drag is cancelled',
			( draggableData ) =>
				mockDndProps.onDragCancel( {
					active: { data: { current: draggableData } },
				} ),
		],
	] )(
		'takes the preview back to its row when %s',
		async ( _label, release ) => {
			const originalAnimate = window.Element.prototype.animate;
			const animationSteps = [];
			let overlay = null;
			window.Element.prototype.animate = jest.fn(
				function ( keyframes, options ) {
					const completion = deferred();
					const animation = {
						finished: completion.promise,
						cancel: jest.fn( completion.resolve ),
					};
					animationSteps.push( {
						...completion,
						keyframes,
						options,
						target: this,
					} );
					return animation;
				}
			);

			try {
				const { mutateRows } = await renderReorder();
				const draggableData = draggableDataFor( 1 );
				act( () => {
					mockDndProps.onDragStart( {
						active: { data: { current: draggableData } },
					} );
				} );
				act( () => release( draggableData ) );

				overlay = document.createElement( 'div' );
				const preview = document.createElement( 'div' );
				preview.className = 'cortext-row-drag-preview';
				overlay.appendChild( preview );
				overlay.getBoundingClientRect = () => ( {
					left: 90,
					top: 30,
					width: 320,
					height: 40,
					right: 410,
					bottom: 70,
				} );
				document.body.appendChild( overlay );
				const animationPromise = mockDragOverlayProps.dropAnimation( {
					active: {
						id: 'row:1',
						data: { current: draggableData },
					},
					dragOverlay: { node: overlay },
					transform: { x: 80, y: 30, scaleX: 1, scaleY: 1 },
				} );

				// Back to where row 1 sits, in step with the rows closing its gap.
				// Nothing is saved, so a new drag may start meanwhile.
				expect(
					useSensor.mock.calls
						.slice( -2 )
						.map( ( [ Sensor, options ] ) =>
							Sensor.activators[ 0 ].handler( {}, options, {} )
						)
				).toEqual( [ true, true ] );
				expect( animationSteps ).toHaveLength( 1 );
				expect( animationSteps[ 0 ].options ).toMatchObject( {
					duration: 120,
				} );
				expect( animationSteps[ 0 ].keyframes[ 1 ].transform ).toBe(
					'translate3d(0px, 0px, 0) scaleX(1) scaleY(1)'
				);
				expect( document.body ).toHaveClass( 'cortext-row-dragging' );

				await act( async () => {
					animationSteps[ 0 ].resolve();
					await Promise.resolve();
				} );
				await waitFor( () =>
					expect( animationSteps ).toHaveLength( 2 )
				);
				expect( document.body ).not.toHaveClass(
					'cortext-row-dragging'
				);
				expect( animationSteps[ 1 ].target ).toBe( preview );
				expect( animationSteps[ 1 ].options ).toMatchObject( {
					pseudoElement: '::after',
				} );

				await act( async () => {
					animationSteps[ 1 ].resolve();
					await animationPromise;
				} );
				expect( mutateRows ).not.toHaveBeenCalled();
				expect( mockApiFetch ).not.toHaveBeenCalled();
			} finally {
				overlay?.remove();
				if ( originalAnimate ) {
					window.Element.prototype.animate = originalAnimate;
				} else {
					delete window.Element.prototype.animate;
				}
			}
		}
	);

	it( 'corrects the overlay after a grid reorder changes row geometry', async () => {
		const originalAnimate = window.Element.prototype.animate;
		const originalRequestAnimationFrame = window.requestAnimationFrame;
		const animationSteps = [];
		const frames = [];
		let overlay = null;
		window.Element.prototype.animate = jest.fn(
			function ( keyframes, options ) {
				const completion = deferred();
				const animation = {
					finished: completion.promise,
					cancel: jest.fn( completion.resolve ),
				};
				animationSteps.push( {
					...completion,
					animation,
					keyframes,
					options,
					target: this,
				} );
				return animation;
			}
		);

		try {
			const rects = [
				{ top: 10, left: 10, width: 180, height: 220 },
				{ top: 10, left: 210, width: 180, height: 220 },
				{ top: 250, left: 10, width: 180, height: 220 },
			];
			const wrapper = createGridWrapper( rects );
			const { mutateRows, onReordered, rerender } = await renderReorder(
				{
					view: { type: 'grid', sort: null },
				},
				{ wrapper }
			);
			window.requestAnimationFrame = jest.fn( ( callback ) => {
				frames.push( callback );
				return frames.length;
			} );

			dragEnd( 1, itemDrop( 3 ) );
			expect( mutateRows ).not.toHaveBeenCalled();

			overlay = document.createElement( 'div' );
			const preview = document.createElement( 'div' );
			preview.className = 'cortext-row-drag-preview';
			overlay.appendChild( preview );
			overlay.getBoundingClientRect = () => ( {
				left: 10,
				top: 10,
				width: 180,
				height: 220,
				right: 190,
				bottom: 230,
			} );
			document.body.appendChild( overlay );
			const animationPromise = mockDragOverlayProps.dropAnimation( {
				active: {
					id: 'row:1',
					data: { current: draggableDataFor( 1 ) },
				},
				dragOverlay: { node: overlay },
				transform: { x: 0, y: 0, scaleX: 1, scaleY: 1 },
			} );

			// The card moves and straightens from its tilt at once.
			expect( animationSteps ).toHaveLength( 2 );
			expect( animationSteps[ 1 ].target ).toBe( preview );
			expect( animationSteps[ 1 ].keyframes ).toEqual( [
				{ rotate: '0deg', translate: '0px 0px' },
			] );
			expect( animationSteps[ 0 ].keyframes[ 1 ].transform ).toBe(
				'translate3d(0px, 240px, 0) scaleX(1) scaleY(1)'
			);

			await act( async () => {
				animationSteps[ 0 ].resolve();
				animationSteps[ 1 ].resolve();
				await Promise.resolve();
			} );
			await waitFor( () =>
				expect( mutateRows ).toHaveBeenCalledTimes( 1 )
			);
			const nextData = mutateRows.mock.calls[ 0 ][ 0 ];
			expect( nextData.map( ( row ) => row.id ) ).toEqual( [ 2, 3, 1 ] );

			// Rechunking after the commit can move the card away from the original
			// drop slot.
			Object.assign( rects[ 2 ], { top: 330 } );
			rerender( { rows: nextData, data: nextData } );
			for (
				let attempt = 0;
				attempt < 6 && animationSteps.length < 3;
				attempt++
			) {
				await act( async () => {
					frames.shift()?.();
					await Promise.resolve();
				} );
			}

			await waitFor( () => expect( animationSteps ).toHaveLength( 3 ) );
			expect( animationSteps[ 2 ].keyframes ).toEqual( [
				{
					transform: 'translate3d(0px, 240px, 0) scaleX(1) scaleY(1)',
				},
				{
					transform: 'translate3d(0px, 320px, 0) scaleX(1) scaleY(1)',
				},
			] );
			expect( animationSteps[ 2 ].options ).toMatchObject( {
				duration: 60,
				fill: 'forwards',
			} );

			await act( async () => {
				animationSteps[ 2 ].resolve();
				await Promise.resolve();
			} );
			await waitFor( () => expect( animationSteps ).toHaveLength( 4 ) );
			expect( animationSteps[ 3 ].target ).toBe( preview );
			expect( animationSteps[ 3 ].options ).toMatchObject( {
				pseudoElement: '::after',
			} );

			await act( async () => {
				animationSteps[ 3 ].resolve();
				await animationPromise;
			} );
			await waitFor( () =>
				expect( onReordered ).toHaveBeenCalledTimes( 1 )
			);
		} finally {
			overlay?.remove();
			window.requestAnimationFrame = originalRequestAnimationFrame;
			if ( originalAnimate ) {
				window.Element.prototype.animate = originalAnimate;
			} else {
				delete window.Element.prototype.animate;
			}
		}
	} );

	it( 'reverts the optimistic mutation when the API rejects', async () => {
		mockApiFetch.mockRejectedValueOnce( new Error( 'Nope' ) );
		const { mutateRows, onReordered } = await renderReorder();

		dragEnd( 1, gapDrop( 3, null, 3 ) );

		await waitFor( () =>
			expect( mockCreateErrorNotice ).toHaveBeenCalledWith(
				"Couldn't move the document.",
				{
					id: 'cortext-row-reorder-failed',
					type: 'snackbar',
				}
			)
		);
		// First call applies the optimistic reorder, second call rolls back to
		// the snapshot we took before the mutation.
		expect( mutateRows ).toHaveBeenCalledTimes( 2 );
		expect( mutateRows.mock.calls[ 1 ][ 0 ] ).toBe( rows );
		expect( onReordered ).not.toHaveBeenCalled();
	} );

	it( 'reorders grid cards by dropping on another card', async () => {
		const request = deferred();
		mockApiFetch.mockReturnValueOnce( request.promise );
		const wrapper = createGridWrapper();
		const { mutateRows } = await renderReorder(
			{
				view: {
					type: 'grid',
					sort: null,
				},
			},
			{ wrapper }
		);

		await waitFor( () =>
			expect( useDraggable ).toHaveBeenCalledTimes( 3 )
		);
		expect( mockDragOverlayProps.dropAnimation ).toEqual(
			expect.any( Function )
		);

		const cards = wrapper.querySelectorAll( '.dataviews-view-grid__card' );
		expect( cards ).toHaveLength( 3 );
		expect( cards[ 0 ] ).toHaveClass( 'cortext-row-reorder-target' );
		expect( cards[ 1 ] ).toHaveClass( 'cortext-row-reorder-target' );
		expect( cards[ 2 ] ).toHaveClass( 'cortext-row-reorder-target' );
		expect(
			document.querySelectorAll( '.cortext-row-drop-indicator--card' )
		).toHaveLength( 3 );

		dragStart( 1 );
		await waitFor( () =>
			expect(
				document.querySelectorAll( '.cortext-row-drop-indicator--card' )
			).toHaveLength( 2 )
		);
		dragOver( itemDrop( 3 ), 1 );
		await waitFor( () =>
			expect( cards[ 2 ] ).toHaveStyle( {
				transform: 'translate3d(200px, -240px, 0)',
			} )
		);

		dragEnd( 1, itemDrop( 3 ) );

		expect( mutateRows ).toHaveBeenCalledTimes( 1 );
		expect( mutateRows.mock.calls[ 0 ][ 0 ].map( ( r ) => r.id ) ).toEqual(
			[ 2, 3, 1 ]
		);
		await act( async () => {
			request.resolve( { reseeded: false } );
			await request.promise;
		} );
	} );

	it( 'uses the focusable grid card as the keyboard drag activator', async () => {
		const onKeyDown = jest.fn( ( event ) => {
			if ( event.nativeEvent.code === 'Space' ) {
				event.preventDefault();
			}
		} );
		mockDraggableListeners = {
			onPointerDown: jest.fn(),
			onKeyDown,
		};
		mockDraggableAttributes = {
			role: 'gridcell',
			tabIndex: 0,
			'aria-disabled': false,
			'aria-roledescription': 'draggable item',
			'aria-describedby': 'drag-instructions',
		};
		const wrapper = createGridWrapper();
		const onGridKeyDown = jest.fn();
		wrapper.addEventListener( 'keydown', onGridKeyDown );

		await renderReorder(
			{
				view: {
					type: 'grid',
					sort: null,
				},
			},
			{ wrapper }
		);

		const cards = wrapper.querySelectorAll( '.dataviews-view-grid__card' );
		await waitFor( () =>
			expect(
				mockDraggableRefs[ 'row:1' ].setActivatorNodeRef
			).toHaveBeenCalledWith( cards[ 0 ] )
		);
		expect( cards[ 0 ] ).toHaveAttribute( 'role', 'gridcell' );
		expect( cards[ 0 ] ).toHaveAttribute( 'tabindex', '0' );
		expect( cards[ 0 ] ).toHaveAttribute(
			'aria-roledescription',
			'draggable item'
		);
		expect( cards[ 0 ] ).toHaveAttribute(
			'aria-describedby',
			'drag-instructions'
		);

		fireEvent.keyDown( cards[ 0 ], { code: 'ArrowRight' } );
		expect( onKeyDown ).toHaveBeenCalledTimes( 1 );
		expect( onGridKeyDown ).toHaveBeenCalledTimes( 1 );

		fireEvent.keyDown( cards[ 0 ], { code: 'Space' } );
		expect( onKeyDown ).toHaveBeenCalledTimes( 2 );
		expect( onGridKeyDown ).toHaveBeenCalledTimes( 1 );
		expect( document.body ).toHaveClass(
			'cortext-row-reorder-suppress-hover'
		);
	} );

	it( 'posts immediately when there is no explicit sort', async () => {
		const { onChangeView, onReordered } = await renderReorder();

		dragEnd( 1, gapDrop( 3, null, 3 ) );

		await waitFor( () =>
			expect( mockApiFetch ).toHaveBeenCalledTimes( 1 )
		);
		expect( mockApiFetch ).toHaveBeenCalledWith( {
			path: '/cortext/v1/documents/1/reorder',
			method: 'POST',
			data: {
				collection_id: 7,
				before_id: null,
				after_id: 3,
				current_sort: null,
			},
		} );
		expect( onChangeView ).not.toHaveBeenCalled();
		expect( onReordered ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'confirms before committing a reorder under an explicit sort', async () => {
		const request = deferred();
		mockApiFetch.mockReturnValueOnce( request.promise );
		const view = {
			type: 'table',
			sort: { field: 'title', direction: 'asc' },
		};
		const { onChangeView, mutateRows, onReordered, rerender } =
			await renderReorder( {
				view,
			} );

		dragEnd( 3, gapDrop( 0, 1, null ) );

		expect(
			screen.getByText(
				'Documents will stay where you dropped them, and the current sort will be cleared.'
			)
		).toBeInTheDocument();
		expect( mockApiFetch ).not.toHaveBeenCalled();
		expect( mutateRows ).not.toHaveBeenCalled();
		expect( onChangeView ).not.toHaveBeenCalled();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Keep this order' } )
		);

		// Confirming clears the sort, runs the optimistic reorder, and posts.
		await waitFor( () =>
			expect( mockApiFetch ).toHaveBeenCalledTimes( 1 )
		);
		expect( onChangeView ).toHaveBeenCalledWith( {
			type: 'table',
			sort: null,
		} );
		expect( mutateRows ).toHaveBeenCalledTimes( 1 );
		expect( mutateRows.mock.calls[ 0 ][ 0 ].map( ( r ) => r.id ) ).toEqual(
			[ 3, 1, 2 ]
		);
		expect( mockApiFetch.mock.calls[ 0 ][ 0 ].data ).toEqual( {
			collection_id: 7,
			before_id: 1,
			after_id: null,
			current_sort: { field: 'title', direction: 'asc' },
		} );

		await act( async () => {
			request.resolve( { reseeded: false } );
			await request.promise;
		} );
		// Server confirms before the parent has applied the cleared sort, so
		// the rows are not refreshed under the stale title sort.
		expect( onChangeView ).toHaveBeenCalledTimes( 1 );
		expect( onReordered ).not.toHaveBeenCalled();

		rerender( { view: { type: 'table', sort: null } } );
		await waitFor( () => expect( onReordered ).toHaveBeenCalledTimes( 1 ) );
	} );

	it( 'skips confirmation when there is no current sort', async () => {
		const view = {
			type: 'table',
			sort: null,
		};
		const { onChangeView } = await renderReorder( { view } );

		dragEnd( 3, gapDrop( 0, 1, null ) );

		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		await waitFor( () =>
			expect( mockApiFetch ).toHaveBeenCalledTimes( 1 )
		);
		expect( onChangeView ).not.toHaveBeenCalled();
		expect( mockApiFetch.mock.calls[ 0 ][ 0 ].data ).toEqual( {
			collection_id: 7,
			before_id: 1,
			after_id: null,
			current_sort: null,
		} );
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
	} );

	it( 'does nothing when clearing a field sort is cancelled', async () => {
		const view = {
			type: 'table',
			sort: { field: 'title', direction: 'asc' },
		};
		const { onChangeView } = await renderReorder( { view } );
		const renderedTableRows = document.querySelectorAll( 'tr' );

		dragEnd( 3, gapDrop( 0, 1, null ) );
		expect( renderedTableRows[ 0 ].style.transform ).toBe( '' );
		expect( renderedTableRows[ 1 ].style.transform ).toBe( '' );
		expect( renderedTableRows[ 2 ].style.transform ).toBe( '' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );

		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
		expect( onChangeView ).not.toHaveBeenCalled();
		expect( mockApiFetch ).not.toHaveBeenCalled();
		await waitFor( () =>
			expect( renderedTableRows[ 2 ].style.transform ).toBe( '' )
		);
		expect( renderedTableRows[ 2 ] ).not.toHaveClass(
			'cortext-row-reorder-target--displaced'
		);
	} );

	it( 'creates an error notice when the reorder request fails', async () => {
		mockApiFetch.mockRejectedValueOnce( new Error( 'Nope' ) );
		const { onReordered } = await renderReorder();

		dragEnd( 1, gapDrop( 3, null, 3 ) );

		await waitFor( () =>
			expect( mockCreateErrorNotice ).toHaveBeenCalledWith(
				"Couldn't move the document.",
				{
					id: 'cortext-row-reorder-failed',
					type: 'snackbar',
				}
			)
		);
		expect( onReordered ).not.toHaveBeenCalled();
	} );

	it( 'restores the sort when a confirmed reorder request fails', async () => {
		mockApiFetch.mockRejectedValueOnce( new Error( 'Nope' ) );
		const sort = { field: 'title', direction: 'asc' };
		const view = { type: 'table', sort };
		const { onChangeView, onReordered, mutateRows } = await renderReorder( {
			view,
		} );

		dragEnd( 3, gapDrop( 0, 1, null ) );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Keep this order' } )
		);

		await waitFor( () =>
			expect( mockCreateErrorNotice ).toHaveBeenCalledWith(
				"Couldn't move the document.",
				{
					id: 'cortext-row-reorder-failed',
					type: 'snackbar',
				}
			)
		);
		// onChangeView fires twice: first to clear the sort optimistically,
		// then to restore the original sort when the request rejects.
		expect( onChangeView ).toHaveBeenCalledTimes( 2 );
		expect( onChangeView.mock.calls[ 0 ][ 0 ].sort ).toBeNull();
		expect( onChangeView.mock.calls[ 1 ][ 0 ].sort ).toEqual( sort );
		// The reorder is rolled back too: first mutation applies the move,
		// second mutation restores the snapshot we took before it.
		expect( mutateRows ).toHaveBeenCalledTimes( 2 );
		expect( mutateRows.mock.calls[ 1 ][ 0 ] ).toBe( rows );
		expect( onReordered ).not.toHaveBeenCalled();
	} );

	it( 'does not bubble drag-handle pointer events to the block surface', async () => {
		const onPointerDown = jest.fn();
		const onParentPointerDown = jest.fn();
		mockDraggableListeners = { onPointerDown };

		await renderReorderInParent( { onPointerDown: onParentPointerDown } );

		fireEvent.pointerDown(
			screen.getByRole( 'button', { name: 'Reorder: One' } )
		);

		expect( onPointerDown ).toHaveBeenCalledTimes( 1 );
		expect( onParentPointerDown ).not.toHaveBeenCalled();
	} );

	it( 'suppresses row hover before dnd-kit starts dragging', async () => {
		mockDraggableListeners = { onPointerDown: jest.fn() };

		await renderReorder();

		fireEvent.pointerDown(
			screen.getByRole( 'button', { name: 'Reorder: One' } )
		);

		expect( document.body ).toHaveClass(
			'cortext-row-reorder-suppress-hover'
		);
		expect( document.body ).not.toHaveClass( 'cortext-row-dragging' );
	} );

	it( 'suppresses row hover in the row document', async () => {
		const iframe = document.createElement( 'iframe' );
		document.body.appendChild( iframe );
		const iframeDocument = iframe.contentDocument;
		mockDraggableListeners = { onPointerDown: jest.fn() };

		await renderReorder( {}, { ownerDocument: iframeDocument } );

		fireEvent.pointerDown(
			within( iframeDocument.body ).getByRole( 'button', {
				name: 'Reorder: One',
			} )
		);

		expect( iframeDocument.body ).toHaveClass(
			'cortext-row-reorder-suppress-hover'
		);
		expect( document.body ).not.toHaveClass(
			'cortext-row-reorder-suppress-hover'
		);
	} );

	it( 'captures the pointer on the drag handle before activation', async () => {
		mockDraggableListeners = { onPointerDown: jest.fn() };

		await renderReorder();

		const handle = screen.getByRole( 'button', { name: 'Reorder: One' } );
		handle.setPointerCapture = jest.fn();
		const event = new window.MouseEvent( 'pointerdown', {
			bubbles: true,
		} );
		Object.defineProperty( event, 'pointerId', { value: 42 } );

		fireEvent( handle, event );

		expect( handle.setPointerCapture ).toHaveBeenCalledWith( 42 );
	} );
} );
