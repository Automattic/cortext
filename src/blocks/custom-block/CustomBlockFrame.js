import { useLayoutEffect, useMemo, useRef, useState } from '@wordpress/element';

import { READY_MESSAGE, buildFrameDocument } from './frameDocument';

const MAX_HEIGHT = 2000;

const COLORS = [
	'text',
	'text-muted',
	'accent',
	'accent-text',
	'danger',
	'canvas-surface',
	'canvas-border',
	...[
		'default',
		'gray',
		'brown',
		'orange',
		'yellow',
		'green',
		'blue',
		'purple',
		'pink',
		'red',
	].flatMap( ( name ) => [ `option-${ name }-fg`, `option-${ name }-bg` ] ),
];

function readTheme( element ) {
	const root = element.ownerDocument.documentElement;
	const style = element.ownerDocument.defaultView.getComputedStyle( element );
	return {
		isDark: root.dataset.cortextScheme === 'dark',
		colors: Object.fromEntries(
			COLORS.map( ( name ) => [
				name,
				style.getPropertyValue( `--cortext-${ name }` ).trim(),
			] )
		),
	};
}

/**
 * Runs a custom block's code in an isolated frame and hands it its data.
 *
 * The frame gets one private channel. Data and theme go in, and the only thing
 * that comes back is a height.
 *
 * @param {Object} props
 * @param {string} props.code  The block's HTML.
 * @param {Object} props.data  What the block may read.
 * @param {string} props.title Name of the block, for screen readers.
 * @return {Element} The frame.
 */
export default function CustomBlockFrame( { code, data, title } ) {
	const frameRef = useRef( null );
	const portRef = useRef( null );
	const dataRef = useRef( data );
	const [ height, setHeight ] = useState( 120 );
	const srcDoc = useMemo( () => buildFrameDocument( code ), [ code ] );

	useLayoutEffect( () => {
		const frame = frameRef.current;
		const view = frame.ownerDocument.defaultView;
		const send = () =>
			portRef.current?.postMessage( {
				...dataRef.current,
				theme: readTheme( frame ),
			} );

		const onMessage = ( event ) => {
			if (
				event.data !== READY_MESSAGE ||
				event.source !== frame.contentWindow?.[ 0 ]
			) {
				return;
			}
			portRef.current = event.ports[ 0 ];
			portRef.current.onmessage = ( { data: message } ) => {
				const next = Math.ceil( Number( message?.height ) );
				if ( next > 0 ) {
					setHeight( Math.min( next, MAX_HEIGHT ) );
				}
			};
			send();
		};
		view.addEventListener( 'message', onMessage );

		// A change of theme repaints the block too.
		const observer = new view.MutationObserver( send );
		observer.observe( frame.ownerDocument.documentElement, {
			attributes: true,
			attributeFilter: [ 'data-cortext-palette', 'data-cortext-scheme' ],
		} );

		return () => {
			view.removeEventListener( 'message', onMessage );
			observer.disconnect();
			portRef.current?.close();
			portRef.current = null;
		};
	}, [ srcDoc ] );

	useLayoutEffect( () => {
		dataRef.current = data;
		portRef.current?.postMessage( {
			...data,
			theme: readTheme( frameRef.current ),
		} );
	}, [ data ] );

	return (
		<iframe
			// New code starts in a new frame.
			key={ srcDoc }
			ref={ frameRef }
			className="cortext-custom-block__frame"
			title={ title }
			sandbox="allow-scripts"
			srcDoc={ srcDoc }
			style={ { height } }
		/>
	);
}
