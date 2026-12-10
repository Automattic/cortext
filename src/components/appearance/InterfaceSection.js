import { __ } from '@wordpress/i18n';

import AppearanceThumbnail from './AppearanceThumbnail';
import TileGroup from './TileGroup';

// The interface styles, for each person: how the tool around documents
// looks, from the sidebar to the editor's buttons and menus. Each tile is
// drawn in the colors in use, so only the interface changes between them.
// Those a look uses come first.
export default function InterfaceSection( {
	interfaces,
	looks,
	swatches,
	primary,
	selected,
	onPick,
} ) {
	const ofLooks = new Set( looks.map( ( look ) => look.interface ) );
	const tiles = ( list ) =>
		list.map( ( entry ) => ( {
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
	const groups = [
		{
			title: __( 'From the looks', 'cortext' ),
			list: interfaces.filter( ( entry ) => ofLooks.has( entry.id ) ),
		},
		{
			title: __( 'Any look', 'cortext' ),
			list: interfaces.filter( ( entry ) => ! ofLooks.has( entry.id ) ),
		},
	];

	return (
		<div className="cortext-appearance__section">
			<p className="cortext-appearance__description">
				{ __(
					'How the tool around your documents looks: font, corners and spacing. Only you see it.',
					'cortext'
				) }
			</p>
			{ groups.map( ( group ) =>
				group.list.length ? (
					<div
						key={ group.title }
						className="cortext-appearance__section"
					>
						<h3 className="cortext-appearance__title">
							{ group.title }
						</h3>
						<TileGroup
							name="interface"
							legend={ group.title }
							options={ tiles( group.list ) }
							selected={ selected }
							onPick={ ( option ) => onPick( option.id ) }
						/>
					</div>
				) : null
			) }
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
