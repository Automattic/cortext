import { Icon } from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import { check } from '@wordpress/icons';

import PaletteSwatches from './PaletteSwatches';

// Built-in palettes grouped into their light and dark pair.
export function families( palettes ) {
	const byId = Object.fromEntries(
		palettes.map( ( palette ) => [ palette.id, palette ] )
	);
	return palettes
		.filter(
			( palette ) => palette.scheme === 'light' && byId[ palette.pair ]
		)
		.map( ( light ) => ( {
			name: light.family,
			light,
			dark: byId[ light.pair ],
		} ) );
}

// One option per family, showing both halves, so a pick sets light and
// dark at once.
export default function PaletteFamilies( {
	palettes,
	lightPalette,
	darkPalette,
	onPick,
} ) {
	return (
		<fieldset className="cortext-appearance__section">
			<legend className="cortext-appearance__title">
				{ __( 'Palettes', 'cortext' ) }
			</legend>
			<p className="cortext-appearance__description">
				{ __( 'Each has a light and a dark side.', 'cortext' ) }
			</p>
			<div className="cortext-appearance__families">
				{ families( palettes ).map( ( family ) => {
					const isSelected =
						family.light.id === lightPalette &&
						family.dark.id === darkPalette;
					const id = `cortext-family-${ family.light.id }`;
					return (
						<div
							key={ family.light.id }
							className={ `cortext-appearance__family${
								isSelected ? ' is-selected' : ''
							}` }
						>
							<input
								id={ id }
								type="radio"
								name="cortext-family"
								className="cortext-appearance__radio"
								checked={ isSelected }
								onChange={ () => onPick( family ) }
							/>
							<label
								htmlFor={ id }
								className="cortext-appearance__family-label"
							>
								<span
									className="cortext-appearance__family-preview"
									aria-hidden="true"
								>
									<PaletteSwatches
										swatches={ family.light.swatches }
										size="large"
									/>
									<PaletteSwatches
										swatches={ family.dark.swatches }
										size="large"
									/>
								</span>
								<span className="cortext-appearance__family-name">
									<span>{ family.name }</span>
									{ isSelected ? (
										<Icon icon={ check } size={ 20 } />
									) : null }
								</span>
								<span className="screen-reader-text">
									{ sprintf(
										/* translators: 1: light palette name, 2: dark palette name. */
										__( '%1$s and %2$s', 'cortext' ),
										family.light.label,
										family.dark.label
									) }
								</span>
							</label>
						</div>
					);
				} ) }
			</div>
		</fieldset>
	);
}
