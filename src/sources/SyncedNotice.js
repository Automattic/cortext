import { useSelect } from '@wordpress/data';
import { __, sprintf } from '@wordpress/i18n';

import { selectCurrentPostOrigin } from '../documents/readOnlyStore';

import './sources.scss';

// The line over a synced document its source no longer has. While the source
// has it, the property group that comes from there says so.
export default function SyncedNotice() {
	const origin = useSelect( selectCurrentPostOrigin, [] );
	if ( ! origin?.gone ) {
		return null;
	}
	return (
		<div className="cortext-synced-notice" role="status">
			{ sprintf(
				/* translators: %s: source name, like "GitHub". */
				__(
					'This is gone from %s. It stays here as it was, because it has traits of yours.',
					'cortext'
				),
				origin.name
			) }
		</div>
	);
}
