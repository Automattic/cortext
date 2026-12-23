import { RichTextData, create, insert } from '@wordpress/rich-text';

import {
	MENTION_ATTRIBUTE,
	MENTION_CLASS,
} from '../components/mention/constants';
import {
	MARKDOWN_STYLE_ATTRIBUTE,
	MARKDOWN_STYLE_BLOCKS,
} from './markdownStyle';

// A wiki link: target, then an optional `#part` and `|text`. The same
// pattern as `includes/Markdown/WikiLinks.php`, without embedded files
// (`![[image.png]]`).
const WIKI_LINK =
	/(?<!!)\[\[([^\[\]|#\n]+)(#[^\[\]|\n]*)?(?:\|([^\[\]\n]+))?\]\]/g;

/**
 * A link target the way links compare: letter case, spaces around it and
 * a `.md` ending don't count.
 *
 * @param {string} target Target as typed.
 * @return {string} Comparable target.
 */
export function comparableTarget( target ) {
	return target.trim().replace( /\.md$/i, '' ).normalize().toLowerCase();
}

/**
 * The wiki links in a piece of text.
 *
 * @param {string} text      Text.
 * @param {Array}  [formats] Rich text formats, to leave out links in code.
 * @return {Array<{start: number, end: number, target: string, label: string, typed: string}>}
 *         Links, in order.
 */
export function findWikiLinks( text, formats = [] ) {
	if ( ! text?.includes( '[[' ) ) {
		return [];
	}
	return [ ...text.matchAll( WIKI_LINK ) ]
		.map( ( match ) => ( {
			start: match.index,
			end: match.index + match[ 0 ].length,
			target: match[ 1 ].trim(),
			label: ( match[ 3 ] ?? match[ 1 ] ).trim(),
			typed: match[ 0 ].slice( 2, -2 ),
		} ) )
		.filter(
			( { start, target } ) =>
				target &&
				! formats[ start ]?.some(
					( { type } ) => type === 'core/code' || type === 'code'
				)
		);
}

function richTexts( block ) {
	return Object.entries( block.attributes ?? {} ).filter(
		( [ , value ] ) =>
			value instanceof RichTextData && value.text.includes( '[[' )
	);
}

/**
 * Every wiki link target in some blocks and what they hold, each once.
 *
 * @param {Object[]} blocks Blocks.
 * @return {string[]} Targets as typed.
 */
export function collectTargets( blocks ) {
	const targets = new Map();
	const visit = ( block ) => {
		richTexts( block ).forEach( ( [ , { text, formats } ] ) =>
			findWikiLinks( text, formats ).forEach( ( { target } ) =>
				targets.set( comparableTarget( target ), target )
			)
		);
		block.innerBlocks?.forEach( visit );
	};
	blocks.forEach( visit );
	return [ ...targets.values() ];
}

/**
 * Rich text with every wiki link to a target turned into a mention.
 *
 * @param {RichTextData} content Rich text.
 * @param {string}       target  Link target.
 * @param {Object}       linked  Document the links are for: `id`, `link`.
 * @return {{content: RichTextData, typed: string[]}} The rich text, and the
 *         links it replaced as they were typed.
 */
export function linkWikiLinks( content, target, linked ) {
	const matching = findWikiLinks( content.text, content.formats ).filter(
		( link ) =>
			comparableTarget( link.target ) === comparableTarget( target )
	);
	let value = {
		text: content.text,
		formats: content.formats,
		replacements: content.replacements,
	};
	// From the end, so earlier positions stay right.
	[ ...matching ].reverse().forEach( ( { start, end, label } ) => {
		const anchor = document.createElement( 'a' );
		anchor.className = MENTION_CLASS;
		anchor.setAttribute( MENTION_ATTRIBUTE, String( linked.id ) );
		anchor.setAttribute( 'href', linked.link );
		anchor.textContent = label;
		value = insert(
			value,
			create( { html: anchor.outerHTML } ),
			start,
			end
		);
	} );
	return {
		content: matching.length ? new RichTextData( value ) : content,
		typed: matching.map( ( { typed } ) => typed ),
	};
}

/**
 * What to change in some blocks so every wiki link to a target becomes a
 * mention. Each link stays as typed in its block's Markdown style, which
 * for a list item is its list's, so the file keeps it as it was.
 *
 * @param {Object[]} blocks Blocks.
 * @param {string}   target Link target.
 * @param {Object}   linked Document the links are for: `id`, `link`.
 * @return {Map<string, Object>} New attributes by block client ID.
 */
export function linkBlocks( blocks, target, linked ) {
	const changes = new Map();
	const change = ( block, attributes ) =>
		changes.set( block.clientId, {
			...changes.get( block.clientId ),
			...attributes,
		} );
	const visit = ( block, list ) => {
		richTexts( block ).forEach( ( [ key, original ] ) => {
			const { content, typed } = linkWikiLinks(
				original,
				target,
				linked
			);
			if ( ! typed.length ) {
				return;
			}
			change( block, { [ key ]: content } );
			const holder = block.name === 'core/list-item' ? list : block;
			if ( ! MARKDOWN_STYLE_BLOCKS.includes( holder?.name ) ) {
				return;
			}
			const style =
				changes.get( holder.clientId )?.[ MARKDOWN_STYLE_ATTRIBUTE ] ??
				holder.attributes[ MARKDOWN_STYLE_ATTRIBUTE ];
			change( holder, {
				[ MARKDOWN_STYLE_ATTRIBUTE ]: {
					...style,
					wiki: [
						...( style?.wiki ?? [] ),
						...typed.map( ( link ) => [ linked.id, link ] ),
					],
				},
			} );
		} );
		block.innerBlocks?.forEach( ( inner ) =>
			visit( inner, block.name === 'core/list' ? block : list )
		);
	};
	blocks.forEach( ( block ) => visit( block, null ) );
	return changes;
}
