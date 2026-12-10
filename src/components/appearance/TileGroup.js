// Tiles two across, as a radio group: each a thumbnail and a name. Arrow
// keys move between them, as in any radio group. The picked tile may show
// more under it, as a look's color variants.
export default function TileGroup( {
	name,
	legend,
	options,
	selected,
	onPick,
} ) {
	return (
		<fieldset className="cortext-appearance__tiles">
			<legend className="screen-reader-text">{ legend }</legend>
			{ options.map( ( option ) => {
				const isSelected = option.id === selected;
				const id = `cortext-${ name }-${ option.id }`;
				return (
					<div
						key={ option.id }
						className={ `cortext-appearance__tile${
							isSelected ? ' is-selected' : ''
						}` }
					>
						<input
							id={ id }
							type="radio"
							name={ `cortext-${ name }` }
							className="cortext-appearance__radio"
							checked={ isSelected }
							onChange={ () => onPick( option ) }
						/>
						<label
							htmlFor={ id }
							className="cortext-appearance__tile-label"
						>
							{ option.thumbnail }
							<span className="cortext-appearance__tile-name">
								{ option.label }
							</span>
							{ isSelected && option.note ? (
								<span className="cortext-appearance__tile-note">
									{ option.note }
								</span>
							) : null }
						</label>
						{ isSelected ? option.below : null }
					</div>
				);
			} ) }
		</fieldset>
	);
}
