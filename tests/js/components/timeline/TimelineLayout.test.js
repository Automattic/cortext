/**
 * Tests for `src/components/timeline/TimelineLayout.js`.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';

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
} );

describe( 'TimelineLayout dependencies', () => {
	const blockedBy = {
		id: 'field-7',
		label: 'Blocked by',
		getValue: ( { item } ) => item.meta[ 'field-7' ] ?? null,
	};
	const planned = [
		{
			id: 1,
			title: 'Design',
			status: 'private',
			meta: { 'field-1': '2026-12-01/2026-12-04' },
		},
		{
			id: 3,
			title: 'Build',
			status: 'private',
			meta: {
				'field-1': '2026-12-07/2026-12-11',
				'field-7': [ { id: 4, title: { raw: 'Research' } } ],
			},
		},
		{
			id: 4,
			title: 'Research',
			status: 'private',
			meta: { 'field-1': '2026-11-30/2026-12-05' },
		},
		{
			id: 2,
			title: 'Archived plan',
			status: 'crtxt_archived',
			meta: { 'field-1': '2026-12-09' },
		},
	];

	function renderWithDependencies( config = {} ) {
		const onChangeDependencies = jest.fn();
		const field = { ...blockedBy, ...config };
		renderLayout( {
			view: { fields: [], layout: {} },
			fields: [ ...fields, field ],
			rows: planned,
			dependencyField: field,
			onChangeDependencies,
		} );
		return { onChangeDependencies };
	}

	// The popover places itself after it opens.
	async function openList( name ) {
		fireEvent.click( screen.getByRole( 'button', { name } ) );
		await act( async () => {} );
	}

	it( 'lists what a document waits on and adds another', async () => {
		const { onChangeDependencies } = renderWithDependencies();
		// A locked or archived document has no dot to link from.
		expect(
			screen.queryByRole( 'button', {
				name: 'What Archived plan waits on',
			} )
		).toBeNull();

		await openList( 'What Build waits on' );
		expect(
			screen.getByRole( 'list', { name: 'Blocked by' } )
		).toHaveTextContent( 'Research' );

		const add = screen.getByRole( 'combobox', {
			name: 'Add a document it waits on',
		} );
		// The combobox scrolls the highlighted suggestion into view; jsdom
		// does not implement it.
		window.Element.prototype.scrollIntoView = jest.fn();
		fireEvent.focus( add );
		fireEvent.change( add, { target: { value: 'Des' } } );
		fireEvent.click(
			await screen.findByRole( 'option', { name: 'Design' } )
		);
		expect( onChangeDependencies ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 3 } ),
			'field-7',
			[
				{ id: 4, title: { raw: 'Research' } },
				{ id: 1, title: { raw: 'Design', rendered: 'Design' } },
			]
		);
	} );

	it( 'makes the bar dropped on wait on the one dragged from', () => {
		// jsdom has no PointerEvent, so pointer events would lose their
		// button and coordinates.
		window.PointerEvent ??= class extends window.MouseEvent {};
		const { onChangeDependencies } = renderWithDependencies();
		const drag = ( targetId ) => {
			const target = document.querySelector(
				`[data-row-id="${ targetId }"]`
			);
			document.elementFromPoint = jest.fn( () => target );
			const dot = screen.getByRole( 'button', {
				name: 'What Design waits on',
			} );
			fireEvent.pointerDown( dot, {
				button: 0,
				clientX: 10,
				clientY: 10,
			} );
			fireEvent.pointerMove( dot, { clientX: 60, clientY: 40 } );
			fireEvent.pointerUp( dot, { clientX: 60, clientY: 40 } );
		};

		// An archived document can't change what it waits on.
		drag( 2 );
		expect( onChangeDependencies ).not.toHaveBeenCalled();

		drag( 3 );
		expect( onChangeDependencies ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 3 } ),
			'field-7',
			[
				{ id: 4, title: { raw: 'Research' } },
				{ id: 1, title: { raw: 'Design', rendered: 'Design' } },
			]
		);
	} );

	it( 'replaces the document a relation limited to one waits on', async () => {
		const { onChangeDependencies } = renderWithDependencies( {
			relationMultiple: false,
		} );
		await openList( 'What Build waits on' );
		window.Element.prototype.scrollIntoView = jest.fn();
		const add = screen.getByRole( 'combobox', {
			name: 'Add a document it waits on',
		} );
		fireEvent.focus( add );
		fireEvent.change( add, { target: { value: 'Des' } } );
		fireEvent.click(
			await screen.findByRole( 'option', { name: 'Design' } )
		);
		expect( onChangeDependencies ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 3 } ),
			'field-7',
			[ { id: 1, title: { raw: 'Design', rendered: 'Design' } } ]
		);
	} );

	it( 'stops waiting on a document', async () => {
		const { onChangeDependencies } = renderWithDependencies();
		await openList( 'What Build waits on' );
		fireEvent.click(
			screen.getByRole( 'button', { name: 'Remove Research' } )
		);
		expect( onChangeDependencies ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 3 } ),
			'field-7',
			[]
		);
	} );

	it( 'pushes what waits on a bar moved past its start', () => {
		const onMoveRow = jest.fn();
		renderLayout( {
			view: { fields: [], layout: {} },
			fields: [ ...fields, blockedBy ],
			rows: planned,
			dependencyField: blockedBy,
			dependencyShift: 'overlap',
			onChangeDependencies: jest.fn(),
			onMoveRow,
		} );
		// A week later, Research ends on December 12th, so Build starts the
		// day after.
		fireEvent.keyDown(
			screen.getByRole( 'button', { name: 'Move Research' } ),
			{ key: 'ArrowRight', shiftKey: true }
		);
		expect( onMoveRow ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 3 } ),
			'field-1',
			'2026-12-13/2026-12-17'
		);
		expect( onMoveRow ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 4 } ),
			'field-1',
			'2026-12-07/2026-12-12'
		);
	} );

	it( 'still pushes what waits on a bar in a view that hides the arrows', () => {
		const onMoveRow = jest.fn();
		renderLayout( {
			view: { fields: [], layout: {} },
			fields: [ ...fields, blockedBy ],
			rows: planned,
			dependencyField: blockedBy,
			dependencyShift: 'overlap',
			showArrows: false,
			onChangeDependencies: jest.fn(),
			onMoveRow,
		} );
		expect(
			document.querySelector( '.cortext-timeline__arrow' )
		).toBeNull();
		expect(
			screen.queryByRole( 'button', { name: 'What Build waits on' } )
		).toBeNull();

		fireEvent.keyDown(
			screen.getByRole( 'button', { name: 'Move Research' } ),
			{ key: 'ArrowRight', shiftKey: true }
		);
		expect( onMoveRow ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 3 } ),
			'field-1',
			'2026-12-13/2026-12-17'
		);
	} );

	it( 'leaves what waits on a bar when the collection says so', () => {
		const onMoveRow = jest.fn();
		renderLayout( {
			view: { fields: [], layout: {} },
			fields: [ ...fields, blockedBy ],
			rows: planned,
			dependencyField: blockedBy,
			dependencyShift: 'none',
			onChangeDependencies: jest.fn(),
			onMoveRow,
		} );
		fireEvent.keyDown(
			screen.getByRole( 'button', { name: 'Move Research' } ),
			{ key: 'ArrowRight', shiftKey: true }
		);
		expect( onMoveRow ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'removes the dependency an arrow stands for', async () => {
		const { onChangeDependencies } = renderWithDependencies();
		const target = document.querySelector(
			'.cortext-timeline__arrow-target'
		);
		fireEvent.click( target );
		await act( async () => {} );
		expect(
			screen.getByText( 'Build waits on Research.' )
		).toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Remove' } ) );
		expect( onChangeDependencies ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 3 } ),
			'field-7',
			[]
		);
	} );
} );
