import { CustomSelectControl } from '@wordpress/components';

import PaletteSwatches from './PaletteSwatches';

// A select of palettes with each one's swatch: in the list, drawn by the
// option's class from its colors, and next to the field for the one
// picked. Cortext's own come first, then the classics, then yours.
// Classics show their own name for the side when it says something the
// family's doesn't, like "Latte".
export default function PaletteSelect( {
	label,
	palettes,
	value,
	onChange,
	onFocus,
} ) {
	const rank = ( palette ) =>
		( { cortext: 0, classic: 1 } )[ palette.group ] ?? 2;
	const options = [ ...palettes ]
		.sort( ( a, b ) => rank( a ) - rank( b ) )
		.map( ( palette ) => ( {
			key: palette.id,
			name:
				palette.official &&
				! palette.official.startsWith( palette.family )
					? `${ palette.label } (${ palette.official })`
					: palette.label,
			className: 'cortext-palette-option',
			style: {
				'--swatch-surface': palette.swatches[ 0 ],
				'--swatch-sidebar': palette.swatches[ 1 ],
				'--swatch-accent': palette.swatches[ 3 ],
			},
		} ) );
	const picked = palettes.find( ( palette ) => palette.id === value );

	// The label shows above the swatch and the field together; the field
	// keeps it for assistive technology.
	return (
		<div className="cortext-palette-select">
			<span className="cortext-palette-select__label" aria-hidden="true">
				{ label }
			</span>
			<span className="cortext-palette-select__field">
				{ picked ? (
					<PaletteSwatches swatches={ picked.swatches } />
				) : null }
				<CustomSelectControl
					label={ label }
					hideLabelFromVision
					options={ options }
					value={ options.find( ( option ) => option.key === value ) }
					onChange={ ( { selectedItem } ) =>
						onChange( selectedItem.key )
					}
					onFocus={ onFocus }
					__next40pxDefaultSize
				/>
			</span>
		</div>
	);
}
