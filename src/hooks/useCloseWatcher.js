import { useEffect, useRef } from '@wordpress/element';

/**
 * Lets the system's close gesture close something that covers the page. On
 * Android that's Back, which would otherwise leave the document too. Browsers
 * without `CloseWatcher` go back as usual.
 *
 * Escape is a close request as well, unless whatever has focus handles it.
 *
 * @param {boolean}  isOpen  Whether it covers the page.
 * @param {Function} onClose Closes it.
 */
export default function useCloseWatcher( isOpen, onClose ) {
	const onCloseRef = useRef( onClose );
	onCloseRef.current = onClose;

	useEffect( () => {
		if ( ! isOpen || ! window.CloseWatcher ) {
			return undefined;
		}
		const watcher = new window.CloseWatcher();
		watcher.onclose = () => onCloseRef.current();
		return () => watcher.destroy();
	}, [ isOpen ] );
}
