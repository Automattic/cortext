import {
	Button,
	Icon,
	Notice,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControl as ToggleGroupControl,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalToggleGroupControlOption as ToggleGroupControlOption,
} from '@wordpress/components';
import { __ } from '@wordpress/i18n';
import { check } from '@wordpress/icons';

// The document style to write in, for each person: fonts and headings.
// Readers see the one published documents use, which the notice names. A
// style with versions, as Doodle's handwriting on titles only, offers them
// under it once picked.
export default function StyleSection( {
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
			<p className="cortext-appearance__description">
				{ __( 'How documents read while you write.', 'cortext' ) }
			</p>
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
									<div className="cortext-appearance__variants">
										<ToggleGroupControl
											label={ style.versionsLabel }
											value={ selected }
											onChange={ onPick }
											isBlock
											__next40pxDefaultSize
											__nextHasNoMarginBottom
										>
											<ToggleGroupControlOption
												value={ style.id }
												label={ style.versionsDefault }
											/>
											{ versions.map( ( entry ) => (
												<ToggleGroupControlOption
													key={ entry.id }
													value={ entry.id }
													label={ entry.version }
												/>
											) ) }
										</ToggleGroupControl>
									</div>
								) : null }
							</div>
						);
					} ) }
			</div>
			<Notice status="info" isDismissible={ false }>
				{ readers }{ ' ' }
				{ onChangeReaders ? (
					<Button variant="link" onClick={ onChangeReaders }>
						{ __( 'Change', 'cortext' ) }
					</Button>
				) : null }
			</Notice>
		</fieldset>
	);
}
