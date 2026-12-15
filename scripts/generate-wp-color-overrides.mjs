#!/usr/bin/env node
/**
 * Writes src/styles/global/_wp-*colors.generated.scss. WordPress's own
 * interface (components, the block editor, the inserter, the command
 * palette…) paints many colors as fixed values, such as `#1e1e1e` text,
 * white surfaces and `#e0e0e0` borders, that no Cortext palette reaches.
 * This reads the stylesheets Cortext runs with and repeats every rule that
 * uses a fixed neutral color or one of its reds, with the palette token in
 * its place. Accents, red surfaces and white text on buttons stay as they
 * are.
 *
 * Run it again when the WordPress version Cortext supports changes, and
 * before each release for the latest Gutenberg:
 *
 *     npm run generate:wp-colors -- <WordPress folder> [<Gutenberg folder>]
 *
 * The first folder is a WordPress install at the minimum version Cortext
 * supports, like the one wp-env keeps under ~/.wp-env/<id>/WordPress. The
 * second, optional, is the Gutenberg plugin, unzipped from
 * https://downloads.wordpress.org/plugin/gutenberg.latest-stable.zip: sites
 * running it, or a newer WordPress, get its stylesheets instead, so the
 * rules of both are kept. A rule for a selector one of them doesn't have
 * matches nothing there. Packages Cortext bundles itself are read from
 * node_modules.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [ root, gutenberg ] = process.argv.slice( 2 );
if ( ! root ) {
	process.stderr.write(
		'Pass the WordPress folder: npm run generate:wp-colors -- <path> [<Gutenberg path>]\n'
	);
	process.exit( 1 );
}

// A stylesheet WordPress enqueues, from WordPress and, when given, from
// Gutenberg.
const enqueued = ( file ) => [
	path.join( root, 'wp-includes/css/dist', file ),
	...( gutenberg ? [ path.join( gutenberg, 'build/styles', file ) ] : [] ),
];

// Each output goes after the stylesheets it repeats: the first in
// index.scss, the second in the editor chunk, after the editor's styles.
const outputs = {
	'src/styles/global/_wp-colors.generated.scss': [
		[ path.join( root, 'wp-admin/css/forms.css' ) ],
		enqueued( 'components/style.css' ),
		enqueued( 'block-editor/style.css' ),
		enqueued( 'block-library/editor.css' ),
		enqueued( 'preferences/style.css' ),
		enqueued( 'format-library/style.css' ),
		[ 'node_modules/@wordpress/commands/build-style/style.css' ],
		[ 'node_modules/@wordpress/dataviews/build-style/style.css' ],
	],
	'src/styles/global/_wp-editor-colors.generated.scss': [
		[ 'node_modules/@wordpress/interface/build-style/style.css' ],
		[ 'node_modules/@wordpress/editor/build-style/style.css' ],
	],
};

// Fixed neutral colors, by role. Text and icons take the inks; surfaces
// the shell's; lines the chrome border. White text and dark surfaces are
// left alone: they read on any palette (buttons, tooltips, badges).
const INK = {
	'#000': 'var(--cortext-text-strong)',
	'#000000': 'var(--cortext-text-strong)',
	black: 'var(--cortext-text-strong)',
	'#1e1e1e': 'var(--cortext-text-strong)',
	'#2f2f2f': 'var(--cortext-gray-800)',
	'#3c3c3c': 'var(--cortext-text)',
	'#444': 'var(--cortext-text)',
	'#555': 'var(--cortext-text)',
	'#666': 'var(--cortext-text-muted)',
	'#757575': 'var(--cortext-text-muted)',
	'#949494': 'var(--cortext-gray-600)',
	'#ccc': 'var(--cortext-gray-400)',
	'#ddd': 'var(--cortext-gray-300)',
	'#e0e0e0': 'var(--cortext-gray-200)',
};
const SURFACE = {
	'#fff': 'var(--cortext-shell-surface)',
	'#ffffff': 'var(--cortext-shell-surface)',
	white: 'var(--cortext-shell-surface)',
	'#fafafa': 'var(--cortext-surface-hover)',
	'#f9f9f9': 'var(--cortext-surface-hover)',
	'#f8f8f8': 'var(--cortext-surface-hover)',
	'#f6f7f7': 'var(--cortext-gray-100)',
	'#f5f5f5': 'var(--cortext-gray-100)',
	'#f0f0f0': 'var(--cortext-gray-100)',
	'#eee': 'var(--cortext-gray-200)',
	'#e0e0e0': 'var(--cortext-gray-200)',
	'#ddd': 'var(--cortext-gray-300)',
	'#ccc': 'var(--cortext-gray-400)',
};
const LINE = {
	'#000': 'var(--cortext-text-strong)',
	'#1e1e1e': 'var(--cortext-text-strong)',
	'#2f2f2f': 'var(--cortext-gray-800)',
	'#757575': 'var(--cortext-text-muted)',
	'#949494': 'var(--cortext-gray-600)',
	'#ccc': 'var(--cortext-chrome-border)',
	'#ddd': 'var(--cortext-chrome-border)',
	'#e0e0e0': 'var(--cortext-chrome-border)',
	'#eee': 'var(--cortext-chrome-border)',
	'#f0f0f0': 'var(--cortext-chrome-border)',
	'#fff': 'var(--cortext-shell-surface)',
	'#ffffff': 'var(--cortext-shell-surface)',
};
// WordPress's reds for destructive actions and errors take the palette's,
// in text and lines. Its red surfaces keep their white text, which the
// palette's red doesn't always carry, so Cortext styles those by role.
const RED = {
	'#cc1818': 'var(--cortext-danger)',
	'#d63638': 'var(--cortext-danger)',
	'#e65054': 'var(--cortext-danger)',
	'#f86368': 'var(--cortext-danger)',
};
Object.assign( INK, RED );
Object.assign( LINE, RED );

const BY_PROPERTY = {
	color: INK,
	fill: INK,
	stroke: INK,
	background: SURFACE,
	'background-color': SURFACE,
	border: LINE,
	'border-color': LINE,
	'border-top': LINE,
	'border-right': LINE,
	'border-bottom': LINE,
	'border-left': LINE,
	'border-top-color': LINE,
	'border-right-color': LINE,
	'border-bottom-color': LINE,
	'border-left-color': LINE,
	outline: LINE,
	'outline-color': LINE,
	'box-shadow': LINE,
};

// Whether the text at `offset` sits inside a `var()`: a fallback, which
// only shows when the variable isn't set. WordPress's variables are set on
// Cortext's screen, from the palette, so fallbacks are left alone.
function isFallback( value, offset ) {
	const functions = [];
	for ( const [ , name, paren ] of value
		.slice( 0, offset )
		.matchAll( /([a-z-]*)(\(|\))/gi ) ) {
		if ( paren === '(' ) {
			functions.push( name.toLowerCase() );
		} else {
			functions.pop();
		}
	}
	return functions.includes( 'var' );
}

// WordPress turns a component red by pointing its accent variables at
// its red: destructive buttons, invalid fields, error badges. Those take
// the palette's red, and their darker steps, which hover and press use,
// the red's hover, which moves away from the surface in light and dark
// alike, where WordPress's darker red disappears on dark surfaces.
const ACCENT_VARIABLE =
	/^--(wp-components-color-accent|wp-admin-theme-color|base-color)(-darker-(10|20))?$/;

function redAccent( property, value, isRed ) {
	const match = ACCENT_VARIABLE.exec( property );
	if ( ! match || ! isRed ) {
		return null;
	}
	return match[ 2 ]
		? 'var(--cortext-danger-strong)'
		: 'var(--cortext-danger)';
}

function withTokens( property, value ) {
	const map = BY_PROPERTY[ property ];
	if ( ! map ) {
		return null;
	}
	let changed = false;
	const next = value.replace(
		/#[0-9a-f]{3,6}\b|\b(?:white|black)\b/gi,
		( found, offset ) => {
			const token = map[ found.toLowerCase() ];
			if ( token && ! isFallback( value, offset ) ) {
				changed = true;
				return token;
			}
			return found;
		}
	);
	return changed ? next : null;
}

// Splits CSS into rules and the at-rule blocks around them.
function parse( css ) {
	const nodes = [];
	let index = 0;
	while ( index < css.length ) {
		const open = css.indexOf( '{', index );
		if ( open === -1 ) {
			break;
		}
		const head = css.slice( index, open ).trim();
		let depth = 1;
		let close = open + 1;
		while ( depth && close < css.length ) {
			if ( css[ close ] === '{' ) {
				depth++;
			} else if ( css[ close ] === '}' ) {
				depth--;
			}
			close++;
		}
		const body = css.slice( open + 1, close - 1 );
		if ( head.startsWith( '@' ) ) {
			nodes.push( { at: head, children: parse( body ) } );
		} else {
			nodes.push( { selector: head, body } );
		}
		index = close;
	}
	return nodes;
}

// Splits on a separator outside parentheses and quotes, so
// `:not(:disabled, [aria-disabled=true])` and data URIs stay whole.
function splitOutside( text, separator ) {
	const parts = [];
	let depth = 0;
	let quote = null;
	let start = 0;
	for ( let i = 0; i < text.length; i++ ) {
		const char = text[ i ];
		if ( quote ) {
			if ( char === quote ) {
				quote = null;
			}
		} else if ( char === '"' || char === "'" ) {
			quote = char;
		} else if ( char === '(' ) {
			depth++;
		} else if ( char === ')' ) {
			depth--;
		} else if ( char === separator && ! depth ) {
			parts.push( text.slice( start, i ).trim() );
			start = i + 1;
		}
	}
	parts.push( text.slice( start ).trim() );
	return parts;
}

// Scoped to Cortext's screen and the editor canvas's frame, where
// collections render WordPress components too, without adding specificity:
// these load after WordPress's own rules, so they win, while Cortext's own
// rules, later still, keep winning over them. Rules for the page itself, or
// for WordPress's own dark surfaces, are skipped.
function scoped( selector ) {
	const parts = splitOutside( selector, ',' ).filter(
		( part ) =>
			part &&
			! /(^|\s)(html|body|:root)\b|\.is-dark-theme|\.is-dark\b/.test(
				part
			)
	);
	return parts.length
		? parts
				.map(
					( part ) =>
						`:where(.cortext-fullscreen, .block-editor-iframe__body) ${ part }`
				)
				.join( ',\n' )
		: null;
}

// The rules to write, one string each, at-rule blocks included.
function render( nodes, indent = '' ) {
	const out = [];
	for ( const node of nodes ) {
		if ( node.at ) {
			if ( /^@(media|supports)/.test( node.at ) ) {
				const inner = render( node.children, indent + '\t' ).join( '' );
				if ( inner ) {
					out.push(
						`${ indent }${ node.at } {\n${ inner }${ indent }}\n`
					);
				}
			}
			continue;
		}
		const declarations = [];
		// A rule that sets an accent variable to WordPress's red.
		const isRed = splitOutside( node.body, ';' ).some( ( declaration ) =>
			/^--[a-z-]+\s*:\s*#cc1818\b/i.test( declaration )
		);
		for ( const declaration of splitOutside( node.body, ';' ) ) {
			const colon = declaration.indexOf( ':' );
			if ( colon === -1 ) {
				continue;
			}
			const property = declaration.slice( 0, colon ).trim().toLowerCase();
			let value = declaration.slice( colon + 1 ).trim();
			const important = /!important\s*$/.test( value );
			value = value.replace( /\s*!important\s*$/, '' );
			const next =
				redAccent( property, value, isRed ) ??
				withTokens( property, value );
			if ( next ) {
				declarations.push(
					`${ property }: ${ next }${
						important ? ' !important' : ''
					};`
				);
			}
		}
		const selector = declarations.length && scoped( node.selector );
		if ( selector ) {
			out.push(
				`${ indent }${ selector.replaceAll(
					'\n',
					`\n${ indent }`
				) } {\n${ declarations
					.map( ( line ) => `${ indent }\t${ line }` )
					.join( '\n' ) }\n${ indent }}\n`
			);
		}
	}
	return out;
}

const HEADER = `/* stylelint-disable */
// Generated by scripts/generate-wp-color-overrides.mjs. Don't edit by
// hand: run \`npm run generate:wp-colors -- <WordPress folder> <Gutenberg
// folder>\` again; see the script for when.

// WordPress's interface repeated with Cortext's palette tokens in place of
// its fixed neutral colors and reds, so it follows the palette, dark ones
// included.
`;

for ( const [ file, sources ] of Object.entries( outputs ) ) {
	let output = HEADER;
	for ( const versions of sources ) {
		// Every version's rules, each once, the oldest first.
		const rules = new Set(
			versions.flatMap( ( source ) =>
				render(
					parse(
						readFileSync( source, 'utf8' ).replace(
							/\/\*[\s\S]*?\*\//g,
							''
						)
					)
				)
			)
		);
		if ( rules.size ) {
			const [ source ] = versions;
			const label = source.startsWith( 'node_modules' )
				? source.split( '/' )[ 2 ]
				: path.relative( root, source );
			output += `\n// ${ label }\n${ [ ...rules ].join( '' ) }`;
		}
	}
	writeFileSync( file, output );
	process.stdout.write( `Wrote ${ file }\n` );
}
