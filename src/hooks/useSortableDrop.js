import { useMemo, useState } from '@wordpress/element';

import dragAnnouncements from '../components/dragAnnouncements';
import {
	DROP_MOVE_DURATION,
	DROP_RETURN_DURATION,
} from '../components/dropLanding';
import useDropLanding from './useDropLanding';

/**
 * The drag of a sortable list whose copy lands on its place: which item is
 * dragged, what a screen reader hears, and the drag handlers. A drop on
 * another item calls `onMove`; anything else sends the copy back.
 *
 * @param {Object}   options
 * @param {Map}      options.labels           Item names by sortable id.
 * @param {Function} options.onMove           Gets the drag-end event of a
 *                                            drop on another item.
 * @param {Function} [options.getOwnerWindow] The window the list is in, when
 *                                            it may be in a frame.
 * @return {Object} `draggedId`, plus `accessibility`, `dropAnimation` and the
 *                  handlers for the drag context.
 */
export default function useSortableDrop( { labels, onMove, getOwnerWindow } ) {
	const [ draggedId, setDraggedId ] = useState( null );
	const { dropAnimation, prepareLanding, finishLanding } = useDropLanding();
	const accessibility = useMemo(
		() => ( {
			announcements: dragAnnouncements( ( item ) =>
				labels.get( item.id )
			),
		} ),
		[ labels ]
	);

	const land = ( duration ) => {
		setDraggedId( null );
		prepareLanding( null, { duration, ownerWindow: getOwnerWindow?.() } );
	};

	return {
		draggedId,
		accessibility,
		dropAnimation,
		onDragStart: ( { active } ) => {
			finishLanding();
			setDraggedId( active.id );
		},
		onDragCancel: () => land( DROP_RETURN_DURATION ),
		onDragEnd: ( event ) => {
			const { active, over } = event;
			const moves = !! over && active.id !== over.id;
			land( moves ? DROP_MOVE_DURATION : DROP_RETURN_DURATION );
			if ( moves ) {
				onMove( event );
			}
		},
	};
}
