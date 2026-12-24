import { useInstanceId } from '@wordpress/compose';

import './Character.scss';

const OUTLINE =
	'M497 165A114 114 0 0 1 712 227H740A95 105 0 0 1 825 330A113 113 0 0 1 875 495A113 113 0 0 1 830 670A95 105 0 0 1 740 781H712A114 114 0 0 1 497 838A114 114 0 0 1 293 785A112 112 0 0 1 190 670A113 113 0 0 1 145 495A113 113 0 0 1 190 330A112 112 0 0 1 293 215A114 114 0 0 1 497 165Z';
const PAGE = 'M1040 227H540A50 50 0 0 0 490 277V731A50 50 0 0 0 540 781H1040';
const LEAF = 'M902 227H540A50 50 0 0 0 490 277V731A50 50 0 0 0 540 781H902Z';

const LINES = (
	<g className="cortext-character__lines">
		<path d="M560 361H738M560 458H812M560 554H812M560 650H738" />
	</g>
);

// What each state shows on the page.
const PAGES = {
	importing: (
		<>
			{ LINES }
			<g className="cortext-character__leaf">
				<path className="cortext-character__leaf-fill" d={ LEAF } />
				{ LINES }
			</g>
		</>
	),
	done: (
		<path
			className="cortext-character__mark"
			pathLength="1"
			d="M584 512L650 578L786 430"
		/>
	),
	failed: (
		<>
			<path
				className="cortext-character__mark"
				pathLength="1"
				d="M600 428L752 580"
			/>
			<path
				className="cortext-character__mark"
				pathLength="1"
				d="M752 428L600 580"
			/>
		</>
	),
};

const MOUTHS = {
	done: 'M-28 -8H28C28 14 14 24 0 24S-28 14 -28 -8Z',
	failed: 'M-21 10Q0 -13 21 10',
};

/**
 * The Cortext character: the app's mark with eyes, doing what the text next to
 * it says. It's decorative, so screen readers skip it. `importing` moves until
 * the state changes; `done` and `failed` play once and stay still. With
 * reduced motion, every state is a still drawing.
 *
 * The desktop app's loading page can't load this, so it has its own copy of
 * the drawing in `apps/desktop/loading.html`.
 *
 * @param {Object} props
 * @param {string} props.state `importing`, `done` or `failed`.
 */
export default function Character( { state } ) {
	const clipId = useInstanceId( Character, 'cortext-character-outline' );

	return (
		<svg
			className="cortext-character"
			data-state={ state }
			viewBox="96 90 828 828"
			aria-hidden="true"
			focusable="false"
		>
			<clipPath id={ clipId }>
				<path d={ OUTLINE } />
			</clipPath>
			<g className="cortext-character__body">
				<path className="cortext-character__brain" d={ OUTLINE } />
				<g clipPath={ `url(#${ clipId })` }>
					<g className="cortext-character__circuits">
						<circle cx="418" cy="258" r="25" />
						<path d="M418 283V296L450 328H580" />
						<circle cx="262" cy="622" r="27" />
						<path d="M289 622H372L394 644H580" />
						<circle cx="373" cy="730" r="25" />
						<path d="M399 730H580" />
					</g>
					<path
						className="cortext-character__page-shadow"
						d={ PAGE }
					/>
					<path className="cortext-character__page" d={ PAGE } />
					{ PAGES[ state ] }
					<path className="cortext-character__edge" d={ PAGE } />
					<path
						className="cortext-character__shade"
						fillRule="evenodd"
						d={ `M-600-600H1700V1700H-600Z${ OUTLINE }` }
					/>
				</g>
				<path className="cortext-character__edge" d={ OUTLINE } />
				<g className="cortext-character__face">
					{ [ 262, 388 ].map( ( x ) => (
						<g key={ x }>
							<ellipse
								className="cortext-character__eye"
								cx={ x }
								cy="440"
								rx="33"
								ry="37"
							/>
							{ state === 'done' && (
								<path
									className="cortext-character__happy-eye"
									d={ `M${ x - 35 } 466q35-78 70 0` }
								/>
							) }
						</g>
					) ) }
					{ state === 'failed' && (
						<path
							className="cortext-character__brows"
							d="M306 382L222 404M344 382L428 404"
						/>
					) }
					{ MOUTHS[ state ] && (
						<g transform="translate(325 518)">
							<path
								className="cortext-character__mouth"
								d={ MOUTHS[ state ] }
							/>
						</g>
					) }
				</g>
			</g>
		</svg>
	);
}
