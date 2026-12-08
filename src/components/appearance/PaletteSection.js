import { Button, Icon } from '@wordpress/components';
import { __, sprintf } from '@wordpress/i18n';
import { check, pencil, plus } from '@wordpress/icons';

import PaletteSwatches from './PaletteSwatches';

// One scheme's palettes as a radio group. Picking one previews that scheme
// in the main area, so a dark palette shows even while Cortext is light.
export default function PaletteSection( {
	scheme,
	title,
	description,
	palettes,
	selected,
	suggestion,
	onPick,
	onUseSuggestion,
	onFocusScheme,
	onNew,
	onEdit,
} ) {
	const name = `cortext-palette-${ scheme }`;
	return (
		<fieldset
			className="cortext-appearance__section"
			onFocus={ () => onFocusScheme( scheme ) }
			onPointerDown={ () => onFocusScheme( scheme ) }
		>
			<legend className="cortext-appearance__title">{ title }</legend>
			<p className="cortext-appearance__description">{ description }</p>
			{ suggestion ? (
				<div className="cortext-appearance__suggestion">
					<span>
						{ sprintf(
							/* translators: %s: name of the palette just picked, like "Solarized light". */
							__( 'Made to go with %s.', 'cortext' ),
							suggestion.from.label
						) }
					</span>
					<Button
						variant="secondary"
						size="compact"
						onClick={ onUseSuggestion }
					>
						{ sprintf(
							/* translators: %s: name of the suggested palette, like "Solarized Dark". */
							__( 'Use %s', 'cortext' ),
							suggestion.to.label
						) }
					</Button>
				</div>
			) : null }
			<div className="cortext-appearance__options">
				{ palettes.map( ( palette ) => {
					const isSelected = palette.id === selected;
					const id = `${ name }-${ palette.id }`;
					return (
						<div
							key={ palette.id }
							className={ `cortext-appearance__option${
								isSelected ? ' is-selected' : ''
							}` }
						>
							<input
								id={ id }
								type="radio"
								name={ name }
								className="cortext-appearance__radio"
								value={ palette.id }
								checked={ isSelected }
								onChange={ () => onPick( palette ) }
							/>
							<label
								htmlFor={ id }
								className="cortext-appearance__option-label"
							>
								<PaletteSwatches
									swatches={ palette.swatches }
								/>
								<span className="cortext-appearance__option-name">
									{ palette.label }
								</span>
								{ isSelected ? (
									<Icon
										icon={ check }
										size={ 20 }
										className="cortext-appearance__check"
									/>
								) : null }
							</label>
							{ palette.colors ? (
								<Button
									className="cortext-appearance__edit"
									icon={ pencil }
									size="small"
									label={ sprintf(
										/* translators: %s: palette name. */
										__( 'Edit %s', 'cortext' ),
										palette.label
									) }
									onClick={ () => onEdit( palette ) }
								/>
							) : null }
						</div>
					);
				} ) }
			</div>
			<Button
				className="cortext-appearance__new"
				variant="tertiary"
				icon={ plus }
				onClick={ () => onNew( scheme ) }
			>
				{ __( 'New palette', 'cortext' ) }
			</Button>
		</fieldset>
	);
}
