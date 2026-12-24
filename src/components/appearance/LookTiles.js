import { __ } from '@wordpress/i18n';

import AppearanceThumbnail from './AppearanceThumbnail';
import TileGroup from './TileGroup';
import useLooks from '../../hooks/useLooks';

// The looks as tiles, each drawn in the scheme on screen. Picking one sets
// all its layers at once.
export default function LookTiles() {
	const { looks, look, isCustomized, setLook } = useLooks();
	const interfaces = window.cortextBootstrap?.interfaces ?? [];

	return (
		<TileGroup
			name="look"
			legend={ __( 'Look', 'cortext' ) }
			options={ looks.map( ( entry ) => ( {
				id: entry.id,
				label: entry.label,
				note: isCustomized ? __( 'Customized', 'cortext' ) : '',
				thumbnail: (
					<AppearanceThumbnail
						swatches={ entry.palette?.swatches }
						primary={ entry.palette?.primary }
						tokens={
							interfaces.find(
								( item ) => item.id === entry.interface
							)?.tokens
						}
					/>
				),
				look: entry,
			} ) ) }
			selected={ look?.id }
			onPick={ ( option ) => setLook( option.look ) }
		/>
	);
}
