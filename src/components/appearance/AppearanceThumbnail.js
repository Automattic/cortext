// A small picture of Cortext: a sidebar with the current item, a top bar
// and a document, drawn with a palette's swatches and an interface's font,
// corners, line width and shadow, so looks and interfaces can be told
// apart at a glance.
// Its button takes the palette's own primary when it has one.
export default function AppearanceThumbnail( { swatches, primary, tokens } ) {
	const [ surface, sidebar, ink, accent, sidebarInk = ink ] = swatches ?? [];
	return (
		<span
			className="cortext-thumbnail"
			aria-hidden="true"
			data-topbar={ tokens?.[ 'topbar-style' ] }
			data-current={ tokens?.[ 'selected-style' ] }
			style={ {
				'--thumb-surface': surface,
				'--thumb-sidebar': sidebar,
				'--thumb-sidebar-ink': sidebarInk,
				'--thumb-ink': ink,
				'--thumb-accent': accent,
				'--thumb-primary': primary ?? accent,
				'--thumb-font': tokens?.[ 'shell-font-family' ],
				'--thumb-radius': tokens?.[ 'shell-radius' ],
				'--thumb-border': tokens?.[ 'shell-border-width' ],
				'--thumb-shadow': tokens?.[ 'popover-shadow' ],
				'--thumb-title-font': tokens?.[ 'title-font-family' ],
			} }
		>
			<span className="cortext-thumbnail__topbar" />
			<span className="cortext-thumbnail__sidebar">
				<span className="cortext-thumbnail__item" />
				<span className="cortext-thumbnail__item is-current" />
				<span className="cortext-thumbnail__item" />
			</span>
			<span className="cortext-thumbnail__main">
				<span className="cortext-thumbnail__title">Aa</span>
				<span className="cortext-thumbnail__line" />
				<span className="cortext-thumbnail__line is-short" />
				<span className="cortext-thumbnail__button" />
				<span className="cortext-thumbnail__menu" />
			</span>
		</span>
	);
}
