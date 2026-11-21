// Small glyph a Status chip shows before its label, so the option's group
// reads at a glance: a dashed ring for not started, a half-filled circle for
// in progress, a check for done. Draws in the chip's text color.
const GLYPHS = {
	todo: (
		<circle
			cx="6"
			cy="6"
			r="4.5"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.5"
			strokeDasharray="2 1.6"
		/>
	),
	in_progress: (
		<>
			<circle
				cx="6"
				cy="6"
				r="4.5"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.5"
			/>
			<path d="M6 1.5a4.5 4.5 0 0 1 0 9z" fill="currentColor" />
		</>
	),
	done: (
		<>
			<circle cx="6" cy="6" r="5.25" fill="currentColor" />
			<path
				d="M3.6 6.1l1.6 1.6 3.2-3.3"
				fill="none"
				stroke="var(--cortext-status-check, #fff)"
				strokeWidth="1.4"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</>
	),
};

export default function StatusGroupIcon( { group } ) {
	const glyph = GLYPHS[ group ];
	if ( ! glyph ) {
		return null;
	}
	return (
		<svg
			className="cortext-chip__status-icon"
			data-cortext-status-group={ group }
			viewBox="0 0 12 12"
			width="12"
			height="12"
			aria-hidden="true"
			focusable="false"
		>
			{ glyph }
		</svg>
	);
}
