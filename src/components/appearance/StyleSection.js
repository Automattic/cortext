import { Icon } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { check } from '@wordpress/icons';

// The site's document style. It changes documents everyone sees, so only
// people who manage the site pick it; everyone else sees which one it is.
export default function StyleSection( { styles, selected, canPick, onPick } ) {
	return (
		<fieldset
			className="cortext-appearance__section"
			disabled={ ! canPick }
		>
			<legend className="screen-reader-text">
				{ __( 'Document style', 'cortext' ) }
			</legend>
			<p className="cortext-appearance__description">
				{ canPick
					? __(
							'How documents read, for everyone on this site.',
							'cortext'
					  )
					: __(
							'How documents read on this site. Your site’s admins pick it.',
							'cortext'
					  ) }
			</p>
			<div className="cortext-appearance__options">
				{ styles.map( ( style ) => {
					const isSelected = style.id === selected;
					const id = `cortext-style-${ style.id }`;
					return (
						<div
							key={ style.id }
							className={ `cortext-appearance__option${
								isSelected ? ' is-selected' : ''
							}` }
						>
							<input
								id={ id }
								type="radio"
								name="cortext-style"
								className="cortext-appearance__radio"
								value={ style.id }
								checked={ isSelected }
								onChange={ () => onPick( style.id ) }
							/>
							<label
								htmlFor={ id }
								className="cortext-appearance__option-label"
							>
								<span
									className="cortext-appearance__specimen"
									aria-hidden="true"
									style={ {
										fontFamily: style.fontDisplay,
										fontWeight: style.weight,
									} }
								>
									Aa
								</span>
								<span className="cortext-appearance__option-text">
									<span className="cortext-appearance__option-name">
										{ style.label }
									</span>
									<span className="cortext-appearance__option-detail">
										{ style.description }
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
