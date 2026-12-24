import './DataViewRowReorder.scss';

// A dashed outline where the dragged row will land: the gap the other rows
// open, or the row's own place while nothing moves. It follows the gap with
// the rows' transition, and the preview covers it when it lands. With
// `isParent`, a solid one around the row it goes inside of.
export default function RowDropPlaceholder( {
	rect,
	position = 'fixed',
	zIndex,
	isGrid,
	isParent,
} ) {
	return (
		<div
			className={
				'cortext-row-drop-placeholder' +
				( isGrid ? ' cortext-row-drop-placeholder--card' : '' ) +
				( isParent ? ' cortext-row-drop-placeholder--parent' : '' )
			}
			style={ {
				position,
				top: `${ rect.top }px`,
				left: `${ rect.left }px`,
				width: `${ rect.width }px`,
				height: `${ rect.height }px`,
				zIndex,
			} }
			aria-hidden="true"
		/>
	);
}
