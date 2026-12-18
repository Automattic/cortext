/**
 * Tests for `src/components/dragAnnouncements.js`.
 */
import dragAnnouncements from '../../../src/components/dragAnnouncements';

describe( 'dragAnnouncements', () => {
	const announcements = dragAnnouncements( ( item ) => item.data.label );
	const alpha = { id: 'page:1', data: { label: 'Alpha' } };
	const beta = { id: 'page:2', data: { label: 'Beta' } };

	it( 'names the item and the place, not their ids', () => {
		expect( announcements.onDragStart( { active: alpha } ) ).toBe(
			'Picked up Alpha.'
		);
		expect(
			announcements.onDragOver( { active: alpha, over: beta } )
		).toBe( 'Alpha is over Beta.' );
		expect( announcements.onDragEnd( { active: alpha, over: beta } ) ).toBe(
			'Alpha was dropped over Beta.'
		);
	} );

	it( 'says when the item goes back to its place', () => {
		expect(
			announcements.onDragOver( { active: alpha, over: null } )
		).toBe( 'Alpha is not over a place it can go.' );
		expect( announcements.onDragEnd( { active: alpha, over: null } ) ).toBe(
			'Alpha was put back.'
		);
		expect( announcements.onDragCancel( { active: alpha } ) ).toBe(
			'Moving was cancelled. Alpha was put back.'
		);
	} );

	it( 'treats its own place, or a place with no name, as no place to go', () => {
		const unnamed = { id: 'gap', data: {} };
		expect(
			announcements.onDragOver( { active: alpha, over: alpha } )
		).toBeUndefined();
		expect(
			announcements.onDragEnd( { active: alpha, over: alpha } )
		).toBe( 'Alpha was put back.' );
		expect(
			announcements.onDragOver( { active: alpha, over: unnamed } )
		).toBe( 'Alpha is not over a place it can go.' );
		expect(
			announcements.onDragEnd( { active: alpha, over: unnamed } )
		).toBe( 'Alpha was put back.' );
	} );
} );
