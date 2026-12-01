import projectIframeRectToParent from '../components/projectIframeRectToParent';

const CANVAS_FRAME =
	'.cortext-workspace__pane[data-active="true"] iframe[name="editor-canvas"]';

function findElement( { selector, canvas } ) {
	if ( ! canvas ) {
		const element = document.querySelector( selector );
		return element && ! element.closest( '[inert]' )
			? { element, frame: null }
			: null;
	}
	const frame = document.querySelector( CANVAS_FRAME );
	const element = frame?.contentDocument?.querySelector( selector );
	return element ? { element, frame } : null;
}

function measure( { element, frame } ) {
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

/**
 * Finds what a step points at: the first of its candidates that is on screen.
 *
 * @param {Array} candidates `{ selector, canvas }` entries; `canvas` looks
 *                           inside the editor iframe of the active pane.
 * @return {{element: Element, rect: Object}|null} Target and its place in the
 *                           window, or null when none is on screen.
 */
export function resolveAnchor( candidates ) {
	for ( const candidate of candidates ) {
		const found = findElement( candidate );
		const rect = found && measure( found );
		if ( rect ) {
			return { element: found.element, rect };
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
