import { __ } from '@wordpress/i18n';

// Finds what a previewed version changed, as the canvas marks it, so a reader
// can go from one change to the next.

const CHANGED =
	'.is-revision-added, .is-revision-removed, .is-revision-modified';
const HEADING = '[data-type="core/heading"]';
const PROPERTY = '.cortext-row-detail__property';
const PROPERTIES_BLOCK = 'cortext/document-properties';

// The room left above a change that is taller than the screen.
const MIN_MARGIN_PX = 24;

function textOf( element ) {
	const copy = element.cloneNode( true );
	copy.querySelectorAll( '.revision-diff-removed' ).forEach( ( removed ) =>
		removed.remove()
	);
	return ( copy.textContent.trim() || element.textContent ).trim();
}

function isOnPage( element ) {
	return (
		element.getClientRects().length > 0 ||
		// A closed toggle opens when its change is reached.
		Boolean( element.closest( 'details:not([open])' ) )
	);
}

// Part of a block that changed as a whole. The properties block doesn't count:
// each of its properties is a change of its own.
function isInsideChange( element ) {
	const parent = element.parentElement?.closest( CHANGED );
	return Boolean( parent ) && parent.dataset.type !== PROPERTIES_BLOCK;
}

// Blocks added or removed one after another read as one change.
function continuesChange( element, stop ) {
	const previous = element.previousElementSibling;
	return (
		stop?.elements.at( -1 ) === previous &&
		[ 'is-revision-added', 'is-revision-removed' ].some(
			( status ) =>
				element.classList.contains( status ) &&
				previous.classList.contains( status )
		)
	);
}

/**
 * The changes marked in the canvas, from top to bottom. A change in the text
 * takes the name of the heading above it.
 *
 * @param {Document} canvasDocument       The canvas's document.
 * @param {Object}   changed              Which parts of the header changed. The
 *                                        editor also marks their blocks when only
 *                                        the block itself is new.
 * @param {boolean}  changed.titleChanged Whether the title changed.
 * @param {string}   changed.titleLabel   What the title is called.
 * @param {boolean}  changed.iconChanged  Whether the icon changed.
 * @param {boolean}  changed.coverChanged Whether the cover changed.
 * @return {Array<{label: string, elements: Element[]}>} The changes.
 */
export function collectRevisionStops(
	canvasDocument,
	{ titleChanged, titleLabel, iconChanged, coverChanged }
) {
	const header = {
		'core/post-title': titleChanged && titleLabel,
		'cortext/document-icon': iconChanged && __( 'Icon', 'cortext' ),
		'cortext/document-cover': coverChanged && __( 'Cover', 'cortext' ),
		[ PROPERTIES_BLOCK ]: false,
	};
	const stops = [];
	let section = '';
	canvasDocument
		.querySelectorAll( `${ CHANGED }, ${ HEADING }` )
		.forEach( ( element ) => {
			const { title, type } = element.dataset;
			let label = section;
			if ( element.matches( HEADING ) ) {
				label = textOf( element );
				// What follows a removed heading is in the section before it.
				if ( ! element.matches( '.is-revision-removed' ) ) {
					section = label;
				}
			}
			if (
				! element.matches( CHANGED ) ||
				header[ type ] === false ||
				isInsideChange( element ) ||
				! isOnPage( element )
			) {
				return;
			}
			if (
				! ( type in header ) &&
				continuesChange( element, stops.at( -1 ) )
			) {
				stops.at( -1 ).elements.push( element );
				return;
			}
			if ( element.matches( PROPERTY ) ) {
				label = textOf(
					element.querySelector( `${ PROPERTY }-label` ) ?? element
				);
			} else if ( header[ type ] ) {
				label = header[ type ];
			}
			if ( ! label && type !== 'core/paragraph' ) {
				label = title;
			}
			stops.push( {
				label: label || __( 'Text', 'cortext' ),
				elements: [ element ],
			} );
		} );
	return stops;
}

export function areSameStops( a, b ) {
	if ( ! a || ! b ) {
		return a === b;
	}
	return (
		a.length === b.length &&
		a.every(
			( stop, index ) =>
				stop.label === b[ index ].label &&
				stop.elements.length === b[ index ].elements.length &&
				stop.elements.every(
					( element, position ) =>
						element === b[ index ].elements[ position ]
				)
		)
	);
}

/**
 * @param {Window} win     The canvas's window.
 * @param {Object} stop    A change, from `collectRevisionStops`.
 * @param {number} covered Height covered at the bottom of the canvas.
 * @return {boolean} Whether at least a line of it is on screen.
 */
export function isStopInView( win, stop, covered ) {
	const { top } = stop.elements[ 0 ].getBoundingClientRect();
	const { bottom } = stop.elements.at( -1 ).getBoundingClientRect();
	const end = win.innerHeight - covered;
	const shown = Math.min( bottom, end ) - Math.max( top, 0 );
	return shown >= Math.min( MIN_MARGIN_PX, bottom - top );
}

/**
 * Scrolls the canvas to a change: near the middle of the room there is, or to
 * its start when it doesn't fit. Scrolls the canvas's own window, as
 * `scrollIntoView` would also move the page around it.
 *
 * @param {Window} win              The canvas's window.
 * @param {Object} stop             The change, from `collectRevisionStops`.
 * @param {Object} options
 * @param {number} options.covered  Height covered at the bottom of the canvas.
 * @param {string} options.behavior Scroll behavior.
 */
export function scrollToStop( win, stop, { covered, behavior } ) {
	let toggle;
	while ( ( toggle = stop.elements[ 0 ].closest( 'details:not([open])' ) ) ) {
		toggle.open = true;
	}
	const top = stop.elements[ 0 ].getBoundingClientRect().top;
	const { bottom } = stop.elements.at( -1 ).getBoundingClientRect();
	const room = win.innerHeight - covered - ( bottom - top );
	win.scrollTo( {
		top: win.scrollY + top - Math.max( MIN_MARGIN_PX, room / 2.4 ),
		behavior,
	} );
}
