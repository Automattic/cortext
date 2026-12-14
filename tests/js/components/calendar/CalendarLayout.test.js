/**
 * Tests for `src/components/calendar/CalendarLayout.js`.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import CalendarLayout from '../../../../src/components/calendar/CalendarLayout';

jest.mock( '@wordpress/a11y', () => ( { speak: jest.fn() } ) );
jest.mock( '../../../../src/utils/siteDay', () => ( {
	...jest.requireActual( '../../../../src/utils/siteDay' ),
	siteToday: () => '2026-12-10',
} ) );

const titleField = {
	id: 'title',
	label: 'Title',
	getValue: ( { item } ) => item.title,
	render: ( { item } ) => <span>{ item.title }</span>,
};
const dueField = {
	id: 'field-1',
	label: 'Due',
	type: 'date',
	getValue: ( { item } ) => item.meta[ 'field-1' ] ?? null,
};
const createdField = {
	id: 'created_at',
	label: 'Created',
	type: 'datetime',
	editable: false,
	getValue: ( { item } ) => item.created_at,
};
const fields = [ titleField, dueField, createdField ];
const rows = [
	{
		id: 1,
		title: 'Open task',
		status: 'private',
		meta: { 'field-1': '2026-12-08' },
	},
	{
		id: 2,
		title: 'Archived task',
		status: 'crtxt_archived',
		meta: { 'field-1': '2026-12-09' },
	},
	{
		id: 3,
		title: 'Locked task',
		status: 'private',
		cortext_frozen: true,
		meta: { 'field-1': '2026-12-09' },
	},
];

function renderLayout( props = {} ) {
	const renderNewRow = jest.fn( ( presetMeta, label ) => (
		<button type="button" data-meta={ JSON.stringify( presetMeta ) }>
			{ label }
		</button>
	) );
	render(
		<CalendarLayout
			view={ { fields: [], layout: {} } }
			layout={ {} }
			fields={ fields }
			rows={ rows }
			onMoveRow={ jest.fn() }
			renderNewRow={ renderNewRow }
			{ ...props }
		/>
	);
	return renderNewRow;
}

describe( 'CalendarLayout', () => {
	it( 'moves rows that can be edited and leaves locked ones', () => {
		renderLayout();

		expect(
			screen.getByRole( 'button', { name: 'Move: Open task' } )
		).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Move: Archived task' } )
		).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Move: Locked task' } )
		).not.toBeInTheDocument();
	} );

	it( 'leaves rows the user can’t edit in place, and closed', () => {
		renderLayout( {
			onOpenRow: jest.fn(),
			rows: [ { ...rows[ 0 ], cortext_can_edit: false } ],
		} );

		expect( screen.getByText( 'Open task' ) ).toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: /Open task/ } )
		).not.toBeInTheDocument();
	} );

	it( 'creates rows on a day with its date', () => {
		renderLayout();

		const button = screen.getByRole( 'button', {
			name: 'New document on Thursday, December 10',
		} );
		expect( JSON.parse( button.dataset.meta ) ).toEqual( {
			'field-1': '2026-12-10',
		} );
	} );

	it( 'offers no day the view’s filters would hide a new row on', () => {
		renderLayout( {
			filters: [
				{ field: 'field-1', operator: 'after', value: '2026-12-15' },
			],
		} );

		expect(
			screen.queryByRole( 'button', {
				name: 'New document on Thursday, December 10',
			} )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'button', {
				name: 'New document on Wednesday, December 16',
			} )
		).toBeInTheDocument();
	} );

	it( 'neither moves nor creates by Created', () => {
		const renderNewRow = renderLayout( {
			layout: { dateField: 'created_at' },
			rows: rows.map( ( row ) => ( {
				...row,
				created_at: '2026-12-03T10:00:00+00:00',
			} ) ),
		} );

		expect(
			screen.queryByRole( 'button', { name: 'Move: Open task' } )
		).not.toBeInTheDocument();
		expect( renderNewRow ).not.toHaveBeenCalled();
	} );

	it( 'holds a dragged card’s place with the board’s outline and lifts its copy', async () => {
		renderLayout();
		const handle = screen.getByRole( 'button', {
			name: 'Move: Open task',
		} );
		const card = handle.closest( '.cortext-calendar__card' );
		fireEvent.keyDown( handle, { code: 'Space' } );

		await waitFor( () => expect( card ).toHaveClass( 'is-dragging' ) );
		expect( card.closest( '.cortext-calendar__item' ) ).not.toBeVisible();
		const outline = document.querySelectorAll(
			'.cortext-board__drop-placeholder'
		);
		expect( outline ).toHaveLength( 1 );
		expect(
			document.querySelector(
				'.cortext-drag-lift .cortext-calendar__card'
			)
		).toHaveTextContent( 'Open task' );
	} );

	it( 'shows the calendar read-only without `onMoveRow`', () => {
		renderLayout( { onMoveRow: undefined } );

		expect(
			screen.queryByRole( 'button', { name: 'Move: Open task' } )
		).not.toBeInTheDocument();
	} );

	it( 'stretches a card from its ends with the arrow keys', () => {
		const onMoveRow = jest.fn();
		renderLayout( { onMoveRow } );

		fireEvent.keyDown(
			screen.getByRole( 'button', { name: 'End of Open task' } ),
			{ key: 'ArrowRight' }
		);
		expect( onMoveRow ).toHaveBeenLastCalledWith(
			expect.objectContaining( { id: 1 } ),
			'field-1',
			'2026-12-08/2026-12-09'
		);

		fireEvent.keyDown(
			screen.getByRole( 'button', { name: 'Start of Open task' } ),
			{ key: 'ArrowUp' }
		);
		expect( onMoveRow ).toHaveBeenLastCalledWith(
			expect.objectContaining( { id: 1 } ),
			'field-1',
			'2026-12-01/2026-12-08'
		);
		expect(
			screen.queryByRole( 'button', { name: 'End of Locked task' } )
		).not.toBeInTheDocument();
	} );

	it( 'opens rows that can’t move from the hours', () => {
		const onOpenRow = jest.fn();
		renderLayout( {
			layout: { dateField: 'created_at', scale: 'week' },
			onOpenRow,
			rows: rows.map( ( row ) => ( {
				...row,
				created_at: '2026-12-08T10:00:00+00:00',
			} ) ),
		} );

		fireEvent.click( screen.getByRole( 'button', { name: 'Open task' } ) );
		expect( onOpenRow ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 1 } )
		);
	} );

	it( 'tells how the keys move a row on the hours', () => {
		const when = {
			id: 'field-9',
			label: 'When',
			type: 'datetime',
			getValue: ( { item } ) => item.meta[ 'field-9' ] ?? null,
		};
		renderLayout( {
			fields: [ ...fields, when ],
			layout: { dateField: 'field-9', scale: 'week' },
			rows: [
				{
					id: 1,
					title: 'Standup',
					status: 'private',
					meta: {
						'field-9':
							'2026-12-08T09:00:00+00:00/2026-12-08T09:30:00+00:00',
					},
				},
			],
		} );

		expect(
			screen.getByRole( 'button', { name: 'Move: Standup' } )
		).toHaveAccessibleDescription(
			expect.stringContaining( 'a quarter of an hour' )
		);
		expect(
			screen.getByRole( 'button', { name: 'End of Standup' } )
		).toHaveAccessibleDescription(
			expect.stringContaining( 'change when it ends' )
		);
	} );

	it( 'creates a row over the days dragged across, cards or not', () => {
		const onCreateRow = jest.fn();
		renderLayout( { onCreateRow } );
		const dayCell = ( day ) =>
			document.querySelector( `[data-day="${ day }"]` );
		const pointer = ( type, target ) =>
			fireEvent(
				target,
				new window.MouseEvent( type, { bubbles: true, button: 0 } )
			);
		// The pointer lets go over a card, which sits over the day's cell.
		const card = document.querySelector( '.cortext-calendar__card' );
		document.elementsFromPoint = jest.fn( () => [
			card,
			dayCell( '2026-12-11' ),
		] );

		pointer( 'pointerdown', dayCell( '2026-12-08' ) );
		pointer( 'pointermove', dayCell( '2026-12-08' ) );
		pointer( 'pointerup', dayCell( '2026-12-08' ) );

		expect( onCreateRow ).toHaveBeenCalledWith( {
			'field-1': '2026-12-08/2026-12-11',
		} );
		delete document.elementsFromPoint;
	} );

	describe( 'after Escape cancels a drag', () => {
		const pointer = ( type, target, at = {} ) =>
			fireEvent(
				target,
				new window.MouseEvent( type, {
					bubbles: true,
					button: 0,
					...at,
				} )
			);
		const when = {
			id: 'field-9',
			label: 'When',
			type: 'datetime',
			getValue: ( { item } ) => item.meta[ 'field-9' ] ?? null,
		};
		const onHours = {
			fields: [ ...fields, when ],
			layout: { dateField: 'field-9', scale: 'week' },
			rows: [
				{
					id: 1,
					title: 'Standup',
					status: 'private',
					meta: {
						'field-9':
							'2026-12-08T09:00:00+00:00/2026-12-08T09:30:00+00:00',
					},
				},
			],
		};
		// Presses on `target`, moves, presses Escape if asked and lets go.
		const drag = ( target, escape ) => {
			pointer( 'pointerdown', target );
			pointer( 'pointermove', target, { clientX: 5, clientY: 96 } );
			if ( escape ) {
				fireEvent.keyDown( target, { key: 'Escape' } );
			}
			pointer( 'pointerup', target, { clientX: 5, clientY: 96 } );
		};

		afterEach( () => {
			delete document.elementsFromPoint;
		} );

		it( 'does not open the row when the pointer lets go', async () => {
			const onOpenRow = jest.fn();
			renderLayout( { onOpenRow } );
			const card = screen
				.getByRole( 'button', { name: 'Open task' } )
				.closest( '.cortext-calendar__card' );
			// jsdom has no PointerEvent, and dnd-kit asks for the main pointer.
			const down = new window.MouseEvent( 'pointerdown', {
				bubbles: true,
				button: 0,
			} );
			Object.assign( down, { isPrimary: true, pointerType: 'mouse' } );
			fireEvent( card, down );
			pointer( 'pointermove', document, { clientX: 20 } );
			await waitFor( () => expect( card ).toHaveClass( 'is-dragging' ) );
			fireEvent.keyDown( document, { key: 'Escape', code: 'Escape' } );
			await waitFor( () =>
				expect( card ).not.toHaveClass( 'is-dragging' )
			);
			// dnd-kit stops the click itself for 50ms.
			await new Promise( ( resolve ) => setTimeout( resolve, 80 ) );
			fireEvent.click( card, { detail: 1 } );
			expect( onOpenRow ).not.toHaveBeenCalled();

			pointer( 'pointerdown', card );
			fireEvent.click( card, { detail: 1 } );
			expect( onOpenRow ).toHaveBeenCalledTimes( 1 );
		} );

		it.each( [
			[ false, 1 ],
			[ true, 0 ],
		] )(
			'keeps a stretched card’s dates (Escape: %s)',
			( escape, calls ) => {
				const onMoveRow = jest.fn();
				renderLayout( { onMoveRow } );
				document.elementsFromPoint = () => [
					document.querySelector( '[data-day="2026-12-11"]' ),
				];
				drag(
					screen.getByRole( 'button', { name: 'End of Open task' } ),
					escape
				);
				expect( onMoveRow ).toHaveBeenCalledTimes( calls );
				expect(
					document.querySelector( '.is-drop-target' )
				).not.toBeInTheDocument();
			}
		);

		it.each( [
			[ false, 1 ],
			[ true, 0 ],
		] )(
			'creates nothing over the days (Escape: %s)',
			( escape, calls ) => {
				const onCreateRow = jest.fn();
				renderLayout( { onCreateRow } );
				document.elementsFromPoint = () => [
					document.querySelector( '[data-day="2026-12-11"]' ),
				];
				drag(
					document.querySelector( '[data-day="2026-12-08"]' ),
					escape
				);
				expect( onCreateRow ).toHaveBeenCalledTimes( calls );
			}
		);

		it.each( [
			[ false, 1 ],
			[ true, 0 ],
		] )(
			'keeps a row’s hours and creates nothing on them (Escape: %s)',
			( escape, calls ) => {
				const onMoveRow = jest.fn();
				const onCreateRow = jest.fn();
				renderLayout( { ...onHours, onMoveRow, onCreateRow } );
				drag(
					document.querySelector( '.cortext-calendar__event-body' ),
					escape
				);
				expect( onMoveRow ).toHaveBeenCalledTimes( calls );
				drag(
					document.querySelector(
						'.cortext-calendar__hour-column[data-day="2026-12-09"]'
					),
					escape
				);
				expect( onCreateRow ).toHaveBeenCalledTimes( calls );
			}
		);
	} );
} );
