import { RadioControl, SelectControl } from '@wordpress/components';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { __, sprintf } from '@wordpress/i18n';

import PaletteSelect from './PaletteSelect';
import { styleName } from '../../theming/looks';

// How published documents look to readers. A site setting, for admins: the
// Cortext look with a document style and palettes of their own, apart from
// what anyone writes in, or like the rest of the site, in its WordPress
// theme, which this names and shows, since Cortext has no say in it.
export default function PublishedSection( {
	value,
	style,
	styles,
	palettes,
	onPickStyle,
	onChange,
} ) {
	const theme = useSelect(
		( select ) => select( coreStore ).getCurrentTheme(),
		[]
	);
	const themeName = theme?.name?.rendered;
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
						value: 'cortext',
						label: __( 'Like Cortext', 'cortext' ),
						description: __(
							'A document style and palettes of their own, chosen here.',
							'cortext'
						),
					},
					{
						value: 'site',
						label: __( 'Like the rest of your site', 'cortext' ),
						description: themeName
							? sprintf(
									/* translators: %s: the site's WordPress theme, like "Twenty Twenty-Five". */
									__(
										'They use your theme, %s. Cortext doesn’t control how it shows them.',
										'cortext'
									),
									themeName
							  )
							: __(
									'They use your WordPress theme. Cortext doesn’t control how it shows them.',
									'cortext'
							  ),
					},
				] }
			/>
			{ value.mode === 'site' && theme?.screenshot ? (
				<img
					className="cortext-appearance__theme-shot"
					src={ theme.screenshot }
					alt=""
				/>
			) : null }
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
