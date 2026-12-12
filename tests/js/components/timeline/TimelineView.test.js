/**
 * Tests for `src/components/timeline/TimelineView.js`.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';

import TimelineView from '../../../../src/components/timeline/TimelineView';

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
const statusField = {
	id: 'field-2',
	label: 'Status',
	type: 'text',
	elements: [
		{ value: 'todo', label: 'Todo' },
		{ value: 'done', label: 'Done' },
	],
	getValue: ( { item } ) => item.meta[ 'field-2' ] ?? null,
	render: ( { item } ) => <em>{ item.meta[ 'field-2' ] }</em>,
};
const fields = [ titleField, dueField, statusField ];
const rows = [
	{
		id: 1,
		title: 'Launch',
		meta: { 'field-1': '2026-12-08/2026-12-20', 'field-2': 'todo' },
	},
	{
		id: 2,
		title: 'Retro',
		meta: { 'field-1': '2026-12-21', 'field-2': 'done' },
	},
	{ id: 3, title: 'Someday', meta: { 'field-2': 'todo' } },
];

function renderTimeline( props = {} ) {
	const onChangeSettings = jest.fn();
	const onOpenRow = jest.fn();
	render(
		<TimelineView
			view={ { fields: [ 'field-2' ], layout: {} } }
			layout={ {} }
			fields={ fields }
			rows={ rows }
			onOpenRow={ onOpenRow }
			onChangeSettings={ onChangeSettings }
			{ ...props }
		/>
	);
	return { onChangeSettings, onOpenRow };
}

describe( 'TimelineView', () => {
	it( 'lists every row with its dates and a bar where it has them', () => {
		const { onOpenRow } = renderTimeline();

		const items = screen.getAllByRole( 'listitem' );
		expect( items.map( ( item ) => item.textContent ) ).toEqual( [
			expect.stringContaining( 'Launch' ),
			expect.stringContaining( 'Retro' ),
			expect.stringContaining( 'Someday' ),
		] );
		expect(
			within( items[ 0 ] ).getByText(
				'December 8, 2026 to December 20, 2026'
			)
		).toBeInTheDocument();
		expect(
			within( items[ 2 ] ).getByText( 'No dates' )
		).toBeInTheDocument();
		expect(
			items[ 2 ].querySelector( '.cortext-timeline__bar' )
		).toBeNull();

		const bar = items[ 0 ].querySelector( '.cortext-timeline__bar' );
		// The month scale opens two months before today, at 16px a day.
		expect( bar.style.insetInlineStart ).toBe( `${ 68 * 16 }px` );
		expect( bar.style.width ).toBe( `${ 13 * 16 }px` );

		fireEvent.click( screen.getByRole( 'button', { name: 'Launch' } ) );
		expect( onOpenRow ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 1 } )
		);
	} );

	it( 'draws an arrow to each bar that waits on another and says so', () => {
		const blockedBy = {
			id: 'field-7',
			label: 'Blocked by',
			getValue: ( { item } ) => item.meta[ 'field-7' ] ?? null,
		};
		const launch = { id: 1, title: { raw: 'Launch' } };
		renderTimeline( {
			fields: [ ...fields, blockedBy ],
			dependencyField: blockedBy,
			rows: [
				rows[ 0 ],
				// Starts the day after Launch ends.
				{
					...rows[ 1 ],
					meta: { ...rows[ 1 ].meta, 'field-7': [ launch ] },
				},
				// No dates, so no arrow, but it still says what it waits on.
				{
					...rows[ 2 ],
					meta: { ...rows[ 2 ].meta, 'field-7': [ launch ] },
				},
			],
		} );

		const items = screen.getAllByRole( 'listitem' );
		expect(
			within( items[ 1 ] ).getByText( /Blocked by: Launch\./ )
		).toBeInTheDocument();
		expect( items[ 1 ].textContent ).not.toContain( 'Starts before' );
		expect(
			within( items[ 2 ] ).getByText( /Blocked by: Launch\./ )
		).toBeInTheDocument();
		const arrows = document.querySelectorAll( '.cortext-timeline__arrow' );
		expect( arrows ).toHaveLength( 1 );
		expect( arrows[ 0 ] ).not.toHaveClass( 'is-late' );
	} );

	it( 'draws the arrow red and says so when a bar starts too soon', () => {
		const blockedBy = {
			id: 'field-7',
			label: 'Blocked by',
			getValue: ( { item } ) => item.meta[ 'field-7' ] ?? null,
		};
		renderTimeline( {
			dependencyField: blockedBy,
			rows: [
				rows[ 1 ],
				{
					...rows[ 0 ],
					meta: {
						...rows[ 0 ].meta,
						'field-7': [ { id: 2, title: { raw: 'Retro' } } ],
					},
				},
			],
		} );

		expect(
			screen.getByText( /Starts before Retro ends\./ )
		).toBeInTheDocument();
		expect(
			document.querySelector( '.cortext-timeline__arrow' )
		).toHaveClass( 'is-late' );
	} );

	it( 'groups rows by the view’s group by', () => {
		renderTimeline( {
			view: {
				fields: [],
				layout: {},
				groupBy: { field: 'field-2', direction: 'asc' },
			},
		} );

		const todo = screen.getByRole( 'region', { name: 'Todo' } );
		expect(
			within( todo )
				.getAllByRole( 'listitem' )
				.map( ( item ) => item.textContent )
		).toEqual( [
			expect.stringContaining( 'Launch' ),
			expect.stringContaining( 'Someday' ),
		] );
		expect(
			within( screen.getByRole( 'region', { name: 'Done' } ) ).getByRole(
				'button',
				{ name: 'Retro' }
			)
		).toBeInTheDocument();
	} );

	it( 'marks the week that holds today on the quarter scale', () => {
		renderTimeline( { layout: { scale: 'quarter' } } );

		const today = document.querySelector(
			'.cortext-timeline__units .is-today'
		);
		expect( today ).toHaveTextContent( '6' );
	} );

	it( 'keeps the days on screen when a bar moves past the start', () => {
		const clientWidth = jest
			.spyOn( window.HTMLElement.prototype, 'clientWidth', 'get' )
			.mockReturnValue( 600 );
		const props = {
			view: { fields: [], layout: {} },
			layout: {},
			fields,
			onChangeSettings: jest.fn(),
		};
		const { rerender } = render(
			<TimelineView { ...props } rows={ rows } />
		);
		const scroller = document.querySelector(
			'.cortext-timeline__scroller'
		);
		// Scrolled away from today.
		scroller.scrollLeft = 100;
		const todayAt = () =>
			parseFloat(
				document.querySelector( '.cortext-timeline__today' ).style
					.insetInlineStart
			);
		const todayBefore = todayAt();

		rerender(
			<TimelineView
				{ ...props }
				rows={ [
					{ ...rows[ 0 ], meta: { 'field-1': '2026-06-01' } },
					...rows.slice( 1 ),
				] }
			/>
		);

		const shift = todayAt() - todayBefore;
		expect( shift ).toBeGreaterThan( 0 );
		expect( scroller.scrollLeft ).toBe( 100 + shift );
		clientWidth.mockRestore();
	} );

	it( 'saves the scale', () => {
		const { onChangeSettings } = renderTimeline();

		fireEvent.click( screen.getByRole( 'button', { name: 'Quarter' } ) );
		expect( onChangeSettings ).toHaveBeenCalledWith( {
			scale: 'quarter',
		} );
	} );

	it( 'draws a date without an end as a milestone', () => {
		renderTimeline();

		const items = screen.getAllByRole( 'listitem' );
		expect(
			items[ 1 ].querySelector( '.cortext-timeline__bar' )
		).toHaveClass( 'is-milestone' );
		expect(
			items[ 0 ].querySelector( '.cortext-timeline__bar' )
		).not.toHaveClass( 'is-milestone' );
	} );
} );
