import { BaseControl, ColorPalette } from '@wordpress/components';
import { useInstanceId } from '@wordpress/compose';
import { __ } from '@wordpress/i18n';

import { resolvePalette, variantId } from '../../theming/variants';

// Accent names are the palette's own words ("teal", "mauve"), shown as
// names, like palette names.
const accentLabel = ( name ) =>
	name.charAt( 0 ).toUpperCase() + name.slice( 1 );

// The family's accents in the colors of the side being shown. Its own
// accent, when no named one matches it, comes first as "Default". Picking
// one applies it to both sides; a side without it, or whose own accent it
// is, keeps its own.
export function AccentControl( {
	palettes,
	lightPalette,
	darkPalette,
	scheme,
	setPalettes,
} ) {
	const id = useInstanceId( AccentControl, 'cortext-accent' );
	const light = resolvePalette( palettes, lightPalette );
	const dark = resolvePalette( palettes, darkPalette );
	const shown = scheme === 'dark' ? dark : light;
	const shownBase = resolvePalette( palettes, shown.base ?? shown.id );
	const own = shownBase.swatches[ 3 ];
	const named = ( shownBase.accents ?? [] ).map( ( accent ) => ( {
		name: accentLabel( accent.name ),
		color: accent.color,
		key: accent.name,
	} ) );
	const colors = named.some( ( accent ) => accent.color === own )
		? named
		: [
				{ name: __( 'Default', 'cortext' ), color: own, key: '' },
				...named,
		  ];

	const sideWith = ( side, accent ) => {
		const base = resolvePalette( palettes, side.base ?? side.id );
		return variantId( base, accent, side.version );
	};

	return (
		<BaseControl
			id={ id }
			label={ __( 'Accent', 'cortext' ) }
			__nextHasNoMarginBottom
		>
			<ColorPalette
				id={ id }
				colors={ colors }
				value={ shown.swatches[ 3 ] }
				onChange={ ( color ) => {
					const picked = colors.find(
						( accent ) => accent.color === color
					);
					if ( ! picked ) {
						return;
					}
					setPalettes(
						sideWith( light, picked.key ),
						sideWith( dark, picked.key )
					);
				} }
				disableCustomColors
				clearable={ false }
			/>
		</BaseControl>
	);
}
