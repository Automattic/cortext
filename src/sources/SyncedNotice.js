import { ExternalLink } from '@wordpress/components';
import { useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { __, sprintf } from '@wordpress/i18n';

import './sources.scss';

// The line over a synced document: where it comes from, that its content
// changes there, and a link to it.
export default function SyncedNotice() {
	const origin = useSelect(
		( select ) =>
			select( editorStore ).getCurrentPostAttribute(
				'cortext_synced_from'
			),
		[]
	);
	if ( ! origin?.name ) {
		return null;
	}
	return (
		<div className="cortext-synced-notice">
			<span>
				{ sprintf(
					/* translators: %s: source name, like "GitHub". */
					__(
						'Synced from %s. The properties you add stay yours.',
						'cortext'
					),
					origin.name
				) }
			</span>
			{ origin.url ? (
				<ExternalLink href={ origin.url }>
					{ sprintf(
						/* translators: %s: source name, like "GitHub". */
						__( 'Edit on %s', 'cortext' ),
						origin.name
					) }
				</ExternalLink>
			) : null }
		</div>
	);
}
