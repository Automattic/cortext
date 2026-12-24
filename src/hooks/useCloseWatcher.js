import { useEffect, useRef } from '@wordpress/element';

/**
 * Lets the system's close gesture close something that covers the page. On
 * Android that's Back, which would otherwise leave the document too. Browsers
 * without `CloseWatcher` go back as usual.
 *
 * Escape is a close request as well, unless whatever has focus handles it.
 *
 * @param {boolean}   isOpen     Whether it covers the page.
 * @param {Function}  onClose    Closes it.
 * @param {?Function} [getFrame] Gets the window of a frame that may have
 *                               focus meanwhile, such as the canvas: the
 *                               browser asks the window with focus, not the
 *                               page. Escape then works in every browser.
 */
export default function useCloseWatcher( isOpen, onClose, getFrame = null ) {
	const getFrameRef = useRef( getFrame );
	getFrameRef.current = getFrame;
	const onCloseRef = useRef( onClose );
	onCloseRef.current = onClose;

	useEffect( () => {
		if ( ! isOpen ) {
			return undefined;
		}
		const close = () => onCloseRef.current();
		const frame = getFrameRef.current?.();
		if ( window.CloseWatcher ) {
			const watchers = [ window, frame ]
				.filter( Boolean )
				.map( ( { CloseWatcher } ) => {
					const watcher = new CloseWatcher();
					watcher.onclose = close;
					return watcher;
				} );
			return () => watchers.forEach( ( watcher ) => watcher.destroy() );
		}
		if ( ! frame ) {
			return undefined;
		}
		const onKeyDown = ( event ) => {
			if ( event.key === 'Escape' && ! event.defaultPrevented ) {
				close();
			}
		};
		const documents = [ document, frame.document ];
		documents.forEach( ( target ) =>
			target.addEventListener( 'keydown', onKeyDown )
		);
		return () =>
			documents.forEach( ( target ) =>
				target.removeEventListener( 'keydown', onKeyDown )
			);
	}, [ isOpen ] );
}
