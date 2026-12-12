import createEmotionCache from '@emotion/cache';
import { CacheProvider } from '@emotion/react';

let shellEmotionCache = null;

function getShellEmotionCache() {
	if ( ! shellEmotionCache ) {
		shellEmotionCache = createEmotionCache( {
			container: document.head,
			key: 'cortext-shell',
		} );
	}
	return shellEmotionCache;
}

/**
 * Sends component styles to the app's own document. Something opened from
 * inside the editor canvas, like a modal, inherits the canvas cache and its
 * styles would land in the canvas iframe instead of where it renders.
 *
 * @param {Object} props
 * @param {*}      props.children Content rendered in the app's document.
 */
export default function ShellStyleProvider( { children } ) {
	return (
		<CacheProvider value={ getShellEmotionCache() }>
			{ children }
		</CacheProvider>
	);
}
