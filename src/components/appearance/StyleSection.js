import { Button, Icon, Notice } from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { check } from '@wordpress/icons';

import VersionToggle from './VersionToggle';

// A style at a glance, for a row: "Aa" in its display font and weight.
export function StyleVisual( { id } ) {
	const style = ( window.cortextBootstrap?.styles ?? [] ).find(
		( entry ) => entry.id === id
	);
	return (
		<span
			className="cortext-appearance__specimen"
			style={ {
				fontFamily: style?.fontDisplay,
				fontWeight: style?.weight,
			} }
		>
			Aa
		</span>
	);
}

// A document style: fonts and headings. Each person writes in their own;
// readers see the one published documents use, which the notice names when
// there's one. A style with versions, as Doodle's handwriting on titles
// only, offers them under it once picked.
export default function StyleSection( {
	description = __( 'How documents read while you write.', 'cortext' ),
	styles,
	selected,
	onPick,
	readers,
	onChangeReaders,
} ) {
	return (
		<fieldset className="cortext-appearance__section">
			<legend className="screen-reader-text">
				{ __( 'Document style', 'cortext' ) }
			</legend>
			<p className="cortext-appearance__description">{ description }</p>
			<div className="cortext-appearance__options">
				{ styles
					.filter( ( style ) => ! style.base )
					.map( ( style ) => {
						const versions = styles.filter(
							( entry ) => entry.base === style.id
						);
						const isSelected =
							style.id === selected ||
							versions.some( ( entry ) => entry.id === selected );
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
								{ isSelected && versions.length ? (
									<VersionToggle
										entry={ style }
										versions={ versions }
										value={ selected }
										onChange={ onPick }
									/>
								) : null }
							</div>
						);
					} ) }
			</div>
			{ readers ? (
				<Notice status="info" isDismissible={ false }>
					{ readers }{ ' ' }
					{ onChangeReaders ? (
						<Button variant="link" onClick={ onChangeReaders }>
							{ __( 'Change', 'cortext' ) }
						</Button>
					) : null }
				</Notice>
			) : null }
		</fieldset>
	);
}
