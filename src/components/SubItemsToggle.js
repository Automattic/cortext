import { Button, VisuallyHidden } from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import { chevronRight } from '@wordpress/icons';

const stopPropagation = ( event ) => event.stopPropagation();

/**
 * The arrow that opens and closes a row's sub-items, or the gap that lines
 * its title up with the others when it has none.
 *
 * @param {Object} props
 * @param {Object} props.item     Row.
 * @param {Object} props.subItems How the table nests its rows: `expandedIds`,
 *                                the optional `loadingIds`, and `toggleRow`.
 */
export default function SubItemsToggle( { item, subItems } ) {
	if ( ! ( item?.child_count > 0 ) ) {
		return (
			<span
				className="cortext-title-cell__sub-items-toggle cortext-title-cell__sub-items-toggle--placeholder"
				aria-hidden="true"
			/>
		);
	}

	const isExpanded = subItems.expandedIds.has( item.id );
	const title = item.title?.raw?.trim() || __( '(untitled)', 'cortext' );
	return (
		<Button
			className={
				'cortext-title-cell__sub-items-toggle' +
				( isExpanded ? ' is-expanded' : '' )
			}
			icon={ chevronRight }
			size="small"
			label={
				isExpanded
					? sprintf(
							/* translators: %s: title of the document that shows its sub-items */
							__( 'Collapse %s', 'cortext' ),
							title
					  )
					: sprintf(
							/* translators: %s: title of the document whose sub-items are hidden */
							__( 'Expand %s', 'cortext' ),
							title
					  )
			}
			aria-expanded={ isExpanded }
			aria-busy={ subItems.loadingIds?.has( item.id ) || undefined }
			onClick={ ( event ) => {
				event.stopPropagation();
				subItems.toggleRow( item.id );
			} }
			onMouseDown={ stopPropagation }
			onPointerDown={ stopPropagation }
		/>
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
