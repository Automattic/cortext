import { Icon, SearchControl } from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { check } from '@wordpress/icons';

import PaletteSwatches from './PaletteSwatches';
import SummaryRow from './SummaryRow';
import {
	familyMatches,
	officialNames,
	paletteFamilies,
	sortFamilies,
} from '../../theming/looks';

// Both sides of a family, side by side.
export function FamilySwatches( { light, dark } ) {
	return (
		<span className="cortext-appearance__pair">
			<PaletteSwatches swatches={ light.swatches } />
			<PaletteSwatches swatches={ dark.swatches } />
		</span>
	);
}

// One row of the list, as a radio.
function Option( {
	name,
	id,
	label,
	detail,
	end,
	visual,
	isSelected,
	onPick,
} ) {
	return (
		<div
			className={ `cortext-appearance__option${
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
			<label htmlFor={ id } className="cortext-appearance__option-label">
				{ visual }
				<span className="cortext-appearance__option-text">
					<span className="cortext-appearance__option-name">
						{ label }
					</span>
					{ detail ? (
						<span className="cortext-appearance__option-detail">
							{ detail }
						</span>
					) : null }
				</span>
				{ end && ! isSelected ? (
					<span className="cortext-appearance__option-end">
						{ end }
					</span>
				) : null }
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
		<div className="cortext-appearance__section">
			<h3 className="cortext-appearance__title">{ title }</h3>
			<div className="cortext-appearance__options">{ children }</div>
		</div>
	);
}

// One list of every palette: yours, Cortext's and the classics, with a
// search. Picking a family sets its light and dark side; picking one of
// yours sets the side it's for and previews it. Mixing families and
// managing your own palettes are a level further down.
export default function ColorsScreen( {
	palettes,
	lightPalette,
	darkPalette,
	setPalette,
	setPalettes,
	onPreviewScheme,
	onOpen,
} ) {
	const [ search, setSearch ] = useState( '' );
	const families = sortFamilies(
		paletteFamilies( palettes ),
		window.cortextBootstrap?.looks ?? []
	);
	const own = palettes.filter( ( palette ) => palette.colors );
	const selected = { light: lightPalette, dark: darkPalette };
	const inFamily = families.some(
		( family ) =>
			family.light.id === lightPalette && family.dark.id === darkPalette
	);
	const light = palettes.find( ( palette ) => palette.id === lightPalette );
	const dark = palettes.find( ( palette ) => palette.id === darkPalette );

	const familyRow = ( family ) => (
		<Option
			key={ family.light.id }
			name="cortext-family"
			id={ `cortext-family-${ family.light.id }` }
			label={ family.name }
			end={ officialNames( family ) }
			visual={
				<FamilySwatches light={ family.light } dark={ family.dark } />
			}
			isSelected={
				family.light.id === lightPalette &&
				family.dark.id === darkPalette
			}
			onPick={ () => setPalettes( family.light.id, family.dark.id ) }
		/>
	);
	const ownRow = ( palette ) => (
		<Option
			key={ palette.id }
			name={ `cortext-own-${ palette.scheme }` }
			id={ `cortext-own-${ palette.id }` }
			label={ palette.label }
			detail={
				palette.scheme === 'dark'
					? __( 'Dark only', 'cortext' )
					: __( 'Light only', 'cortext' )
			}
			visual={ <PaletteSwatches swatches={ palette.swatches } /> }
			isSelected={ selected[ palette.scheme ] === palette.id }
			onPick={ () => {
				setPalette( palette.id );
				onPreviewScheme( palette.scheme );
			} }
		/>
	);

	let list;
	if ( search.trim() ) {
		const found = families.filter( ( family ) =>
			familyMatches( family, search )
		);
		const foundOwn = own.filter( ( palette ) =>
			palette.label.toLowerCase().includes( search.trim().toLowerCase() )
		);
		const count = found.length + foundOwn.length;
		list = (
			<Group
				title={ sprintf(
					/* translators: %d: number of palettes found. */
					_n( '%d result', '%d results', count, 'cortext' ),
					count
				) }
			>
				{ foundOwn.map( ownRow ) }
				{ found.map( familyRow ) }
			</Group>
		);
	} else {
		list = (
			<>
				{ ! inFamily && light && dark ? (
					<Group title={ __( 'In use', 'cortext' ) }>
						<div className="cortext-appearance__option is-selected">
							<span className="cortext-appearance__option-label">
								<FamilySwatches light={ light } dark={ dark } />
								<span className="cortext-appearance__option-text">
									<span className="cortext-appearance__option-name">
										{ __( 'Mixed', 'cortext' ) }
									</span>
									<span className="cortext-appearance__option-detail">
										{ sprintf(
											/* translators: 1: light palette name, 2: dark palette name. */
											__( '%1$s + %2$s', 'cortext' ),
											light.label,
											dark.label
										) }
									</span>
								</span>
								<Icon
									icon={ check }
									size={ 20 }
									className="cortext-appearance__check"
								/>
							</span>
						</div>
					</Group>
				) : null }
				{ own.length ? (
					<Group title={ __( 'Yours', 'cortext' ) }>
						{ own.map( ownRow ) }
					</Group>
				) : null }
				<Group title={ __( 'Cortext', 'cortext' ) }>
					{ families
						.filter( ( family ) => family.group === 'cortext' )
						.map( familyRow ) }
				</Group>
				<Group title={ __( 'Classics', 'cortext' ) }>
					{ families
						.filter( ( family ) => family.group !== 'cortext' )
						.map( familyRow ) }
				</Group>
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
					label={ __( 'Mix two families', 'cortext' ) }
					onClick={ () => onOpen( 'mix' ) }
				/>
				<SummaryRow
					label={ __( 'Your palettes', 'cortext' ) }
					value={ own.length ? String( own.length ) : '' }
					onClick={ () => onOpen( 'own' ) }
				/>
			</div>
		</>
	);
}
