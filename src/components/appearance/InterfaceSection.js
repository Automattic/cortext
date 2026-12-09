import { Icon } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { check } from '@wordpress/icons';

// A sample of an interface style: a little button in its font, corners and
// line width.
export function InterfaceSpecimen( { entry } ) {
	return (
		<span
			className="cortext-appearance__interface-specimen"
			aria-hidden="true"
			style={ {
				fontFamily: entry?.font,
				borderRadius: entry?.radius,
				borderWidth: entry?.border,
			} }
		>
			Aa
		</span>
	);
}

// The interface styles, for each person: how the tool around documents
// looks, from the sidebar to the editor's buttons and menus.
export default function InterfaceSection( { interfaces, selected, onPick } ) {
	return (
		<fieldset className="cortext-appearance__section">
			<legend className="screen-reader-text">
				{ __( 'Interface', 'cortext' ) }
			</legend>
			<p className="cortext-appearance__description">
				{ __(
					'How the tool around your documents looks: its font, corners and spacing. Just for you.',
					'cortext'
				) }
			</p>
			<div className="cortext-appearance__options">
				{ interfaces.map( ( entry ) => {
					const isSelected = entry.id === selected;
					const id = `cortext-interface-${ entry.id }`;
					return (
						<div
							key={ entry.id }
							className={ `cortext-appearance__option${
								isSelected ? ' is-selected' : ''
							}` }
						>
							<input
								id={ id }
								type="radio"
								name="cortext-interface"
								className="cortext-appearance__radio"
								checked={ isSelected }
								onChange={ () => onPick( entry.id ) }
							/>
							<label
								htmlFor={ id }
								className="cortext-appearance__option-label"
							>
								<InterfaceSpecimen entry={ entry } />
								<span className="cortext-appearance__option-text">
									<span className="cortext-appearance__option-name">
										{ entry.label }
									</span>
									<span className="cortext-appearance__option-detail">
										{ entry.description }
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
						</div>
					);
				} ) }
			</div>
		</fieldset>
	);
}
