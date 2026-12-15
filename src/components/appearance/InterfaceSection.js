import { __ } from '@wordpress/i18n';

import AppearanceThumbnail from './AppearanceThumbnail';
import TileGroup from './TileGroup';
import VersionToggle from './VersionToggle';

// The interface styles, for each person: how the tool around documents
// looks, from the sidebar to the editor's buttons and menus. Each tile is
// drawn in the colors in use, so only the interface changes between them.
// An interface with versions, as Doodle's handwriting everywhere, offers
// them under the tiles once picked.
export default function InterfaceSection( {
	interfaces,
	swatches,
	primary,
	selected,
	onPick,
} ) {
	const picked = interfaces.find( ( entry ) => entry.id === selected );
	const base = picked?.base ?? selected;
	const baseEntry = interfaces.find( ( entry ) => entry.id === base );
	const versions = interfaces.filter( ( entry ) => entry.base === base );
	const options = interfaces
		.filter( ( entry ) => ! entry.base )
		.map( ( entry ) => ( {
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
					'How the tool around your documents looks: font, corners and spacing.',
					'cortext'
				) }
			</p>
			<TileGroup
				name="interface"
				legend={ __( 'Interface', 'cortext' ) }
				options={ options }
				selected={ base }
				onPick={ ( option ) => onPick( option.id ) }
			/>
			{ baseEntry && versions.length ? (
				<VersionToggle
					entry={ baseEntry }
					versions={ versions }
					value={ selected }
					onChange={ onPick }
				/>
			) : null }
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
