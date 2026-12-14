import {
	Button,
	ColorIndicator,
	ColorPalette,
	Dropdown,
	FlexItem,
	MenuGroup,
	MenuItemsChoice,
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

// A setting on Colors as a row like the color rows of Global Styles: a
// small picture, the name and what's picked, opening a popover to change
// it.
function SettingRow( { className, indicator, label, value, renderContent } ) {
	return (
		<Dropdown
			className={ `${ className } block-editor-tools-panel-color-gradient-settings__dropdown` }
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
						{ indicator }
						<FlexItem className="block-editor-panel-color-gradient-settings__color-name">
							{ label }
						</FlexItem>
						<FlexItem className="cortext-appearance__setting-value">
							{ value }
						</FlexItem>
					</HStack>
				</Button>
			) }
			renderContent={ ( props ) => (
				<DropdownContentWrapper paddingSize="none">
					{ renderContent( props ) }
				</DropdownContentWrapper>
			) }
		/>
	);
}

// A side's versions, when its family has them: Default, then "Deep",
// "Black"... Picking one keeps the accent picked; `onPick` hears the side.
export function VersionControl( { scheme, palette, palettes, onPick } ) {
	const base = resolvePalette( palettes, palette.base ?? palette.id );
	if ( ! base?.versions?.length ) {
		return null;
	}
	const choices = [
		{ value: '', label: __( 'Default', 'cortext' ) },
		...base.versions.map( ( version ) => ( {
			value: version.name,
			label: version.label,
		} ) ),
	];
	const [ surface, sidebar, , accent ] = palette.swatches;
	return (
		<SettingRow
			className="cortext-appearance__version"
			indicator={
				<span
					className="cortext-appearance__list-swatch is-small"
					aria-hidden="true"
				>
					<span
						style={ {
							'--side-surface': surface,
							'--side-sidebar': sidebar,
							'--side-accent': accent,
						} }
					/>
				</span>
			}
			label={
				scheme === 'light'
					? __( 'Light version', 'cortext' )
					: __( 'Dark version', 'cortext' )
			}
			value={
				choices.find(
					( choice ) => choice.value === ( palette.version ?? '' )
				)?.label
			}
			renderContent={ ( { onClose } ) => (
				<div className="cortext-appearance__menu">
					<MenuGroup
						label={
							scheme === 'light'
								? __( 'Light version', 'cortext' )
								: __( 'Dark version', 'cortext' )
						}
					>
						<MenuItemsChoice
							choices={ choices }
							value={ palette.version ?? '' }
							onSelect={ ( version ) => {
								onPick(
									variantId(
										base,
										palette.accent ?? '',
										version
									)
								);
								onClose();
							} }
						/>
					</MenuGroup>
				</div>
			) }
		/>
	);
}

// The family's accents in the colors of the side being shown, as a row
// like the color rows of Global Styles: the one in use and its name, and a
// popover with WordPress's own palette to pick another. The version's own accent, when no named one
// matches it, comes first as "Default". Picking one applies it to both
// sides, where a side without it keeps its own.
export function AccentControl( {
	palettes,
	lightPalette,
	darkPalette,
	scheme,
	setPalettes,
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
		setPalettes(
			sideWith( light, picked.key ),
			sideWith( dark, picked.key )
		);
	};

	return (
		<SettingRow
			className="cortext-appearance__accent"
			indicator={ <ColorIndicator colorValue={ shown.swatches[ 3 ] } /> }
			label={ __( 'Accent', 'cortext' ) }
			value={ current?.name }
			renderContent={ () => (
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
			) }
		/>
	);
}
