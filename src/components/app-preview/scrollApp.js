// The app under the preview is inert, so a wheel or a finger over it reaches
// nothing. These pass the movement on to whatever scrolls at that point, and
// put it all back at the end.

// What a pointer would be over if the app weren't inert, going into the frames
// of its documents.
function elementAt( shell, x, y ) {
	shell.inert = false;
	let element = document
		.elementsFromPoint( x, y )
		.find( ( candidate ) => shell.contains( candidate ) );
	while ( element?.contentDocument ) {
		const frame = element;
		const rect = frame.getBoundingClientRect();
		const scale = rect.width / frame.offsetWidth || 1;
		const inner = frame.contentDocument.elementFromPoint(
			( x - rect.left ) / scale,
			( y - rect.top ) / scale
		);
		if ( ! inner ) {
			break;
		}
		element = inner;
	}
	shell.inert = true;
	return element;
}

const scrolls = ( overflow ) => overflow === 'auto' || overflow === 'scroll';

// From the element out, everything that scrolls, out of its frame too.
function scrollersFrom( element ) {
	const scrollers = [];
	let current = element;
	while ( current ) {
		const { defaultView, scrollingElement } = current.ownerDocument;
		if ( current === scrollingElement ) {
			scrollers.push( current );
		} else {
			const style = defaultView.getComputedStyle( current );
			if ( scrolls( style.overflowY ) || scrolls( style.overflowX ) ) {
				scrollers.push( current );
			}
		}
		current = current.parentElement ?? defaultView.frameElement;
	}
	return scrollers;
}

export default function scrollApp( surface, shell ) {
	const places = new Map();
	let scrollers = [];
	let point = null;
	let lastTime = 0;
	let touch = null;

	const scrollBy = ( x, y ) => {
		for ( const scroller of scrollers ) {
			const { scrollLeft, scrollTop } = scroller;
			if ( ! places.has( scroller ) ) {
				places.set( scroller, { scrollLeft, scrollTop } );
			}
			scroller.scrollBy( { left: x, top: y, behavior: 'instant' } );
			if (
				scroller.scrollLeft !== scrollLeft ||
				scroller.scrollTop !== scrollTop
			) {
				return;
			}
		}
	};
	const scale = () =>
		shell.getBoundingClientRect().width / shell.offsetWidth || 1;

	const onWheel = ( event ) => {
		// Nor the pinch that zooms, nor what scrolls by itself.
		if ( event.target !== surface || event.ctrlKey ) {
			return;
		}
		const isSameMove =
			point?.x === event.clientX &&
			point?.y === event.clientY &&
			event.timeStamp - lastTime < 200;
		if ( ! isSameMove ) {
			point = { x: event.clientX, y: event.clientY };
			scrollers = scrollersFrom( elementAt( shell, point.x, point.y ) );
		}
		lastTime = event.timeStamp;
		const unit = event.deltaMode === 1 ? 16 : 1;
		scrollBy( event.deltaX * unit, event.deltaY * unit );
	};

	const onPointerDown = ( event ) => {
		if ( event.target !== surface || event.pointerType === 'mouse' ) {
			return;
		}
		touch = { id: event.pointerId, x: event.clientX, y: event.clientY };
		scrollers = scrollersFrom(
			elementAt( shell, event.clientX, event.clientY )
		);
	};
	const onPointerMove = ( event ) => {
		if ( event.pointerId !== touch?.id ) {
			return;
		}
		// The app is drawn smaller than it is; this keeps it under the finger.
		const size = scale();
		scrollBy(
			( touch.x - event.clientX ) / size,
			( touch.y - event.clientY ) / size
		);
		touch.x = event.clientX;
		touch.y = event.clientY;
	};
	const onPointerEnd = () => {
		touch = null;
	};

	const listeners = {
		wheel: onWheel,
		pointerdown: onPointerDown,
		pointermove: onPointerMove,
		pointerup: onPointerEnd,
		pointercancel: onPointerEnd,
	};
	Object.entries( listeners ).forEach( ( [ type, listener ] ) =>
		surface.addEventListener( type, listener, { passive: true } )
	);
	return () => {
		Object.entries( listeners ).forEach( ( [ type, listener ] ) =>
			surface.removeEventListener( type, listener )
		);
		places.forEach( ( { scrollLeft, scrollTop }, scroller ) =>
			scroller.scrollTo( {
				left: scrollLeft,
				top: scrollTop,
				behavior: 'instant',
			} )
		);
	};
}
