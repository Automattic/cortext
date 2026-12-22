/**
 * Returns the bridge the desktop app's preload script exposes, or undefined on
 * the web, where the sync screens and live editing never run.
 *
 * @return {Object|undefined} Desktop bridge.
 */
export function desktopBridge() {
	return typeof window !== 'undefined' ? window.cortextDesktop : undefined;
}
