import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import { colorSchemeOptions } from '../components/colorSchemeOptions';
import useColorScheme from '../hooks/useColorScheme';

// Settings worth picking before the first look around.
export default function TourSettings() {
	const { preference, setPreference } = useColorScheme();
	return (
		<ToggleGroupControl
			className="cortext-tour__settings"
			label={ __( 'Color scheme', 'cortext' ) }
			help={ __(
				'Changed your mind? It lives in the sidebar too.',
				'cortext'
			) }
			value={ preference }
			onChange={ setPreference }
			isBlock
			__next40pxDefaultSize
			__nextHasNoMarginBottom
		>
			{ colorSchemeOptions().map( ( option ) => (
				<ToggleGroupControlOption
					key={ option.value }
					value={ option.value }
					label={ option.label }
				/>
			) ) }
		</ToggleGroupControl>
	);
}
