// "Paste as" menu. Pasting a lone link on an empty line keeps it as a link
// and offers to show it as a Bookmark card or an Embed instead. Without it,
// core turns every pasted link into an embed, which fails for most pages.
//
// Core's rich-text paste listener sits on the window so that a parent can
// claim the paste first; this one sits on the canvas document. While the
// menu is open, the arrow keys move through it, Enter picks, Escape keeps
// the link, and any other key closes it and types as usual.
import { createBlock, pasteHandler } from '@wordpress/blocks';
import { store as blockEditorStore } from '@wordpress/block-editor';
import { Button, Popover } from '@wordpress/components';
import { useDispatch, useRegistry, useSelect } from '@wordpress/data';
import {
	renderToString,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { RichTextData } from '@wordpress/rich-text';

import {
	PASTE_AS_OPTIONS,
	getDefaultPasteAsOption,
	getPastedLink,
} from './pasteAs';

const LABELS = {
	url: __( 'URL', 'cortext' ),
	bookmark: __( 'Bookmark', 'cortext' ),
	embed: __( 'Embed', 'cortext' ),
};

function isEmptyParagraph( block ) {
	return (
		block?.name === 'core/paragraph' &&
		String( block.attributes.content ?? '' ) === ''
	);
}

// The block the embed block's own paste rule makes, so links get the same
// provider handling (X links, provider variations) as core.
function createEmbedBlock( url ) {
	const [ block ] = pasteHandler( { plainText: url, mode: 'BLOCKS' } );
	return block?.name === 'core/embed'
		? block
		: createBlock( 'core/embed', { url } );
}

export default function PasteAsMenu() {
	const [ ownerDocument, setOwnerDocument ] = useState( null );
	const [ menu, setMenu ] = useState( null );
	const menuRef = useRef();
	const registry = useRegistry();
	const {
		replaceBlocks,
		selectionChange,
		updateBlockAttributes,
		__unstableMarkLastChangeAsPersistent,
	} = useDispatch( blockEditorStore );
	const selectedClientId = useSelect(
		( select ) => select( blockEditorStore ).getSelectedBlockClientId(),
		[]
	);

	const close = useCallback( () => setMenu( null ), [] );

	const choose = useCallback(
		( option ) => {
			setMenu( null );
			if ( ! menu || option === 'url' ) {
				return;
			}
			replaceBlocks(
				menu.clientId,
				option === 'bookmark'
					? createBlock( 'cortext/bookmark', { url: menu.url } )
					: createEmbedBlock( menu.url )
			);
		},
		[ menu, replaceBlocks ]
	);

	useEffect( () => {
		if ( ! ownerDocument ) {
			return;
		}
		function onPaste( event ) {
			if ( event.defaultPrevented ) {
				return;
			}
			const url = getPastedLink(
				event.clipboardData?.getData( 'text/plain' )
			);
			const block = registry
				.select( blockEditorStore )
				.getSelectedBlock();
			if ( ! url || ! isEmptyParagraph( block ) ) {
				return;
			}
			event.preventDefault();
			updateBlockAttributes( block.clientId, {
				content: RichTextData.fromHTMLString(
					renderToString( <a href={ url }>{ url }</a> )
				),
			} );
			selectionChange(
				block.clientId,
				'content',
				url.length,
				url.length
			);
			// The pasted link is its own undo step, so undoing a pick
			// brings the link back, as with core's paste.
			__unstableMarkLastChangeAsPersistent();
			setMenu( {
				clientId: block.clientId,
				url,
				active: getDefaultPasteAsOption( url ),
			} );
		}
		ownerDocument.addEventListener( 'paste', onPaste );
		return () => ownerDocument.removeEventListener( 'paste', onPaste );
	}, [
		ownerDocument,
		registry,
		selectionChange,
		updateBlockAttributes,
		__unstableMarkLastChangeAsPersistent,
	] );

	useEffect( () => {
		if ( ! ownerDocument || ! menu ) {
			return;
		}
		function onKeyDown( event ) {
			const index = PASTE_AS_OPTIONS.indexOf( menu.active );
			const step = { ArrowDown: 1, ArrowUp: -1 }[ event.key ];
			if ( step ) {
				const length = PASTE_AS_OPTIONS.length;
				setMenu( {
					...menu,
					active: PASTE_AS_OPTIONS[
						( index + step + length ) % length
					],
				} );
			} else if ( event.key === 'Enter' ) {
				choose( menu.active );
			} else if ( event.key === 'Escape' ) {
				close();
			} else {
				close();
				return;
			}
			event.preventDefault();
			event.stopPropagation();
		}
		function onMouseDown( event ) {
			if ( ! menuRef.current?.contains( event.target ) ) {
				close();
			}
		}
		ownerDocument.addEventListener( 'keydown', onKeyDown, true );
		ownerDocument.addEventListener( 'mousedown', onMouseDown );
		return () => {
			ownerDocument.removeEventListener( 'keydown', onKeyDown, true );
			ownerDocument.removeEventListener( 'mousedown', onMouseDown );
		};
	}, [ ownerDocument, menu, choose, close ] );

	// Moving to another block leaves the link as it is.
	useEffect( () => {
		if ( menu && selectedClientId !== menu.clientId ) {
			close();
		}
	}, [ menu, selectedClientId, close ] );

	const menuClientId = menu?.clientId;
	const anchor = useMemo( () => {
		if ( ! ownerDocument || ! menuClientId ) {
			return null;
		}
		return {
			ownerDocument,
			getBoundingClientRect() {
				const block = ownerDocument.querySelector(
					`[data-block="${ menuClientId }"]`
				);
				return (
					(
						block?.querySelector( 'a' ) ?? block
					)?.getBoundingClientRect() ?? new window.DOMRect()
				);
			},
		};
	}, [ ownerDocument, menuClientId ] );

	return (
		<>
			<span
				hidden
				ref={ ( node ) =>
					setOwnerDocument( node?.ownerDocument ?? null )
				}
			/>
			{ menu && anchor && (
				<Popover
					anchor={ anchor }
					placement="bottom-start"
					offset={ 8 }
					focusOnMount={ false }
					animate={ false }
					// Render inside the canvas, next to the link it points at,
					// so it lines up and scrolls with it.
					inline
					className="cortext-paste-as"
				>
					<div
						ref={ menuRef }
						role="listbox"
						aria-label={ __( 'Paste as', 'cortext' ) }
						className="cortext-paste-as__menu"
					>
						<div className="cortext-paste-as__label" aria-hidden>
							{ __( 'Paste as', 'cortext' ) }
						</div>
						{ PASTE_AS_OPTIONS.map( ( option ) => (
							// Like core's autocompleter, the options take no
							// focus: the keys are handled on the document.
							<Button
								key={ option }
								role="option"
								aria-selected={ menu.active === option }
								className="cortext-paste-as__option"
								// Keep the caret in the paragraph.
								onMouseDown={ ( event ) =>
									event.preventDefault()
								}
								onMouseEnter={ () =>
									setMenu( { ...menu, active: option } )
								}
								onClick={ () => choose( option ) }
							>
								{ LABELS[ option ] }
							</Button>
						) ) }
					</div>
				</Popover>
			) }
		</>
	);
}
