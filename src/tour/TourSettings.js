import { __ } from '@wordpress/i18n';

import ColorSchemeControl from '../components/ColorSchemeControl';

// Settings worth picking before the first look around.
export default function TourSettings() {
	return (
		<ColorSchemeControl
			className="cortext-tour__settings"
			help={ __(
				'Changed your mind? It lives in the sidebar too.',
				'cortext'
			) }
		/>
	);
}
