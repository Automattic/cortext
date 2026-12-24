import { renderToString } from '@wordpress/element';

import { parseDocumentIcon } from '../DocumentIcon';
import { ICON_COLOR_BY_NAME } from '../iconColors';
import { svgIconMarkup } from '../svgIcon';

// Draws document icons on the map's canvas. Emoji are text; uploads, library
// glyphs and SVG drawings all go through an image.

const EMOJI_FONT =
	'"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
// Emoji fill their box and library glyphs leave a margin in theirs, so each
// is scaled to look the same size.
const EMOJI_SCALE = 0.9;
// Small letters are placed on whole pixels, which pushes emoji off center, so
// they're drawn at this size and scaled.
const EMOJI_PX = 64;
const GLYPH_SCALE = 1.4;
// Drawings are decoded at this size, sharp enough for the closest zoom.
const DRAWING_PX = 128;

// Images by address, shared by every map.
const images = new Map();
// Addresses of drawings by color and shape.
const drawingUrls = new Map();
let Glyph = null;
const waitingForGlyphs = new Set();

/**
 * What the map can draw of a document's icon, or null when it has none.
 *
 * @param {Object} node Graph node.
 * @return {?Object} Parsed icon; an uploaded one carries its `url` and
 *                   an SVG drawing its `markup`.
 */
export function parseNodeIcon( node ) {
	const icon = parseDocumentIcon( node.icon );
	if ( icon?.type === 'svg' ) {
		return { ...icon, markup: svgIconMarkup( icon ) };
	}
	if ( icon?.type !== 'image' ) {
		return icon;
	}
	return node.icon_url ? { ...icon, url: node.icon_url } : null;
}

// An image ready to draw, null while it loads, or false if it can't.
function loadedImage( url, onLoad ) {
	let image = images.get( url );
	if ( ! image ) {
		image = new window.Image();
		image.src = url;
		images.set( url, image );
	}
	if ( ! image.complete ) {
		image.addEventListener( 'load', onLoad, { once: true } );
		image.addEventListener( 'error', onLoad, { once: true } );
		return null;
	}
	return image.naturalWidth ? image : false;
}

// The library glyph component, or null while it loads. The whole library
// comes the first time a map needs one of its glyphs.
function loadedGlyph( onLoad ) {
	if ( Glyph ) {
		return Glyph;
	}
	if ( ! waitingForGlyphs.size ) {
		import( /* webpackChunkName: "document-icon-wp" */ '../DocumentIconWp' )
			.then( ( module ) => {
				Glyph = module.default;
			} )
			// Without the library, its glyphs draw nothing.
			.catch( () => {
				Glyph = () => null;
			} )
			.then( () => {
				waitingForGlyphs.forEach( ( callback ) => callback() );
				waitingForGlyphs.clear();
			} );
	}
	waitingForGlyphs.add( onLoad );
	return null;
}

// The address of a glyph or drawing in a color, undefined while the library
// loads, or null when there's nothing to draw.
function drawingUrl( icon, color, onLoad ) {
	const key = `${ color } ${ icon.name ?? icon.markup }`;
	if ( drawingUrls.has( key ) ) {
		return drawingUrls.get( key );
	}
	let { markup } = icon;
	if ( icon.type === 'wp' ) {
		const LoadedGlyph = loadedGlyph( onLoad );
		if ( ! LoadedGlyph ) {
			return undefined;
		}
		markup = renderToString(
			<LoadedGlyph name={ icon.name } size={ 24 } />
		);
	}
	// An unknown glyph renders nothing.
	const url = markup
		? `data:image/svg+xml,${ encodeURIComponent(
				`<svg xmlns="http://www.w3.org/2000/svg" width="${ DRAWING_PX }" height="${ DRAWING_PX }" viewBox="0 0 24 24" color="${ color }" fill="${ color }">${ markup }</svg>`
		  ) }`
		: null;
	drawingUrls.set( key, url );
	return url;
}

// Like `loadedImage()`, for any icon but an emoji.
function iconImage( icon, color, onLoad ) {
	const url =
		icon.type === 'image'
			? icon.url
			: drawingUrl(
					icon,
					ICON_COLOR_BY_NAME[ icon.color ] ?? color,
					onLoad
			  );
	if ( url === undefined ) {
		return null;
	}
	return url ? loadedImage( url, onLoad ) : false;
}

/**
 * Whether an icon can be drawn, now or once it loads. Starts loading it.
 *
 * @param {Object}   icon           Icon from `parseNodeIcon()`.
 * @param {Object}   options
 * @param {string}   options.color  Color of an icon with none of its own.
 * @param {Function} options.onLoad Called once an icon that was loading is ready or fails.
 * @return {boolean} False when it can't be loaded.
 */
export function isIconDrawable( icon, { color, onLoad } ) {
	return icon.type === 'emoji' || iconImage( icon, color, onLoad ) !== false;
}

/**
 * Draws an icon centered on a point.
 *
 * @param {CanvasRenderingContext2D} context        Canvas context.
 * @param {Object}                   icon           Icon from `parseNodeIcon()`.
 * @param {Object}                   options
 * @param {number}                   options.x      Center.
 * @param {number}                   options.y      Center.
 * @param {number}                   options.size   Size, in the context's units.
 * @param {string}                   options.color  Color of an icon with none of its own.
 * @param {Function}                 options.onLoad Called once an icon that was loading is ready or fails.
 * @return {boolean} Whether it was drawn.
 */
export function drawIcon( context, icon, { x, y, size, color, onLoad } ) {
	if ( icon.type === 'emoji' ) {
		const scale = ( size * EMOJI_SCALE ) / EMOJI_PX;
		context.save();
		context.translate( x, y );
		context.scale( scale, scale );
		context.font = `${ EMOJI_PX }px ${ EMOJI_FONT }`;
		context.textAlign = 'center';
		context.textBaseline = 'middle';
		context.fillText( icon.value, 0, EMOJI_PX * 0.05 );
		context.restore();
		return true;
	}

	const image = iconImage( icon, color, onLoad );
	if ( ! image ) {
		return false;
	}

	const side = icon.type === 'wp' ? size * GLYPH_SCALE : size;
	const box = [ x - side / 2, y - side / 2, side, side ];
	if ( icon.type !== 'image' ) {
		context.drawImage( image, ...box );
		return true;
	}
	// Uploads fill the dot, cropped to a circle from their middle.
	const crop = Math.min( image.naturalWidth, image.naturalHeight );
	context.save();
	context.beginPath();
	context.arc( x, y, size / 2, 0, Math.PI * 2 );
	context.clip();
	context.drawImage(
		image,
		( image.naturalWidth - crop ) / 2,
		( image.naturalHeight - crop ) / 2,
		crop,
		crop,
		...box
	);
	context.restore();
	return true;
}
