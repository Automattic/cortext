import { ICON_COLOR_BY_NAME } from './iconColors';

// The `svg` document icon: a drawing kept as its shapes, never as markup.
//   { type: 'svg', viewBox: '0 0 20 20', paths: [ { d: '…' } ], color?: 'blue' }
// It's drawn in the text color, or in `color` from the icon palette, so it
// follows the theme like library glyphs do.
// The server checks it when it's saved (`SvgIcon::clean()` in PHP). These
// checks mirror it, so a value that slipped past, such as a callout
// attribute typed into the code editor, shows the fallback instead.

const NUMBER_PATTERN = /^-?(?:\d+\.?\d*|\.\d+)$/;
const PATH_PATTERN = /^[MmZzLlHhVvCcSsQqTtAa0-9eE.,+\-\s]+$/;
const MAX_PATHS = 32;
const MAX_PATH_LENGTH = 10000;

/**
 * The icon in its canonical shape, or null when it isn't a valid one.
 *
 * @param {Object} decoded Decoded icon value.
 * @return {Object|null} `{ type, viewBox, paths, color }` or null.
 */
export function parseSvgIcon( decoded ) {
	if (
		decoded?.type !== 'svg' ||
		typeof decoded.viewBox !== 'string' ||
		! Array.isArray( decoded.paths )
	) {
		return null;
	}

	const box = decoded.viewBox.trim().split( /[\s,]+/ );
	if (
		box.length !== 4 ||
		! box.every( ( number ) => NUMBER_PATTERN.test( number ) ) ||
		Number( box[ 2 ] ) <= 0 ||
		Number( box[ 3 ] ) <= 0
	) {
		return null;
	}

	const paths = [];
	for ( const path of decoded.paths ) {
		const d = typeof path?.d === 'string' ? path.d.trim() : '';
		if (
			d === '' ||
			d.length > MAX_PATH_LENGTH ||
			! PATH_PATTERN.test( d )
		) {
			continue;
		}
		paths.push( { d } );
	}
	if ( paths.length === 0 || paths.length > MAX_PATHS ) {
		return null;
	}

	const color =
		typeof decoded.color === 'string' &&
		Object.hasOwn( ICON_COLOR_BY_NAME, decoded.color )
			? decoded.color
			: null;
	return { type: 'svg', viewBox: box.join( ' ' ), paths, color };
}

/**
 * The drawing as standalone SVG markup.
 *
 * @param {Object} icon Icon returned by `parseSvgIcon()`.
 * @return {string} SVG markup.
 */
export function svgIconMarkup( icon ) {
	const paths = icon.paths
		.map( ( { d } ) => `<path d="${ d }"/>` )
		.join( '' );
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${ icon.viewBox }">${ paths }</svg>`;
}

/**
 * A `data:` address for the drawing, to use as a mask where only an image
 * fits, such as a mention's icon.
 *
 * @param {Object} icon Icon returned by `parseSvgIcon()`.
 * @return {string} Data URL.
 */
export function svgIconDataUrl( icon ) {
	return `data:image/svg+xml,${ encodeURIComponent(
		svgIconMarkup( icon )
	) }`;
}
