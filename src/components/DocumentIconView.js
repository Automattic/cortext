import { Icon, page as pageGlyph } from '@wordpress/icons';
import { lazy, Suspense, useMemo } from '@wordpress/element';

import { CORTEXT_GLYPHS } from './cortextIcons';
import { ICON_COLOR_BY_NAME } from './iconColors';
import { parseSvgIcon } from './svgIcon';

// DocumentIconWp imports the full @wordpress/icons namespace so it can resolve
// a glyph by saved name. Keep that out of the main bundle: most document icons
// are emoji or images, and WP glyphs can pay the lazy-load cost when needed.
const DocumentIconWp = lazy( () =>
	import( /* webpackChunkName: "document-icon-wp" */ './DocumentIconWp' )
);
export const DEFAULT_DOCUMENT_ICON_SIZE = 16;
const EMOJI_VISUAL_SCALE = 0.875;
const GLYPH_VISUAL_SCALE = 1.4;

// cortext_document_icon stores one of four shapes:
//   { type: 'emoji', value: '📘' }
//   { type: 'image', id: 123 }
//   { type: 'wp', name: 'home', color?: 'red' }
//   { type: 'svg', viewBox: '0 0 20 20', paths: [ { d } ], color?: 'red' } (see svgIcon.js)
// Empty or invalid meta falls back to the page glyph.

export function parseDocumentIcon( raw ) {
	if ( ! raw ) {
		return null;
	}

	try {
		const decoded = JSON.parse( raw );
		if (
			decoded?.type === 'emoji' &&
			typeof decoded.value === 'string' &&
			decoded.value !== ''
		) {
			return { type: 'emoji', value: decoded.value };
		}
		if (
			decoded?.type === 'image' &&
			Number.isInteger( decoded.id ) &&
			decoded.id > 0
		) {
			return { type: 'image', id: decoded.id };
		}
		if (
			decoded?.type === 'wp' &&
			typeof decoded.name === 'string' &&
			decoded.name !== ''
		) {
			const color =
				typeof decoded.color === 'string' &&
				ICON_COLOR_BY_NAME[ decoded.color ]
					? decoded.color
					: null;
			return { type: 'wp', name: decoded.name, color };
		}
		if ( decoded?.type === 'svg' ) {
			return parseSvgIcon( decoded );
		}
	} catch {
		// Bad meta should not break the row; render the fallback instead.
	}

	return null;
}

// Draws a document's icon from its stored value alone, with no request, so
// published pages can use it too. An uploaded image needs its address in
// `imageUrl`; without one it falls back to the page glyph.
export default function DocumentIconView( {
	icon,
	imageUrl,
	size = DEFAULT_DOCUMENT_ICON_SIZE,
	alt,
	className,
	loading = 'lazy',
} ) {
	const parsed = useMemo( () => parseDocumentIcon( icon ), [ icon ] );
	const classes = [ 'cortext-document-icon' ];
	const numericSize = typeof size === 'number' ? size : parseFloat( size );
	const hasNumericSize = Number.isFinite( numericSize );
	const emojiSize = hasNumericSize
		? Math.max( Math.round( numericSize * EMOJI_VISUAL_SCALE ), 1 )
		: size;
	const glyphSize = hasNumericSize
		? Math.round( numericSize * GLYPH_VISUAL_SCALE )
		: size;
	// Spans are inline by default, so width/height would be ignored and emoji
	// would end up taller than SVG icons. inline-flex makes the slot size real
	// and keeps emoji, WP glyphs, images, and the fallback aligned.
	const boxStyle = {
		display: 'inline-flex',
		alignItems: 'center',
		justifyContent: 'center',
		width: size,
		height: size,
		lineHeight: 1,
	};
	const glyphBoxStyle = {
		...boxStyle,
		'--cortext-document-icon-glyph-size':
			typeof glyphSize === 'number' ? `${ glyphSize }px` : glyphSize,
	};
	if ( className ) {
		classes.push( className );
	}

	if ( ! parsed || ( parsed.type === 'image' && ! imageUrl ) ) {
		return (
			<span
				className={ classes
					.concat( 'cortext-document-icon--fallback' )
					.join( ' ' ) }
				style={ glyphBoxStyle }
				aria-hidden="true"
			>
				<Icon icon={ pageGlyph } size={ glyphSize } />
			</span>
		);
	}

	if ( parsed.type === 'emoji' ) {
		return (
			<span
				className={ classes
					.concat( 'cortext-document-icon--emoji' )
					.join( ' ' ) }
				style={ { ...boxStyle, fontSize: emojiSize } }
				aria-hidden={ alt ? undefined : 'true' }
				role={ alt ? 'img' : undefined }
				aria-label={ alt }
			>
				{ parsed.value }
			</span>
		);
	}

	if ( parsed.type === 'svg' ) {
		return (
			<span
				className={ classes
					.concat( 'cortext-document-icon--svg' )
					.join( ' ' ) }
				style={
					parsed.color
						? {
								...boxStyle,
								color: ICON_COLOR_BY_NAME[ parsed.color ],
						  }
						: boxStyle
				}
				aria-hidden={ alt ? undefined : 'true' }
				role={ alt ? 'img' : undefined }
				aria-label={ alt }
			>
				<svg
					xmlns="http://www.w3.org/2000/svg"
					viewBox={ parsed.viewBox }
					width={ size }
					height={ size }
					fill="currentColor"
					focusable="false"
				>
					{ parsed.paths.map( ( { d }, index ) => (
						<path key={ index } d={ d } />
					) ) }
				</svg>
			</span>
		);
	}

	if ( parsed.type === 'wp' ) {
		const cortextGlyph = CORTEXT_GLYPHS[ parsed.name ];
		const colorStyle = parsed.color
			? { color: ICON_COLOR_BY_NAME[ parsed.color ] }
			: undefined;
		return (
			<span
				className={ classes
					.concat( 'cortext-document-icon--wp' )
					.join( ' ' ) }
				style={ { ...glyphBoxStyle, ...colorStyle } }
				aria-hidden={ alt ? undefined : 'true' }
				role={ alt ? 'img' : undefined }
				aria-label={ alt }
			>
				{ cortextGlyph ? (
					<Icon icon={ cortextGlyph } size={ glyphSize } />
				) : (
					<Suspense
						fallback={
							<Icon icon={ pageGlyph } size={ glyphSize } />
						}
					>
						<DocumentIconWp
							name={ parsed.name }
							size={ glyphSize }
						/>
					</Suspense>
				) }
			</span>
		);
	}

	return (
		<img
			className={ classes
				.concat( 'cortext-document-icon--image' )
				.join( ' ' ) }
			src={ imageUrl }
			alt={ alt ?? '' }
			width={ size }
			height={ size }
			style={ { width: size, height: size } }
			loading={ loading }
			decoding="async"
		/>
	);
}
