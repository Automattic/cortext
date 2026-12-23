// What a paste from Notion does about the blocks Notion leaves out of the
// copy. It only names them: a database, or a whole column list holding one.
// Its HTML still has something of each, except in a selection made by dragging,
// where databases have only their place, so nothing is lost without a trace.
import { createBlock, pasteHandler, serialize } from '@wordpress/blocks';
import { __ } from '@wordpress/i18n';

// The Notion page or database an address ends in, without dashes.
function getNotionId( href ) {
	const [ , id ] =
		/^https?:\/\/(?:[\w-]+\.)?notion\.(?:so|site|com)\/[^?#]*?([0-9a-f-]{32,36})(?:[?#]|$)/i.exec(
			href
		) ?? [];
	return id?.replaceAll( '-', '' ).slice( -32 );
}

function parse( html ) {
	return new window.DOMParser().parseFromString( html, 'text/html' );
}

/**
 * Stands a link to Notion in for each database left out of the copy. The
 * HTML links to it by the id the records name it with, and what a drag
 * skipped is always a database. The address is built from the id, since the
 * one Notion copies from a public page doesn't open.
 *
 * @param {string} blocks Notion's records of the copied blocks.
 * @param {string} html   Notion's HTML for them.
 * @return {{records: string, links: number, missing: number}} The records,
 *         how many links were added, and how many blocks have none.
 */
export function linkOmittedBlocks( blocks, html ) {
	let data;
	try {
		data = JSON.parse( blocks );
	} catch {
		return { records: blocks, links: 0, missing: 0 };
	}
	const titles = new Map();
	parse( html )
		.querySelectorAll( 'a[href]' )
		.forEach( ( link ) => {
			const id = getNotionId( link.getAttribute( 'href' ) );
			if ( id && ! titles.has( id ) ) {
				titles.set( id, link.textContent );
			}
		} );

	let links = 0;
	let missing = 0;
	const toLink = ( id, skipped = false ) => {
		const notionId = id.replaceAll( '-', '' );
		if ( ! skipped && ! titles.has( notionId ) ) {
			missing++;
			return null;
		}
		links++;
		const url = `https://www.notion.so/${ notionId }`;
		const title =
			titles.get( notionId ) || __( 'Notion database', 'cortext' );
		return {
			value: {
				id,
				type: 'text',
				properties: {
					title: [ [ title, [ [ 'a', url ] ] ] ],
				},
			},
		};
	};

	( data?.blocks ?? [] ).forEach( ( entry ) => {
		if ( ! entry.blockSubtree ) {
			const record = toLink( entry.blockId, entry.skipped );
			if ( record ) {
				entry.blockSubtree = {
					__version__: 3,
					block: { [ entry.blockId ]: record },
				};
			}
			return;
		}
		const records = entry.blockSubtree.block ?? {};
		Object.values( records ).forEach( ( { value } ) => {
			const { type, content } = value?.value ?? value ?? {};
			// A page's content is a page of its own, not part of the copy.
			if ( type === 'page' ) {
				return;
			}
			content?.forEach( ( id ) => {
				const record = records[ id ] ? null : toLink( id );
				if ( record ) {
					records[ id ] = record;
				}
			} );
		} );
	} );
	return { records: JSON.stringify( data ), links, missing };
}

const OPENING = /^&lt;aside&gt;(?:<br\s*\/?>)?\s*/;
const CLOSING = /^&lt;\/aside&gt;$/;
const ICON =
	/^(?:&lt;img src="[^"]*"[^&]*\/&gt;|(\p{Extended_Pictographic}[\p{Emoji_Modifier}\p{Extended_Pictographic}\u200d\ufe0f]*))\s*/u;
const TO_DO = /^\[([ x])\]\s*/;

function getContent( block ) {
	return String( block?.attributes.content ?? '' ).trim();
}

function toCallout( [ first, ...rest ] ) {
	const text = getContent( first ).replace( OPENING, '' );
	const [ , emoji ] = ICON.exec( text ) ?? [];
	const content = text.replace( ICON, '' );
	return createBlock(
		'cortext/callout',
		{ icon: emoji ? { type: 'emoji', value: emoji } : null },
		[
			...( content
				? [ createBlock( 'core/paragraph', { content } ) ]
				: [] ),
			...rest,
		]
	);
}

function toToDos( list ) {
	const items = list.innerBlocks.map( ( item ) => {
		const content = getContent( item );
		const [ , mark ] = TO_DO.exec( content ) ?? [];
		return createBlock(
			item.name,
			mark
				? {
						...item.attributes,
						content: content.replace( TO_DO, '' ),
						checked: mark === 'x',
				  }
				: item.attributes,
			item.innerBlocks.map( toToDos )
		);
	} );
	const toDo =
		items.length > 0 &&
		items.every( ( { attributes } ) => attributes.checked !== undefined );
	return createBlock(
		list.name,
		toDo ? { ...list.attributes, toDo } : list.attributes,
		items
	);
}

/**
 * The blocks of Notion's HTML, for a copy that can't be converted from its
 * records. The HTML is Markdown underneath: it writes callouts out as
 * `<aside>` and to-dos as `[ ]`, and gives images only their file's name,
 * which stays as text instead of a broken image.
 *
 * @param {string} html Notion's HTML.
 * @return {string} Block markup.
 */
export function convertNotionHtml( html ) {
	const { body } = parse( html );
	body.querySelectorAll( 'img' ).forEach( ( image ) => {
		const src = image.getAttribute( 'src' ) ?? '';
		if ( ! /^(https?|data):/i.test( src ) ) {
			image.replaceWith( image.getAttribute( 'alt' ) || src );
		}
	} );

	const blocks = pasteHandler( { HTML: body.innerHTML, mode: 'BLOCKS' } );
	const out = [];
	for ( let index = 0; index < blocks.length; index++ ) {
		const end = OPENING.test( getContent( blocks[ index ] ) )
			? blocks.findIndex(
					( block, at ) =>
						at > index && CLOSING.test( getContent( block ) )
			  )
			: -1;
		if ( end > 0 ) {
			out.push( toCallout( blocks.slice( index, end ) ) );
			index = end;
		} else {
			out.push( blocks[ index ] );
		}
	}
	const tidy = ( block ) =>
		block.name === 'core/list'
			? toToDos( block )
			: { ...block, innerBlocks: block.innerBlocks.map( tidy ) };
	return serialize( out.map( tidy ) );
}

/**
 * Whether block markup holds nothing to see, as when Notion copies a
 * selection made only over a database.
 *
 * @param {string} markup Block markup.
 * @return {boolean} True for empty lines and nothing else.
 */
export function isBlank( markup ) {
	return ! markup
		.replaceAll( /<!-- \/?wp:paragraph -->|<\/?p>|<!--(?! wp:).*?-->/g, '' )
		.trim();
}

/**
 * Whether Notion copied nothing at all, as with a database's title: only its
 * mark is left on the clipboard.
 *
 * @param {?DataTransfer} clipboardData The paste's clipboard.
 * @return {boolean} True for a copy from Notion with nothing in it.
 */
export function isEmptyNotionCopy( clipboardData ) {
	const html = clipboardData?.getData( 'text/html' ) ?? '';
	return (
		html.includes( '<!-- notionvc:' ) &&
		! clipboardData.getData( 'text/plain' ) &&
		! parse( html ).body.children.length
	);
}
