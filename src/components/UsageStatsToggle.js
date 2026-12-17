import apiFetch from '@wordpress/api-fetch';
import { CheckboxControl, ExternalLink } from '@wordpress/components';
import { useDispatch } from '@wordpress/data';
import { useSyncExternalStore } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import { canChangeUsageStats, getUsageStats } from '../settings';

export const USAGE_STATS_DOCS_URL =
	'https://github.com/Automattic/cortext/blob/main/docs/using-cortext.md#usage-statistics';

// The tour and the Settings pane both show the choice, so they share it
// through the boot settings and redraw together when it changes.
const listeners = new Set();

function subscribe( listener ) {
	listeners.add( listener );
	return () => listeners.delete( listener );
}

function setEnabled( enabled ) {
	window.cortextSettings.usageStats.enabled = enabled;
	listeners.forEach( ( listener ) => listener() );
}

// Saves the choice for the site, and puts the box back if the save fails.
export function useSaveUsageStats() {
	const { createErrorNotice } = useDispatch( noticesStore );
	return ( enabled ) => {
		setEnabled( enabled );
		apiFetch( {
			path: '/cortext/v1/usage-stats',
			method: 'PUT',
			data: { enabled },
		} ).catch( () => {
			setEnabled( ! enabled );
			createErrorNotice( __( "Couldn't save that change.", 'cortext' ), {
				id: 'cortext-usage-stats-failed',
				type: 'snackbar',
			} );
		} );
	};
}

export default function UsageStatsToggle() {
	const enabled = useSyncExternalStore(
		subscribe,
		() => getUsageStats().enabled
	);
	const save = useSaveUsageStats();

	if ( ! canChangeUsageStats() ) {
		return null;
	}

	return (
		<CheckboxControl
			className="cortext-usage-stats-toggle"
			label={ __( 'Share anonymous usage statistics', 'cortext' ) }
			help={
				<>
					{ __(
						'Plain counts sent to WordPress.com, like how often Cortext opens and whether imports work. Never your content.',
						'cortext'
					) }{ ' ' }
					<ExternalLink href={ USAGE_STATS_DOCS_URL }>
						{ __( 'What’s counted', 'cortext' ) }
					</ExternalLink>
				</>
			}
			checked={ enabled }
			onChange={ save }
			__nextHasNoMarginBottom
		/>
	);
}
