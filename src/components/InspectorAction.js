import { Button } from '@wordpress/components';
import { forwardRef } from '@wordpress/element';

import './InspectorAction.scss';

// An action in a sidebar panel: an icon and text on a line of its own, with
// no box until the pointer or the keyboard is on it. It takes Button's props.
function InspectorAction( { className, ...props }, ref ) {
	return (
		<Button
			ref={ ref }
			className={ [ 'cortext-inspector-action', className ]
				.filter( Boolean )
				.join( ' ' ) }
			variant="tertiary"
			{ ...props }
		/>
	);
}

export default forwardRef( InspectorAction );
