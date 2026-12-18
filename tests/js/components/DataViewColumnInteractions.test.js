import { act, fireEvent, render, waitFor } from '@testing-library/react';

let mockDndProps;
jest.mock( '@dnd-kit/core', () => {
	const { createElement } = require( '@wordpress/element' );

	return {
		...jest.requireActual( '@dnd-kit/core' ),
		__esModule: true,
		DndContext: ( props ) => {
			mockDndProps = props;
			return createElement( 'div', null, props.children );
		},
		DragOverlay: ( props ) =>
			createElement(
				'div',
				{ 'data-testid': 'drag-overlay' },
				props.children
			),
		PointerSensor: jest.fn(),
		pointerWithin: jest.fn(),
		useSensor: jest.fn( () => ( {} ) ),
		useSensors: jest.fn( ( ...sensors ) => sensors ),
		useDraggable: jest.fn( () => ( {
			attributes: {},
			listeners: {},
			setActivatorNodeRef: jest.fn(),
			setNodeRef: jest.fn(),
		} ) ),
		useDroppable: jest.fn( () => ( { setNodeRef: jest.fn() } ) ),
	};
} );

import DataViewColumnInteractions from '../../../src/components/DataViewColumnInteractions';

function createTableWrapper() {
	const wrapper = document.createElement( 'div' );
	wrapper.innerHTML = `
		<table class="dataviews-view-table">
			<colgroup>
				<col class="dataviews-view-table__col-scroll-fade" />
				<col class="dataviews-view-table__col-field" />
			</colgroup>
			<thead><tr><th>Field</th></tr></thead>
			<tbody>
				<tr><td>One</td></tr>
				<tr><td>Two</td></tr>
			</tbody>
		</table>
	`;
	document.body.appendChild( wrapper );
	return wrapper;
}

function firePointer( target, type, { pointerId, clientX, detail = 1 } ) {
	const event = new window.MouseEvent( type, {
		bubbles: true,
		button: 0,
		clientX,
		detail,
	} );
	Object.defineProperty( event, 'pointerId', { value: pointerId } );
	fireEvent( target, event );
}

afterEach( () => {
	document.body.innerHTML = '';
} );

describe( 'DataViewColumnInteractions', () => {
	it( 'clears imperative column widths when the persisted width is removed', async () => {
		const wrapper = createTableWrapper();
		const wrapperRef = { current: wrapper };
		const fields = [ { id: 'field-1', label: 'Field', type: 'text' } ];
		const view = {
			type: 'table',
			fields: [ 'field-1' ],
			layout: {
				styles: {
					'field-1': { width: 220 },
				},
			},
		};
		const { rerender } = render(
			<DataViewColumnInteractions
				wrapperRef={ wrapperRef }
				view={ view }
				fields={ fields }
				onChangeView={ jest.fn() }
			/>
		);
		const col = wrapper.querySelector( '.dataviews-view-table__col-field' );
		const scrollFadeCol = wrapper.querySelector(
			'.dataviews-view-table__col-scroll-fade'
		);
		const header = wrapper.querySelector( 'th' );
		const bodyCells = wrapper.querySelectorAll( 'td' );

		await waitFor( () => expect( col.style.width ).toBe( '220px' ) );
		expect( scrollFadeCol.style.width ).toBe( '' );
		expect( header.style.width ).toBe( '220px' );
		expect( header.style.maxWidth ).toBe( '220px' );
		for ( const cell of bodyCells ) {
			expect( cell.style.width ).toBe( '220px' );
			expect( cell.style.maxWidth ).toBe( '220px' );
		}

		// Live resizing may leave `width` or `maxWidth` on the column, header,
		// or cells.
		col.style.maxWidth = '220px';
		rerender(
			<DataViewColumnInteractions
				wrapperRef={ wrapperRef }
				view={ {
					...view,
					layout: { styles: {} },
				} }
				fields={ fields }
				onChangeView={ jest.fn() }
			/>
		);

		await waitFor( () => expect( col.style.width ).toBe( '' ) );
		expect( col.style.maxWidth ).toBe( '' );
		expect( header.style.width ).toBe( '' );
		expect( header.style.maxWidth ).toBe( '' );
		for ( const cell of bodyCells ) {
			expect( cell.style.width ).toBe( '' );
			expect( cell.style.maxWidth ).toBe( '' );
		}
	} );

	it( 'ignores resize events from unrelated pointers', async () => {
		const wrapper = createTableWrapper();
		const wrapperRef = { current: wrapper };
		const fields = [ { id: 'field-1', label: 'Field', type: 'text' } ];
		const view = {
			type: 'table',
			fields: [ 'field-1' ],
			layout: {
				styles: {
					'field-1': { width: 220 },
				},
			},
		};
		const onChangeView = jest.fn();

		render(
			<DataViewColumnInteractions
				wrapperRef={ wrapperRef }
				view={ view }
				fields={ fields }
				onChangeView={ onChangeView }
			/>
		);

		const header = wrapper.querySelector( 'th' );
		await waitFor( () => expect( header.style.width ).toBe( '220px' ) );
		const resizer = wrapper.querySelector( '.cortext-column-resizer' );

		firePointer( resizer, 'pointerdown', {
			pointerId: 1,
			clientX: 100,
		} );
		firePointer( document, 'pointermove', {
			pointerId: 2,
			clientX: 500,
		} );
		firePointer( document, 'pointerup', {
			pointerId: 2,
			clientX: 500,
		} );

		expect( header.style.width ).toBe( '220px' );
		expect( onChangeView ).not.toHaveBeenCalled();

		firePointer( document, 'pointermove', {
			pointerId: 1,
			clientX: 140,
		} );
		expect( header.style.width ).toBe( '260px' );

		firePointer( document, 'pointerup', {
			pointerId: 1,
			clientX: 140,
		} );
		expect( onChangeView ).toHaveBeenCalledTimes( 1 );
		expect(
			onChangeView.mock.calls[ 0 ][ 0 ].layout.styles[ 'field-1' ].width
		).toBe( 260 );
	} );
} );

describe( 'DataViewColumnInteractions column drag', () => {
	const COLUMN_WIDTH = 100;
	const fields = [
		{ id: 'author', label: 'Author', type: 'text' },
		{ id: 'notes', label: 'Notes', type: 'text' },
		{ id: 'status', label: 'Status', type: 'text' },
	];
	const view = {
		type: 'table',
		fields: [ 'author', 'notes', 'status' ],
		layout: {},
	};

	function placeAt( el, left, top, height ) {
		el.getBoundingClientRect = () => ( {
			left,
			right: left + COLUMN_WIDTH,
			width: COLUMN_WIDTH,
			top,
			bottom: top + height,
			height,
			x: left,
			y: top,
		} );
	}

	function createColumnsTable() {
		const wrapper = document.createElement( 'div' );
		wrapper.innerHTML = `
			<table class="dataviews-view-table has-compact-density">
				<thead><tr>
					<th id="author-header"><span>Author</span></th>
					<th><span>Notes</span></th>
					<th><span>Status</span></th>
				</tr></thead>
				<tbody>
					<tr><td><span>A1</span></td><td><span>N1</span></td><td><span>S1</span></td></tr>
					<tr><td><span>A2</span></td><td><span>N2</span></td><td><span>S2</span></td></tr>
				</tbody>
				<tfoot>
					<tr><td><span>2 values</span></td><td></td><td></td></tr>
				</tfoot>
			</table>
		`;
		document.body.appendChild( wrapper );
		placeAt( wrapper.querySelector( 'table' ), 0, 0, 120 );
		wrapper.querySelectorAll( 'tr' ).forEach( ( row, rowIndex ) => {
			Array.from( row.children ).forEach( ( cell, index ) =>
				placeAt( cell, index * COLUMN_WIDTH, rowIndex * 40, 40 )
			);
		} );
		return wrapper;
	}

	const column = ( wrapper, index ) =>
		Array.from(
			wrapper.querySelectorAll( `tr > :nth-child(${ index + 1 })` )
		);

	async function renderColumns( onChangeView = jest.fn() ) {
		const wrapper = createColumnsTable();
		const utils = render(
			<DataViewColumnInteractions
				wrapperRef={ { current: wrapper } }
				view={ view }
				fields={ fields }
				onChangeView={ onChangeView }
			/>
		);
		await waitFor( () =>
			expect(
				wrapper.querySelectorAll( '.cortext-column-drag-handle' )
			).toHaveLength( 3 )
		);
		return { ...utils, wrapper, onChangeView };
	}

	const authorDrag = {
		active: {
			id: 'column:author',
			data: { current: { fieldId: 'author', index: 0, label: 'Author' } },
		},
	};
	const dragTo = ( clientX ) => ( {
		...authorDrag,
		activatorEvent: { clientX: 10 },
		delta: { x: clientX - 10, y: 0 },
	} );

	it( 'carries the column\u2019s rows in view in its copy', async () => {
		const { getByTestId } = await renderColumns();
		const innerHeight = window.innerHeight;
		// Only the first row shows below the header.
		window.innerHeight = 70;
		try {
			act( () => mockDndProps.onDragStart( authorDrag ) );
		} finally {
			window.innerHeight = innerHeight;
		}

		const copy = getByTestId( 'drag-overlay' ).querySelector(
			'.cortext-column-drag-copy'
		);
		const copiedCells = copy.querySelectorAll( 'tbody td:not([hidden])' );
		expect( copiedCells ).toHaveLength( 1 );
		expect( copiedCells[ 0 ] ).toHaveTextContent( 'A1' );
		expect( copiedCells[ 0 ].parentElement ).toHaveStyle( {
			height: '40px',
		} );
		expect( copy ).not.toHaveTextContent( 'N1' );
	} );

	it( 'drags a copy of the header and leaves an outline where the column lands', async () => {
		const { wrapper, getByTestId } = await renderColumns();

		act( () => mockDndProps.onDragStart( authorDrag ) );

		const copy = getByTestId( 'drag-overlay' ).querySelector(
			'.cortext-drag-lift.cortext-column-drag-copy'
		);
		const copiedHeader = copy.querySelector(
			'table.dataviews-view-table.has-compact-density thead > tr > th:not([hidden])'
		);
		expect( copiedHeader ).toHaveTextContent( 'Author' );
		expect(
			copiedHeader.querySelector(
				'.cortext-column-drag-handle, .cortext-column-resizer'
			)
		).toBeNull();
		expect( copiedHeader ).not.toHaveAttribute( 'id' );
		expect(
			copiedHeader.classList.contains( 'cortext-column-drag-source' )
		).toBe( false );
		// Author is the first column, so only a cell after it is copied.
		expect( copy.querySelectorAll( 'th[hidden]' ) ).toHaveLength( 1 );

		const authorCells = column( wrapper, 0 );
		for ( const cell of authorCells ) {
			expect( cell ).toHaveClass( 'cortext-column-drag-source' );
		}
		// The outline runs from the header down to the footer.
		expect(
			authorCells[ 0 ].style.getPropertyValue(
				'--cortext-column-drop-height'
			)
		).toBe( '160px' );

		// Past the middle of Status: Author would land last, and the
		// columns it passes slide over by its width, rows and footer
		// included.
		act( () => mockDndProps.onDragMove( dragTo( 260 ) ) );
		for ( const cell of authorCells ) {
			expect( cell.style.transform ).toBe( 'translateX(200px)' );
		}
		for ( const cell of [
			...column( wrapper, 1 ),
			...column( wrapper, 2 ),
		] ) {
			expect( cell.style.transform ).toBe( 'translateX(-100px)' );
		}

		// Back over Notes: Status returns to its place.
		act( () => mockDndProps.onDragMove( dragTo( 160 ) ) );
		expect( authorCells[ 0 ].style.transform ).toBe( 'translateX(100px)' );
		expect( column( wrapper, 1 )[ 1 ].style.transform ).toBe(
			'translateX(-100px)'
		);
		expect( column( wrapper, 2 )[ 1 ].style.transform ).toBe( '' );
	} );

	it( 'keeps the cells in place until the table renders the saved order', async () => {
		const { wrapper, onChangeView } = await renderColumns();
		const [ authorHeader, notesHeader, statusHeader ] =
			wrapper.querySelectorAll( 'th' );
		const authorCells = column( wrapper, 0 );
		const notesCells = column( wrapper, 1 );

		act( () => mockDndProps.onDragStart( authorDrag ) );
		act( () => mockDndProps.onDragMove( dragTo( 160 ) ) );
		// Without motion the drop lands at once.
		act( () => mockDndProps.onDragEnd( dragTo( 160 ) ) );

		expect( onChangeView ).toHaveBeenCalledTimes( 1 );
		expect( onChangeView.mock.calls[ 0 ][ 0 ].fields ).toEqual( [
			'notes',
			'author',
			'status',
		] );
		// The header shows its content again, still at its new place.
		for ( const cell of authorCells ) {
			expect( cell ).not.toHaveClass( 'cortext-column-drag-source' );
			expect( cell.style.transform ).toBe( 'translateX(100px)' );
		}
		expect(
			authorHeader.style.getPropertyValue(
				'--cortext-column-drop-height'
			)
		).toBe( '' );
		expect( notesHeader.style.transform ).toBe( 'translateX(-100px)' );

		// The table renders the new order, as DataViews does: it moves the
		// cells, which are keyed by field.
		act( () => {
			wrapper.querySelectorAll( 'tr' ).forEach( ( row ) => {
				row.insertBefore( row.children[ 1 ], row.children[ 0 ] );
			} );
		} );

		await waitFor( () =>
			expect( authorHeader.style.transform ).toBe( '' )
		);
		for ( const cell of [ ...authorCells, ...notesCells ] ) {
			expect( cell.style.transform ).toBe( '' );
			expect( cell ).not.toHaveClass( 'cortext-column-reorder-preview' );
		}
		expect( Array.from( wrapper.querySelectorAll( 'th' ) ) ).toEqual( [
			notesHeader,
			authorHeader,
			statusHeader,
		] );
	} );

	it( 'puts the column back when it is dropped on its own place', async () => {
		const { wrapper, onChangeView } = await renderColumns();

		act( () => mockDndProps.onDragStart( authorDrag ) );
		act( () => mockDndProps.onDragMove( dragTo( 160 ) ) );
		act( () => mockDndProps.onDragMove( dragTo( 30 ) ) );
		act( () => mockDndProps.onDragEnd( dragTo( 30 ) ) );

		expect( onChangeView ).not.toHaveBeenCalled();
		for ( const cell of wrapper.querySelectorAll( 'th, td' ) ) {
			expect( cell ).not.toHaveClass( 'cortext-column-drag-source' );
			expect( cell ).not.toHaveClass( 'cortext-column-reorder-preview' );
			expect( cell.style.transform ).toBe( '' );
		}
	} );

	it( 'puts the column back when the drag is cancelled', async () => {
		const { wrapper, onChangeView } = await renderColumns();

		act( () => mockDndProps.onDragStart( authorDrag ) );
		act( () => mockDndProps.onDragMove( dragTo( 260 ) ) );
		act( () => mockDndProps.onDragCancel( authorDrag ) );

		expect( onChangeView ).not.toHaveBeenCalled();
		for ( const cell of wrapper.querySelectorAll( 'th, td' ) ) {
			expect( cell ).not.toHaveClass( 'cortext-column-drag-source' );
			expect( cell.style.transform ).toBe( '' );
		}
	} );

	it( 'follows the table when it scrolls sideways under a still pointer', async () => {
		const { wrapper } = await renderColumns();
		const table = wrapper.querySelector( 'table' );

		act( () => mockDndProps.onDragStart( authorDrag ) );
		act( () => mockDndProps.onDragMove( dragTo( 160 ) ) );
		expect( wrapper.querySelector( 'th' ).style.transform ).toBe(
			'translateX(100px)'
		);

		// The table scrolls 100px to the left: the pointer is now over
		// Status's right half. The drag library counts the scroll in the
		// drag's delta.
		placeAt( table, -100, 0, 120 );
		act( () => mockDndProps.onDragMove( dragTo( 260 ) ) );
		expect( wrapper.querySelector( 'th' ).style.transform ).toBe(
			'translateX(200px)'
		);
	} );

	it( 'announces columns by name and where they would land', async () => {
		await renderColumns();
		const { announcements } = mockDndProps.accessibility;

		act( () => mockDndProps.onDragStart( authorDrag ) );
		expect( announcements.onDragStart( authorDrag ) ).toBe(
			'Picked up Author.'
		);

		act( () => mockDndProps.onDragMove( dragTo( 260 ) ) );
		expect( announcements.onDragMove( authorDrag ) ).toBe(
			'Author would go to position 3 of 3.'
		);
		// Nothing new to say while the place stays the same.
		expect( announcements.onDragMove( authorDrag ) ).toBeUndefined();

		// What the drop does is what is said, wherever the pointer is.
		act( () => mockDndProps.onDragEnd( dragTo( 260 ) ) );
		expect( announcements.onDragEnd( authorDrag ) ).toBe(
			'Author was moved to position 3 of 3.'
		);
	} );

	it( 'says the column was put back when it lands on its own place', async () => {
		await renderColumns();
		const { announcements } = mockDndProps.accessibility;

		act( () => mockDndProps.onDragStart( authorDrag ) );
		act( () => mockDndProps.onDragEnd( dragTo( 20 ) ) );
		expect( announcements.onDragEnd( authorDrag ) ).toBe(
			'Author was put back.'
		);
	} );
} );
