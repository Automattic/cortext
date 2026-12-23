/**
 * Tests for `src/components/calendar/CalendarView.js`.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { getSettings, setSettings } from '@wordpress/date';

import CalendarView from '../../../../src/components/calendar/CalendarView';

jest.mock( '../../../../src/utils/siteDay', () => ( {
	...jest.requireActual( '../../../../src/utils/siteDay' ),
	siteToday: () => '2026-12-10',
} ) );

const defaultSettings = getSettings();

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
	render: ( { item } ) => <span>{ item.meta[ 'field-1' ] }</span>,
};
const typeField = {
	id: 'field-2',
	label: 'Type',
	type: 'text',
	getValue: ( { item } ) => item.meta[ 'field-2' ] ?? null,
	render: ( { item } ) => <em>{ item.meta[ 'field-2' ] }</em>,
};
const createdField = {
	id: 'created_at',
	label: 'Created',
	type: 'datetime',
	editable: false,
	getValue: ( { item } ) => item.created_at,
};
const fields = [ titleField, dueField, typeField, createdField ];
const meetingField = {
	id: 'field-9',
	label: 'When',
	type: 'datetime',
	getValue: ( { item } ) => item.meta[ 'field-9' ] ?? null,
};

function row( id, title, due, extra = {} ) {
	return { id, title, meta: { 'field-1': due, ...extra } };
}

function renderCalendar( props = {} ) {
	const onChangeSettings = jest.fn();
	const onOpenRow = jest.fn();
	render(
		<CalendarView
			view={ { fields: [ 'field-2' ], layout: {} } }
			layout={ {} }
			fields={ fields }
			rows={ [] }
			onOpenRow={ onOpenRow }
			onChangeSettings={ onChangeSettings }
			{ ...props }
		/>
	);
	return { onChangeSettings, onOpenRow };
}

function week( label ) {
	return screen.getByRole( 'group', { name: `Week of ${ label }` } );
}

describe( 'CalendarView', () => {
	beforeEach( () =>
		setSettings( {
			...defaultSettings,
			l10n: { ...defaultSettings.l10n, startOfWeek: 1 },
		} )
	);
	afterEach( () => setSettings( defaultSettings ) );

	it( 'opens on this month with weeks starting on the site’s day', () => {
		renderCalendar();

		expect(
			screen.getByRole( 'heading', { name: 'December 2026' } )
		).toBeInTheDocument();
		expect( week( 'Monday, November 30' ) ).toBeInTheDocument();
		expect( week( 'Monday, December 28' ) ).toBeInTheDocument();
	} );

	it( 'puts cards on their days with the view’s properties', () => {
		const { onOpenRow } = renderCalendar( {
			rows: [
				row( 1, 'Write spec', '2026-12-08', { 'field-2': 'Docs' } ),
				row( 2, 'Launch', '2026-12-09/2026-12-15' ),
			],
		} );

		const spec = screen.getByText( 'Write spec' );
		expect(
			within( week( 'Monday, December 7' ) ).getByText( 'Write spec' )
		).toBe( spec );
		expect( screen.getByText( 'Docs' ) ).toBeInTheDocument();
		expect( screen.getByText( 'Tuesday, December 8' ) ).toBeInTheDocument();

		// A range that crosses weeks shows in both, and says where it runs.
		expect(
			within( week( 'Monday, December 7' ) ).getByText( 'Launch' )
		).toBeInTheDocument();
		expect(
			within( week( 'Monday, December 14' ) ).getByText( 'Launch' )
		).toBeInTheDocument();
		expect(
			screen.getAllByText(
				'Wednesday, December 9 to Tuesday, December 15'
			)
		).toHaveLength( 2 );

		fireEvent.click( spec );
		expect( onOpenRow ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 1 } )
		);
	} );

	it( 'lists the rest of a full day behind "more"', async () => {
		renderCalendar( {
			rows: [ 1, 2, 3, 4, 5 ].map( ( id ) =>
				row( id, `Task ${ id }`, '2026-12-10' )
			),
		} );

		expect( screen.queryByText( 'Task 3' ) ).not.toBeInTheDocument();
		fireEvent.click(
			screen.getByRole( 'button', {
				name: '3 more on Thursday, December 10',
			} )
		);
		expect(
			await screen.findByRole( 'heading', {
				name: 'Thursday, December 10',
			} )
		).toBeInTheDocument();
		expect( screen.getByText( 'Task 5' ) ).toBeInTheDocument();
		// Let the popover settle its position.
		await act( () => Promise.resolve() );
	} );

	it( 'moves between months and back to today', () => {
		renderCalendar();

		fireEvent.click( screen.getByRole( 'button', { name: 'Next month' } ) );
		expect(
			screen.getByRole( 'heading', { name: 'January 2027' } )
		).toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Today' } ) );
		expect(
			screen.getByRole( 'heading', { name: 'December 2026' } )
		).toBeInTheDocument();
	} );

	it( 'shows a week and saves the scale', () => {
		const { onChangeSettings } = renderCalendar( {
			layout: { scale: 'week' },
		} );

		expect(
			screen.getByRole( 'heading', { name: 'Dec 7 – Dec 13, 2026' } )
		).toBeInTheDocument();
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Previous week' } )
		);
		expect(
			screen.getByRole( 'heading', { name: 'Nov 30 – Dec 6, 2026' } )
		).toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Month' } ) );
		expect( onChangeSettings ).toHaveBeenCalledWith( { scale: 'month' } );
	} );

	it( 'keeps rows without a date in a panel', () => {
		renderCalendar( {
			rows: [
				row( 1, 'Someday', null ),
				row( 2, 'Today', '2026-12-10' ),
			],
		} );

		expect( screen.queryByText( 'Someday' ) ).not.toBeInTheDocument();
		const toggle = screen.getByRole( 'button', {
			name: '1 without a date',
		} );
		expect( toggle ).toHaveAttribute( 'aria-expanded', 'false' );
		fireEvent.click( toggle );
		const panel = screen.getByRole( 'region', { name: 'Without a date' } );
		expect( within( panel ).getByText( 'Someday' ) ).toBeInTheDocument();
	} );

	it( 'shows short times on cards', () => {
		const when = {
			id: 'field-9',
			label: 'When',
			type: 'datetime',
			getValue: ( { item } ) => item.meta[ 'field-9' ] ?? null,
		};
		const rows = [
			{
				id: 1,
				title: 'Standup',
				meta: { 'field-9': '2026-12-08T14:30:00+00:00' },
			},
			{
				id: 2,
				title: 'Lunch',
				meta: { 'field-9': '2026-12-08T12:00:00+00:00' },
			},
		];
		renderCalendar( {
			fields: [ ...fields, when ],
			layout: { dateField: 'field-9' },
			rows,
		} );
		expect( screen.getByText( '2:30 PM' ) ).toBeInTheDocument();
		expect( screen.getByText( '12 PM' ) ).toBeInTheDocument();
	} );

	it( 'shows 24 hour times when the property does', () => {
		renderCalendar( {
			fields: [
				...fields,
				{
					id: 'field-9',
					label: 'When',
					type: 'datetime',
					cortextFormat: { hour12: false },
					getValue: ( { item } ) => item.meta[ 'field-9' ] ?? null,
				},
			],
			layout: { dateField: 'field-9' },
			rows: [
				{
					id: 1,
					title: 'Standup',
					meta: { 'field-9': '2026-12-08T14:30:00+00:00' },
				},
			],
		} );
		expect( screen.getByText( '14:30' ) ).toBeInTheDocument();
	} );

	it( 'places rows by the date the view picks', () => {
		renderCalendar( {
			layout: { dateField: 'created_at' },
			rows: [
				{
					...row( 1, 'Old note', '2026-12-01' ),
					created_at: '2026-12-03T12:00:00+00:00',
				},
			],
		} );

		expect(
			screen.getByText( 'Thursday, December 3' )
		).toBeInTheDocument();
	} );

	it( 'hides weekends when the view does', () => {
		renderCalendar( { layout: { weekends: false } } );

		expect( screen.queryByText( 'Sat' ) ).not.toBeInTheDocument();
		expect( screen.getByText( 'Fri' ) ).toBeInTheDocument();
		expect( week( 'Monday, December 7' ) ).toBeInTheDocument();
	} );

	it( 'offers a day only on a Date and time property', () => {
		renderCalendar( { layout: { scale: 'day' } } );

		expect(
			screen.queryByRole( 'button', { name: 'Day' } )
		).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Week' } )
		).toHaveAttribute( 'aria-pressed', 'true' );
	} );

	it( 'gives a day the whole width', () => {
		renderCalendar( {
			fields: [ ...fields, meetingField ],
			layout: { dateField: 'field-9', scale: 'day' },
		} );

		expect(
			document
				.querySelector( '.cortext-calendar' )
				.style.getPropertyValue( '--cortext-calendar-columns' )
		).toBe( '1' );
	} );

	it( 'lists the month as an agenda', () => {
		renderCalendar( {
			layout: { scale: 'agenda' },
			rows: [ row( 1, 'Write spec', '2026-12-08' ) ],
		} );

		const day = screen.getByRole( 'region', {
			name: 'Tuesday, December 8',
		} );
		expect( day ).toHaveTextContent( 'Write spec' );
		expect(
			screen.queryByRole( 'group', { name: /^Week of/ } )
		).not.toBeInTheDocument();
	} );

	it( 'shows a week of a Date and time property on the hours', () => {
		renderCalendar( {
			fields: [ ...fields, meetingField ],
			layout: { dateField: 'field-9', scale: 'week' },
			rows: [
				{
					id: 1,
					title: 'Standup',
					meta: {
						'field-9':
							'2026-12-08T09:00:00+00:00/2026-12-08T09:30:00+00:00',
					},
				},
				{
					id: 2,
					title: 'Offsite',
					meta: {
						'field-9':
							'2026-12-09T09:00:00+00:00/2026-12-10T17:00:00+00:00',
					},
				},
			],
		} );

		const tuesday = screen.getByRole( 'group', {
			name: 'Hours of Tuesday, December 8',
		} );
		expect( tuesday ).toHaveTextContent( 'Standup' );
		expect(
			tuesday.querySelector( '.cortext-calendar__event' ).style.top
		).toBe( `${ 9 * 48 }px` );
		// Over two days, it goes in the all-day row.
		expect(
			screen.queryByRole( 'group', {
				name: 'Hours of Wednesday, December 9',
			} )
		).not.toHaveTextContent( 'Offsite' );
		expect( screen.getByText( 'Offsite' ) ).toBeInTheDocument();
	} );
} );
