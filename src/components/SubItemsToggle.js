import { Button, Tooltip, VisuallyHidden } from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import { __, sprintf } from '@wordpress/i18n';
import { chevronRight } from '@wordpress/icons';

import { titleText } from '../documents/title';

const stopPropagation = ( event ) => event.stopPropagation();

/**
 * The arrow that opens and closes a row's sub-items, or the gap that lines
 * its title up with the others when it has none.
 *
 * DataViews names a list's row after everything in its title, and the arrow's
 * "Expand…" doesn't belong there. Naming the arrow from hidden text keeps it
 * out: only the arrow itself reads that text.
 *
 * @param {Object} props
 * @param {Object} props.item     Row.
 * @param {Object} props.subItems How the view nests its rows: `expandedIds`,
 *                                the optional `loadingIds`, and `toggleRow`.
 */
export default function SubItemsToggle( { item, subItems } ) {
	const labelId = useInstanceId( SubItemsToggle, 'cortext-sub-items-toggle' );
	if ( ! ( item?.child_count > 0 ) ) {
		return (
			<span
				className="cortext-title-cell__sub-items-toggle cortext-title-cell__sub-items-toggle--placeholder"
				aria-hidden="true"
			/>
		);
	}

	const isExpanded = subItems.expandedIds.has( item.id );
	const title =
		titleText( item.title ).trim() || __( '(untitled)', 'cortext' );
	const label = isExpanded
		? sprintf(
				/* translators: %s: title of the document that shows its sub-items */
				__( 'Collapse %s', 'cortext' ),
				title
		  )
		: sprintf(
				/* translators: %s: title of the document whose sub-items are hidden */
				__( 'Expand %s', 'cortext' ),
				title
		  );
	return (
		<>
			<Tooltip text={ label }>
				<Button
					className={
						'cortext-title-cell__sub-items-toggle' +
						( isExpanded ? ' is-expanded' : '' )
					}
					icon={ chevronRight }
					size="small"
					aria-labelledby={ labelId }
					aria-expanded={ isExpanded }
					aria-busy={
						subItems.loadingIds?.has( item.id ) || undefined
					}
					onClick={ ( event ) => {
						event.stopPropagation();
						subItems.toggleRow( item.id );
					} }
					onMouseDown={ stopPropagation }
					onPointerDown={ stopPropagation }
				/>
			</Tooltip>
			<span id={ labelId } hidden>
				{ label }
			</span>
		</>
	);
}

/**
 * How deep a sub-item sits, for screen readers. The top level says nothing.
 *
 * @param {Object} props
 * @param {string} props.id    Element ID, for the title it describes.
 * @param {number} props.depth Levels above the row.
 */
export function SubItemsLevel( { id, depth } ) {
	return depth > 0 ? (
		<VisuallyHidden as="span" id={ id }>
			{ sprintf(
				/* translators: %d: how deep a sub-item sits; the top level is 1 */
				__( 'Hierarchy level %d', 'cortext' ),
				depth + 1
			) }
		</VisuallyHidden>
	) : null;
}
