import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import { colorSchemeOptions } from './colorSchemeOptions';
import useAppearance from '../hooks/useAppearance';

// Light, dark or match system, saved to the account. `label` and a short
// "System" fit it where it's the mode of a settings screen.
export default function ColorSchemeControl( {
	className,
	help,
	label = __( 'Color scheme', 'cortext' ),
	isShort = false,
} ) {
	const { preference, setPreference } = useAppearance();
	return (
		<ToggleGroupControl
			className={ className }
			label={ label }
			help={ help }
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
					label={
						isShort && option.value === 'auto'
							? __( 'System', 'cortext' )
							: option.label
					}
				/>
			) ) }
		</ToggleGroupControl>
	);
}
