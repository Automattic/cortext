import {
	Button,
	Icon,
	SearchControl,
	SelectControl,
	ToggleControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalItem as Item,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalItemGroup as ItemGroup,
} from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { check, plus } from '@wordpress/icons';

import { AccentControl } from './PaletteVariantControls';
import SummaryRow from './SummaryRow';
import { moonIcon, sunIcon } from '../colorSchemeOptions';
import {
	familyMatches,
	paletteFamilies,
	sortFamilies,
} from '../../theming/looks';
import { updateAppearanceState } from '../../theming/appearanceStore';
import { baseId, resolvePalette, variantId } from '../../theming/variants';

// The accent's name for the home row, as "Teal", or none when the palette
// keeps one without a name.
export function accentName( palette ) {
	const color = palette?.swatches?.[ 3 ];
	const named = palette?.accents?.find(
		( accent ) => accent.color === color
	);
	return named
		? named.name.charAt( 0 ).toUpperCase() + named.name.slice( 1 )
		: '';
}

// A palette at a glance, for lists: each side's surface with a band of its
// sidebar and a dot of its accent, light then dark for a family.
function ListSwatch( { sides } ) {
	return (
		<span className="cortext-appearance__list-swatch" aria-hidden="true">
			{ sides.map( ( [ surface, sidebar, accent ], index ) => (
				<span
					key={ index }
					style={ {
						'--side-surface': surface,
						'--side-sidebar': sidebar,
						'--side-accent': accent,
					} }
				/>
			) ) }
		</span>
	);
}

const sideColors = ( swatches ) => [
	swatches[ 0 ],
	swatches[ 1 ],
	swatches[ 3 ],
];

// A family's two sides, for the home row.
export function FamilySwatches( { light, dark } ) {
	return (
		<ListSwatch
			sides={ [
				sideColors( light.swatches ),
				sideColors( dark.swatches ),
			] }
		/>
	);
}

// One row of a list, as a radio: a swatch, the name, and a check when it's
// the one in use.
function Choice( { name, id, label, sides, isSelected, onPick, children } ) {
	return (
		<Item
			className={ `cortext-appearance__choice${
				isSelected ? ' is-selected' : ''
			}` }
		>
			<input
				id={ id }
				type="radio"
				name={ name }
				className="cortext-appearance__radio"
				checked={ isSelected }
				onChange={ onPick }
			/>
			<label htmlFor={ id } className="cortext-appearance__choice-label">
				<ListSwatch sides={ sides } />
				<span className="cortext-appearance__choice-text">
					<span className="cortext-appearance__choice-name">
						{ label }
					</span>
				</span>
				{ isSelected ? (
					<Icon
						icon={ check }
						size={ 20 }
						className="cortext-appearance__check"
					/>
				) : null }
			</label>
			{ children }
		</Item>
	);
}

function Group( { title, children } ) {
	return (
		<div className="cortext-appearance__list-group">
			<h4 className="cortext-appearance__subtitle">{ title }</h4>
			<ItemGroup className="cortext-appearance__choices">
				{ children }
			</ItemGroup>
		</div>
	);
}

// What a search found nothing for, and the way back.
function NoMatch( { search, onClear } ) {
	return (
		<div className="cortext-appearance__empty">
			<p>
				{ sprintf(
					/* translators: %s: what was searched for. */
					__( 'No palettes match “%s”.', 'cortext' ),
					search.trim()
				) }
			</p>
			<p className="cortext-appearance__description">
				{ __(
					'Try a color, like “green”, or a theme name, like “Nord”.',
					'cortext'
				) }
			</p>
			<Button variant="link" onClick={ onClear }>
				{ __( 'Clear search', 'cortext' ) }
			</Button>
		</div>
	);
}

const GROUPS = () => [
	[ 'yours', __( 'Yours', 'cortext' ) ],
	[ 'cortext', __( 'Made for Cortext', 'cortext' ) ],
	[ 'classic', __( 'Classics', 'cortext' ) ],
];

// A version's name: on its own when the family names its sides apart
// ("Frappé", next to "Mocha"), or after the family's ("Cortext Deep",
// "Gruvbox Soft").
const versionName = ( family, side, version ) =>
	side.official && ! side.official.startsWith( family.name )
		? version.label
		: sprintf(
				/* translators: 1: palette family name, 2: a version of it, like "Deep". */
				__( '%1$s %2$s', 'cortext' ),
				family.name,
				version.label
		  );

// The name a slot shows for its palette: a classic's own name, the
// family's, or the version's.
export function slotName( palette, families ) {
	const family = families.find(
		( entry ) =>
			entry[ palette.scheme ].id === ( palette.base ?? palette.id )
	);
	if ( ! family ) {
		return palette.label;
	}
	const side = family[ palette.scheme ];
	const version = side.versions?.find(
		( entry ) => entry.name === palette.version
	);
	return version
		? versionName( family, side, version )
		: side.official || family.name;
}

export function useFamilies( palettes ) {
	return sortFamilies(
		paletteFamilies( palettes ),
		window.cortextBootstrap?.looks ?? []
	);
}

// Whether both sides come from one family, so one accent serves both.
export function isOneFamily( light, dark ) {
	return Boolean( light && dark && light.pair === ( dark.base ?? dark.id ) );
}

const SIDES = [ 'light', 'dark' ];

const previewSide = ( scheme, palette ) =>
	updateAppearanceState( {
		previewScheme: scheme,
		previewPalettes: palette ? { [ scheme ]: palette } : {},
	} );

// How long the pointer rests on a side's controls before they preview it,
// so crossing the list on the way somewhere else doesn't flash the app; and
// how long a preview outlasts leaving them, so moving across the gap to the
// next one doesn't flash it back either.
const PEEK_DELAY = 300;
const UNPEEK_DELAY = 200;

const peek = { isOn: false, enter: null, leave: null };

const stopPeeking = () => {
	clearTimeout( peek.enter );
	clearTimeout( peek.leave );
	peek.isOn = false;
};

const showPeek = ( scheme, palette ) => {
	clearTimeout( peek.enter );
	clearTimeout( peek.leave );
	peek.isOn = true;
	previewSide( scheme, palette );
};

const leavePeek = () => {
	clearTimeout( peek.enter );
	clearTimeout( peek.leave );
	peek.leave = setTimeout( () => {
		peek.isOn = false;
		previewSide( null );
	}, UNPEEK_DELAY );
};

// A side's own controls preview it while the pointer rests on them or the
// focus is in them: the palette a sun or a moon would use, or the side in
// use for its versions. Once previewing, the next control previews at once.
// The preview goes back to the mode Cortext is in when you leave them,
// whether you picked something or not.
const peekAt = ( scheme, palette ) => ( {
	onMouseEnter: () => {
		if ( peek.isOn ) {
			showPeek( scheme, palette );
			return;
		}
		clearTimeout( peek.leave );
		peek.enter = setTimeout(
			() => showPeek( scheme, palette ),
			PEEK_DELAY
		);
	},
	onMouseLeave: leavePeek,
	onFocus: () => showPeek( scheme, palette ),
	onBlur: ( event ) => {
		if ( ! event.currentTarget.contains( event.relatedTarget ) ) {
			leavePeek();
		}
	},
} );

// What a family's versions change, named for each side, as the control's
// label: "Dark background", "Contrast in light".
const VARIANT_LABELS = {
	background: {
		light: __( 'Light background', 'cortext' ),
		dark: __( 'Dark background', 'cortext' ),
	},
	contrast: {
		light: __( 'Contrast in light', 'cortext' ),
		dark: __( 'Contrast in dark', 'cortext' ),
	},
	flavor: {
		light: __( 'Flavor in light', 'cortext' ),
		dark: __( 'Flavor in dark', 'cortext' ),
	},
	style: {
		light: __( 'Style in light', 'cortext' ),
		dark: __( 'Style in dark', 'cortext' ),
	},
};

// The side's own form among its versions has no version name.
const OWN_FORM = 'default';

// How many letters the options' names may add up to and still fit side by
// side in the sidebar.
const MAX_SIDE_BY_SIDE = 22;

// The versions of the palette in use on a side, under its row: the side's
// own form first ("Default", "Mocha"), then "Deep", "Black"... Changing one
// keeps the accent picked.
function Variants( { scheme, palette, palettes, onPick } ) {
	const base = resolvePalette( palettes, palette.base ?? palette.id );
	if ( ! base?.versions?.length ) {
		return null;
	}
	const labels =
		VARIANT_LABELS[ base.versionsKind ] ?? VARIANT_LABELS.background;
	const options = [
		{
			value: OWN_FORM,
			label: base.versionsDefault || __( 'Default', 'cortext' ),
		},
		...base.versions.map( ( version ) => ( {
			value: version.name,
			label: version.label,
		} ) ),
	];
	const control = {
		label: labels[ scheme ],
		hideLabelFromVision: true,
		value: palette.version || OWN_FORM,
		onChange: ( version ) =>
			onPick(
				variantId(
					base,
					palette.accent ?? '',
					version === OWN_FORM ? '' : version
				)
			),
		__next40pxDefaultSize: true,
		__nextHasNoMarginBottom: true,
	};
	// Side by side while the names fit the sidebar, as Cortext's do; long
	// ones, as Catppuccin's flavors, go in a select.
	const fits =
		options.reduce(
			( length, option ) => length + option.label.length,
			0
		) <= MAX_SIDE_BY_SIDE;
	return (
		<div className="cortext-appearance__variants" { ...peekAt( scheme ) }>
			{ /* The control's name is text; the side's icon goes beside it. */ }
			<span
				className="cortext-appearance__variant-label"
				aria-hidden="true"
			>
				<Icon
					icon={ scheme === 'light' ? sunIcon : moonIcon }
					size={ 16 }
				/>
				{ labels[ scheme ] }
			</span>
			{ fits ? (
				<ToggleGroupControl { ...control } isBlock>
					{ options.map( ( option ) => (
						<ToggleGroupControlOption
							key={ option.value }
							value={ option.value }
							label={ option.label }
						/>
					) ) }
				</ToggleGroupControl>
			) : (
				<SelectControl { ...control } options={ options } />
			) }
		</div>
	);
}

// A row of the list while mixing: the palette, and a sun and a moon to use
// it for that side. A palette of your own has only its side.
function MixRow( {
	label,
	detail,
	sides,
	pressed,
	onUse,
	previews,
	schemes = SIDES,
	children,
} ) {
	return (
		<Item
			className={ `cortext-appearance__mix-row${
				pressed.light || pressed.dark ? ' is-selected' : ''
			}` }
		>
			<div className="cortext-appearance__mix-line">
				<ListSwatch sides={ sides } />
				<span className="cortext-appearance__choice-text">
					<span className="cortext-appearance__choice-name">
						{ label }
					</span>
					{ detail ? (
						<span className="cortext-appearance__choice-detail">
							{ detail }
						</span>
					) : null }
				</span>
				{ SIDES.map( ( scheme ) =>
					schemes.includes( scheme ) ? (
						<Button
							key={ scheme }
							className="cortext-appearance__use"
							size="small"
							icon={ scheme === 'light' ? sunIcon : moonIcon }
							label={
								scheme === 'light'
									? sprintf(
											/* translators: %s: palette name. */
											__( 'Use %s for light', 'cortext' ),
											label
									  )
									: sprintf(
											/* translators: %s: palette name. */
											__( 'Use %s for dark', 'cortext' ),
											label
									  )
							}
							isPressed={ pressed[ scheme ] }
							onClick={ () => onUse( scheme ) }
							{ ...peekAt( scheme, previews[ scheme ] ) }
						/>
					) : (
						<span
							key={ scheme }
							className="cortext-appearance__use-gap"
						/>
					)
				) }
			</div>
			{ children }
		</Item>
	);
}

// Colors, on one screen: what's in use, each side's version, the accent
// when both sides share a family, and every palette. A palette sets light
// and dark at once; "Mix light and dark" picks each side apart, which
// palettes of your own, made for one side, need.
export default function ColorsScreen( {
	palettes,
	lightPalette,
	darkPalette,
	preference,
	resolved,
	setPalette,
	setPalettes,
	onNew,
} ) {
	const [ search, setSearch ] = useState( '' );
	const families = useFamilies( palettes );
	// Nothing left to preview once Colors closes.
	useEffect( () => stopPeeking, [] );
	const own = palettes.filter( ( palette ) => palette.colors );
	const light = resolvePalette( palettes, lightPalette );
	const dark = resolvePalette( palettes, darkPalette );
	const sameFamily = isOneFamily( light, dark );
	const [ isMixing, setMixing ] = useState( ! sameFamily );
	// Sides picked apart, as with a palette of your own, are a mix.
	useEffect( () => {
		if ( ! sameFamily ) {
			setMixing( true );
		}
	}, [ sameFamily ] );

	// With Mode set to Light or Dark, only that side ever shows: no mixing,
	// and only that side's versions and palettes of your own. Picking a
	// palette still sets both, so the other side stays its match.
	const fixed = preference === 'auto' ? null : preference;
	const shownSides = fixed ? [ fixed ] : SIDES;
	const showsMix = ! fixed && isMixing;

	const inUse = { light, dark };
	const ids = {
		light: baseId( palettes, lightPalette ),
		dark: baseId( palettes, darkPalette ),
	};
	const familyOf = ( scheme ) =>
		families.find( ( family ) => family[ scheme ].id === ids[ scheme ] );
	// The family both sides take when mixing stops: the light side's, the
	// dark side's, or Cortext's.
	const whole = familyOf( 'light' ) ?? familyOf( 'dark' ) ?? families[ 0 ];

	let summary = '';
	if ( light && dark ) {
		summary = sameFamily
			? sprintf(
					/* translators: %s: palette name, like "Margin". */
					__( '%s in light and dark.', 'cortext' ),
					light.family
			  )
			: sprintf(
					/* translators: 1: light palette name, 2: dark palette name. */
					__( '%1$s in light, %2$s in dark.', 'cortext' ),
					slotName( light, families ),
					slotName( dark, families )
			  );
	}
	let now = '';
	if ( fixed === 'light' ) {
		now = __(
			'Only light shows now; set Mode to System or Dark to change dark too.',
			'cortext'
		);
	} else if ( fixed === 'dark' ) {
		now = __(
			'Only dark shows now; set Mode to System or Light to change light too.',
			'cortext'
		);
	} else {
		now =
			resolved === 'dark'
				? __(
						'It follows your system’s setting, which is dark now.',
						'cortext'
				  )
				: __(
						'It follows your system’s setting, which is light now.',
						'cortext'
				  );
	}

	const needle = search.trim().toLowerCase();
	const found = {
		yours: own.filter(
			( palette ) =>
				shownSides.includes( palette.scheme ) &&
				( ! needle || palette.label.toLowerCase().includes( needle ) )
		),
		cortext: families.filter(
			( family ) =>
				family.group === 'cortext' && familyMatches( family, search )
		),
		classic: families.filter(
			( family ) =>
				family.group !== 'cortext' && familyMatches( family, search )
		),
	};
	const count =
		found.yours.length + found.cortext.length + found.classic.length;

	// A family's sides as they'd look: the ones in use keep their version
	// and accent.
	const sidesOf = ( family ) =>
		SIDES.map( ( scheme ) =>
			sideColors(
				( ids[ scheme ] === family[ scheme ].id
					? inUse[ scheme ]
					: family[ scheme ]
				).swatches
			)
		);

	// Under a palette in use, its versions for each side it's used on.
	// Under a palette in use: its accent, when it has them and is used on
	// both sides, since an accent applies to both; then its versions for
	// each side it's used on.
	const variantsOf = ( family ) => [
		sameFamily &&
		ids.light === family.light.id &&
		light?.accents?.length ? (
			<AccentControl
				key="accent"
				palettes={ palettes }
				lightPalette={ lightPalette }
				darkPalette={ darkPalette }
				scheme={ resolved }
				setPalettes={ setPalettes }
			/>
		) : null,
		...shownSides
			.filter( ( scheme ) => ids[ scheme ] === family[ scheme ].id )
			.map( ( scheme ) => (
				<Variants
					key={ scheme }
					scheme={ scheme }
					palette={ inUse[ scheme ] }
					palettes={ palettes }
					onPick={ setPalette }
				/>
			) ),
	];

	const familyRow = ( family ) => {
		if ( showsMix ) {
			return (
				<MixRow
					key={ family.light.id }
					label={ family.name }
					sides={ sidesOf( family ) }
					pressed={ {
						light: ids.light === family.light.id,
						dark: ids.dark === family.dark.id,
					} }
					onUse={ ( scheme ) => setPalette( family[ scheme ].id ) }
					previews={ {
						light:
							ids.light === family.light.id
								? lightPalette
								: family.light.id,
						dark:
							ids.dark === family.dark.id
								? darkPalette
								: family.dark.id,
					} }
				>
					{ variantsOf( family ) }
				</MixRow>
			);
		}
		const isSelected = shownSides.every(
			( scheme ) => ids[ scheme ] === family[ scheme ].id
		);
		return (
			<Choice
				key={ family.light.id }
				name="cortext-family"
				id={ `cortext-family-${ family.light.id }` }
				label={ family.name }
				sides={ sidesOf( family ) }
				isSelected={ isSelected }
				onPick={ () => {
					setPalettes( family.light.id, family.dark.id );
					previewSide( null );
				} }
			>
				{ isSelected ? variantsOf( family ) : null }
			</Choice>
		);
	};
	const ownRow = ( palette ) => (
		<MixRow
			key={ palette.id }
			label={ palette.label }
			detail={
				palette.scheme === 'dark'
					? __( 'Dark only', 'cortext' )
					: __( 'Light only', 'cortext' )
			}
			sides={ [ sideColors( palette.swatches ) ] }
			schemes={ [ palette.scheme ] }
			pressed={ {
				[ palette.scheme ]:
					( palette.scheme === 'dark'
						? darkPalette
						: lightPalette ) === palette.id,
			} }
			onUse={ () => setPalette( palette.id ) }
			previews={ { [ palette.scheme ]: palette.id } }
		/>
	);

	return (
		<>
			{ summary || now ? (
				<p className="cortext-appearance__description">
					{ [ summary, now ].filter( Boolean ).join( ' ' ) }
				</p>
			) : null }
			<div className="cortext-appearance__section cortext-appearance__section--palettes">
				<h3 className="cortext-appearance__title">
					{ __( 'Palettes', 'cortext' ) }
				</h3>
				<SearchControl
					label={ __( 'Search palettes', 'cortext' ) }
					placeholder={ __( 'Search palettes', 'cortext' ) }
					value={ search }
					onChange={ setSearch }
					size="compact"
					__nextHasNoMarginBottom
				/>
				{ fixed ? null : (
					<ToggleControl
						label={ __( 'Mix light and dark', 'cortext' ) }
						help={
							isMixing && whole
								? sprintf(
										/* translators: %s: palette name, like "Margin". */
										__(
											'Turn off to use %s for both.',
											'cortext'
										),
										whole.name
								  )
								: __(
										'Each palette sets both modes.',
										'cortext'
								  )
						}
						checked={ isMixing }
						onChange={ ( on ) => {
							setMixing( on );
							if ( ! on && whole && ! sameFamily ) {
								setPalettes( whole.light.id, whole.dark.id );
							}
							previewSide( null );
						} }
						__nextHasNoMarginBottom
					/>
				) }
				<Group title={ __( 'Yours', 'cortext' ) }>
					<Item className="cortext-appearance__new-row">
						<Button
							variant="tertiary"
							icon={ plus }
							onClick={ onNew }
							__next40pxDefaultSize
						>
							{ __( 'New palette', 'cortext' ) }
						</Button>
					</Item>
					{ found.yours.map( ownRow ) }
					{ own.length ? (
						<SummaryRow
							path="/colors/own"
							label={ __( 'Manage your palettes', 'cortext' ) }
							value={ String( own.length ) }
						/>
					) : null }
				</Group>
				{ count ? (
					GROUPS()
						.filter( ( [ group ] ) => group !== 'yours' )
						.map( ( [ group, title ] ) =>
							found[ group ].length ? (
								<Group key={ group } title={ title }>
									{ found[ group ].map( familyRow ) }
								</Group>
							) : null
						)
				) : (
					<NoMatch
						search={ search }
						onClear={ () => setSearch( '' ) }
					/>
				) }
			</div>
		</>
	);
}
