import {
	KeyboardSensor,
	PointerSensor,
	TouchSensor,
	useSensor,
	useSensors,
} from '@dnd-kit/core';

// Longer than a slow tap, and about when phones answer to press and hold.
export const HOLD_DELAY = 400;
const HOLD_TOLERANCE = 5;
// A finger that stays put still wobbles.
const STILL_DISTANCE = 10;

// A finger scrolls the list from the moment it moves, so it has a sensor of
// its own.
class NonTouchPointerSensor extends PointerSensor {
	static activators = PointerSensor.activators.map(
		( { eventName, handler } ) => ( {
			eventName,
			handler: ( event, options ) =>
				event.nativeEvent.pointerType !== 'touch' &&
				handler( event, options ),
		} )
	);
}

/**
 * Sensors for the sidebar's lists. The mouse picks a row up as it moves, a
 * finger by holding it, and the keyboard with Space.
 *
 * @param {Function} coordinateGetter Where each arrow key takes the row.
 * @return {Array} Sensors for `DndContext`.
 */
export function useSidebarSensors( coordinateGetter ) {
	return useSensors(
		useSensor( NonTouchPointerSensor, {
			activationConstraint: { distance: 5 },
		} ),
		useSensor( TouchSensor, {
			activationConstraint: {
				delay: HOLD_DELAY,
				tolerance: HOLD_TOLERANCE,
			},
		} ),
		useSensor( KeyboardSensor, { coordinateGetter } )
	);
}

/**
 * Whether a drag was only a press and hold: a finger that picked the row up
 * and let go without moving it.
 *
 * @param {Object} event                `onDragEnd` event.
 * @param {Event}  event.activatorEvent Event that started the drag.
 * @param {Object} event.delta          How far the drag moved.
 * @return {boolean} True for a press and hold.
 */
export function isPressAndHold( { activatorEvent, delta } ) {
	return (
		activatorEvent?.type === 'touchstart' &&
		Math.hypot( delta?.x ?? 0, delta?.y ?? 0 ) < STILL_DISTANCE
	);
}
