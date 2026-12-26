import { useInstanceId } from '@wordpress/compose';
import { useState } from '@wordpress/element';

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

// What the page shows for each way to start.
const CHOICES = {
	demo: 'M584 376H772A22 22 0 0 1 794 398V600A22 22 0 0 1 772 622H584A22 22 0 0 1 562 600V398A22 22 0 0 1 584 376ZM562 458H794M562 540H794M654 458V622',
	notion: 'M678 362V552M598 476L678 556L758 476M564 640H792',
	blank: 'M678 390V610M568 500H788',
};

// The colors go in rows of three.
const COLUMNS = 3;

function Page( { state, options } ) {
	if ( state === 'welcome' ) {
		return (
			<>
				{ options.map( ( color, index ) => (
					<circle
						key={ index }
						className="cortext-character__swatch"
						cx={ 580 + ( index % COLUMNS ) * 110 }
						cy={ 425 + Math.floor( index / COLUMNS ) * 150 }
						r="40"
						style={ { fill: color } }
					/>
				) ) }
				<circle
					className="cortext-character__ring"
					cx="580"
					cy="425"
					r="54"
				/>
			</>
		);
	}
	if ( state === 'choosing' ) {
		return (
			<>
				{ LINES }
				{ options.map( ( id ) => (
					<path
						key={ id }
						className={ `cortext-character__option is-${ id }` }
						d={ CHOICES[ id ] }
					/>
				) ) }
			</>
		);
	}
	return PAGES[ state ];
}

const MOUTHS = {
	welcome: 'M-22 9Q0 34 22 9',
	choosing: 'M-22 9Q0 34 22 9',
	done: 'M-28 -8H28C28 14 14 24 0 24S-28 14 -28 -8Z',
	failed: 'M-21 10Q0 -13 21 10',
};

/**
 * The Cortext character: the app's mark with eyes, doing what the text next to
 * it says. It's decorative, so screen readers skip it. `importing` moves until
 * the state changes; `done` and `failed` play once and stay still. With
 * reduced motion, every state is a still drawing.
 *
 * `welcome` and `choosing` go with something to pick: it looks over the options
 * once, then follows `choice` as it changes.
 *
 * The desktop app's loading page can't load this, so it has its own copy of
 * the drawing in `apps/desktop/loading.html`.
 *
 * @param {Object}        props
 * @param {string}        props.state     `importing`, `done`, `failed`,
 *                                        `welcome` or `choosing`.
 * @param {string|number} [props.choice]  What it looks at: the position of a
 *                                        color in `welcome`, one of the
 *                                        options in `choosing`.
 * @param {string[]}      [props.options] The colors in `welcome`, or the ways to
 *                                        start in `choosing`: `demo`, `notion`
 *                                        and `blank`.
 */
export default function Character( { state, choice, options } ) {
	const clipId = useInstanceId( Character, 'cortext-character-outline' );
	// It looks the options over until the first pick.
	const [ firstChoice ] = useState( choice );
	const [ hasPicked, setHasPicked ] = useState( false );
	if ( ! hasPicked && choice !== firstChoice ) {
		setHasPicked( true );
	}
	const isPicking = state === 'welcome' || state === 'choosing';

	return (
		<svg
			className="cortext-character"
			data-state={ state }
			data-choice={ choice }
			data-options={ options?.length }
			data-intro={ ( isPicking && ! hasPicked ) || undefined }
			style={
				state === 'welcome' && choice !== undefined
					? {
							'--cortext-character-column': choice % COLUMNS,
							'--cortext-character-row': Math.floor(
								choice / COLUMNS
							),
					  }
					: undefined
			}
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
					<Page state={ state } options={ options } />
					<path className="cortext-character__edge" d={ PAGE } />
					<path
						className="cortext-character__shade"
						fillRule="evenodd"
						d={ `M-600-600H1700V1700H-600Z${ OUTLINE }` }
					/>
				</g>
				<path className="cortext-character__edge" d={ OUTLINE } />
				<g className="cortext-character__face">
					{ isPicking &&
						[ 254, 396 ].map( ( x ) => (
							<g key={ x } className="cortext-character__eye">
								<ellipse cx={ x } cy="440" rx="41" ry="46" />
								<circle
									className="cortext-character__shine"
									cx={ x + 14 }
									cy="423"
									r="12"
								/>
							</g>
						) ) }
					{ ! isPicking &&
						[ 262, 388 ].map( ( x ) => (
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
