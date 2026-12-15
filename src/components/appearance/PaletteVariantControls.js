import {
	Button,
	ColorIndicator,
	ColorPalette,
	Dropdown,
	FlexItem,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalDropdownContentWrapper as DropdownContentWrapper,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import { resolvePalette, variantId } from '../../theming/variants';

// Accent names are the palette's own words ("teal", "mauve"), shown as
// names, like palette names.
const accentLabel = ( name ) =>
	name.charAt( 0 ).toUpperCase() + name.slice( 1 );

// The family's accents in the colors of the side being shown, as a row
// like the color rows of Global Styles: the one in use and its name, and a
// popover with WordPress's own palette to pick another. The version's own accent, when no named one
// matches it, comes first as "Default". Picking one applies it to both
// sides, where a side without it keeps its own; with `side`, only to that
// side, for two families picked apart.
export function AccentControl( {
	palettes,
	lightPalette,
	darkPalette,
	scheme,
	side,
	setPalettes,
	setPalette,
} ) {
	const light = resolvePalette( palettes, lightPalette );
	const dark = resolvePalette( palettes, darkPalette );
	const shown = scheme === 'dark' ? dark : light;
	const shownBase = resolvePalette( palettes, shown.base ?? shown.id );
	// The accent the version comes with, before any picked.
	const own = resolvePalette(
		palettes,
		variantId( shownBase, '', shown.version )
	).swatches[ 3 ];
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
	const current = colors.find(
		( accent ) => accent.color === shown.swatches[ 3 ]
	);

	const sideWith = ( palette, accent ) => {
		const base = resolvePalette( palettes, palette.base ?? palette.id );
		return variantId( base, accent, palette.version );
	};

	const pick = ( color ) => {
		const picked = colors.find( ( accent ) => accent.color === color );
		if ( ! picked ) {
			return;
		}
		if ( side ) {
			setPalette( sideWith( shown, picked.key ) );
			return;
		}
		setPalettes(
			sideWith( light, picked.key ),
			sideWith( dark, picked.key )
		);
	};

	return (
		<Dropdown
			className="cortext-appearance__accent block-editor-tools-panel-color-gradient-settings__dropdown"
			popoverProps={ {
				placement: 'right-start',
				offset: 36,
				shift: true,
			} }
			renderToggle={ ( { isOpen, onToggle } ) => (
				<Button
					className={ [
						'block-editor-panel-color-gradient-settings__dropdown',
						isOpen && 'is-open',
					]
						.filter( Boolean )
						.join( ' ' ) }
					onClick={ onToggle }
					aria-expanded={ isOpen }
					__next40pxDefaultSize
				>
					<HStack justify="flex-start">
						<ColorIndicator colorValue={ shown.swatches[ 3 ] } />
						<FlexItem className="block-editor-panel-color-gradient-settings__color-name">
							{ __( 'Accent', 'cortext' ) }
						</FlexItem>
						<FlexItem className="cortext-appearance__accent-name">
							{ current?.name }
						</FlexItem>
					</HStack>
				</Button>
			) }
			renderContent={ () => (
				<DropdownContentWrapper paddingSize="none">
					<div className="block-editor-panel-color-gradient-settings__dropdown-content">
						<div className="block-editor-color-gradient-control__panel">
							<ColorPalette
								colors={ colors }
								value={ shown.swatches[ 3 ] }
								onChange={ pick }
								disableCustomColors
								clearable={ false }
							/>
						</div>
					</div>
				</DropdownContentWrapper>
			) }
		/>
	);
}
