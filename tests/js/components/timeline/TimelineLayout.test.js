/**
 * Tests for `src/components/timeline/TimelineLayout.js`.
 */
import { fireEvent, render, screen } from '@testing-library/react';

import TimelineLayout, {
	moveRange,
} from '../../../../src/components/timeline/TimelineLayout';

jest.mock( '../../../../src/utils/siteDay', () => ( {
	...jest.requireActual( '../../../../src/utils/siteDay' ),
	siteToday: () => '2026-12-10',
} ) );
jest.mock( '@wordpress/a11y', () => ( { speak: jest.fn() } ) );

const titleField = {
	id: 'title',
	label: 'Title',
	getValue: ( { item } ) => item.title,
	render: ( { item } ) => <span>{ item.title }</span>,
};
const datesField = {
	id: 'field-1',
	label: 'Dates',
	type: 'date',
	getValue: ( { item } ) => item.meta[ 'field-1' ] ?? null,
};
const stageField = {
	id: 'field-2',
	label: 'Stage',
	type: 'text',
	elements: [ { value: 'planned', label: 'Planned' } ],
	getValue: ( { item } ) => item.meta[ 'field-2' ] ?? null,
};
const createdField = {
	id: 'created_at',
	label: 'Created',
	type: 'datetime',
	editable: false,
	getValue: ( { item } ) => item.created_at,
};
const fields = [ titleField, datesField, stageField, createdField ];
const rows = [
	{
		id: 1,
		title: 'Launch',
		status: 'private',
		meta: { 'field-1': '2026-12-08/2026-12-12', 'field-2': 'planned' },
	},
	{
		id: 2,
		title: 'Archived plan',
		status: 'crtxt_archived',
		meta: { 'field-1': '2026-12-09', 'field-2': 'planned' },
	},
];

function renderLayout( props = {} ) {
	const onMoveRow = jest.fn();
	const onCreateRow = jest.fn();
	const onOpenRow = jest.fn();
	render(
		<TimelineLayout
			view={ {
				fields: [],
				layout: {},
				groupBy: { field: 'field-2', direction: 'asc' },
			} }
			layout={ {} }
			fields={ fields }
			rows={ rows }
			onMoveRow={ onMoveRow }
			onCreateRow={ onCreateRow }
			onOpenRow={ onOpenRow }
			{ ...props }
		/>
	);
	return { onMoveRow, onCreateRow, onOpenRow };
}

describe( 'moveRange', () => {
	const entry = { start: '2026-12-08', end: '2026-12-12' };

	it( 'moves a range, or one of its ends', () => {
		expect( moveRange( entry, 'move', 2 ) ).toEqual( {
			start: '2026-12-10',
			end: '2026-12-14',
		} );
		expect( moveRange( entry, 'start', -1 ).start ).toBe( '2026-12-07' );
		expect( moveRange( entry, 'end', 1 ).end ).toBe( '2026-12-13' );
	} );

	it( 'stops an end at the other', () => {
		expect( moveRange( entry, 'start', 9 ) ).toEqual( {
			start: '2026-12-12',
			end: '2026-12-12',
		} );
		expect( moveRange( entry, 'end', -9 ) ).toEqual( {
			start: '2026-12-08',
			end: '2026-12-08',
		} );
	} );
} );

describe( 'TimelineLayout', () => {
	it( 'moves a bar and its ends with the arrow keys', () => {
		const { onMoveRow } = renderLayout();

		fireEvent.keyDown(
			screen.getByRole( 'button', { name: 'Move Launch' } ),
			{ key: 'ArrowRight' }
		);
		expect( onMoveRow ).toHaveBeenLastCalledWith(
			expect.objectContaining( { id: 1 } ),
			'field-1',
			'2026-12-09/2026-12-13'
		);

		fireEvent.keyDown(
			screen.getByRole( 'button', { name: 'Start of Launch' } ),
			{ key: 'ArrowLeft', shiftKey: true }
		);
		expect( onMoveRow ).toHaveBeenLastCalledWith(
			expect.objectContaining( { id: 1 } ),
			'field-1',
			'2026-12-01/2026-12-12'
		);

		fireEvent.keyDown(
			screen.getByRole( 'button', { name: 'End of Launch' } ),
			{ key: 'ArrowLeft' }
		);
		expect( onMoveRow ).toHaveBeenLastCalledWith(
			expect.objectContaining( { id: 1 } ),
			'field-1',
			'2026-12-08/2026-12-11'
		);
	} );

	it( 'stretches a milestone into a range from its end', () => {
		const { onMoveRow } = renderLayout( {
			rows: [
				{
					id: 3,
					title: 'Demo day',
					status: 'private',
					meta: { 'field-1': '2026-12-09', 'field-2': 'planned' },
				},
			],
		} );

		expect(
			screen.queryByRole( 'button', { name: 'Start of Demo day' } )
		).not.toBeInTheDocument();
		fireEvent.keyDown(
			screen.getByRole( 'button', { name: 'End of Demo day' } ),
			{ key: 'ArrowRight' }
		);
		expect( onMoveRow ).toHaveBeenLastCalledWith(
			expect.objectContaining( { id: 3 } ),
			'field-1',
			'2026-12-09/2026-12-10'
		);
	} );

	it( 'leaves locked, archived and trashed rows where they are', () => {
		renderLayout();

		expect(
			screen.queryByRole( 'button', { name: 'Move Archived plan' } )
		).not.toBeInTheDocument();
		expect(
			screen.getAllByRole( 'button', { name: 'Archived plan' } )
		).toHaveLength( 1 );
	} );

	it( 'moves nothing by Created', () => {
		renderLayout( {
			layout: { dateField: 'created_at' },
			rows: rows.map( ( row ) => ( {
				...row,
				created_at: '2026-12-03T10:00:00+00:00',
			} ) ),
		} );

		expect(
			screen.queryByRole( 'button', { name: 'Move Launch' } )
		).not.toBeInTheDocument();
	} );

	it( 'creates a document in a group', () => {
		const { onCreateRow } = renderLayout();

		fireEvent.click( screen.getByRole( 'button', { name: 'New' } ) );
		expect( onCreateRow ).toHaveBeenCalledWith( {
			'field-2': 'planned',
		} );
	} );

	it( 'opens a row from its bar with the keyboard', () => {
		const { onOpenRow } = renderLayout();

		fireEvent.click(
			screen.getByRole( 'button', { name: 'Move Launch' } ),
			{ detail: 0 }
		);
		expect( onOpenRow ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 1 } )
		);
	} );
	it( 'moves a start and an end kept in two properties', () => {
		const dueField = {
			id: 'field-3',
			label: 'Due',
			type: 'date',
			getValue: ( { item } ) => item.meta[ 'field-3' ] ?? null,
		};
		const { onMoveRow } = renderLayout( {
			fields: [ ...fields, dueField ],
			layout: { dateField: 'field-1', endField: 'field-3' },
			rows: [
				{
					id: 5,
					title: 'Project',
					status: 'private',
					meta: {
						'field-1': '2026-12-08',
						'field-2': 'planned',
						'field-3': '2026-12-20',
					},
				},
			],
		} );

		fireEvent.keyDown(
			screen.getByRole( 'button', { name: 'Move Project' } ),
			{ key: 'ArrowRight' }
		);
		expect(
			onMoveRow.mock.calls.map( ( call ) => call.slice( 1 ) )
		).toEqual( [
			[ 'field-1', '2026-12-09' ],
			[ 'field-3', '2026-12-21' ],
		] );

		onMoveRow.mockClear();
		fireEvent.keyDown(
			screen.getByRole( 'button', { name: 'End of Project' } ),
			{ key: 'ArrowLeft' }
		);
		expect(
			onMoveRow.mock.calls.map( ( call ) => call.slice( 1 ) )
		).toEqual( [ [ 'field-3', '2026-12-19' ] ] );
	} );

	it.each( [
		[ false, 1 ],
		[ true, 0 ],
	] )(
		'moves, stretches and draws nothing after Escape (Escape: %s)',
		( escape, calls ) => {
			const { onMoveRow, onCreateRow } = renderLayout();
			const drag = ( target ) => {
				for ( const type of [
					'pointerdown',
					'pointermove',
					'pointerup',
				] ) {
					if ( type === 'pointerup' && escape ) {
						fireEvent.keyDown( target, { key: 'Escape' } );
					}
					fireEvent(
						target,
						new window.MouseEvent( type, {
							bubbles: true,
							button: 0,
							clientX: type === 'pointerdown' ? 0 : 200,
						} )
					);
				}
			};

			drag( screen.getByRole( 'button', { name: 'Move Launch' } ) );
			drag( screen.getByRole( 'button', { name: 'End of Launch' } ) );
			expect( onMoveRow ).toHaveBeenCalledTimes( calls * 2 );
			drag(
				document.querySelector(
					'.is-new .cortext-timeline__track.is-drawable'
				)
			);
			expect( onCreateRow ).toHaveBeenCalledTimes( calls );
		}
	);
} );
