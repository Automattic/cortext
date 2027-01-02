import { SnackbarList } from '@wordpress/components';
import { useSelect, useDispatch } from '@wordpress/data';
import { createPortal } from '@wordpress/element';
import { store as noticesStore } from '@wordpress/notices';

import './CortextSnackbars.scss';

import usePhoneScreen from '../hooks/usePhoneScreen';

// WordPress 7.2 closes a snackbar on any key pressed inside it, and cancels the
// key, so Enter and Space never reach an action such as Undo. This keeps a key
// pressed on an action from getting to the snackbar.
function leaveKeyToAction( event ) {
	if ( event.target.closest( '.components-snackbar__action' ) ) {
		event.stopPropagation();
	}
}

// Core emits its own "Post updated" notice after saves, which would be noisy
// here, so keep the snackbars with our ids. Errors always show: core blocks
// report failed uploads without an id.
export default function CortextSnackbars() {
	const notices = useSelect(
		( select ) =>
			select( noticesStore )
				.getNotices()
				.filter(
					( n ) =>
						n.type === 'snackbar' &&
						( n.status === 'error' ||
							( typeof n.id === 'string' &&
								n.id.startsWith( 'cortext-' ) ) )
				),
		[]
	);
	const { removeNotice } = useDispatch( noticesStore );

	const isPhone = usePhoneScreen();

	const snackbars = (
		<div
			className="cortext-snackbars"
			onKeyPressCapture={ leaveKeyToAction }
		>
			<SnackbarList notices={ notices } onRemove={ removeNotice } />
		</div>
	);
	// On a phone the open sidebar covers the canvas, and with it the Undo of
	// what's done there.
	return isPhone
		? createPortal( snackbars, document.getElementById( 'cortext-root' ) )
		: snackbars;
}
