import { RadioControl } from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import PaletteSelect from './PaletteSelect';

// How published documents look to readers. A site setting, for admins.
export default function PublishedSection( { value, palettes, onChange } ) {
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
							'Your document style, in the light or dark palette each reader’s device asks for.',
							'cortext'
						),
					},
				] }
			/>
			{ value.mode === 'cortext' ? (
				<div className="cortext-appearance__published-palettes">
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
