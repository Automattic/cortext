// A palette at a glance: its surface with a strip of sidebar, a line of ink
// and a dot of accent.
export default function PaletteSwatches( { swatches, size } ) {
	const [ surface, sidebar, ink, accent ] = swatches;
	return (
		<span
			className={ `cortext-palette-swatches${
				size === 'large' ? ' is-large' : ''
			}` }
			aria-hidden="true"
			style={ {
				'--swatch-surface': surface,
				'--swatch-sidebar': sidebar,
				'--swatch-ink': ink,
				'--swatch-accent': accent,
			} }
		>
			<span className="cortext-palette-swatches__sidebar" />
			<span className="cortext-palette-swatches__ink" />
			<span className="cortext-palette-swatches__accent" />
		</span>
	);
}
