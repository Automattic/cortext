import { SnackbarList } from '@wordpress/components';
import { useSelect, useDispatch } from '@wordpress/data';
import { store as noticesStore } from '@wordpress/notices';

import './CortextSnackbars.scss';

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
		<div className="cortext-snackbars">
			<SnackbarList notices={ notices } onRemove={ removeNotice } />
		</div>
	);
}
