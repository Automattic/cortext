/**
 * Tests for `src/components/board/BoardLayout.js`.
 */
import {
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from '@testing-library/react';

import BoardLayout from '../../../../src/components/board/BoardLayout';

const titleField = {
	id: 'title',
	label: 'Title',
	getValue: ( { item } ) => item.title,
	render: ( { item } ) => <span>{ item.title }</span>,
};
const statusField = {
	id: 'field-1',
	label: 'Status',
	cortextFieldType: 'select',
	cortextOptionGroups: [ { id: 'todo' } ],
	getValue: ( { item } ) => item.meta[ 'field-1' ] ?? null,
	render: ( { item } ) => <span>{ item.meta[ 'field-1' ] }</span>,
	elements: [
		{ value: 'Todo', label: 'Todo', group: 'todo' },
		{ value: 'Done', label: 'Done', group: 'done' },
	],
};
const notesField = {
	id: 'field-2',
	label: 'Notes',
	cortextFieldType: 'text',
	getValue: ( { item } ) => item.meta[ 'field-2' ] ?? null,
	render: ( { item } ) => <em>{ item.meta[ 'field-2' ] }</em>,
};
const fields = [ titleField, statusField, notesField ];
const rows = [
	{
		id: 1,
		title: 'Write spec',
		meta: { 'field-1': 'Todo', 'field-2': 'Draft' },
	},
	{ id: 2, title: 'Ship it', meta: { 'field-1': 'Done' } },
];

function renderBoard( props = {} ) {
	const onOpenRow = jest.fn();
	render(
		<BoardLayout
			view={ { fields: [ 'field-2' ], layout: {} } }
			layout={ {} }
			fields={ fields }
			rows={ rows }
			onOpenRow={ onOpenRow }
			{ ...props }
		/>
	);
	return onOpenRow;
}

describe( 'BoardLayout', () => {
	it( 'shows a column per option with its cards and count', () => {
		renderBoard();

		const todo = screen.getByRole( 'region', { name: 'Todo' } );
		expect( within( todo ).getByText( 'Write spec' ) ).toBeInTheDocument();
		expect(
			within( todo ).getByLabelText( '1 document' )
		).toBeInTheDocument();
		const done = screen.getByRole( 'region', { name: 'Done' } );
		expect( within( done ).getByText( 'Ship it' ) ).toBeInTheDocument();
	} );

	it( 'shows the chosen fields on cards and leaves empty ones off', () => {
		renderBoard();

		expect( screen.getByText( 'Draft' ) ).toBeInTheDocument();
		const done = screen.getByRole( 'region', { name: 'Done' } );
		expect( done.querySelector( '.cortext-board__card-field' ) ).toBeNull();
	} );

	it( 'does not open a row when Escape cancels its drag and the pointer lets go', async () => {
		const onOpenRow = renderBoard( { onMoveRow: jest.fn() } );
		const card = screen
			.getByRole( 'button', { name: 'Write spec' } )
			.closest( '.cortext-board__card' );
		const pointer = ( type, target, props = {} ) => {
			// jsdom has no PointerEvent, and dnd-kit asks for the main pointer.
			const event = new window.MouseEvent( type, {
				bubbles: true,
				button: 0,
				...props,
			} );
			Object.assign( event, { isPrimary: true, pointerType: 'mouse' } );
			fireEvent( target, event );
		};

		pointer( 'pointerdown', card );
		pointer( 'pointermove', document, { clientX: 20 } );
		await waitFor( () => expect( card ).toHaveClass( 'is-dragging' ) );
		fireEvent.keyDown( document, { key: 'Escape', code: 'Escape' } );
		await waitFor( () => expect( card ).not.toHaveClass( 'is-dragging' ) );
		// dnd-kit stops the click itself for 50ms.
		await new Promise( ( resolve ) => setTimeout( resolve, 80 ) );
		pointer( 'pointerup', card );
		fireEvent.click( card, { detail: 1 } );
		expect( onOpenRow ).not.toHaveBeenCalled();

		// The next click opens it.
		pointer( 'pointerdown', card );
		pointer( 'pointerup', card );
		fireEvent.click( card, { detail: 1 } );
		expect( onOpenRow ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'opens a row from its title or a click on the card', () => {
		const onOpenRow = renderBoard();

		fireEvent.click( screen.getByRole( 'button', { name: 'Write spec' } ) );
		expect( onOpenRow ).toHaveBeenCalledTimes( 1 );
		expect( onOpenRow ).toHaveBeenLastCalledWith( rows[ 0 ] );

		fireEvent.click( screen.getByText( 'Draft' ) );
		expect( onOpenRow ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'follows the Status groups when the board asks for them', () => {
		renderBoard( { layout: { statusColumns: 'groups' } } );

		expect(
			screen
				.getAllByRole( 'region' )
				.map( ( region ) => region.getAttribute( 'aria-label' ) )
		).toEqual( [ 'To-do', 'In progress', 'Done' ] );
	} );

	it( 'offers a handle to move cards only when cards can move', () => {
		renderBoard();
		expect(
			screen.queryByRole( 'button', { name: 'Move: Write spec' } )
		).toBeNull();
	} );

	it( 'keeps locked rows in place', () => {
		renderBoard( {
			onMoveRow: jest.fn(),
			rows: [ { ...rows[ 0 ], cortext_frozen: { by: 1 } }, rows[ 1 ] ],
		} );

		expect(
			screen.queryByRole( 'button', { name: 'Move: Write spec' } )
		).toBeNull();
		expect(
			screen.getByRole( 'button', { name: 'Move: Ship it' } )
		).toBeInTheDocument();
	} );

	it( 'renders each column’s New with the column’s value', () => {
		const renderNewRow = jest.fn( ( meta ) => (
			<button type="button">{ `New ${ JSON.stringify( meta ) }` }</button>
		) );
		renderBoard( { renderNewRow } );

		const done = screen.getByRole( 'region', { name: 'Done' } );
		expect(
			within( done ).getByRole( 'button', {
				name: 'New {"field-1":"Done"}',
			} )
		).toBeInTheDocument();
	} );

	it( 'leaves New off the columns the filters hide', () => {
		renderBoard( {
			renderNewRow: ( meta ) => (
				<button type="button">{ `New ${ JSON.stringify(
					meta
				) }` }</button>
			),
			filters: [
				{ field: 'field-1', operator: 'isAny', value: [ 'Todo' ] },
			],
		} );

		expect(
			within( screen.getByRole( 'region', { name: 'Todo' } ) ).getByRole(
				'button',
				{ name: /^New/ }
			)
		).toBeInTheDocument();
		expect(
			within(
				screen.getByRole( 'region', { name: 'Done' } )
			).queryByRole( 'button', { name: /^New/ } )
		).toBeNull();
	} );

	it( 'starts a group column’s New on the first option the filters allow', () => {
		const renderNewRow = jest.fn( () => null );
		renderBoard( {
			fields: [
				titleField,
				{
					...statusField,
					elements: [
						{ value: 'Todo', label: 'Todo', group: 'todo' },
						{
							value: 'Doing',
							label: 'Doing',
							group: 'in_progress',
						},
						{
							value: 'Review',
							label: 'Review',
							group: 'in_progress',
						},
						{ value: 'Done', label: 'Done', group: 'done' },
					],
				},
			],
			layout: { statusColumns: 'groups' },
			renderNewRow,
			filters: [
				{ field: 'field-1', operator: 'isAny', value: [ 'Review' ] },
			],
		} );

		expect( renderNewRow.mock.calls.map( ( [ meta ] ) => meta ) ).toEqual( [
			{ 'field-1': 'Review' },
		] );
	} );

	it( 'names a card without a title “(untitled)”', () => {
		renderBoard( {
			onMoveRow: jest.fn(),
			rows: [ { id: 3, title: '', meta: { 'field-1': 'Todo' } } ],
		} );

		expect(
			screen.getByRole( 'button', { name: '(untitled)' } )
		).toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Move: (untitled)' } )
		).toBeInTheDocument();
	} );

	it( 'asks for a property to group by when the collection has none', () => {
		renderBoard( { fields: [ titleField, notesField ] } );

		expect(
			screen.getByText(
				'Add a Status, Select or Multi-select property to sort cards into columns.'
			)
		).toBeInTheDocument();
		expect( screen.queryByRole( 'region' ) ).toBeNull();
	} );

	describe( 'when a column is only partly loaded', () => {
		const parts = {
			columns: { 'option:Todo': { loaded: 1, rest: 30, until: 0 } },
			kept: [],
			partsLoading: [],
			partsFailed: [],
			loadMore: jest.fn(),
		};
		const placed = [
			{ ...rows[ 0 ], position: 0 },
			{ ...rows[ 1 ], position: 1 },
			{
				id: 3,
				title: 'Just moved',
				meta: { 'field-1': 'Todo' },
				position: 80,
			},
		];
		const todo = () => screen.getByRole( 'region', { name: 'Todo' } );

		it( 'counts every card and loads more', () => {
			renderBoard( { rows: placed, parts } );

			// The third card's place is past the loaded part.
			expect(
				within( todo() ).getByLabelText( '31 documents' )
			).toBeInTheDocument();
			expect(
				within( todo() ).queryByText( 'Just moved' )
			).not.toBeInTheDocument();
			fireEvent.click(
				within( todo() ).getByRole( 'button', {
					name: 'Load more documents in Todo',
				} )
			);
			expect( parts.loadMore ).toHaveBeenCalledWith( 'option:Todo' );
			expect(
				screen.queryByRole( 'button', {
					name: 'Load more documents in Done',
				} )
			).not.toBeInTheDocument();
		} );

		it( 'shows a card just put there after what is missing', () => {
			renderBoard( { rows: placed, parts: { ...parts, kept: [ 3 ] } } );

			expect(
				within( todo() ).getByLabelText( '32 documents' )
			).toBeInTheDocument();
			const gap = todo().querySelector( '.cortext-board__gap' );
			const card = within( todo() )
				.getByText( 'Just moved' )
				.closest( '.cortext-board__card' );
			expect( gap.nextElementSibling ).toBe( card );
		} );

		it( 'keeps the focus in the column when the last part loads', () => {
			const board = ( shownParts ) => (
				<BoardLayout
					view={ { fields: [], layout: {} } }
					layout={ {} }
					fields={ fields }
					rows={ placed }
					parts={ shownParts }
					onOpenRow={ jest.fn() }
				/>
			);
			const { rerender } = render( board( parts ) );
			within( todo() )
				.getByRole( 'button', { name: 'Load more documents in Todo' } )
				.focus();
			rerender( board( { ...parts, columns: {} } ) );

			expect(
				within( todo() ).getByRole( 'button', { name: 'Write spec' } )
			).toHaveFocus();
		} );

		it( 'offers to try again when the rest fails', () => {
			renderBoard( {
				rows: placed,
				parts: { ...parts, partsFailed: [ 'option:Todo' ] },
			} );

			expect(
				within( todo() ).getByRole( 'button', { name: 'Retry' } )
			).toBeInTheDocument();
		} );
	} );
} );
