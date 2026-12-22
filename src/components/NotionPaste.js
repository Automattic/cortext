// Pasting blocks copied in Notion. Notion's HTML writes callouts out as
// `<aside>` text, toggles as bullets and images as bare file names, so a
// paste that carries Notion's own records of the blocks is converted on
// the server instead, the way an import converts a page. The files Notion
// hosts are copied afterwards (see `./useNotionFiles`).
//
// At the cursor, the result goes through core's paste as block markup, which
// keeps core's handling of where the blocks land: replacing an empty line,
// splitting a paragraph. A title can't hold blocks, so what's pasted there
// goes to the start of the body, and with nothing focused, to its end.
//
// This listens in the capture phase, ahead of core's handlers, and holds the
// paste while the server converts it. If that fails, or Notion left blocks
// out of the copy that its HTML doesn't link to, the HTML is pasted instead
// (see `./notionPasteFallback`).
import apiFetch from '@wordpress/api-fetch';
import { isUnmodifiedDefaultBlock, pasteHandler } from '@wordpress/blocks';
import { store as blockEditorStore } from '@wordpress/block-editor';
import { useDispatch, useRegistry } from '@wordpress/data';
import { useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import { getPastedLink } from '../blocks/bookmark/pasteAs';
import {
	createPasteEvent,
	getNotionBlocks,
	getPastePlace,
} from './notionClipboard';
import {
	convertNotionHtml,
	isBlank,
	isEmptyNotionCopy,
	linkOmittedBlocks,
} from './notionPasteFallback';
import useNotionFiles from './useNotionFiles';

const PENDING_NOTICE_ID = 'cortext-notion-paste';

// `getBodyStart` gives the index the body starts at among the root blocks. A
// collection has no body to paste into, so it goes without one and only takes
// a paste at the cursor.
export default function NotionPaste( { postId, getBodyStart = null } ) {
	const [ ownerDocument, setOwnerDocument ] = useState( null );
	const registry = useRegistry();
	const { insertBlocks, replaceBlocks } = useDispatch( blockEditorStore );
	const { createInfoNotice, createWarningNotice, removeNotice } =
		useDispatch( noticesStore );
	useNotionFiles( postId );

	useEffect( () => {
		if ( ! ownerDocument || ! postId ) {
			return;
		}

		// Set when the editor moves to another document, or the canvas
		// goes, while a paste waits on the server.
		let isGone = false;

		function toBlocks( { html, text } ) {
			return pasteHandler( {
				HTML: html,
				plainText: text,
				mode: 'BLOCKS',
			} );
		}

		// At the start of the body or its end, in place of an empty line
		// that's there already. The selection stays where it is.
		function pasteInBody( place, content ) {
			const root = registry.select( blockEditorStore ).getBlocks();
			const start = getBodyStart( root );
			const index = place === 'start' ? start : root.length;
			const line = root[ place === 'start' ? start : root.length - 1 ];
			const blocks = toBlocks( content );
			if (
				line &&
				root.indexOf( line ) >= start &&
				isUnmodifiedDefaultBlock( line )
			) {
				replaceBlocks( line.clientId, blocks, null, null );
			} else {
				insertBlocks( blocks, index, '', false );
			}
		}

		// Hands content to core's paste on the element the paste was on.
		// When that element is gone by now (the line was deleted while the
		// paste waited), or the browser won't build a paste event, the
		// blocks go in at the insertion point instead.
		function pasteAtCursor( target, content ) {
			const event = target.isConnected
				? createPasteEvent( content )
				: null;
			if ( event ) {
				target.dispatchEvent( event );
				return;
			}
			const { index, rootClientId } = registry
				.select( blockEditorStore )
				.getBlockInsertionPoint();
			insertBlocks( toBlocks( content ), index, rootClientId );
		}

		function warn( message ) {
			createWarningNotice( message, {
				id: PENDING_NOTICE_ID,
				type: 'snackbar',
			} );
		}

		function warnNothingCopied() {
			warn(
				__(
					'Notion left this out of the copy, so there was nothing to paste. Import the page to get its databases.',
					'cortext'
				)
			);
		}

		function onPaste( event ) {
			const { target, clipboardData } = event;
			const blocks = getNotionBlocks( clipboardData );
			const place =
				blocks &&
				getPastePlace( target, blocks, {
					isInCanvas: target.ownerDocument === ownerDocument,
					hasSelection: registry
						.select( blockEditorStore )
						.hasSelectedBlock(),
				} );
			if ( ! blocks && isEmptyNotionCopy( clipboardData ) ) {
				warnNothingCopied();
				return;
			}
			if ( ! place || ( place !== 'cursor' && ! getBodyStart ) ) {
				return;
			}
			event.preventDefault();
			event.stopImmediatePropagation();

			const original = {
				html: clipboardData.getData( 'text/html' ),
				text: clipboardData.getData( 'text/plain' ),
			};
			createInfoNotice( __( 'Pasting from Notion…', 'cortext' ), {
				id: PENDING_NOTICE_ID,
				type: 'snackbar',
				explicitDismiss: true,
			} );
			const { records, links, missing } = linkOmittedBlocks(
				blocks,
				original.html
			);
			const conversion = missing
				? Promise.resolve( {} )
				: apiFetch( {
						path: '/cortext/v1/notion/paste',
						method: 'POST',
						data: { blocks: records, document_id: postId },
				  } ).catch( () => ( {} ) );
			conversion.then( ( { markup = '' } ) => {
				removeNotice( PENDING_NOTICE_ID );
				if ( isGone ) {
					warn(
						__(
							"The paste from Notion didn't finish. Paste it again.",
							'cortext'
						)
					);
					return;
				}
				const html = isBlank( markup )
					? convertNotionHtml( original.html )
					: markup;
				if ( isBlank( html ) ) {
					warnNothingCopied();
					return;
				}
				// The plain text stays for blocks that paste only text, like
				// code; when it's a lone link, as for an embed or a bookmark,
				// it's left out so the "Paste as" menu doesn't take the
				// blocks for a pasted link.
				const content = {
					html,
					text: getPastedLink( original.text ) ? '' : original.text,
				};
				if ( place === 'cursor' ) {
					pasteAtCursor( target, content );
				} else {
					pasteInBody( place, content );
				}
				if ( links || missing ) {
					warn(
						__(
							'Notion leaves databases and some columns out of a copy. They were pasted as links or plain text; import the page to get them whole.',
							'cortext'
						)
					);
				}
			} );
		}

		// With nothing focused in the canvas, the paste happens in the page
		// around it. With a second canvas open there's no telling which
		// document it's for.
		function onPagePaste( event ) {
			if ( document.getElementsByName( 'editor-canvas' ).length === 1 ) {
				onPaste( event );
			}
		}

		ownerDocument.addEventListener( 'paste', onPaste, true );
		if ( ownerDocument !== document ) {
			document.addEventListener( 'paste', onPagePaste, true );
		}
		return () => {
			isGone = true;
			ownerDocument.removeEventListener( 'paste', onPaste, true );
			document.removeEventListener( 'paste', onPagePaste, true );
		};
	}, [
		ownerDocument,
		postId,
		getBodyStart,
		registry,
		insertBlocks,
		replaceBlocks,
		createInfoNotice,
		createWarningNotice,
		removeNotice,
	] );

	return (
		<span
			hidden
			ref={ ( node ) => setOwnerDocument( node?.ownerDocument ?? null ) }
		/>
	);
}
