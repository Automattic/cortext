import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import { colorSchemeOptions } from './colorSchemeOptions';
import useAppearance from '../hooks/useAppearance';

// Light, dark or match system, saved to the account.
export default function ColorSchemeControl( { className, help } ) {
	const { preference, setPreference } = useAppearance();
	return (
		<ToggleGroupControl
			className={ className }
			label={ __( 'Color scheme', 'cortext' ) }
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
					label={ option.label }
				/>
			) ) }
		</ToggleGroupControl>
	);
}
