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

	it( 'leaves an outline in a dragged card’s place and lifts its copy', async () => {
		renderLayout();
		const handle = screen.getByRole( 'button', {
			name: 'Move: Open task',
		} );
		const card = handle.closest( '.cortext-calendar__card' );
		fireEvent.keyDown( handle, { code: 'Space' } );

		await waitFor( () =>
			expect( card ).toHaveClass( 'cortext-drop-placeholder' )
		);
		// The board hides a card with this class.
		expect( card ).not.toHaveClass( 'is-dragging' );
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
} );
