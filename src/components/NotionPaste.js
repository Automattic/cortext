// Pasting blocks copied in Notion. Notion's HTML writes callouts out as
// `<aside>` text, toggles as bullets and images as bare file names, so a
// paste that carries Notion's own records of the blocks is converted on
// the server instead, the way an import converts a page, and the result
// goes through core's paste as block markup. That keeps core's handling of
// where the blocks land: replacing an empty line, splitting a paragraph.
//
// This listens on the canvas document in the capture phase, ahead of
// core's handlers, and holds the paste while the server converts it. If
// that fails, or Notion left blocks out of the copy, the original paste
// goes through.
import apiFetch from '@wordpress/api-fetch';
import { pasteHandler } from '@wordpress/blocks';
import { store as blockEditorStore } from '@wordpress/block-editor';
import { useDispatch, useRegistry } from '@wordpress/data';
import { useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import { getPastedLink } from '../blocks/bookmark/pasteAs';
import {
	createPasteEvent,
	getNotionBlocks,
	isBlockPasteTarget,
} from './notionClipboard';

const PENDING_NOTICE_ID = 'cortext-notion-paste';

export default function NotionPaste( { postId } ) {
	const [ ownerDocument, setOwnerDocument ] = useState( null );
	const registry = useRegistry();
	const { insertBlocks } = useDispatch( blockEditorStore );
	const { createInfoNotice, removeNotice } = useDispatch( noticesStore );

	useEffect( () => {
		if ( ! ownerDocument || ! postId ) {
			return;
		}

		// Set when the editor moves to another document, or the canvas
		// goes, while a paste waits on the server.
		let isGone = false;

		// Hands content to core's paste on the element the paste was on.
		// When that element is gone by now (the line was deleted while the
		// paste waited), or the browser won't build a paste event, the
		// blocks go in at the insertion point instead.
		function paste( target, content ) {
			if ( isGone ) {
				return;
			}
			const event = target.isConnected
				? createPasteEvent( content )
				: null;
			if ( event ) {
				target.dispatchEvent( event );
				return;
			}
			const blocks = pasteHandler( {
				HTML: content.html,
				plainText: content.text,
				mode: 'BLOCKS',
			} );
			const { index, rootClientId } = registry
				.select( blockEditorStore )
				.getBlockInsertionPoint();
			insertBlocks( blocks, index, rootClientId );
		}

		function onPaste( event ) {
			const blocks = getNotionBlocks( event.clipboardData );
			if ( ! blocks || ! isBlockPasteTarget( event.target ) ) {
				return;
			}
			event.preventDefault();
			event.stopImmediatePropagation();

			const { target } = event;
			const original = {
				html: event.clipboardData.getData( 'text/html' ),
				text: event.clipboardData.getData( 'text/plain' ),
			};
			createInfoNotice( __( 'Pasting from Notion…', 'cortext' ), {
				id: PENDING_NOTICE_ID,
				type: 'snackbar',
			} );
			apiFetch( {
				path: '/cortext/v1/notion/paste',
				method: 'POST',
				data: { blocks, document_id: postId },
			} ).then(
				( { markup } ) => {
					removeNotice( PENDING_NOTICE_ID );
					// Blocks with no Cortext counterpart and no text, like a
					// database on its own, convert to nothing; Notion's HTML
					// at least has their titles. The plain text stays for
					// blocks that paste only text, like code; when it's a
					// lone link, as for an embed or a bookmark, it's left
					// out so the "Paste as" menu doesn't take the blocks for
					// a pasted link.
					const text = getPastedLink( original.text )
						? ''
						: original.text;
					paste( target, markup ? { html: markup, text } : original );
				},
				() => {
					removeNotice( PENDING_NOTICE_ID );
					paste( target, original );
				}
			);
		}

		ownerDocument.addEventListener( 'paste', onPaste, true );
		return () => {
			isGone = true;
			ownerDocument.removeEventListener( 'paste', onPaste, true );
		};
	}, [
		ownerDocument,
		postId,
		registry,
		insertBlocks,
		createInfoNotice,
		removeNotice,
	] );

	return (
		<span
			hidden
			ref={ ( node ) => setOwnerDocument( node?.ownerDocument ?? null ) }
		/>
	);
}
