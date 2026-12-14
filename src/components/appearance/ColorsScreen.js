import { Button, Icon, SearchControl } from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import PaletteSwatches from './PaletteSwatches';
import { AccentControl } from './PaletteVariantControls';
import SummaryRow from './SummaryRow';
import { moonIcon, sunIcon } from '../colorSchemeOptions';
import {
	familyMatches,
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

// The accent's name for the home row, as "Cyan", or none when the palette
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

// A large swatch: each side's surface with a line of its text and a bar of
// its accent, light then dark for a family.
function TileSwatch( { sides } ) {
	return (
		<span
			className="cortext-appearance__palette-tile-swatch"
			aria-hidden="true"
		>
			{ sides.map( ( [ surface, ink, accent ], index ) => (
				<span
					key={ index }
					className="cortext-appearance__palette-tile-side"
					style={ {
						'--tile-surface': surface,
						'--tile-ink': ink,
						'--tile-accent': accent,
					} }
				>
					<span className="cortext-appearance__palette-tile-ink" />
					<span className="cortext-appearance__palette-tile-accent" />
				</span>
			) ) }
		</span>
	);
}

// One tile of a grid, as a radio: the swatch, then its name.
function Tile( { name, id, label, sides, isSelected, onPick } ) {
	return (
		<div
			className={ `cortext-appearance__palette-tile${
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
			<label
				htmlFor={ id }
				className="cortext-appearance__palette-tile-label"
			>
				<TileSwatch sides={ sides } />
				<span className="cortext-appearance__palette-tile-name">
					{ label }
				</span>
			</label>
		</div>
	);
}

function Grid( { title, children } ) {
	return (
		<div className="cortext-appearance__section">
			<h3 className="cortext-appearance__title">{ title }</h3>
			<div className="cortext-appearance__palette-tiles">
				{ children }
			</div>
		</div>
	);
}

// A side's colors as a tile draws them, with a version's surface when it's
// one.
const sideColors = ( palette, version ) => {
	const swatches = version?.swatches ?? palette.swatches;
	return [ swatches[ 0 ], swatches[ 2 ], swatches[ 3 ] ];
};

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

// Every palette one side can take: your own for that side, then each
// family's side and its versions (Deep, Black; Frappé…).
function sideChoices( families, own, scheme ) {
	const choices = own
		.filter( ( palette ) => palette.scheme === scheme )
		.map( ( palette ) => ( {
			group: 'yours',
			base: palette,
			label: palette.label,
		} ) );
	families.forEach( ( family ) => {
		const side = family[ scheme ];
		choices.push( {
			group: family.group === 'cortext' ? 'cortext' : 'classic',
			family,
			base: side,
			label:
				side.official ||
				( scheme === 'light'
					? sprintf(
							/* translators: %s: palette family name. */
							__( '%s light', 'cortext' ),
							family.name
					  )
					: family.name ),
		} );
		( side.versions ?? [] ).forEach( ( version ) =>
			choices.push( {
				group: family.group === 'cortext' ? 'cortext' : 'classic',
				family,
				base: side,
				version,
				label: versionName( family, side, version ),
			} )
		);
	} );
	return choices;
}

// The name a slot shows for its palette: a classic's own name, the
// family's, or the version's.
function slotName( palette, families ) {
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
	if ( version ) {
		return versionName( family, side, version );
	}
	return side.official || family.name;
}

// Colors: the two palettes in use, light and dark, with the accent, then
// every family to pick both at once. A slot opens the palettes of its side
// alone, versions and your own included, so mixing two families and
// picking a darker version are one gesture.
export default function ColorsScreen( {
	palettes,
	lightPalette,
	darkPalette,
	preference,
	setPalette,
	setPalettes,
	onPreviewScheme,
	shownScheme,
	onOpen,
} ) {
	const [ search, setSearch ] = useState( '' );
	const [ slot, setSlot ] = useState( null );
	const families = sortFamilies(
		paletteFamilies( palettes ),
		window.cortextBootstrap?.looks ?? []
	);
	const own = palettes.filter( ( palette ) => palette.colors );
	const light = resolvePalette( palettes, lightPalette );
	const dark = resolvePalette( palettes, darkPalette );
	const current = { light, dark };
	const needle = search.trim().toLowerCase();

	// The preview shows the side being picked, and goes back after.
	const toggleSlot = ( scheme ) => {
		const next = slot === scheme ? null : scheme;
		setSlot( next );
		setSearch( '' );
		onPreviewScheme( next );
	};

	const slotButton = ( scheme, palette, label ) => (
		<button
			type="button"
			className="cortext-appearance__slot"
			aria-pressed={ slot === scheme }
			onClick={ () => toggleSlot( scheme ) }
		>
			<span
				className="cortext-appearance__slot-swatch"
				aria-hidden="true"
				style={ {
					'--tile-surface': palette?.swatches[ 0 ],
					'--tile-accent': palette?.swatches[ 3 ],
				} }
			/>
			<span className="cortext-appearance__slot-text">
				<span className="cortext-appearance__slot-side">
					<Icon
						icon={ scheme === 'light' ? sunIcon : moonIcon }
						size={ 12 }
					/>
					{ label }
					{ preference === scheme ? (
						<strong>
							{
								/* translators: Marks the palette Cortext uses right now. */
								__( '· Now', 'cortext' )
							}
						</strong>
					) : null }
				</span>
				<span className="cortext-appearance__slot-name">
					{ palette ? slotName( palette, families ) : '' }
				</span>
			</span>
		</button>
	);

	let list;
	if ( slot ) {
		const selected = current[ slot ];
		const selectedKey = selected
			? `${ selected.base ?? selected.id }|${ selected.version ?? '' }`
			: '';
		const choices = sideChoices( families, own, slot ).filter(
			( choice ) =>
				! needle ||
				choice.label.toLowerCase().includes( needle ) ||
				( choice.family?.name ?? '' ).toLowerCase().includes( needle )
		);
		const tile = ( choice ) => {
			const key = `${ choice.base.id }|${ choice.version?.name ?? '' }`;
			// A version keeps the accent picked, when its family has it.
			const id = choice.family
				? variantId(
						choice.base,
						selected?.accent ?? '',
						choice.version?.name ?? ''
				  )
				: choice.base.id;
			return (
				<Tile
					key={ key }
					name={ `cortext-${ slot }-palette` }
					id={ `cortext-${ slot }-${ key.replace( '|', '-' ) }` }
					label={ choice.label }
					sides={ [ sideColors( choice.base, choice.version ) ] }
					isSelected={ key === selectedKey }
					onPick={ () => setPalette( id ) }
				/>
			);
		};
		const groups = [
			[ 'yours', __( 'Yours', 'cortext' ) ],
			[ 'cortext', __( 'Cortext', 'cortext' ) ],
			[ 'classic', __( 'Classics', 'cortext' ) ],
		];
		list = (
			<>
				<div className="cortext-appearance__slot-notice">
					<span>
						{ slot === 'dark'
							? __(
									'Picking the dark palette alone, from any family or version.',
									'cortext'
							  )
							: __(
									'Picking the light palette alone, from any family.',
									'cortext'
							  ) }
					</span>
					<Button variant="link" onClick={ () => toggleSlot( slot ) }>
						{ __( 'Done', 'cortext' ) }
					</Button>
				</div>
				{ groups.map( ( [ group, title ] ) => {
					const inGroup = choices.filter(
						( choice ) => choice.group === group
					);
					return inGroup.length ? (
						<Grid key={ group } title={ title }>
							{ inGroup.map( tile ) }
						</Grid>
					) : null;
				} ) }
			</>
		);
	} else {
		const isPicked = ( family ) =>
			family.light.id === baseId( palettes, lightPalette ) &&
			family.dark.id === baseId( palettes, darkPalette );
		const found = families.filter( ( family ) =>
			familyMatches( family, search )
		);
		const tile = ( family ) => {
			const isSelected = isPicked( family );
			return (
				<Tile
					key={ family.light.id }
					name="cortext-family"
					id={ `cortext-family-${ family.light.id }` }
					label={ family.name }
					sides={ [
						sideColors( isSelected ? light : family.light ),
						sideColors( isSelected ? dark : family.dark ),
					] }
					isSelected={ isSelected }
					onPick={ () => {
						if ( ! isSelected ) {
							setPalettes( family.light.id, family.dark.id );
						}
					} }
				/>
			);
		};
		const cortext = found.filter(
			( family ) => family.group === 'cortext'
		);
		const classics = found.filter(
			( family ) => family.group !== 'cortext'
		);
		list = (
			<>
				{ cortext.length ? (
					<Grid title={ __( 'Cortext', 'cortext' ) }>
						{ cortext.map( tile ) }
					</Grid>
				) : null }
				{ classics.length ? (
					<Grid title={ __( 'Classics', 'cortext' ) }>
						{ classics.map( tile ) }
					</Grid>
				) : null }
				{ needle && ! found.length ? (
					<p className="cortext-appearance__description">
						{ sprintf(
							/* translators: %s: what was searched for. */
							__( 'No palettes match “%s”.', 'cortext' ),
							search.trim()
						) }
					</p>
				) : null }
			</>
		);
	}

	return (
		<>
			<p className="cortext-appearance__description">
				{ __(
					'Colors for Cortext and the documents you open. Only you see them.',
					'cortext'
				) }
			</p>
			<div className="cortext-appearance__slots-card">
				{ preference === 'auto' ? (
					<p className="cortext-appearance__description">
						{ __(
							'Follows your system’s light or dark setting.',
							'cortext'
						) }
					</p>
				) : null }
				<div className="cortext-appearance__slots">
					{ slotButton( 'light', light, __( 'Light', 'cortext' ) ) }
					{ slotButton( 'dark', dark, __( 'Dark', 'cortext' ) ) }
				</div>
				{ light?.accents?.length || dark?.accents?.length ? (
					<AccentControl
						palettes={ palettes }
						lightPalette={ lightPalette }
						darkPalette={ darkPalette }
						scheme={ shownScheme }
						setPalettes={ setPalettes }
					/>
				) : null }
			</div>
			<SearchControl
				label={ __( 'Search palettes', 'cortext' ) }
				placeholder={ __( 'Search palettes', 'cortext' ) }
				value={ search }
				onChange={ setSearch }
				size="compact"
				__nextHasNoMarginBottom
			/>
			{ list }
			<div className="cortext-appearance__footer">
				<SummaryRow
					label={ __( 'Your palettes', 'cortext' ) }
					value={ own.length ? String( own.length ) : '' }
					onClick={ () => onOpen( 'own' ) }
				/>
			</div>
		</>
	);
}
