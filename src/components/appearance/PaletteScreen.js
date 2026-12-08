import { Button, ToggleControl } from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { pencil, plus } from '@wordpress/icons';

import PaletteFamilies, { families } from './PaletteFamilies';
import PaletteSection from './PaletteSection';
import PaletteSwatches from './PaletteSwatches';
import { findPalette } from '../../theming/appearanceStore';

// A palette of your own, with whether it's for light or dark.
function OwnPalette( { palette, isSelected, onPick, onEdit } ) {
	const id = `cortext-own-${ palette.id }`;
	return (
		<div
			className={ `cortext-appearance__option${
				isSelected ? ' is-selected' : ''
			}` }
		>
			<input
				id={ id }
				type="radio"
				name={ `cortext-own-${ palette.scheme }` }
				className="cortext-appearance__radio"
				checked={ isSelected }
				onChange={ onPick }
			/>
			<label htmlFor={ id } className="cortext-appearance__option-label">
				<PaletteSwatches swatches={ palette.swatches } />
				<span className="cortext-appearance__option-text">
					<span className="cortext-appearance__option-name">
						{ palette.label }
					</span>
					<span className="cortext-appearance__option-detail">
						{ palette.scheme === 'dark'
							? __( 'Dark', 'cortext' )
							: __( 'Light', 'cortext' ) }
					</span>
				</span>
			</label>
			<Button
				className="cortext-appearance__edit"
				icon={ pencil }
				size="small"
				label={ sprintf(
					/* translators: %s: palette name. */
					__( 'Edit %s', 'cortext' ),
					palette.label
				) }
				onClick={ onEdit }
			/>
		</div>
	);
}

function isFamily( palettes, light, dark ) {
	return families( palettes ).some(
		( family ) => family.light.id === light && family.dark.id === dark
	);
}

// Palettes come in families of a light and a dark side, picked at once.
// "Use different families" shows a list per scheme instead, for mixing or
// for palettes of your own.
export default function PaletteScreen( {
	palettes,
	lightPalette,
	darkPalette,
	setPalette,
	setPalettes,
	onPreviewScheme,
	onNew,
	onEdit,
} ) {
	const [ isMixing, setIsMixing ] = useState(
		() => ! isFamily( palettes, lightPalette, darkPalette )
	);
	const [ suggestion, setSuggestion ] = useState( null );
	const selected = { light: lightPalette, dark: darkPalette };

	const pick = ( palette ) => {
		setPalette( palette.id );
		const pair = palette.pair && findPalette( palette.pair );
		const other = palette.scheme === 'dark' ? 'light' : 'dark';
		setSuggestion(
			pair && selected[ other ] !== pair.id
				? { scheme: other, from: palette, to: pair }
				: null
		);
	};

	const sectionProps = ( scheme ) => ( {
		scheme,
		palettes: palettes.filter( ( palette ) => palette.scheme === scheme ),
		selected: selected[ scheme ],
		suggestion: suggestion?.scheme === scheme ? suggestion : null,
		onPick: pick,
		onUseSuggestion: () => {
			setPalette( suggestion.to.id );
			onPreviewScheme( suggestion.scheme );
			setSuggestion( null );
		},
		onFocusScheme: onPreviewScheme,
		onNew,
		onEdit,
	} );

	const own = palettes.filter( ( palette ) => palette.colors );

	return (
		<>
			<ToggleControl
				label={ __( 'Use different families', 'cortext' ) }
				help={ __(
					'Pick the light and the dark palette on their own.',
					'cortext'
				) }
				checked={ isMixing }
				onChange={ setIsMixing }
				__nextHasNoMarginBottom
			/>
			{ isMixing ? (
				<>
					<PaletteSection
						{ ...sectionProps( 'light' ) }
						title={ __( 'Light palette', 'cortext' ) }
						description={ __(
							'Used when Cortext is light.',
							'cortext'
						) }
					/>
					<PaletteSection
						{ ...sectionProps( 'dark' ) }
						title={ __( 'Dark palette', 'cortext' ) }
						description={ __(
							'Used when Cortext is dark.',
							'cortext'
						) }
					/>
				</>
			) : (
				<>
					<PaletteFamilies
						palettes={ palettes }
						lightPalette={ lightPalette }
						darkPalette={ darkPalette }
						onPick={ ( family ) =>
							setPalettes( family.light.id, family.dark.id )
						}
					/>
					<div className="cortext-appearance__section">
						<h3 className="cortext-appearance__title">
							{ __( 'Your palettes', 'cortext' ) }
						</h3>
						<p className="cortext-appearance__description">
							{ __(
								'Four colors of your choosing. Each is for light or dark, so picking one lists the palettes by scheme.',
								'cortext'
							) }
						</p>
						{ own.length ? (
							<div className="cortext-appearance__options">
								{ own.map( ( palette ) => (
									<OwnPalette
										key={ palette.id }
										palette={ palette }
										isSelected={
											selected[ palette.scheme ] ===
											palette.id
										}
										onPick={ () => {
											pick( palette );
											setIsMixing( true );
										} }
										onEdit={ () => onEdit( palette ) }
									/>
								) ) }
							</div>
						) : null }
						<Button
							className="cortext-appearance__new"
							variant="tertiary"
							icon={ plus }
							onClick={ () => onNew( 'light' ) }
						>
							{ __( 'New palette', 'cortext' ) }
						</Button>
					</div>
				</>
			) }
		</>
	);
}
