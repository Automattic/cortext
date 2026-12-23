// "Paste as" menu. Pasting a lone link on an empty line keeps it as a link
// and offers to show it as a Bookmark card instead, or as an Embed when the
// page can be embedded. Without it,
// core turns every pasted link into an embed, which fails for most pages.
// Any link can also become a mention, there or inside text: a link to a
// Cortext document becomes a document mention, which counts as a backlink,
// as does the address of a GitHub issue that a synced collection brought in,
// and a link to another site a chip with the page's title and the site's icon.
//
// Core's rich-text paste listener sits on the window so that a parent can
// claim the paste first; this one sits on the canvas document. While the
// menu is open, the arrow keys move through it, Enter picks, Escape keeps
// the link, and any other key closes it and types as usual.
import { createBlock, getBlockType, pasteHandler } from '@wordpress/blocks';
import { BlockIcon, store as blockEditorStore } from '@wordpress/block-editor';
import { Button, Popover } from '@wordpress/components';
import { store as coreStore } from '@wordpress/core-data';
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
import { atSymbol, link as linkIcon, mediaAndText } from '@wordpress/icons';
import { RichTextData, create, insert } from '@wordpress/rich-text';

import { DOCUMENT_POST_TYPE } from '../../collections';
import { MENTION_TARGET_QUERY } from '../../components/mention/constants';
import {
	fillPendingLinkMention,
	getLinkMentionHtml,
} from '../../components/mention/linkMention';
import { getMentionHtml } from '../../components/mention/options';
import {
	getDocumentIdFromLink,
	getPasteAsOptions,
	getPastedLink,
	isKnownEmbed,
	isWorkspaceLink,
} from './pasteAs';
import { findSyncedDocument } from '../../sources/syncedSource';
import { countFeature } from '../../usageStats';

const LABELS = {
	mention: __( 'Mention', 'cortext' ),
	url: __( 'Link', 'cortext' ),
	bookmark: __( 'Bookmark', 'cortext' ),
	embed: __( 'Embed', 'cortext' ),
};

// Each option shows what it makes. The bookmark card's own icon is a
// Dashicon, which the canvas doesn't load, so it gets a card-like one here.
function getOptionIcon( option ) {
	switch ( option ) {
		case 'mention':
			return atSymbol;
		case 'url':
			return linkIcon;
		case 'bookmark':
			return mediaAndText;
		case 'embed':
			return getBlockType( 'core/embed' )?.icon;
	}
}

// The statuses the `@` picker offers.
const MENTIONABLE_STATUSES = [ 'draft', 'private', 'publish' ];

function isEmptyParagraph( block ) {
	return (
		block?.name === 'core/paragraph' &&
		String( block.attributes.content ?? '' ) === ''
	);
}

// Text where a link can go. Elsewhere core's paste stays: code keeps what's
// pasted as text, and labels like a button's are links already.
const LINKABLE_TEXT_BLOCKS = [
	'core/paragraph',
	'core/heading',
	'core/list-item',
	'core/verse',
];

function isLinkableText( block, attributeKey ) {
	return (
		LINKABLE_TEXT_BLOCKS.includes( block?.name ) &&
		attributeKey === 'content'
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

// Puts `html` in place of `start`–`end` of a block's `content`. The value is
// read as rich text, not as its HTML: freshly parsed content keeps its
// original markup, whose white space doesn't match the selection offsets.
function replaceRange( block, start, end, html ) {
	return new RichTextData(
		insert(
			create( { html: block.attributes.content } ),
			create( { html } ),
			start,
			end
		)
	);
}

// A page's title and icon, or null when they couldn't be read. Core caches
// the response per link, so the bookmark card reuses it.
function fetchLinkDetails( registry, url ) {
	const fetchRichUrlData = registry
		.select( blockEditorStore )
		.getSettings().__experimentalFetchRichUrlData;
	return fetchRichUrlData
		? fetchRichUrlData( url ).catch( () => null )
		: Promise.resolve( null );
}

// Starts loading the site's icon, so the chip draws it with its title.
function preloadLinkIcon( ownerDocument, details ) {
	const icon = details?.icon ?? '';
	if ( /^https?:\/\//i.test( icon ) && ownerDocument?.defaultView ) {
		new ownerDocument.defaultView.Image().src = icon;
	}
}

// Whether WordPress can embed the page: the site answers oEmbed. The embed
// block asks for the same preview, so it reuses this response.
async function canEmbed( registry, url ) {
	const preview = await registry
		.resolveSelect( coreStore )
		.getEmbedPreview( url );
	// The same test the embed block makes: the proxy can answer without
	// markup, when the page's embed isn't one WordPress accepts.
	return (
		!! preview?.html &&
		! registry.select( coreStore ).isPreviewEmbedFallback( url )
	);
}

// The pasted document, or null when it can't be mentioned: missing,
// unreadable, or in the trash.
async function loadMentionTarget( registry, id ) {
	const record = await registry
		.resolveSelect( coreStore )
		.getEntityRecord(
			'postType',
			DOCUMENT_POST_TYPE,
			id,
			MENTION_TARGET_QUERY
		)
		.catch( () => null );
	return record?.link && MENTIONABLE_STATUSES.includes( record.status )
		? record
		: null;
}

export default function PasteAsMenu() {
	const [ ownerDocument, setOwnerDocument ] = useState( null );
	const [ menu, setMenu ] = useState( null );
	const menuRef = useRef();
	// Details of the links pasted outside Cortext, read while the menu is
	// open, so picking Mention puts in the finished chip.
	const linkDetailsRef = useRef( new Map() );
	const registry = useRegistry();
	const {
		replaceBlocks,
		selectionChange,
		updateBlockAttributes,
		__unstableMarkLastChangeAsPersistent,
		__unstableMarkNextChangeAsNotPersistent,
	} = useDispatch( blockEditorStore );
	const selectedClientId = useSelect(
		( select ) => select( blockEditorStore ).getSelectedBlockClientId(),
		[]
	);

	const close = useCallback( () => setMenu( null ), [] );

	// Swaps the link a chip shows while loading for the page's title and
	// icon. It joins the pick's undo step.
	const fillLinkMention = useCallback(
		( clientId, url, details ) => {
			const block = registry
				.select( blockEditorStore )
				.getBlock( clientId );
			const value =
				block &&
				fillPendingLinkMention(
					block.attributes.content,
					url,
					details
				);
			if ( ! value ) {
				return;
			}
			__unstableMarkNextChangeAsNotPersistent();
			updateBlockAttributes( clientId, {
				content: new RichTextData( value ),
			} );
		},
		[
			registry,
			updateBlockAttributes,
			__unstableMarkNextChangeAsNotPersistent,
		]
	);

	const choose = useCallback(
		( option ) => {
			setMenu( null );
			if ( ! menu || option === 'url' ) {
				return;
			}
			if ( option === 'mention' ) {
				const { clientId, start, end, target, url } = menu;
				countFeature( target ? 'mention' : 'link-mention' );
				// A link to another site shows itself until its title is in,
				// when its details haven't arrived yet.
				const linkDetails = linkDetailsRef.current;
				const hasDetails = linkDetails.has( url );
				const html = target
					? getMentionHtml( {
							id: target.id,
							title: target.title?.raw,
							url: target.link,
					  } )
					: getLinkMentionHtml( url, linkDetails.get( url ) );
				const block = registry
					.select( blockEditorStore )
					.getBlock( clientId );
				updateBlockAttributes( clientId, {
					content: replaceRange( block, start, end, html ),
				} );
				// A mention is one object character in rich text, so its
				// length isn't its title's.
				const caret = start + create( { html } ).text.length;
				selectionChange( clientId, 'content', caret, caret );
				if ( ! target && ! hasDetails ) {
					fetchLinkDetails( registry, url ).then( ( details ) =>
						fillLinkMention( clientId, url, details )
					);
				}
				return;
			}
			replaceBlocks(
				menu.clientId,
				option === 'bookmark'
					? createBlock( 'cortext/bookmark', { url: menu.url } )
					: createEmbedBlock( menu.url )
			);
		},
		[
			menu,
			registry,
			fillLinkMention,
			replaceBlocks,
			selectionChange,
			updateBlockAttributes,
		]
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
			if ( ! url ) {
				return;
			}
			const editor = registry.select( blockEditorStore );
			const block = editor.getSelectedBlock();
			const start = editor.getSelectionStart();
			const end = editor.getSelectionEnd();
			const emptyParagraph = isEmptyParagraph( block );
			const documentId = getDocumentIdFromLink( url );
			// Any other workspace address (settings, traits) can't be a
			// mention of either kind, nor embedded.
			const workspaceLink = isWorkspaceLink( url );
			const mentionable = !! documentId || ! workspaceLink;
			// Inside text the menu opens only at a caret: pasting over a
			// selection links it, as core does.
			const inText =
				! emptyParagraph &&
				mentionable &&
				isLinkableText( block, start.attributeKey ) &&
				start.clientId === block.clientId &&
				end.clientId === block.clientId &&
				end.attributeKey === start.attributeKey &&
				start.offset === end.offset;
			if ( ! emptyParagraph && ! inText ) {
				return;
			}
			event.preventDefault();
			const offset = emptyParagraph ? 0 : start.offset;
			updateBlockAttributes( block.clientId, {
				content: replaceRange(
					block,
					offset,
					offset,
					renderToString( <a href={ url }>{ url }</a> )
				),
			} );
			const linkEnd = offset + url.length;
			selectionChange( block.clientId, 'content', linkEnd, linkEnd );
			// The pasted link is its own undo step, so undoing a pick
			// brings the link back, as with core's paste.
			__unstableMarkLastChangeAsPersistent();
			const pasted = {
				clientId: block.clientId,
				start: offset,
				end: linkEnd,
				url,
				inText,
			};
			// Known providers (YouTube, X…) can always be embedded. Other
			// pages pasted on an empty line are asked, as core's paste does,
			// and Embed joins the end of the menu once they answer.
			const knownEmbed = isKnownEmbed( url );
			const open = ( target, mention = !! target ) =>
				setMenu( ( current ) =>
					current?.pasted !== pasted
						? current
						: {
								...pasted,
								pasted,
								target,
								options: getPasteAsOptions( {
									mention,
									inText,
									embed: knownEmbed,
								} ),
								// Only a workspace address that isn't a
								// mentionable document lacks Mention.
								active: mention ? 'mention' : 'bookmark',
						  }
				);
			// A document link waits for its record, so Mention isn't offered
			// for a document that can't be mentioned and appears in its place,
			// not under the pointer later. Typing or moving away meanwhile
			// cancels it.
			setMenu( { ...pasted, pasted, loading: true } );
			if ( ! documentId ) {
				open( null, mentionable );
				// A page a synced collection has a document for, like a
				// GitHub issue, is mentioned as that document.
				if ( ! workspaceLink ) {
					findSyncedDocument( url )
						.then( ( id ) =>
							id ? loadMentionTarget( registry, id ) : null
						)
						.then( ( target ) => {
							if ( target ) {
								setMenu( ( current ) =>
									current?.pasted === pasted
										? { ...current, target }
										: current
								);
							}
						} );
				}
				if ( mentionable && ! linkDetailsRef.current.has( url ) ) {
					fetchLinkDetails( registry, url ).then( ( details ) => {
						linkDetailsRef.current.set( url, details );
						preloadLinkIcon( ownerDocument, details );
					} );
				}
				if ( ! inText && ! knownEmbed && ! workspaceLink ) {
					canEmbed( registry, url ).then( ( embeddable ) => {
						if ( embeddable ) {
							setMenu( ( current ) =>
								current?.pasted === pasted
									? {
											...current,
											options: [
												...current.options,
												'embed',
											],
									  }
									: current
							);
						}
					} );
				}
				return;
			}
			loadMentionTarget( registry, documentId ).then( ( target ) => {
				if ( target || ! inText ) {
					open( target );
				} else {
					setMenu( ( current ) =>
						current?.pasted === pasted ? null : current
					);
				}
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
			if ( menu.loading ) {
				close();
				return;
			}
			const step = { ArrowDown: 1, ArrowUp: -1 }[ event.key ];
			if ( step ) {
				// From the latest menu: Embed can join it after it opened.
				setMenu( ( current ) => {
					const { options } = current;
					const index = options.indexOf( current.active );
					return {
						...current,
						active: options[
							( index + step + options.length ) % options.length
						],
					};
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
	const menuUrl = menu?.url;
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
				// The pasted link is the last one to it before the caret: the
				// same link can be in the text already.
				const selection = ownerDocument.getSelection();
				const caret = selection?.rangeCount
					? selection.getRangeAt( 0 )
					: null;
				const link = [ ...( block?.querySelectorAll( 'a' ) ?? [] ) ]
					.filter(
						( node ) =>
							node.getAttribute( 'href' ) === menuUrl &&
							( ! caret || caret.comparePoint( node, 0 ) < 1 )
					)
					.pop();
				return (
					( link ?? block )?.getBoundingClientRect() ??
					new window.DOMRect()
				);
			},
		};
	}, [ ownerDocument, menuClientId, menuUrl ] );

	return (
		<>
			<span
				hidden
				ref={ ( node ) =>
					setOwnerDocument( node?.ownerDocument ?? null )
				}
			/>
			{ menu && ! menu.loading && anchor && (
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
						{ menu.options.map( ( option ) => (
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
									setMenu( ( current ) => ( {
										...current,
										active: option,
									} ) )
								}
								onClick={ () => choose( option ) }
							>
								<BlockIcon icon={ getOptionIcon( option ) } />
								{ LABELS[ option ] }
							</Button>
						) ) }
					</div>
				</Popover>
			) }
		</>
	);
}
