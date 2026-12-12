/**
 * Tests for `src/components/timeline/timelineDependencies.js`.
 */
import {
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
