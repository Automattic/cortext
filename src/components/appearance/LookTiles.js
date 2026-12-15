import { __ } from '@wordpress/i18n';

import AppearanceThumbnail from './AppearanceThumbnail';
import TileGroup from './TileGroup';
import useAppearance from '../../hooks/useAppearance';
import { useAppearanceState } from '../../theming/appearanceStore';
import { matchLook } from '../../theming/looks';
import { resolvePalette } from '../../theming/variants';

// The looks as tiles, each drawn in the scheme on screen. Picking one sets
// all its layers at once.
export default function LookTiles() {
	const {
		lightPalette,
		darkPalette,
		interface: shell,
		style,
		shown,
		setLook,
	} = useAppearance();
	const { palettes } = useAppearanceState();
	const looks = window.cortextBootstrap?.looks ?? [];
	const interfaces = window.cortextBootstrap?.interfaces ?? [];
	const { look, isCustomized } = matchLook( looks, {
		lightPalette,
		darkPalette,
		shell,
		style,
	} );

	return (
		<TileGroup
			name="look"
			legend={ __( 'Look', 'cortext' ) }
			options={ looks.map( ( entry ) => {
				const palette = resolvePalette(
					palettes,
					entry.palettes[ shown.scheme ]
				);
				return {
					id: entry.id,
					label: entry.label,
					note: isCustomized ? __( 'Customized', 'cortext' ) : '',
					thumbnail: (
						<AppearanceThumbnail
							swatches={ palette?.swatches }
							primary={ palette?.primary }
							tokens={
								interfaces.find(
									( item ) => item.id === entry.interface
								)?.tokens
							}
						/>
					),
					look: entry,
				};
			} ) }
			selected={ look?.id }
			onPick={ ( option ) => setLook( option.look ) }
		/>
	);
}
