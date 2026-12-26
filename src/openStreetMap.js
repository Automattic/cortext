import { useSyncExternalStore } from '@wordpress/element';

// What the site chose, from the boot settings. Everything that uses
// OpenStreetMap redraws when it changes.
const listeners = new Set();

function subscribe( listener ) {
	listeners.add( listener );
	return () => listeners.delete( listener );
}

function isEnabled() {
	return window.cortextSettings?.openStreetMap?.enabled === true;
}

export function setOpenStreetMap( enabled ) {
	window.cortextSettings.openStreetMap = {
		...window.cortextSettings.openStreetMap,
		enabled,
	};
	listeners.forEach( ( listener ) => listener() );
}

/**
 * Whether the site uses OpenStreetMap. Nothing may be asked of it otherwise.
 *
 * @return {boolean} False once an administrator turned it off.
 */
export function useOpenStreetMap() {
	return useSyncExternalStore( subscribe, isEnabled );
}
