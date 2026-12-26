import { BlockToolbar } from '@wordpress/block-editor';
import { Popover } from '@wordpress/components';

import './MobileBlockToolbar.scss';

/**
 * The selected block's tools, in a bar over the canvas. Under WordPress's
 * medium breakpoint the block editor stops floating them over the block and
 * leaves showing them to the editor.
 *
 * The bar keeps its place with no block selected. If it came and went, the
 * text would move between the two taps that select a word.
 *
 * @param {Object} props
 * @param {Object} props.barRef Ref for the bar.
 */
export default function MobileBlockToolbar( { barRef } ) {
	return (
		<>
			<div ref={ barRef } className="cortext-mobile-block-toolbar">
				<BlockToolbar hideDragHandle />
			</div>
			<Popover.Slot name="block-toolbar" />
		</>
	);
}
