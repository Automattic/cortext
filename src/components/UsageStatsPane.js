import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalVStack as VStack,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import UsageStatsToggle from './UsageStatsToggle';

// Same look as the Experiments pane.
import './ExperimentsPane.scss';

export default function UsageStatsPane() {
	return (
		<div className="cortext-experiments-pane">
			<VStack spacing={ 2 }>
				<Heading level={ 2 }>
					{ __( 'Usage statistics', 'cortext' ) }
				</Heading>
				<Text
					className="cortext-experiments-pane__description"
					variant="muted"
				>
					{ __(
						'Help shape what comes next by counting what gets used. This choice covers the whole site.',
						'cortext'
					) }
				</Text>
			</VStack>
			<UsageStatsToggle />
		</div>
	);
}
