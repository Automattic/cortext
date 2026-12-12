/**
 * Tests for `src/components/timeline/timelineDependencies.js`.
 */
import {
	blockedMoves,
	blockersOf,
	dependencyLinks,
	resolveDependencyField,
	startsTooSoon,
} from '../../../../src/components/timeline/timelineDependencies';

const blockedBy = {
	id: 'field-7',
	recordId: 7,
	label: 'Blocked by',
	cortextType: 'relation',
	relatedCollectionId: 40,
	getValue: ( { item } ) => item.meta[ 'field-7' ] ?? null,
};
const owner = {
	id: 'field-8',
	recordId: 8,
	label: 'Owner',
	cortextType: 'relation',
	relatedCollectionId: 41,
	getValue: () => null,
};

describe( 'resolveDependencyField', () => {
	it( 'finds the collection’s relation to itself', () => {
		expect(
			resolveDependencyField( [ owner, blockedBy ], { field: 7 }, 40 )
		).toBe( blockedBy );
	} );

	it( 'ignores a setting that names no relation to the collection', () => {
		expect(
			resolveDependencyField( [ owner, blockedBy ], { field: 8 }, 40 )
		).toBeNull();
		expect(
			resolveDependencyField( [ owner, blockedBy ], { field: 9 }, 40 )
		).toBeNull();
		expect( resolveDependencyField( [ blockedBy ], null, 40 ) ).toBeNull();
	} );
} );

describe( 'dependencyLinks', () => {
	const rows = [
		{ id: 1, meta: {} },
		{ id: 2, meta: { 'field-7': [ { id: 1 } ] } },
		{ id: 3, meta: { 'field-7': [ { id: 1 }, { id: 2 }, { id: 4 } ] } },
		{ id: 4, meta: { 'field-7': [ { id: 4 } ] } },
	];
	const entries = new Map( [
		[ 1, { start: '2026-12-01', end: '2026-12-05' } ],
		[ 2, { start: '2026-12-06', end: '2026-12-08' } ],
		[ 3, { start: '2026-12-08', end: '2026-12-10' } ],
	] );

	it( 'links each document to the ones on the timeline it waits on', () => {
		expect( dependencyLinks( rows, entries, blockedBy ) ).toEqual( [
			{ from: 1, to: 2, late: false },
			{ from: 1, to: 3, late: false },
			// Starts on the day the other one ends.
			{ from: 2, to: 3, late: true },
		] );
	} );

	it( 'has no links without a dependencies property', () => {
		expect( dependencyLinks( rows, entries, null ) ).toEqual( [] );
	} );

	it( 'leaves out a document waiting on itself', () => {
		expect( blockersOf( rows[ 3 ], blockedBy ) ).toEqual( [] );
	} );

	it( 'says a document starts too soon when it starts before the other ends', () => {
		const blocker = { start: '2026-12-01', end: '2026-12-05' };
		expect( startsTooSoon( blocker, { start: '2026-12-06' } ) ).toBe(
			false
		);
		expect( startsTooSoon( blocker, { start: '2026-12-05' } ) ).toBe(
			true
		);
		expect( startsTooSoon( blocker, { start: '2026-11-30' } ) ).toBe(
			true
		);
		// On the same day, times decide when both are known.
		const meeting = {
			start: '2026-12-07',
			end: '2026-12-07',
			time: '09:00',
			endTime: '10:00',
		};
		expect(
			startsTooSoon( meeting, { start: '2026-12-07', time: '14:00' } )
		).toBe( false );
		expect(
			startsTooSoon( meeting, { start: '2026-12-07', time: '09:30' } )
		).toBe( true );
		expect(
			startsTooSoon( meeting, { start: '2026-12-07', time: null } )
		).toBe( true );
	} );
} );

describe( 'blockedMoves', () => {
	// Design, then Build two days after it ends, then Launch the day after
	// Build ends, which also waits on Docs; Review waits on Launch and
	// can't move.
	const rows = [
		{ id: 1, meta: {} },
		{ id: 2, meta: { 'field-7': [ { id: 1 } ] } },
		{ id: 3, meta: { 'field-7': [ { id: 2 }, { id: 5 } ] } },
		{ id: 4, meta: { 'field-7': [ { id: 3 } ] }, locked: true },
		{ id: 5, meta: {} },
		// Retro waits on Review, which can't move.
		{ id: 6, meta: { 'field-7': [ { id: 4 } ] } },
	];
	const entries = new Map( [
		[ 1, { start: '2026-12-01', end: '2026-12-04' } ],
		[ 2, { start: '2026-12-07', end: '2026-12-09' } ],
		[ 3, { start: '2026-12-10', end: '2026-12-11' } ],
		[ 4, { start: '2026-12-14', end: '2026-12-14' } ],
		[ 5, { start: '2026-12-01', end: '2026-12-02' } ],
		[ 6, { start: '2026-12-15', end: '2026-12-15' } ],
	] );
	const moves = ( moved, mode, movedId = 1 ) =>
		blockedMoves( {
			rows,
			entries,
			field: blockedBy,
			movedId,
			moved,
			mode,
			canMove: ( row ) => ! row.locked,
		} );

	it( 'pushes what waits on a document only as far as it overlaps', () => {
		// Design now ends on the 8th: Build starts on the 9th, and Launch
		// the day after Build's new end.
		expect(
			moves( { start: '2026-12-05', end: '2026-12-08' }, 'overlap' )
		).toEqual( [
			{ id: 2, days: 2 },
			{ id: 3, days: 2 },
		] );
		// Ending on the 5th still leaves room before Build.
		expect(
			moves( { start: '2026-12-02', end: '2026-12-05' }, 'overlap' )
		).toEqual( [] );
	} );

	it( 'doesn’t push what started too soon when the end moves earlier', () => {
		// B already starts before A ends; A moves a day earlier.
		expect(
			blockedMoves( {
				rows: [
					{ id: 1, meta: {} },
					{ id: 2, meta: { 'field-7': [ { id: 1 } ] } },
				],
				entries: new Map( [
					[ 1, { start: '2026-12-01', end: '2026-12-05' } ],
					[ 2, { start: '2026-12-03', end: '2026-12-04' } ],
				] ),
				field: blockedBy,
				movedId: 1,
				moved: { start: '2026-11-30', end: '2026-12-04' },
				mode: 'overlap',
				canMove: () => true,
			} )
		).toEqual( [] );
	} );

	it( 'moves what waits on a document by as much as its end moved', () => {
		expect(
			moves( { start: '2026-11-30', end: '2026-12-03' }, 'keep_gap' )
		).toEqual( [
			{ id: 2, days: -1 },
			{ id: 3, days: -1 },
		] );
	} );

	it( 'leaves what waits on a document when told to', () => {
		expect(
			moves( { start: '2026-12-05', end: '2026-12-08' }, 'none' )
		).toEqual( [] );
	} );

	it( 'moves a chain by as much as its first document’s end moved', () => {
		expect(
			moves( { start: '2026-12-08', end: '2026-12-11' }, 'keep_gap' )
		).toEqual( [
			{ id: 2, days: 7 },
			{ id: 3, days: 7 },
		] );
	} );

	it( 'leaves a document that can’t move, and what waits on it', () => {
		// Launch moves after Build, but Review is locked.
		expect(
			moves( { start: '2026-12-07', end: '2026-12-13' }, 'overlap', 2 )
		).toEqual( [ { id: 3, days: 4 } ] );
	} );

	it( 'goes on past a loop after the document moved', () => {
		// Build and Test wait on each other; Ship waits only on Build.
		const chain = [
			{ id: 1, meta: {} },
			{ id: 2, meta: { 'field-7': [ { id: 1 }, { id: 3 } ] } },
			{ id: 3, meta: { 'field-7': [ { id: 2 } ] } },
			{ id: 4, meta: { 'field-7': [ { id: 2 } ] } },
		];
		const result = blockedMoves( {
			rows: chain,
			entries: new Map( [
				[ 1, { start: '2026-12-01', end: '2026-12-03' } ],
				[ 2, { start: '2026-12-04', end: '2026-12-05' } ],
				[ 3, { start: '2026-12-06', end: '2026-12-07' } ],
				[ 4, { start: '2026-12-06', end: '2026-12-06' } ],
			] ),
			field: blockedBy,
			movedId: 1,
			moved: { start: '2026-12-03', end: '2026-12-05' },
			mode: 'overlap',
			canMove: () => true,
		} );
		// Each moves once, Test and Ship after Build.
		expect( result ).toEqual( [
			{ id: 2, days: 2 },
			{ id: 3, days: 2 },
			{ id: 4, days: 2 },
		] );
	} );

	it( 'doesn’t carry a move around a loop', () => {
		const loop = [
			{ id: 1, meta: { 'field-7': [ { id: 2 } ] } },
			{ id: 2, meta: { 'field-7': [ { id: 1 } ] } },
		];
		expect(
			blockedMoves( {
				rows: loop,
				entries: new Map( [
					[ 1, { start: '2026-12-01', end: '2026-12-03' } ],
					[ 2, { start: '2026-12-05', end: '2026-12-06' } ],
				] ),
				field: blockedBy,
				movedId: 1,
				moved: { start: '2026-12-04', end: '2026-12-06' },
				mode: 'overlap',
				canMove: () => true,
			} )
		).toEqual( [ { id: 2, days: 2 } ] );
	} );

	it( 'takes the furthest push from what a document waits on', () => {
		// Docs ends after Build would: Launch starts after Docs.
		expect(
			moves( { start: '2026-12-10', end: '2026-12-15' }, 'overlap', 5 )
		).toEqual( [ { id: 3, days: 6 } ] );
	} );
} );
