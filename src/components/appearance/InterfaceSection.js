import { __ } from '@wordpress/i18n';

import AppearanceThumbnail from './AppearanceThumbnail';
import TileGroup from './TileGroup';

// The interface styles, for each person: how the tool around documents
// looks, from the sidebar to the editor's buttons and menus. Each tile is
// drawn in the colors in use, so only the interface changes between them.
export default function InterfaceSection( {
	interfaces,
	swatches,
	primary,
	selected,
	onPick,
} ) {
	const options = interfaces.map( ( entry ) => ( {
		id: entry.id,
		label: entry.label,
		entry,
		thumbnail: (
			<AppearanceThumbnail
				swatches={ swatches }
				primary={ primary }
				tokens={ entry.tokens }
			/>
		),
	} ) );

	return (
		<div className="cortext-appearance__section">
			<p className="cortext-appearance__description">
				{ __(
					'How the tool around your documents looks: font, corners and spacing. Only you see it.',
					'cortext'
				) }
			</p>
			<TileGroup
				name="interface"
				legend={ __( 'Interface', 'cortext' ) }
				options={ options }
				selected={ selected }
				onPick={ ( option ) => onPick( option.id ) }
			/>
		</div>
	);
}

// The interface on the Appearance overview's row: a thumbnail.
export function InterfaceSpecimen( { entry, swatches, primary } ) {
	return (
		<span className="cortext-appearance__row-thumbnail">
			<AppearanceThumbnail
				swatches={ swatches }
				primary={ primary }
				tokens={ entry?.tokens }
			/>
		</span>
	);
}
