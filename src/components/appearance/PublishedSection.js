import { RadioControl, SelectControl } from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import PaletteSelect from './PaletteSelect';
import { styleName } from '../../theming/looks';

// How published documents look to readers. A site setting, for admins:
// like the rest of the site, or the Cortext look with a document style and
// palettes of their own, apart from what anyone writes in.
export default function PublishedSection( {
	value,
	style,
	styles,
	palettes,
	onPickStyle,
	onChange,
} ) {
	const builtIn = ( scheme ) =>
		palettes.filter(
			( palette ) => palette.scheme === scheme && ! palette.colors
		);

	return (
		<div className="cortext-appearance__section">
			<p className="cortext-appearance__description">
				{ __(
					'How readers see the documents you publish. Only admins can change this.',
					'cortext'
				) }
			</p>
			<RadioControl
				label={ __( 'How published documents look', 'cortext' ) }
				hideLabelFromVision
				selected={ value.mode }
				onChange={ ( mode ) => onChange( { ...value, mode } ) }
				options={ [
					{
						value: 'site',
						label: __( 'Like the rest of your site', 'cortext' ),
						description: __(
							'They use your WordPress theme.',
							'cortext'
						),
					},
					{
						value: 'cortext',
						label: __( 'Like Cortext', 'cortext' ),
						description: __(
							'A document style and palettes of their own, chosen here.',
							'cortext'
						),
					},
				] }
			/>
			{ value.mode === 'cortext' ? (
				<div className="cortext-appearance__published-palettes">
					<SelectControl
						label={ __( 'Document style', 'cortext' ) }
						value={ style }
						options={ styles.map( ( entry ) => ( {
							value: entry.id,
							label: styleName( entry ),
						} ) ) }
						onChange={ onPickStyle }
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>
					<PaletteSelect
						label={ __( 'Light palette', 'cortext' ) }
						palettes={ builtIn( 'light' ) }
						value={ value.light }
						onChange={ ( light ) =>
							onChange( { ...value, light } )
						}
					/>
					<PaletteSelect
						label={ __( 'Dark palette', 'cortext' ) }
						palettes={ builtIn( 'dark' ) }
						value={ value.dark }
						onChange={ ( dark ) => onChange( { ...value, dark } ) }
					/>
					<p className="cortext-appearance__description">
						{ __(
							'Each reader’s device picks light or dark.',
							'cortext'
						) }
					</p>
				</div>
			) : null }
		</div>
	);
}
