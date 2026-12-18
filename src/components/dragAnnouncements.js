import { __, sprintf } from '@wordpress/i18n';

/**
 * What a screen reader hears while something is dragged, by name rather than
 * by the drag library's internal ids.
 *
 * A place with no name, or the item's own place, is no place to go: the item
 * is put back if it is dropped there.
 *
 * @param {Function} getLabel Returns the name of a dragged item or of the
 *                            place it is over, given the drag library's
 *                            `active` or `over` object.
 * @return {Object} Announcements for the drag context's `accessibility` prop.
 */
export default function dragAnnouncements( getLabel ) {
	const name = ( item ) => ( item ? getLabel( item ) ?? '' : '' );
	const place = ( active, over ) =>
		over && over.id !== active.id ? name( over ) : '';
	return {
		onDragStart: ( { active } ) =>
			/* translators: %s: name of the item being moved */
			sprintf( __( 'Picked up %s.', 'cortext' ), name( active ) ),
		onDragOver: ( { active, over } ) => {
			if ( over?.id === active.id ) {
				return undefined;
			}
			return place( active, over )
				? sprintf(
						/* translators: 1: item being moved, 2: where it would land */
						__( '%1$s is over %2$s.', 'cortext' ),
						name( active ),
						place( active, over )
				  )
				: sprintf(
						/* translators: %s: name of the item being moved */
						__( '%s is not over a place it can go.', 'cortext' ),
						name( active )
				  );
		},
		onDragEnd: ( { active, over } ) =>
			place( active, over )
				? sprintf(
						/* translators: 1: item moved, 2: where it landed */
						__( '%1$s was dropped over %2$s.', 'cortext' ),
						name( active ),
						place( active, over )
				  )
				: sprintf(
						/* translators: %s: name of the item that was moved */
						__( '%s was put back.', 'cortext' ),
						name( active )
				  ),
		onDragCancel: ( { active } ) =>
			sprintf(
				/* translators: %s: name of the item that was moved */
				__( 'Moving was cancelled. %s was put back.', 'cortext' ),
				name( active )
			),
	};
}
