import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import {
	updateAppearanceState,
	useAppearanceState,
} from '../../theming/appearanceStore';

// What the preview's document area shows: the page you were on, or a sample
// document with something of everything a palette or style touches. An empty
// workspace only has the sample to show.
export default function PreviewSwitch() {
	const { hasNothingToPreview, previewTarget } = useAppearanceState();
	// Not before it's known that there's a choice.
	if ( hasNothingToPreview !== false ) {
		return null;
	}
	return (
		<ToggleGroupControl
			label={ __( 'Preview', 'cortext' ) }
			hideLabelFromVision
			value={ previewTarget }
			onChange={ ( target ) =>
				updateAppearanceState( { previewTarget: target } )
			}
			size="__unstable-large"
			__nextHasNoMarginBottom
		>
			<ToggleGroupControlOption
				value="page"
				label={ __( 'This page', 'cortext' ) }
			/>
			<ToggleGroupControlOption
				value="sample"
				label={ __( 'Sample', 'cortext' ) }
			/>
		</ToggleGroupControl>
	);
}
