import { RadioControl, SelectControl } from '@wordpress/components';
import { __ } from '@wordpress/i18n';

// How published documents look to readers. A site setting.
export default function PublishedSection( { value, palettes, onChange } ) {
	const options = ( scheme ) =>
		palettes
			.filter(
				( palette ) => palette.scheme === scheme && ! palette.colors
			)
			.map( ( { id, label } ) => ( { value: id, label } ) );

	return (
		<div className="cortext-appearance__section">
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
					<SelectControl
						label={ __( 'Light palette', 'cortext' ) }
						value={ value.light }
						options={ options( 'light' ) }
						onChange={ ( light ) =>
							onChange( { ...value, light } )
						}
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>
					<SelectControl
						label={ __( 'Dark palette', 'cortext' ) }
						value={ value.dark }
						options={ options( 'dark' ) }
						onChange={ ( dark ) => onChange( { ...value, dark } ) }
						__next40pxDefaultSize
						__nextHasNoMarginBottom
					/>
				</div>
			) : null }
		</div>
	);
}
