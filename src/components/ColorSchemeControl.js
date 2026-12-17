import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import { colorSchemeOptions } from './colorSchemeOptions';
import useAppearance from '../hooks/useAppearance';

// Light, dark or match system, as `value`. `label` and a short "System" fit
// it where it's the mode of a settings screen.
export function ColorSchemeToggle( {
	className,
	help,
	label = __( 'Color scheme', 'cortext' ),
	isShort = false,
	value,
	onChange,
} ) {
	return (
		<ToggleGroupControl
			className={ className }
			label={ label }
			help={ help }
			value={ value }
			onChange={ onChange }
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

// The scheme saved to the account.
export default function ColorSchemeControl( props ) {
	const { preference, setPreference } = useAppearance();
	return (
		<ColorSchemeToggle
			{ ...props }
			value={ preference }
			onChange={ setPreference }
		/>
	);
}
