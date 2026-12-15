import {
	Button,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalItemGroup as ItemGroup,
} from '@wordpress/components';
import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { __, sprintf } from '@wordpress/i18n';

import AppearanceThumbnail from './AppearanceThumbnail';
import { accentName, FamilySwatches } from './ColorsScreen';
import SummaryRow from './SummaryRow';
import TileGroup from './TileGroup';
import { styleLabel } from '../../theming/looks';
import { resolvePalette } from '../../theming/variants';

// A style's font on a thumbnail's title, since the interface around
// documents doesn't reach readers.
function styleTokens( id ) {
	const style = ( window.cortextBootstrap?.styles ?? [] ).find(
		( entry ) => entry.id === id
	);
	return style ? { 'title-font-family': style.fontDisplay } : undefined;
}

function StyleVisual( { id } ) {
	return (
		<span
			className="cortext-appearance__specimen"
			style={ { fontFamily: styleTokens( id )?.[ 'title-font-family' ] } }
		>
			Aa
		</span>
	);
}

// The tile for the Cortext look: its light and dark sides together, since
// each reader's device picks one.
function CortextThumbnail( { light, dark, style } ) {
	return (
		<span className="cortext-appearance__pair-thumbnail">
			{ [ light, dark ].map( ( palette ) => (
				<AppearanceThumbnail
					key={ palette?.id }
					swatches={ palette?.swatches }
					primary={ palette?.primary }
					tokens={ styleTokens( style ) }
				/>
			) ) }
		</span>
	);
}

// What readers see for someone who can't change it.
function readOnlySummary( published, themeName, light ) {
	if ( published.mode !== 'cortext' ) {
		return themeName
			? sprintf(
					/* translators: %s: the site's WordPress theme, like "Twenty Twenty-Five". */
					__( 'Readers see published documents in %s.', 'cortext' ),
					themeName
			  )
			: __( 'Readers see published documents in your theme.', 'cortext' );
	}
	return sprintf(
		/* translators: 1: document style name, like "Editorial", 2: palette family, like "Margin". */
		__( 'Readers see the %1$s document style, in %2$s colors.', 'cortext' ),
		styleLabel( published.style ),
		light?.family ?? light?.label
	);
}

// Appearance's Readers tab: how published documents look to readers, and
// the preview shows it. For admins it's a site setting: the Cortext look,
// picked as a look or by its colors and document style, or the site's
// WordPress theme, which Cortext has no say in. Everyone else sees what
// it is.
export default function PublishedSection( {
	canManage,
	published,
	palettes,
	looks,
	mine,
	scheme,
	onChange,
} ) {
	const theme = useSelect(
		( select ) => select( coreStore ).getCurrentTheme(),
		[]
	);
	const themeName = theme?.name?.rendered;
	const paletteOf = ( id ) => resolvePalette( palettes, id );
	const light = paletteOf( published.light );
	const dark = paletteOf( published.dark );

	if ( ! canManage ) {
		return (
			<>
				<p className="cortext-appearance__description">
					{ readOnlySummary( published, themeName, light ) }
				</p>
				<p className="cortext-appearance__description">
					{ __(
						'Admins choose how published documents look.',
						'cortext'
					) }
				</p>
			</>
		);
	}

	const isMine = ( look ) =>
		look.palettes.light === published.light &&
		look.palettes.dark === published.dark &&
		look.style === published.style;
	const look = looks.find( isMine );
	// Palettes of your own stay yours, so they can't go to readers.
	const canUseMine =
		! paletteOf( mine.light )?.colors && ! paletteOf( mine.dark )?.colors;
	const usesMine =
		mine.light === published.light &&
		mine.dark === published.dark &&
		mine.style === published.style;
	const isFamily = light && dark && light.pair === ( dark.base ?? dark.id );
	const colorsValue = isFamily
		? [ light.family, accentName( light ) ].filter( Boolean ).join( ' · ' )
		: __( 'Mixed', 'cortext' );

	return (
		<>
			<TileGroup
				name="published-mode"
				legend={ __( 'How published documents look', 'cortext' ) }
				options={ [
					{
						id: 'cortext',
						label: __( 'Cortext look', 'cortext' ),
						thumbnail: (
							<CortextThumbnail
								light={ light }
								dark={ dark }
								style={ published.style }
							/>
						),
					},
					{
						id: 'site',
						label: themeName ?? __( 'Your theme', 'cortext' ),
						thumbnail: theme?.screenshot ? (
							<img
								className="cortext-appearance__theme-shot"
								src={ theme.screenshot }
								alt=""
							/>
						) : (
							<span className="cortext-appearance__theme-shot" />
						),
					},
				] }
				selected={ published.mode }
				onPick={ ( option ) =>
					onChange( { published: { mode: option.id } } )
				}
			/>
			{ published.mode === 'cortext' ? (
				<div className="cortext-appearance__section">
					<div className="cortext-appearance__title-row">
						<h3 className="cortext-appearance__title">
							{ __( 'Look', 'cortext' ) }
						</h3>
						{ usesMine ? null : (
							<Button
								variant="secondary"
								size="compact"
								accessibleWhenDisabled
								disabled={ ! canUseMine }
								label={
									canUseMine
										? undefined
										: __(
												'Palettes of your own stay yours.',
												'cortext'
										  )
								}
								showTooltip={ ! canUseMine }
								onClick={ () =>
									onChange( {
										style: mine.style,
										published: {
											light: mine.light,
											dark: mine.dark,
										},
									} )
								}
							>
								{ __( 'Use mine', 'cortext' ) }
							</Button>
						) }
					</div>
					<TileGroup
						name="published-look"
						legend={ __( 'Look for readers', 'cortext' ) }
						options={ looks.map( ( entry ) => {
							const side = paletteOf( entry.palettes[ scheme ] );
							return {
								id: entry.id,
								label: entry.label,
								thumbnail: (
									<AppearanceThumbnail
										swatches={ side?.swatches }
										primary={ side?.primary }
										tokens={ styleTokens( entry.style ) }
									/>
								),
								look: entry,
							};
						} ) }
						selected={ look?.id }
						onPick={ ( option ) =>
							onChange( {
								style: option.look.style,
								published: {
									light: option.look.palettes.light,
									dark: option.look.palettes.dark,
								},
							} )
						}
					/>
					<ItemGroup isBordered isSeparated>
						<SummaryRow
							path="/readers/colors"
							visual={
								light && dark ? (
									<FamilySwatches
										light={ light }
										dark={ dark }
									/>
								) : null
							}
							label={ __( 'Colors', 'cortext' ) }
							value={ colorsValue }
						/>
						<SummaryRow
							path="/readers/style"
							visual={ <StyleVisual id={ published.style } /> }
							label={ __( 'Document style', 'cortext' ) }
							value={ styleLabel( published.style ) }
						/>
					</ItemGroup>
					<p className="cortext-appearance__description">
						{ __(
							'Each reader’s device picks light or dark. The switch over the preview shows either.',
							'cortext'
						) }
					</p>
				</div>
			) : (
				<p className="cortext-appearance__description">
					{ __(
						'Your theme decides how published documents look, so Cortext can’t preview them. Open one to check.',
						'cortext'
					) }
				</p>
			) }
		</>
	);
}
