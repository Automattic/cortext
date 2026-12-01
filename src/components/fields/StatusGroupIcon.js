import { statusIconFor } from '../../hooks/statusGroups';

// Small glyph a Status chip shows before its label. The shape tells the
// group: a dashed ring for not started, a ring filling up for in progress,
// a filled circle for done. The detail inside tells the option's nuance.
// Draws in the chip's text color; marks cut out of a filled circle use
// `--cortext-status-check`, the chip background.
const RING = (
	<circle
		cx="6"
		cy="6"
		r="4.6"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.4"
	/>
);
const FILLED = <circle cx="6" cy="6" r="5.3" fill="currentColor" />;
const CUT = {
	fill: 'none',
	stroke: 'var(--cortext-status-check, #fff)',
	strokeWidth: 1.3,
	strokeLinecap: 'round',
	strokeLinejoin: 'round',
};

const GLYPHS = {
	not_started: (
		<circle
			cx="6"
			cy="6"
			r="4.6"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.4"
			strokeDasharray="2 1.6"
		/>
	),
	started: (
		<>
			{ RING }
			<path d="M6 6V3.3A2.7 2.7 0 0 1 8.7 6z" fill="currentColor" />
		</>
	),
	in_progress: (
		<>
			{ RING }
			<path d="M6 3.3a2.7 2.7 0 0 1 0 5.4z" fill="currentColor" />
		</>
	),
	in_review: (
		<>
			{ RING }
			<path d="M6 6V3.3A2.7 2.7 0 1 1 3.3 6z" fill="currentColor" />
		</>
	),
	paused: (
		<>
			{ RING }
			<path
				d="M4.9 4.3v3.4M7.1 4.3v3.4"
				stroke="currentColor"
				strokeWidth="1.3"
				strokeLinecap="round"
			/>
		</>
	),
	done: (
		<>
			{ FILLED }
			<path d="M3.6 6.1l1.6 1.6 3.2-3.3" { ...CUT } />
		</>
	),
	cancelled: (
		<>
			{ FILLED }
			<path d="M4.3 4.3l3.4 3.4M7.7 4.3l-3.4 3.4" { ...CUT } />
		</>
	),
	duplicate: (
		<>
			{ FILLED }
			<rect
				x="3.4"
				y="4.6"
				width="3.4"
				height="3.4"
				rx="0.5"
				{ ...CUT }
			/>
			<path d="M5.2 4.4V3.6h3.1v3.1h-.8" { ...CUT } />
		</>
	),
	archived: (
		<>
			{ FILLED }
			<path d="M3.5 4.4h5M4 4.4v3.4h4V4.4M5.2 5.8h1.6" { ...CUT } />
		</>
	),
};

export default function StatusGroupIcon( { group, icon, size = 12 } ) {
	const name = statusIconFor( group, icon );
	if ( ! name ) {
		return null;
	}
	return (
		<svg
			className="cortext-chip__status-icon"
			data-cortext-status-group={ group }
			data-cortext-status-icon={ name }
			viewBox="0 0 12 12"
			width={ size }
			height={ size }
			aria-hidden="true"
			focusable="false"
		>
			{ GLYPHS[ name ] }
		</svg>
	);
}
