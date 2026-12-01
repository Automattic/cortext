import projectIframeRectToParent from '../components/projectIframeRectToParent';

const CANVAS_FRAME =
	'.cortext-workspace__pane[data-active="true"] iframe[name="editor-canvas"]';

function findElements( { selector, canvas } ) {
	if ( ! canvas ) {
		const elements = [ ...document.querySelectorAll( selector ) ].filter(
			( element ) => ! element.closest( '[inert]' )
		);
		return { elements, frame: null };
	}
	const frame = document.querySelector( CANVAS_FRAME );
	const elements = [
		...( frame?.contentDocument?.querySelectorAll( selector ) ?? [] ),
	];
	return { elements, frame };
}

function measure( element, frame ) {
	const rect = element.getBoundingClientRect();
	const projected = frame
		? projectIframeRectToParent( rect, frame, frame.contentWindow )
		: rect;
	if ( ! projected ) {
		return null;
	}
	const { left, top, right, bottom } = projected;
	const onScreen =
		right > left &&
		bottom > top &&
		right > 0 &&
		bottom > 0 &&
		left < window.innerWidth &&
		top < window.innerHeight;
	return onScreen ? { left, top, right, bottom } : null;
}

// The area that holds every rect.
function union( rects ) {
	return {
		left: Math.min( ...rects.map( ( rect ) => rect.left ) ),
		top: Math.min( ...rects.map( ( rect ) => rect.top ) ),
		right: Math.max( ...rects.map( ( rect ) => rect.right ) ),
		bottom: Math.max( ...rects.map( ( rect ) => rect.bottom ) ),
	};
}

/**
 * Finds what a step points at: the first of its candidates that is on screen.
 *
 * @param {Array} candidates `{ selector, canvas, all }` entries; `canvas`
 *                           looks inside the editor iframe of the active pane,
 *                           and `all` lights every match together instead of
 *                           the first one.
 * @return {{element: Element, rect: Object}|null} Target and its place in the
 *                           window, or null when none is on screen.
 */
export function resolveAnchor( candidates ) {
	for ( const candidate of candidates ) {
		const { elements, frame } = findElements( candidate );
		const shown = ( candidate.all ? elements : elements.slice( 0, 1 ) )
			.map( ( element ) => ( {
				element,
				rect: measure( element, frame ),
			} ) )
			.filter( ( { rect } ) => rect );
		if ( shown.length > 0 ) {
			return {
				element: shown[ 0 ].element,
				elements: shown.map( ( { element } ) => element ),
				rect: union( shown.map( ( { rect } ) => rect ) ),
			};
		}
	}
	return null;
}

export function sameRect( first, second ) {
	return (
		first?.left === second?.left &&
		first?.top === second?.top &&
		first?.right === second?.right &&
		first?.bottom === second?.bottom
	);
}
