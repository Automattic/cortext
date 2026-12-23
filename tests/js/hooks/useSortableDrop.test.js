/**
 * Tests for `src/hooks/useSortableDrop.js`.
 */
import { act, renderHook } from '@testing-library/react';

import useSortableDrop from '../../../src/hooks/useSortableDrop';

describe( 'useSortableDrop', () => {
	const labels = new Map( [
		[ 'a', 'Alpha' ],
		[ 'b', 'Beta' ],
	] );
	const alpha = { id: 'a' };
	const beta = { id: 'b' };

	it( 'tracks the dragged item and moves it when dropped on another', () => {
		const onMove = jest.fn();
		const { result } = renderHook( () =>
			useSortableDrop( { labels, onMove } )
		);

		act( () => result.current.onDragStart( { active: alpha } ) );
		expect( result.current.draggedId ).toBe( 'a' );

		const event = { active: alpha, over: beta };
		act( () => result.current.onDragEnd( event ) );
		expect( result.current.draggedId ).toBeNull();
		expect( onMove ).toHaveBeenCalledWith( event );
	} );

	it( 'puts the item back when dropped on itself, nowhere or cancelled', () => {
		const onMove = jest.fn();
		const { result } = renderHook( () =>
			useSortableDrop( { labels, onMove } )
		);

		act( () => result.current.onDragStart( { active: alpha } ) );
		act( () => result.current.onDragEnd( { active: alpha, over: alpha } ) );
		act( () => result.current.onDragStart( { active: alpha } ) );
		act( () => result.current.onDragEnd( { active: alpha, over: null } ) );
		act( () => result.current.onDragStart( { active: alpha } ) );
		act( () => result.current.onDragCancel() );

		expect( onMove ).not.toHaveBeenCalled();
		expect( result.current.draggedId ).toBeNull();
	} );

	it( 'announces items by their names', () => {
		const { result } = renderHook( () =>
			useSortableDrop( { labels, onMove: jest.fn() } )
		);
		const { announcements } = result.current.accessibility;

		expect(
			announcements.onDragOver( { active: alpha, over: beta } )
		).toBe( 'Alpha is over Beta.' );
	} );
} );
