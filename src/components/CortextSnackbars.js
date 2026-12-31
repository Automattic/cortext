import { SnackbarList } from '@wordpress/components';
import { useSelect, useDispatch } from '@wordpress/data';
import { store as noticesStore } from '@wordpress/notices';

import './CortextSnackbars.scss';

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

	return (
		<div
			className="cortext-snackbars"
			onKeyPressCapture={ leaveKeyToAction }
		>
			<SnackbarList notices={ notices } onRemove={ removeNotice } />
		</div>
	);
}
