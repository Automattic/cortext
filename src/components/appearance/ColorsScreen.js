import { Button, Icon, SearchControl } from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { check, chevronRight } from '@wordpress/icons';

import PaletteSwatches from './PaletteSwatches';
import { AccentControl } from './PaletteVariantControls';
import SummaryRow from './SummaryRow';
import { moonIcon, sunIcon } from '../colorSchemeOptions';
import {
	familyMatches,
	officialNames,
	paletteFamilies,
	sortFamilies,
} from '../../theming/looks';
import { baseId, resolvePalette, variantId } from '../../theming/variants';

// Both sides of a family, side by side.
export function FamilySwatches( { light, dark } ) {
	return (
		<span className="cortext-appearance__pair">
			<PaletteSwatches swatches={ light.swatches } />
			<PaletteSwatches swatches={ dark.swatches } />
		</span>
	);
}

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

// One row of a list, as a radio: a swatch, the name, and a check when it's
// the one in use.
function Choice( {
	name,
	id,
	label,
	detail,
	spoken,
	sides,
	isSelected,
	isVersion,
	onPick,
} ) {
	return (
		<div
			className={ `cortext-appearance__choice${
				isSelected ? ' is-selected' : ''
			}${ isVersion ? ' is-version' : '' }` }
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
						{ spoken ? (
							<span className="screen-reader-text">
								{ spoken }
							</span>
						) : null }
					</span>
					{ detail ? (
						<span
							className="cortext-appearance__choice-detail"
							aria-hidden={ spoken ? 'true' : undefined }
						>
							{ detail }
						</span>
					) : null }
				</span>
				{ isSelected ? (
					<Icon
						icon={ check }
						size={ 20 }
						className="cortext-appearance__check"
					/>
				) : null }
			</label>
		</div>
	);
}

function Group( { title, children } ) {
	return (
		<div className="cortext-appearance__list-group">
			<h4 className="cortext-appearance__subtitle">{ title }</h4>
			<div className="cortext-appearance__choices">{ children }</div>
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

// Colors: the two palettes in use, each opening the list of its side, the
// accent, and every family, which sets both sides at once.
export default function ColorsScreen( {
	palettes,
	lightPalette,
	darkPalette,
	preference,
	resolved,
	setPalette,
	setPalettes,
	shownScheme,
	onOpen,
} ) {
	const [ search, setSearch ] = useState( '' );
	const families = useFamilies( palettes );
	const own = palettes.filter( ( palette ) => palette.colors );
	const light = resolvePalette( palettes, lightPalette );
	const dark = resolvePalette( palettes, darkPalette );
	const sameFamily = isOneFamily( light, dark );

	const slot = ( scheme, palette ) => (
		<button
			type="button"
			className="cortext-appearance__slot"
			data-opens={ scheme }
			onClick={ () => onOpen( scheme ) }
		>
			<ListSwatch sides={ [ sideColors( palette.swatches ) ] } />
			<span className="cortext-appearance__choice-text">
				<span className="cortext-appearance__slot-side">
					<Icon
						icon={ scheme === 'light' ? sunIcon : moonIcon }
						size={ 12 }
					/>
					{ scheme === 'light'
						? __( 'Light', 'cortext' )
						: __( 'Dark', 'cortext' ) }
				</span>
				<span className="cortext-appearance__choice-name">
					{ slotName( palette, families ) }
				</span>
			</span>
			{ resolved === scheme ? (
				<span className="cortext-appearance__now">
					{
						/* translators: Marks the palette Cortext uses right now. */
						__( 'Now', 'cortext' )
					}
				</span>
			) : null }
			<Icon icon={ chevronRight } size={ 20 } />
		</button>
	);

	const needle = search.trim().toLowerCase();
	const isPicked = ( family ) =>
		family.light.id === baseId( palettes, lightPalette ) &&
		family.dark.id === baseId( palettes, darkPalette );
	const familyChoice = ( family ) => {
		const isSelected = isPicked( family );
		const names = officialNames( family );
		return (
			<Choice
				key={ family.light.id }
				name="cortext-family"
				id={ `cortext-family-${ family.light.id }` }
				label={ family.name }
				detail={
					names
						? [ names.light, names.dark ]
								.filter( Boolean )
								.join( ' · ' )
						: ''
				}
				spoken={
					names
						? sprintf(
								/* translators: 1: official name of the light side, 2: of the dark side. */
								__( ', light %1$s, dark %2$s', 'cortext' ),
								names.light || family.name,
								names.dark || family.name
						  )
						: ''
				}
				sides={ [
					sideColors(
						( isSelected ? light : family.light ).swatches
					),
					sideColors( ( isSelected ? dark : family.dark ).swatches ),
				] }
				isSelected={ isSelected }
				onPick={ () => setPalettes( family.light.id, family.dark.id ) }
			/>
		);
	};
	const ownChoice = ( palette ) => (
		<Choice
			key={ palette.id }
			name={ `cortext-own-${ palette.scheme }` }
			id={ `cortext-own-${ palette.id }` }
			label={ palette.label }
			detail={
				palette.scheme === 'dark'
					? __( 'Dark only', 'cortext' )
					: __( 'Light only', 'cortext' )
			}
			sides={ [ sideColors( palette.swatches ) ] }
			isSelected={
				( palette.scheme === 'dark' ? darkPalette : lightPalette ) ===
				palette.id
			}
			onPick={ () => setPalette( palette.id ) }
		/>
	);
	const found = {
		yours: own.filter(
			( palette ) =>
				! needle || palette.label.toLowerCase().includes( needle )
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

	return (
		<>
			<div className="cortext-appearance__section">
				<div className="cortext-appearance__slots">
					{ light ? slot( 'light', light ) : null }
					{ dark ? slot( 'dark', dark ) : null }
				</div>
				{ preference === 'auto' ? (
					<p className="cortext-appearance__description">
						{ __(
							'Follows your system’s light or dark setting.',
							'cortext'
						) }
					</p>
				) : null }
				{ ! sameFamily ? (
					<p className="cortext-appearance__description">
						{ __( 'Each side has its own accent.', 'cortext' ) }
					</p>
				) : null }
			</div>
			{ sameFamily && light?.accents?.length ? (
				<AccentControl
					palettes={ palettes }
					lightPalette={ lightPalette }
					darkPalette={ darkPalette }
					scheme={ shownScheme }
					setPalettes={ setPalettes }
				/>
			) : null }
			<SearchControl
				label={ __( 'Search palettes', 'cortext' ) }
				placeholder={ __( 'Search palettes', 'cortext' ) }
				value={ search }
				onChange={ setSearch }
				size="compact"
				__nextHasNoMarginBottom
			/>
			<div className="cortext-appearance__section">
				<h3 className="cortext-appearance__title">
					{ __( 'Palettes', 'cortext' ) }
				</h3>
				<p className="cortext-appearance__description">
					{ __( 'Each one sets light and dark.', 'cortext' ) }
				</p>
				{ count ? (
					GROUPS().map( ( [ group, title ] ) =>
						found[ group ].length ? (
							<Group key={ group } title={ title }>
								{ group === 'yours'
									? found.yours.map( ownChoice )
									: found[ group ].map( familyChoice ) }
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
			<div className="cortext-appearance__footer">
				<SummaryRow
					label={ __( 'Your palettes', 'cortext' ) }
					value={ own.length ? String( own.length ) : '' }
					opens="own"
					onClick={ () => onOpen( 'own' ) }
				/>
			</div>
		</>
	);
}

// Light palette, or Dark palette: that side of every family, with its
// versions under it, and your own palettes for that side. Picking one sets
// only that side; the preview shows it meanwhile.
export function SlotScreen( {
	scheme,
	palettes,
	lightPalette,
	darkPalette,
	setPalette,
} ) {
	const [ search, setSearch ] = useState( '' );
	const families = useFamilies( palettes );
	const light = resolvePalette( palettes, lightPalette );
	const dark = resolvePalette( palettes, darkPalette );
	const selected = scheme === 'dark' ? dark : light;
	const selectedId = scheme === 'dark' ? darkPalette : lightPalette;
	const selectedKey = selected
		? `${ selected.base ?? selected.id }|${ selected.version ?? '' }`
		: '';
	const needle = search.trim().toLowerCase();
	const matches = ( ...texts ) =>
		! needle ||
		texts.some( ( text ) => text?.toLowerCase().includes( needle ) );

	const rows = ( group ) => {
		if ( group === 'yours' ) {
			return palettes
				.filter(
					( palette ) =>
						palette.colors &&
						palette.scheme === scheme &&
						matches( palette.label )
				)
				.map( ( palette ) => (
					<Choice
						key={ palette.id }
						name={ `cortext-${ scheme }-palette` }
						id={ `cortext-${ scheme }-${ palette.id }` }
						label={ palette.label }
						sides={ [ sideColors( palette.swatches ) ] }
						isSelected={ selectedId === palette.id }
						onPick={ () => setPalette( palette.id ) }
					/>
				) );
		}
		return families
			.filter( ( family ) =>
				group === 'cortext'
					? family.group === 'cortext'
					: family.group !== 'cortext'
			)
			.flatMap( ( family ) => {
				const side = family[ scheme ];
				const entries = [
					{
						key: `${ side.id }|`,
						label:
							side.official ||
							( scheme === 'light'
								? sprintf(
										/* translators: %s: palette family name. */
										__( '%s light', 'cortext' ),
										family.name
								  )
								: family.name ),
						swatches: side.swatches,
						version: '',
					},
					...( side.versions ?? [] ).map( ( version ) => ( {
						key: `${ side.id }|${ version.name }`,
						label: versionName( family, side, version ),
						swatches: version.swatches,
						version: version.name,
						isVersion: true,
					} ) ),
				];
				return entries
					.filter( ( entry ) => matches( entry.label, family.name ) )
					.map( ( entry ) => (
						<Choice
							key={ entry.key }
							name={ `cortext-${ scheme }-palette` }
							id={ `cortext-${ scheme }-${ entry.key.replace(
								'|',
								'-'
							) }` }
							label={ entry.label }
							sides={ [ sideColors( entry.swatches ) ] }
							isSelected={ entry.key === selectedKey }
							isVersion={ entry.isVersion }
							onPick={ () =>
								// A version keeps the accent picked, when its
								// family has it.
								setPalette(
									variantId(
										side,
										selected?.accent ?? '',
										entry.version
									)
								)
							}
						/>
					) );
			} );
	};
	const groups = GROUPS()
		.map( ( [ group, title ] ) => [ group, title, rows( group ) ] )
		.filter( ( [ , , list ] ) => list.length );

	return (
		<>
			<p className="cortext-appearance__description">
				{ scheme === 'dark'
					? __(
							'Only the dark side changes. The preview shows it while you pick.',
							'cortext'
					  )
					: __(
							'Only the light side changes. The preview shows it while you pick.',
							'cortext'
					  ) }
			</p>
			{ ! isOneFamily( light, dark ) && selected?.accents?.length ? (
				<AccentControl
					palettes={ palettes }
					lightPalette={ lightPalette }
					darkPalette={ darkPalette }
					scheme={ scheme }
					side={ scheme }
					setPalette={ setPalette }
				/>
			) : null }
			<SearchControl
				label={ __( 'Search palettes', 'cortext' ) }
				placeholder={ __( 'Search palettes', 'cortext' ) }
				value={ search }
				onChange={ setSearch }
				size="compact"
				__nextHasNoMarginBottom
			/>
			{ groups.length ? (
				groups.map( ( [ group, title, list ] ) => (
					<Group key={ group } title={ title }>
						{ list }
					</Group>
				) )
			) : (
				<NoMatch search={ search } onClear={ () => setSearch( '' ) } />
			) }
		</>
	);
}
