import { isDesktopApp } from '../../settings';

const MEGABYTE = 1024 * 1024;

// What `LargeFile` in PHP keeps of a file: its path in the folder, with a few
// characters escaped, and its size in bytes.
export function describeLargeFile( { path = '', size = 0 } ) {
	const fullPath = decodeURIComponent( path );
	return {
		path: fullPath,
		name: fullPath.split( '/' ).pop(),
		// Rounded up, so one just over the limit doesn't look like it fits.
		megabytes: Math.ceil( size / MEGABYTE ),
	};
}

// The desktop app catches this address and shows the file in the Finder or
// the Explorer (`apps/desktop/lib/local-links.js`). A browser can't.
export function showInFolder( path ) {
	window.open(
		`${
			window.location.origin
		}/?cortext_show_in_folder=${ encodeURIComponent( path ) }`
	);
}

export function canShowInFolder() {
	return isDesktopApp();
}
