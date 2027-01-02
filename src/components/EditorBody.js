/**
 * Shared editor body for Cortext documents (pages, collections, and rows). Runs inside
 * an existing `EditorProvider` and renders the block-editor-owned document
 * body: cover -> icon -> locked title -> block content. Owns the lifecycle banner,
 * the identity controls above the title, and the layout effect that keeps the
 * locked header blocks present in `post_content`.
 *
 * Mounted by `Canvas`'s `VisualCanvas` for full-page documents and by
 * `RowDetailView` for side peek and modal panes.
 */

import {
	BlockCanvas,
	BlockList,
	Inserter,
	MediaUploadCheck,
	store as blockEditorStore,
	useSettings,
} from '@wordpress/block-editor';
import {
	createBlock,
	isUnmodifiedDefaultBlock,
	parse,
} from '@wordpress/blocks';
import { Button, Disabled, Dropdown } from '@wordpress/components';
import { useViewportMatch } from '@wordpress/compose';
import {
	store as coreStore,
	useEntityBlockEditor,
	useEntityProp,
	useEntityRecord,
} from '@wordpress/core-data';
import { useDispatch, useRegistry, useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { escapeHTML } from '@wordpress/escape-html';
import { __ } from '@wordpress/i18n';
import { ENTER, SPACE, isKeyboardEvent } from '@wordpress/keycodes';
import {
	flushSync,
	useEffect,
	useCallback,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';

import AddFirstTraitAction from './AddFirstTraitAction';
import { CollectionColorControl } from './CollectionColor';
import DocumentIdentityControls from './DocumentIdentityControls';
import OpenEditor from '../folder/openEditors';
import { CanvasReadyProvider } from './CanvasReadyContext';
import { useDocumentPropertiesContext } from './DocumentPropertiesContext';
import {
	findCanvasOwnerBlock,
	getCanvasOwnerBlockNameForRecord,
	getCanvasOwnerInitialAttributesForRecord,
} from './CanvasOwnerInspector';
import MediaPicker from './MediaPicker';
import MobileBlockToolbar from './MobileBlockToolbar';
import VersionSelectionGuard from './VersionSelectionGuard';
import { parseDocumentIcon } from './DocumentIcon';
import { isSurfaceFocusOriginCurrent } from './collectionSurfaceFocus';
import useBlockDropCopy from '../hooks/useBlockDropCopy';
import afterNextPaint from '../hooks/afterNextPaint';
import RevisionDiffStyles from './RevisionDiffStyles';
import { unlock } from '../lock-unlock';
import { useRevisionedDocumentIdentity } from '../hooks/useRevisions';
import { whenViewTransitionsSettled } from '../hooks/viewTransition';
import {
	READ_ONLY_ARCHIVED,
	READ_ONLY_FROZEN,
	READ_ONLY_TRASHED,
} from '../documents/readOnly';
import { selectCurrentPostReadOnlyState } from '../documents/readOnlyStore';
import LifecycleNotice from './lifecycle/LifecycleNotice';
import PasteAsMenu from '../blocks/bookmark/PasteAsMenu';
import { mirrorDesignTokens } from './AppearanceProvider';
import {
	collectionColorOf,
	collectionColorStyle,
} from '../documents/collectionColor';
import { definesTrait } from '../documents/capabilities';
import useCollectionHues from '../hooks/useCollectionHues';
import { followPaletteCss } from '../theming/paletteStyle';
import useHoldUntil from '../hooks/useHoldUntil';
import usePhoneScreen from '../hooks/usePhoneScreen';
import useAppearance, { applyAppearance } from '../hooks/useAppearance';
import NotionPaste from './NotionPaste';
import { readComposedMenuText } from '../utils/composedMenuText';
import { ARCHIVED, TRASH } from './lifecycle/lifecycleStates';

const DOCUMENT_ICON_BLOCK = 'cortext/document-icon';
const HIDDEN_IDENTITY_ACTIONS_STYLE = { visibility: 'hidden' };
const DOCUMENT_COVER_BLOCK = 'cortext/document-cover';
const DOCUMENT_PROPERTIES_BLOCK = 'cortext/document-properties';
const POST_TITLE_BLOCK = 'core/post-title';
const ROOT_BLOCK_LIST = '';
const CANVAS_LOCK_STYLE = { display: 'contents' };
const DISABLE_HEADER_BOUNDARY_MOVE_UP_CLASS =
	'cortext-disable-header-boundary-move-up';
const DISABLED_BY_HEADER_BOUNDARY_ATTR =
	'data-cortext-header-boundary-disabled';
const HEADER_BOUNDARY_MOVE_UP_SELECTOR =
	'.block-editor-block-mover-button.is-up-button';
const HEADER_BOUNDARY_MOVE_UP_SCOPE_SELECTOR = [
	'.block-editor-block-list__block-popover',
	'.block-editor-block-contextual-toolbar',
	'.block-editor-block-toolbar',
].join( ',' );
const activeHeaderBoundaryMoveUpGuards = new Set();
export const DEFAULT_HEADER_BLOCK_NAMES = new Set( [
	DOCUMENT_COVER_BLOCK,
	DOCUMENT_ICON_BLOCK,
	POST_TITLE_BLOCK,
	DOCUMENT_PROPERTIES_BLOCK,
] );

// Where a document's body starts among its root blocks: after its header.
function getBodyStart( blocks ) {
	return (
		blocks.findLastIndex( ( { name } ) =>
			DEFAULT_HEADER_BLOCK_NAMES.has( name )
		) + 1
	);
}

const PROTECTED_HEADER_LOCK = { move: true, remove: true };
const COLLECTION_BLOCK_TYPES = [ DOCUMENT_COVER_BLOCK, DOCUMENT_ICON_BLOCK ];
const COLLECTION_LEGACY_BLOCK_LOCK = { move: true, remove: true, edit: true };
const CANVAS_READY_IMAGE_TIMEOUT = 8000;
const MAX_LOCK_WAIT_MS = 1000;
const CANVAS_DOCUMENT_EDITOR_CSS = `
	.editor-styles-wrapper {
		box-sizing: border-box;
		display: flow-root;
		margin: 0;
		min-height: 100vh;
	}

	.editor-styles-wrapper .cortext-canvas__editor:not(.cortext-canvas__editor--owner) {
		padding-bottom: 72px;
	}
`;
const CANVAS_DOCUMENT_EXTRA_STYLES = [ { css: CANVAS_DOCUMENT_EDITOR_CSS } ];

/**
 * Returns the layout of the canvas's root blocks. Every block reads this
 * object, so a new one on each render would redraw them all on each keystroke.
 *
 * Matches the fallback in `@wordpress/editor`'s visual editor: themes with
 * layout support get the constrained post-content canvas, and classic themes
 * keep the default flow layout.
 *
 * @param {boolean} themeSupportsLayout Whether the theme supports layout.
 * @return {Object} Layout for the root block list.
 */
export function useCanvasLayout( themeSupportsLayout ) {
	const [ globalLayoutSettings ] = useSettings( 'layout' );
	return useMemo(
		() =>
			themeSupportsLayout
				? { type: 'constrained', ...globalLayoutSettings }
				: { type: 'default' },
		[ themeSupportsLayout, globalLayoutSettings ]
	);
}

export function useEditorBodyStyles(
	baseStyles,
	extraStyles,
	isDocumentCanvas = false
) {
	return useMemo(
		() => [
			...( baseStyles ?? [] ),
			...( isDocumentCanvas ? CANVAS_DOCUMENT_EXTRA_STYLES : [] ),
			...( extraStyles ?? [] ),
		],
		[ baseStyles, extraStyles, isDocumentCanvas ]
	);
}

// Stamps the theme on the BlockCanvas iframe's `<html>` and mirrors the design
// tokens the app's root ThemeProvider sets, so the canvas follows the theme
// and scheme.
function BlockCanvasTheme() {
	const anchorRef = useRef( null );
	// The document's own view: "As published" changes it, not the tool.
	const {
		canvas: { palette, scheme, style, interface: shell },
	} = useAppearance();

	useLayoutEffect( () => {
		const canvasDocument = anchorRef.current?.ownerDocument;
		if ( canvasDocument ) {
			applyAppearance( canvasDocument, {
				palette,
				scheme,
				style,
				interface: shell,
			} );
		}
	}, [ palette, scheme, style, shell ] );

	// The window's size, which media queries in the canvas can't see.
	const isPhone = usePhoneScreen();
	useLayoutEffect( () => {
		anchorRef.current?.ownerDocument.documentElement.toggleAttribute(
			'data-cortext-phone',
			isPhone
		);
	}, [ isPhone ] );

	useLayoutEffect( () => {
		const canvasDocument = anchorRef.current?.ownerDocument;
		if ( ! canvasDocument || canvasDocument === document ) {
			return undefined;
		}
		const stopMirroring = mirrorDesignTokens( document, canvasDocument );
		// Palettes made or edited since the page loaded aren't in the
		// canvas styles.
		const stopFollowing = followPaletteCss( canvasDocument );
		return () => {
			stopMirroring();
			stopFollowing();
		};
	}, [] );

	useEffect(
		() => readComposedMenuText( anchorRef.current.ownerDocument ),
		[]
	);

	return <span ref={ anchorRef } hidden />;
}

// Schema-bearing documents add an owner block to the reserved header/body
// prefix. Plain documents do not, so the set collapses to defaults.
function getHeaderBlockNames( ownerBlockName ) {
	if ( ! ownerBlockName ) {
		return DEFAULT_HEADER_BLOCK_NAMES;
	}
	return new Set( [ ...DEFAULT_HEADER_BLOCK_NAMES, ownerBlockName ] );
}

function isCanvasOwnerBlock( block, record, postId ) {
	if ( ! block || ! getCanvasOwnerBlockNameForRecord( record ) ) {
		return false;
	}
	return !! findCanvasOwnerBlock( [ block ], record, postId );
}

function isHeaderBlock( block, ownerBlockName, record = null, postId = null ) {
	if ( ! getHeaderBlockNames( ownerBlockName ).has( block?.name ) ) {
		return false;
	}
	if ( block?.name !== ownerBlockName ) {
		return true;
	}
	if ( ! record || ! postId ) {
		return true;
	}
	return isCanvasOwnerBlock( block, record, postId );
}

// Choose the block editor target for pages and full-page rows. Focus an empty
// title; otherwise, focus the first body block. Collections use their own
// DataViews focus rules.
export function getDocumentSurfaceFocusClientId( {
	blocks = [],
	title = '',
	ownerBlockName = null,
	record = null,
	postId = null,
} ) {
	if ( ownerBlockName ) {
		return null;
	}

	const titleBlock = blocks.find(
		( block ) => block?.name === POST_TITLE_BLOCK
	);
	if ( String( title ?? '' ).trim() === '' ) {
		return titleBlock?.clientId ?? null;
	}

	const firstBodyBlock = blocks.find(
		( block ) => ! isHeaderBlock( block, ownerBlockName, record, postId )
	);
	return firstBodyBlock?.clientId ?? titleBlock?.clientId ?? null;
}

export function scheduleDocumentSurfaceFocus( {
	clientId,
	completeSurfaceFocus,
	originIsCurrent,
	ownerWindow,
	placeCursor = () => selectBlock( clientId, 0 ),
	requestIsCurrent,
	selectBlock,
	token,
} ) {
	let cancelled = false;
	afterNextPaint( ownerWindow ).then( () => {
		if ( cancelled || ! requestIsCurrent() || ! originIsCurrent() ) {
			return;
		}

		completeSurfaceFocus?.( token, placeCursor );
	} );

	// tech-debt.md#td-page-transitions-snapshot: WordPress 7.1 may batch
	// block-editor selection updates past one animation frame. Clear the
	// rich-text position now, then wait for a full paint before restoring the
	// caret. The request remains cancellable until then.
	selectBlock( clientId, null );

	return () => {
		cancelled = true;
	};
}

// Whether the person has gone somewhere else with the cursor since the field
// for what they type took it.
function hasCursorElsewhere( field, canvasRoot ) {
	const { activeElement, body } = field.ownerDocument;
	return (
		Boolean( activeElement ) &&
		activeElement !== field &&
		activeElement !== body &&
		! activeElement.contains( canvasRoot )
	);
}

// Puts what was typed while a document opened where it would have gone: in the
// title if it has none, then in its first lines. Returns what does it, which
// can be given the text again if it grows, and answers whether it could.
export function createTypedTextWriter(
	registry,
	{ needsTitle, ownerBlockName, record, postId, leavesCursor }
) {
	const blocks = registry.select( blockEditorStore ).getBlocks();
	const index =
		getHeaderEndIndex( blocks, ownerBlockName, record, postId ) + 1;
	// The blocks that hold each line.
	const ids = [];
	if ( needsTitle ) {
		ids.push(
			blocks.find( ( block ) => block.name === POST_TITLE_BLOCK ).clientId
		);
	}
	if ( blocks[ index ] && isUnmodifiedDefaultBlock( blocks[ index ] ) ) {
		ids.push( blocks[ index ].clientId );
	}

	return ( text ) => {
		if (
			Number( registry.select( editorStore ).getCurrentPostId() ) !==
			Number( postId )
		) {
			return false;
		}
		const { insertBlocks, selectBlock, updateBlockAttributes } =
			registry.dispatch( blockEditorStore );
		const lines = text.split( '\n' );
		// Together, so a single Undo takes it all out.
		registry.batch( () => {
			lines.forEach( ( line, position ) => {
				if ( position === 0 && needsTitle ) {
					registry
						.dispatch( editorStore )
						.editPost( { title: line } );
				} else if ( ids[ position ] ) {
					updateBlockAttributes( ids[ position ], {
						content: escapeHTML( line ),
					} );
				}
			} );
			const added = lines.slice( ids.length ).map( ( line ) =>
				createBlock( 'core/paragraph', {
					content: escapeHTML( line ),
				} )
			);
			if ( added.length > 0 ) {
				insertBlocks(
					added,
					index + ids.length - ( needsTitle ? 1 : 0 ),
					ROOT_BLOCK_LIST,
					false
				);
				ids.push( ...added.map( ( { clientId } ) => clientId ) );
			}
			if ( ! leavesCursor ) {
				selectBlock( ids[ lines.length - 1 ], -1 );
			}
		} );
		return true;
	};
}

// Returns clientIds of header blocks that should be removed by the next
// layout pass. Catches two cases:
//   1. Duplicate singletons (cover, icon, title, properties) inserted by a
//      stray paste or older content version.
//   2. Owner data-views whose `collectionId` does not point at the current
//      document, or extra self-referencing copies. A collection's body is
//      its self-referencing data-view; anything else is residue from a
//      stale block-editor state that survived a document switch.
//
// Exported so the invariant can be tested without driving the full layout
// effect.
export function collectDuplicateHeaderClientIds(
	blocks,
	ownerBlockName,
	postId
) {
	const duplicateIds = [];
	const seenSingletons = new Set();
	blocks.forEach( ( block ) => {
		if (
			block.name !== DOCUMENT_COVER_BLOCK &&
			block.name !== DOCUMENT_ICON_BLOCK &&
			block.name !== POST_TITLE_BLOCK &&
			block.name !== DOCUMENT_PROPERTIES_BLOCK
		) {
			return;
		}
		if ( seenSingletons.has( block.name ) ) {
			duplicateIds.push( block.clientId );
			return;
		}
		seenSingletons.add( block.name );
	} );
	if ( ownerBlockName ) {
		let ownerSeen = false;
		blocks.forEach( ( block ) => {
			if ( block.name !== ownerBlockName ) {
				return;
			}
			const attrId = Number( block.attributes?.collectionId );
			if ( attrId !== Number( postId ) ) {
				duplicateIds.push( block.clientId );
				return;
			}
			if ( ownerSeen ) {
				duplicateIds.push( block.clientId );
				return;
			}
			ownerSeen = true;
		} );
	}
	return duplicateIds;
}

// A foreign data view lands in both lists: duplicate owners and new body
// blocks. The duplicate pass removes it first, so skip it here instead of
// dispatching removeBlock twice.
export function collectCollectionBodyClientIdsToRemove(
	collectionBodyClientIds,
	snapshotClientIds,
	removedClientIds
) {
	return collectionBodyClientIds.filter(
		( clientId ) =>
			! removedClientIds.has( clientId ) &&
			! snapshotClientIds.has( clientId )
	);
}

export function getEditorBodyMutationPermissions( {
	isLocked = false,
	isReadOnlyDocument = false,
	isRevisionsMode = false,
} ) {
	const canMaintainBodyStructure = ! isReadOnlyDocument && ! isRevisionsMode;

	return {
		canMaintainBodyStructure,
		canRepairUnlockedStructure: canMaintainBodyStructure && ! isLocked,
	};
}

// The root blocks the header guard removes or relocks. The editor body keys
// these lists by content, so its repair effect runs when one of them changes
// and not on every store update.
export function collectHeaderGuardLists(
	blocks,
	ownerBlockName,
	record,
	postId
) {
	const protectedLockRepairs = [];
	const collectionBodyClientIds = [];
	const lockedCollectionBodyClientIds = [];
	blocks.forEach( ( block ) => {
		let desiredLock = null;
		if (
			DEFAULT_HEADER_BLOCK_NAMES.has( block.name ) ||
			isCanvasOwnerBlock( block, record, postId )
		) {
			desiredLock = PROTECTED_HEADER_LOCK;
		} else if (
			isCollectionBodyBlock( block, ownerBlockName, record, postId )
		) {
			collectionBodyClientIds.push( block.clientId );
			desiredLock = COLLECTION_LEGACY_BLOCK_LOCK;
			if (
				! lockNeedsRepair(
					block.attributes?.lock,
					COLLECTION_LEGACY_BLOCK_LOCK
				)
			) {
				lockedCollectionBodyClientIds.push( block.clientId );
			}
		}
		if (
			desiredLock &&
			lockNeedsRepair( block.attributes?.lock, desiredLock )
		) {
			protectedLockRepairs.push( {
				clientId: block.clientId,
				lock: desiredLock,
			} );
		}
	} );
	return {
		duplicateHeaderIds: collectDuplicateHeaderClientIds(
			blocks,
			ownerBlockName,
			postId
		),
		protectedLockRepairs,
		collectionBodyClientIds,
		lockedCollectionBodyClientIds,
	};
}

export function areCanvasReadyRequirementsMet( {
	hasTitle,
	needsCover = false,
	hasCover = false,
	needsIcon = false,
	hasIcon = false,
	isCoverRecordReady = true,
	isPropertiesResolving = false,
	needsProperties = false,
	hasProperties = false,
	needsOwner = false,
	hasOwner = false,
	isOwnerContentReady = true,
	canRepairHeader = true,
	isEditorPostReady = false,
} ) {
	// Documents that can't be edited skip header repair, so a block that only
	// repair would insert cannot hold back the ready signal.
	const isBlockReady = ( needsBlock, hasBlock ) =>
		! needsBlock || hasBlock || ! canRepairHeader;
	// The title also tells that the document's blocks have arrived. Without one,
	// wait for the blocks themselves.
	const isTitleReady = hasTitle || ( ! canRepairHeader && isEditorPostReady );
	return (
		isTitleReady &&
		isBlockReady( needsCover, hasCover ) &&
		isBlockReady( needsIcon, hasIcon ) &&
		isCoverRecordReady &&
		! isPropertiesResolving &&
		isBlockReady( needsProperties, hasProperties ) &&
		isBlockReady( needsOwner, hasOwner ) &&
		( ! needsOwner || ! hasOwner || isOwnerContentReady )
	);
}

// The editor store can hold the post before the block list has been synced
// into the block editor store. Repairing the header in that gap reads an empty
// document and writes it over the real content.
export function isEditorPostReadyForHeaderRepair(
	currentEditorPostId,
	targetPostId,
	{ storeBlockCount = 0, editorBlockCount = 0, hasLatestBlocks = true } = {}
) {
	return (
		currentEditorPostId !== null &&
		currentEditorPostId !== undefined &&
		Number( currentEditorPostId ) === Number( targetPostId ) &&
		! ( storeBlockCount === 0 && editorBlockCount > 0 ) &&
		hasLatestBlocks
	);
}

// Whether the block editor shows the blocks the document has. A document that
// changes on the server, as when a restore is undone, gets its new blocks a
// moment after its icon and cover. Repairing the header in between would edit
// the old blocks, and they would be saved over the new ones.
function useHasLatestBlocks( postType, postId ) {
	const [ blocks ] = useEntityBlockEditor( 'postType', postType, {
		id: postId,
	} );
	return useSelect(
		( select ) => {
			const shown = select( blockEditorStore ).getBlockOrder();
			return (
				! blocks ||
				( blocks.length === shown.length &&
					blocks.every(
						( { clientId }, index ) => clientId === shown[ index ]
					) )
			);
		},
		[ blocks ]
	);
}

// Whether the canvas holds this document and its own blocks, not the previous
// document's or an empty list.
function useIsEditorPostReady( postType, postId ) {
	const { currentEditorPostId, storeBlockCount, editorBlockCount } =
		useSelect(
			( select ) => ( {
				currentEditorPostId: select( editorStore ).getCurrentPostId(),
				storeBlockCount: select( blockEditorStore ).getBlockCount(),
				editorBlockCount:
					select( editorStore ).getEditorBlocks().length,
			} ),
			[]
		);
	const hasLatestBlocks = useHasLatestBlocks( postType, postId );
	return isEditorPostReadyForHeaderRepair( currentEditorPostId, postId, {
		storeBlockCount,
		editorBlockCount,
		hasLatestBlocks,
	} );
}

function useDocumentRecord( postType, postId ) {
	const { record } = useEntityRecord( 'postType', postType, postId || 0, {
		enabled: Boolean( postId ),
	} );
	return record;
}

function isHeaderChromeBlock( block, ownerBlockName, record, postId ) {
	return isHeaderBlock( block, ownerBlockName, record, postId );
}

function isCollectionBodyBlock( block, ownerBlockName, record, postId ) {
	return (
		!! ownerBlockName &&
		!! block &&
		! isHeaderBlock( block, ownerBlockName, record, postId )
	);
}

function lockNeedsRepair( lock, desiredLock ) {
	return (
		lock?.move !== desiredLock.move ||
		lock?.remove !== desiredLock.remove ||
		( desiredLock.edit === true
			? lock?.edit !== true
			: lock?.edit === true )
	);
}

function selectedClientIdFromEvent( event ) {
	const target = event.target;
	if ( ! target || typeof target.closest !== 'function' ) {
		return null;
	}
	return (
		target.closest( '[data-block]' )?.getAttribute( 'data-block' ) ?? null
	);
}

function syncHeaderBoundaryMoveUpClass() {
	document.body.classList.toggle(
		DISABLE_HEADER_BOUNDARY_MOVE_UP_CLASS,
		activeHeaderBoundaryMoveUpGuards.size > 0
	);
}

function getHeaderBoundaryMoveUpScopes( root ) {
	if ( ! root ) {
		return [];
	}

	const scopes = [
		...( root.matches?.( HEADER_BOUNDARY_MOVE_UP_SCOPE_SELECTOR )
			? [ root ]
			: [] ),
		...root.querySelectorAll( HEADER_BOUNDARY_MOVE_UP_SCOPE_SELECTOR ),
	];
	return scopes.length > 0 ? scopes : [ root ];
}

function syncHeaderBoundaryMoveUpButtons( root, shouldDisable ) {
	// tech-debt.md#td-gutenberg-header-boundary: Gutenberg does not expose boundary-aware mover state.
	const ownerWindow = root?.ownerDocument?.defaultView ?? window;
	getHeaderBoundaryMoveUpScopes( root ).forEach( ( scope ) => {
		scope
			.querySelectorAll( HEADER_BOUNDARY_MOVE_UP_SELECTOR )
			.forEach( ( button ) => {
				if ( ! ( button instanceof ownerWindow.HTMLButtonElement ) ) {
					return;
				}

				if ( shouldDisable ) {
					if (
						! button.hasAttribute(
							DISABLED_BY_HEADER_BOUNDARY_ATTR
						)
					) {
						button.setAttribute(
							DISABLED_BY_HEADER_BOUNDARY_ATTR,
							'true'
						);
						button.dataset.cortextPreviousDisabled = button.disabled
							? 'true'
							: 'false';
						const previousAriaDisabled =
							button.getAttribute( 'aria-disabled' );
						if ( previousAriaDisabled !== null ) {
							button.dataset.cortextPreviousAriaDisabled =
								previousAriaDisabled;
						} else {
							delete button.dataset.cortextPreviousAriaDisabled;
						}
					}

					button.disabled = true;
					button.setAttribute( 'aria-disabled', 'true' );
					return;
				}

				if (
					! button.hasAttribute( DISABLED_BY_HEADER_BOUNDARY_ATTR )
				) {
					return;
				}

				button.disabled =
					button.dataset.cortextPreviousDisabled === 'true';
				if (
					Object.prototype.hasOwnProperty.call(
						button.dataset,
						'cortextPreviousAriaDisabled'
					)
				) {
					button.setAttribute(
						'aria-disabled',
						button.dataset.cortextPreviousAriaDisabled
					);
				} else {
					button.removeAttribute( 'aria-disabled' );
				}
				button.removeAttribute( DISABLED_BY_HEADER_BOUNDARY_ATTR );
				delete button.dataset.cortextPreviousDisabled;
				delete button.dataset.cortextPreviousAriaDisabled;
			} );
	} );
}

function syncHeaderBoundaryMoveUpState( root, shouldDisable ) {
	syncHeaderBoundaryMoveUpClass();
	syncHeaderBoundaryMoveUpButtons( root, shouldDisable );
}

function HeaderPrefixToolbarGuard( {
	isActive = true,
	isLocked = false,
	postId,
	postType,
	toolbarRootRef,
} ) {
	const record = useDocumentRecord( postType, postId );
	const ownerBlockName = getCanvasOwnerBlockNameForRecord( record );
	const guardId = useRef( Symbol( DISABLE_HEADER_BOUNDARY_MOVE_UP_CLASS ) );
	const shouldDisableMoveUp = useSelect(
		( select ) => {
			if ( ! isActive || isLocked ) {
				return false;
			}
			const store = select( blockEditorStore );
			const blocks = store.getBlocks();
			const selectedClientIds = store.getSelectedBlockClientIds();
			const titleIndex = blocks.findIndex(
				( block ) => block.name === POST_TITLE_BLOCK
			);
			if ( titleIndex < 0 || selectedClientIds.length === 0 ) {
				return false;
			}

			const firstBodyIndex = blocks.findIndex(
				( block, index ) =>
					index > titleIndex &&
					! isHeaderBlock( block, ownerBlockName, record, postId )
			);
			if ( firstBodyIndex < 0 ) {
				return false;
			}

			const rootBlockIndexes = new Map(
				blocks.map( ( block, index ) => [ block.clientId, index ] )
			);
			const selectedRootIndexes = selectedClientIds
				.map( ( clientId ) => rootBlockIndexes.get( clientId ) )
				.filter( ( index ) => typeof index === 'number' );
			if ( selectedRootIndexes.length === 0 ) {
				return false;
			}

			return Math.min( ...selectedRootIndexes ) === firstBodyIndex;
		},
		[ isActive, isLocked, ownerBlockName, postId, record ]
	);

	useEffect( () => {
		const currentGuardId = guardId.current;
		const toolbarRoot = toolbarRootRef?.current;
		if ( shouldDisableMoveUp ) {
			activeHeaderBoundaryMoveUpGuards.add( currentGuardId );
		} else {
			activeHeaderBoundaryMoveUpGuards.delete( currentGuardId );
		}
		syncHeaderBoundaryMoveUpState( toolbarRoot, shouldDisableMoveUp );
		const observer = new window.MutationObserver( () =>
			syncHeaderBoundaryMoveUpButtons( toolbarRoot, shouldDisableMoveUp )
		);
		if ( shouldDisableMoveUp && toolbarRoot ) {
			observer.observe( toolbarRoot, {
				childList: true,
				subtree: true,
			} );
		}
		return () => {
			observer.disconnect();
			activeHeaderBoundaryMoveUpGuards.delete( currentGuardId );
			syncHeaderBoundaryMoveUpState( toolbarRoot, false );
		};
	}, [ shouldDisableMoveUp, toolbarRootRef ] );

	return null;
}

function DocumentIdentityActions( { isLocked = false, postId, postType } ) {
	const isInsertingCoverRef = useRef( false );
	const actionsRef = useRef( null );
	const [ meta ] = useEntityProp( 'postType', postType, 'meta', postId );
	const iconMeta = meta?.cortext_document_icon ?? '';
	const {
		hasIcon,
		hasCover,
		isCollection,
		isReadOnlyDocument,
		selectedBlockName,
	} = useSelect(
		( select ) => {
			const store = select( blockEditorStore );
			const blocks = store.getBlocks();
			const selectedClientId = store.getSelectedBlockClientId();
			return {
				isCollection: definesTrait(
					select( 'core' ).getEditedEntityRecord(
						'postType',
						postType,
						postId
					)
				),
				hasCover: blocks.some(
					( block ) => block.name === DOCUMENT_COVER_BLOCK
				),
				hasIcon: blocks.some(
					( block ) => block.name === DOCUMENT_ICON_BLOCK
				),
				isReadOnlyDocument:
					selectCurrentPostReadOnlyState( select ) !== null,
				selectedBlockName: selectedClientId
					? store.getBlockName( selectedClientId )
					: null,
			};
		},
		[ postId, postType ]
	);
	const hues = useCollectionHues();
	const collectionColor = meta?.cortext_collection_color;
	const { insertBlocks } = useDispatch( blockEditorStore );
	const { editEntityRecord, saveEditedEntityRecord } = useDispatch( 'core' );

	useEffect( () => {
		if ( isReadOnlyDocument || isLocked || hasCover ) {
			return undefined;
		}
		const node = actionsRef.current;
		const ownerDocument = node?.ownerDocument;
		if ( ! node || ! ownerDocument ) {
			return undefined;
		}
		const focusFirstActionFromTitle = ( event ) => {
			if (
				event.key !== 'Tab' ||
				event.shiftKey ||
				event.defaultPrevented
			) {
				return;
			}
			const target = event.target;
			const targetIsPostTitle =
				target &&
				typeof target.closest === 'function' &&
				target.closest( '[data-type="core/post-title"]' );
			const titleHasFocus = ownerDocument.querySelector(
				'[data-type="core/post-title"]:focus-within'
			);
			if (
				! targetIsPostTitle &&
				! titleHasFocus &&
				selectedBlockName !== POST_TITLE_BLOCK
			) {
				return;
			}
			const firstAction = node.querySelector(
				'.cortext-canvas__identity-action:not(:disabled)'
			);
			if ( ! firstAction ) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			firstAction.focus();
		};
		ownerDocument.addEventListener(
			'keydown',
			focusFirstActionFromTitle,
			true
		);
		return () =>
			ownerDocument.removeEventListener(
				'keydown',
				focusFirstActionFromTitle,
				true
			);
	}, [ hasCover, isLocked, isReadOnlyDocument, selectedBlockName ] );

	if ( hasCover ) {
		return null;
	}
	// A read-only or briefly locked document keeps the bar's space, invisible
	// and inert, so the title doesn't shift when the state toggles.
	const isHidden = isReadOnlyDocument || isLocked;

	const ensureIconBlock = () => {
		if ( hasIcon || isLocked ) {
			return;
		}
		const block = createBlock( DOCUMENT_ICON_BLOCK, {
			lock: PROTECTED_HEADER_LOCK,
		} );
		insertBlocks( block, 0, undefined, false );
	};

	const insertCover = async ( mediaId ) => {
		if ( hasCover || isLocked || isInsertingCoverRef.current ) {
			return;
		}
		isInsertingCoverRef.current = true;
		const block = createBlock( DOCUMENT_COVER_BLOCK, {
			align: 'full',
			lock: PROTECTED_HEADER_LOCK,
		} );
		insertBlocks( block, 0, undefined, false );
		try {
			editEntityRecord( 'postType', postType, postId, {
				featured_media: mediaId,
			} );
			await saveEditedEntityRecord( 'postType', postType, postId );
		} finally {
			isInsertingCoverRef.current = false;
		}
	};

	return (
		<div
			ref={ actionsRef }
			className="cortext-canvas__identity-actions"
			role="group"
			aria-label={ __( 'Identity actions', 'cortext' ) }
			aria-hidden={ isHidden || undefined }
			inert={ isHidden ? '' : undefined }
			style={ isHidden ? HIDDEN_IDENTITY_ACTIONS_STYLE : undefined }
		>
			{ ! hasIcon && ! hasCover && (
				<DocumentIdentityControls
					postId={ postId }
					postType={ postType }
					currentIcon={ iconMeta }
					onAfterSave={ ensureIconBlock }
					renderToggle={ ( { onToggle } ) => (
						<Button
							className="cortext-canvas__identity-action"
							variant="tertiary"
							onClick={ onToggle }
						>
							{ __( 'Add icon', 'cortext' ) }
						</Button>
					) }
				/>
			) }
			{ ! hasCover && (
				<MediaUploadCheck>
					<MediaPicker
						allowedTypes={ [ 'image' ] }
						postId={ postId }
						onSelect={ ( media ) => insertCover( media.id ) }
						render={ ( { open } ) => (
							<Button
								className="cortext-canvas__identity-action"
								variant="tertiary"
								onClick={ open }
							>
								{ __( 'Add cover', 'cortext' ) }
							</Button>
						) }
					/>
				</MediaUploadCheck>
			) }
			{ isCollection && hues.length && ! isLocked ? (
				<Dropdown
					className="cortext-collection-color"
					contentClassName="cortext-collection-color__popover"
					popoverProps={ { placement: 'bottom-start' } }
					renderToggle={ ( { isOpen, onToggle } ) => (
						<Button
							className="cortext-canvas__identity-action"
							variant="tertiary"
							aria-expanded={ isOpen }
							onClick={ onToggle }
						>
							<span
								className="cortext-collection-color__swatch"
								style={ collectionColorStyle(
									collectionColorOf( postId, collectionColor )
								) }
							/>
							{ __( 'Color', 'cortext' ) }
						</Button>
					) }
					renderContent={ () => (
						<CollectionColorControl
							postId={ postId }
							postType={ postType }
						/>
					) }
				/>
			) : null }
			<AddFirstTraitAction
				postId={ postId }
				postType={ postType }
				renderToggle={ ( { ref, isOpen, onToggle, disabled } ) => (
					<Button
						ref={ ref }
						className="cortext-canvas__identity-action"
						variant="tertiary"
						aria-expanded={ isOpen }
						disabled={ disabled }
						onClick={ onToggle }
					>
						{ __( 'Add trait', 'cortext' ) }
					</Button>
				) }
			/>
		</div>
	);
}

// The fixed header ends at its last installed block: cover, icon, title,
// properties, or the owner block. max() keeps strange legacy order from
// shrinking that boundary.
function getHeaderEndIndex( blocks, ownerBlockName, record, postId ) {
	const names = blocks.map( ( block ) => block.name );
	const ownerBlock = ownerBlockName
		? findCanvasOwnerBlock( blocks, record, postId )
		: null;
	return Math.max(
		names.indexOf( POST_TITLE_BLOCK ),
		names.indexOf( DOCUMENT_PROPERTIES_BLOCK ),
		blocks.indexOf( ownerBlock )
	);
}

function EnsureHeaderBlocks( {
	isLocked = false,
	isRevisionsMode = false,
	postId,
	postType,
} ) {
	const collectionBodySnapshotRef = useRef( {
		key: null,
		initialized: false,
		clientIds: new Set(),
	} );
	const [ meta ] = useEntityProp( 'postType', postType, 'meta', postId );
	const [ featuredId ] = useEntityProp(
		'postType',
		postType,
		'featured_media',
		postId
	);
	const iconMeta = meta?.cortext_document_icon ?? '';
	const propertiesCtx = useDocumentPropertiesContext();
	// The row context can advance before the editor swaps posts. In that gap,
	// leave the outgoing row's header alone.
	const propertiesContextStable = ! (
		propertiesCtx?.isSchemaResolving ?? propertiesCtx?.isResolving
	);
	// Every row carries the properties block, even when its collection has no
	// fields yet; the block renders nothing then.
	const isRow =
		propertiesContextStable && Boolean( propertiesCtx?.collectionId );
	const record = useDocumentRecord( postType, postId );
	const ownerBlockName = getCanvasOwnerBlockNameForRecord( record );
	const {
		coverIndex,
		titleIndex,
		hasCover,
		hasIcon,
		hasTitle,
		hasProperties,
		hasOwner,
		headerEndIndex,
		bodyBlockBeforeTitleId,
		shouldHideHeaderInsertionPoint,
		headerGuardListsKey,
		shouldSeedEmptyBodyBlock,
		emptyBodyInsertionIndex,
		isReadOnlyDocument,
	} = useSelect(
		( select ) => {
			const store = select( blockEditorStore );
			const blocks = store.getBlocks();
			const names = blocks.map( ( block ) => block.name );
			const currentTitleIndex = names.indexOf( POST_TITLE_BLOCK );
			const currentHeaderEndIndex = getHeaderEndIndex(
				blocks,
				ownerBlockName,
				record,
				postId
			);
			let currentBodyBlockBeforeTitleId = null;
			if ( currentHeaderEndIndex > -1 ) {
				for (
					let index = currentHeaderEndIndex - 1;
					index >= 0;
					index--
				) {
					const block = blocks[ index ];
					if (
						isHeaderBlock( block, ownerBlockName, record, postId )
					) {
						continue;
					}
					currentBodyBlockBeforeTitleId = block.clientId;
					break;
				}
			}
			const insertionPoint = store.getBlockInsertionPoint();
			const insertionPointRootClientId =
				insertionPoint?.rootClientId ?? ROOT_BLOCK_LIST;
			const insertionPointIndex =
				insertionPoint?.index ?? Number.POSITIVE_INFINITY;
			return {
				coverIndex: names.indexOf( DOCUMENT_COVER_BLOCK ),
				titleIndex: currentTitleIndex,
				hasCover: names.includes( DOCUMENT_COVER_BLOCK ),
				hasIcon: names.includes( DOCUMENT_ICON_BLOCK ),
				hasTitle: names.includes( POST_TITLE_BLOCK ),
				hasProperties: names.includes( DOCUMENT_PROPERTIES_BLOCK ),
				hasOwner: ownerBlockName
					? !! findCanvasOwnerBlock( blocks, record, postId )
					: true,
				headerEndIndex: currentHeaderEndIndex,
				bodyBlockBeforeTitleId: currentBodyBlockBeforeTitleId,
				shouldSeedEmptyBodyBlock:
					! ownerBlockName &&
					blocks.length > 0 &&
					blocks.every( ( block ) =>
						isHeaderChromeBlock(
							block,
							ownerBlockName,
							record,
							postId
						)
					),
				emptyBodyInsertionIndex: currentHeaderEndIndex + 1,
				// Blocks dropped on the header go right under it, and their
				// copy already shows there (`useBlockDropCopy`).
				shouldHideHeaderInsertionPoint:
					store.isBlockInsertionPointVisible() &&
					store.getDraggedBlockClientIds().length === 0 &&
					currentHeaderEndIndex > -1 &&
					insertionPointRootClientId === ROOT_BLOCK_LIST &&
					insertionPointIndex <= currentHeaderEndIndex,
				headerGuardListsKey: JSON.stringify(
					collectHeaderGuardLists(
						blocks,
						ownerBlockName,
						record,
						postId
					)
				),
				isReadOnlyDocument:
					selectCurrentPostReadOnlyState( select ) !== null,
			};
		},
		[ ownerBlockName, postId, record ]
	);
	const {
		duplicateHeaderIds,
		protectedLockRepairs,
		collectionBodyClientIds,
		lockedCollectionBodyClientIds,
	} = useMemo(
		() => JSON.parse( headerGuardListsKey ),
		[ headerGuardListsKey ]
	);
	const registry = useRegistry();
	const {
		insertBlocks,
		__unstableMarkNextChangeAsNotPersistent,
		moveBlocksToPosition,
		removeBlock,
		hideInsertionPoint,
		updateBlockAttributes,
		startTyping,
		stopTyping,
		updateSettings,
	} = useDispatch( blockEditorStore );
	// Blocks added by the app aren't an edit: opening a document to read it
	// mustn't save it. They're saved with the person's first edit.
	const insertAutomaticBlock = useCallback(
		( block, index ) => {
			registry.batch( () => {
				// A collection only takes a cover and an icon (`CollectionBlockTypes`).
				const { allowedBlockTypes } = registry
					.select( blockEditorStore )
					.getSettings();
				updateSettings( { allowedBlockTypes: true } );
				__unstableMarkNextChangeAsNotPersistent();
				insertBlocks( block, index, undefined, false );
				updateSettings( { allowedBlockTypes } );
			} );
		},
		[
			__unstableMarkNextChangeAsNotPersistent,
			insertBlocks,
			registry,
			updateSettings,
		]
	);
	const { canMaintainBodyStructure, canRepairUnlockedStructure } =
		getEditorBodyMutationPermissions( {
			isLocked,
			isReadOnlyDocument,
			isRevisionsMode,
		} );
	const isEditorPostReady = useIsEditorPostReady( postType, postId );

	useLayoutEffect( () => {
		collectionBodySnapshotRef.current = {
			key: `${ postType }:${ postId }`,
			initialized: false,
			clientIds: new Set(),
		};
	}, [ postId, postType ] );

	useLayoutEffect( () => {
		// Until the editor holds this document, the block list is still the
		// previous document's. Removing a block from it edits that document,
		// and autosave then saves it without the block.
		if ( ! isEditorPostReady || ! canMaintainBodyStructure ) {
			return;
		}

		const removedClientIds = new Set();
		duplicateHeaderIds.forEach( ( clientId ) => {
			removedClientIds.add( clientId );
			updateBlockAttributes( clientId, { lock: {} } );
			removeBlock( clientId, false );
		} );

		const snapshot = collectionBodySnapshotRef.current;
		if (
			ownerBlockName &&
			hasOwner &&
			hasTitle &&
			! snapshot.initialized
		) {
			snapshot.key = `${ postType }:${ postId }`;
			snapshot.clientIds = new Set(
				lockedCollectionBodyClientIds.length > 0
					? lockedCollectionBodyClientIds
					: collectionBodyClientIds
			);
			snapshot.initialized = true;
		}

		if ( ownerBlockName && hasOwner && snapshot.initialized ) {
			collectCollectionBodyClientIdsToRemove(
				collectionBodyClientIds,
				snapshot.clientIds,
				removedClientIds
			).forEach( ( clientId ) => {
				removedClientIds.add( clientId );
				updateBlockAttributes( clientId, { lock: {} } );
				removeBlock( clientId, false );
			} );
		}

		if ( ! canRepairUnlockedStructure ) {
			return;
		}

		protectedLockRepairs.forEach( ( { clientId, lock } ) => {
			if ( removedClientIds.has( clientId ) ) {
				return;
			}
			updateBlockAttributes( clientId, { lock } );
		} );
	}, [
		canMaintainBodyStructure,
		canRepairUnlockedStructure,
		duplicateHeaderIds,
		collectionBodyClientIds,
		hasOwner,
		hasTitle,
		isEditorPostReady,
		lockedCollectionBodyClientIds,
		ownerBlockName,
		postId,
		postType,
		protectedLockRepairs,
		removeBlock,
		updateBlockAttributes,
	] );

	useLayoutEffect( () => {
		if (
			! canRepairUnlockedStructure ||
			! shouldHideHeaderInsertionPoint
		) {
			return;
		}
		hideInsertionPoint();
	}, [
		canRepairUnlockedStructure,
		hideInsertionPoint,
		shouldHideHeaderInsertionPoint,
	] );

	useLayoutEffect( () => {
		if (
			! isEditorPostReady ||
			! canMaintainBodyStructure ||
			ownerBlockName ||
			! shouldSeedEmptyBodyBlock ||
			duplicateHeaderIds.length > 0 ||
			( featuredId > 0 && ! hasCover ) ||
			( iconMeta && ! hasIcon ) ||
			! hasTitle ||
			( isRow && ! hasProperties )
		) {
			return;
		}

		insertAutomaticBlock(
			createBlock( 'core/paragraph' ),
			emptyBodyInsertionIndex
		);
	}, [
		canMaintainBodyStructure,
		duplicateHeaderIds.length,
		emptyBodyInsertionIndex,
		featuredId,
		hasCover,
		hasIcon,
		hasProperties,
		isRow,
		hasTitle,
		iconMeta,
		insertAutomaticBlock,
		isEditorPostReady,
		ownerBlockName,
		shouldSeedEmptyBodyBlock,
	] );

	// useLayoutEffect rather than useEffect: we want the insertion to
	// happen between render and paint so the user never sees the
	// intermediate state where the document has body content but the
	// locked header blocks haven't been added yet.
	//
	// `useMovingAnimation` (the hook that animates blocks when their
	// index changes) skips the animation while `isTyping` is true. Wrap
	// the inserts in a startTyping/stopTyping pair so existing body
	// blocks don't slide downward as the headers land — that animation
	// reads as "the icon is being inserted right now" when really the
	// document is just hydrating.
	useLayoutEffect( () => {
		// tech-debt.md#td-page-transitions-snapshot: Canvas can receive the next
		// post before EditorProvider hydrates it into core/editor. Header blocks
		// inserted during that gap are overwritten, so wait for the store to
		// identify the target post.
		if ( ! isEditorPostReady || ! canRepairUnlockedStructure ) {
			return;
		}

		const needsCover = featuredId > 0 && ! hasCover;
		const needsIcon = iconMeta && ! hasIcon;
		const needsTitle = ! hasTitle;
		const needsProperties = isRow && ! hasProperties;
		const needsOwner = !! ownerBlockName && ! hasOwner;
		if (
			! needsCover &&
			! needsIcon &&
			! needsTitle &&
			! needsProperties &&
			! needsOwner
		) {
			return;
		}

		startTyping();

		if ( needsCover ) {
			insertAutomaticBlock(
				createBlock( DOCUMENT_COVER_BLOCK, {
					align: 'full',
					lock: PROTECTED_HEADER_LOCK,
				} ),
				0
			);
		}
		if ( needsIcon ) {
			let iconIndex = 0;
			if ( hasCover ) {
				iconIndex = coverIndex + 1;
			} else if ( featuredId > 0 ) {
				iconIndex = 1;
			}
			insertAutomaticBlock(
				createBlock( DOCUMENT_ICON_BLOCK, {
					lock: PROTECTED_HEADER_LOCK,
				} ),
				iconIndex
			);
		}
		const computedTitleIndex =
			( featuredId > 0 ? 1 : 0 ) + ( iconMeta ? 1 : 0 );
		if ( needsTitle ) {
			insertAutomaticBlock(
				createBlock( POST_TITLE_BLOCK, {
					lock: PROTECTED_HEADER_LOCK,
				} ),
				computedTitleIndex
			);
		}
		if ( needsProperties ) {
			// The properties block sits directly after the title. Legacy rows
			// can still have body blocks before the title, so the canonical
			// index would put properties before that misplaced title. Anchor on
			// the snapshot `titleIndex`, shifted by any cover/icon inserted
			// above it. If this pass also inserts the title, the snapshot cannot
			// help yet, so use the canonical index.
			const anchorTitleIndex = needsTitle
				? computedTitleIndex
				: titleIndex + ( needsCover ? 1 : 0 ) + ( needsIcon ? 1 : 0 );
			insertAutomaticBlock(
				createBlock( DOCUMENT_PROPERTIES_BLOCK, {
					lock: PROTECTED_HEADER_LOCK,
				} ),
				anchorTitleIndex + 1
			);
		}
		if ( needsOwner ) {
			// The owner block is the body. Add it last so it follows any
			// header repairs made in this pass.
			const ownerAttributes = getCanvasOwnerInitialAttributesForRecord(
				record,
				postId
			);
			insertAutomaticBlock(
				createBlock( ownerBlockName, ownerAttributes ?? {} )
			);
		}

		// Release the typing flag on the next frame, after the moving
		// animation has been decided (and skipped) for this render pass.
		const handle = window.requestAnimationFrame( () => stopTyping() );
		return () => window.cancelAnimationFrame( handle );
	}, [
		canRepairUnlockedStructure,
		coverIndex,
		featuredId,
		hasCover,
		hasIcon,
		hasOwner,
		hasProperties,
		isRow,
		hasTitle,
		iconMeta,
		insertAutomaticBlock,
		isEditorPostReady,
		ownerBlockName,
		postId,
		record,
		startTyping,
		stopTyping,
		titleIndex,
	] );

	useLayoutEffect( () => {
		if (
			! canRepairUnlockedStructure ||
			! bodyBlockBeforeTitleId ||
			headerEndIndex < 0 ||
			duplicateHeaderIds.length > 0 ||
			( featuredId > 0 && ! hasCover ) ||
			( iconMeta && ! hasIcon ) ||
			! hasTitle ||
			( isRow && ! hasProperties ) ||
			// The effect above may have just removed it from a collection, and
			// moving a block that's gone breaks the editor.
			! registry
				.select( blockEditorStore )
				.getBlockName( bodyBlockBeforeTitleId )
		) {
			return;
		}

		startTyping();
		// Part of the change that put the block there, so one undo takes
		// both back.
		__unstableMarkNextChangeAsNotPersistent();
		moveBlocksToPosition(
			[ bodyBlockBeforeTitleId ],
			ROOT_BLOCK_LIST,
			ROOT_BLOCK_LIST,
			headerEndIndex
		);

		const handle = window.requestAnimationFrame( () => stopTyping() );
		return () => window.cancelAnimationFrame( handle );
	}, [
		bodyBlockBeforeTitleId,
		canRepairUnlockedStructure,
		duplicateHeaderIds.length,
		featuredId,
		hasCover,
		hasIcon,
		hasProperties,
		isRow,
		hasTitle,
		headerEndIndex,
		iconMeta,
		moveBlocksToPosition,
		registry,
		startTyping,
		stopTyping,
		__unstableMarkNextChangeAsNotPersistent,
	] );

	return null;
}

// Leaves only the cover and the icon to insert in a collection, whose body is
// its data view.
//
// Locks keep blocks from being removed, but the editor still replaces them:
// with everything selected, Enter or a paste would put new blocks in place of
// the title, the properties and the data view. It checks the types first.
//
// EditorProvider sets its own list again when its settings change.
function CollectionBlockTypes() {
	const editorListRef = useRef();
	const allowedBlockTypes = useSelect(
		( select ) =>
			select( blockEditorStore ).getSettings().allowedBlockTypes,
		[]
	);
	const { updateSettings } = useDispatch( blockEditorStore );

	useLayoutEffect( () => {
		if ( allowedBlockTypes !== COLLECTION_BLOCK_TYPES ) {
			editorListRef.current = allowedBlockTypes;
			updateSettings( { allowedBlockTypes: COLLECTION_BLOCK_TYPES } );
		}
	}, [ allowedBlockTypes, updateSettings ] );

	useLayoutEffect(
		() => () =>
			updateSettings( { allowedBlockTypes: editorListRef.current } ),
		[ updateSettings ]
	);

	return null;
}

// Hide Core block actions while a protected Cortext block is selected.
// Duplicate, move, lock, and add actions do not make sense for fixed headers
// or locked collection body content. The toolbar and iframe live in separate
// documents, so a body class is the simplest hook.
function HideHeaderBlockKebab( { postId, postType } ) {
	const record = useDocumentRecord( postType, postId );
	const ownerBlockName = getCanvasOwnerBlockNameForRecord( record );
	const isSelectedProtected = useSelect(
		( select ) => {
			const store = select( blockEditorStore );
			const clientId = store.getSelectedBlockClientId();
			if ( ! clientId ) {
				return false;
			}
			const block = store.getBlock( clientId );
			return (
				isHeaderBlock( block, ownerBlockName, record, postId ) ||
				isCollectionBodyBlock( block, ownerBlockName, record, postId )
			);
		},
		[ ownerBlockName, postId, record ]
	);

	useEffect( () => {
		document.body.classList.toggle(
			'cortext-hide-block-settings-menu',
			isSelectedProtected
		);
		return () => {
			document.body.classList.remove(
				'cortext-hide-block-settings-menu'
			);
		};
	}, [ isSelectedProtected ] );

	return null;
}

// Listens for an event in the shell document and in the canvas iframe. The
// iframe gets a new document when it loads or remounts, so the listener
// follows its `load` event (caught in the capture phase, since it does not
// bubble).
export function listenToCanvas( canvasRoot, eventName, onEvent ) {
	const ownerDocument = canvasRoot?.ownerDocument ?? document;
	let iframeDocument = null;
	const attachToIframe = () => {
		const nextDocument =
			canvasRoot?.querySelector( 'iframe' )?.contentDocument ?? null;
		if ( nextDocument === iframeDocument ) {
			return;
		}
		iframeDocument?.removeEventListener( eventName, onEvent, true );
		iframeDocument = nextDocument;
		iframeDocument?.addEventListener( eventName, onEvent, true );
	};

	ownerDocument.addEventListener( eventName, onEvent, true );
	attachToIframe();
	canvasRoot?.addEventListener( 'load', attachToIframe, true );
	return () => {
		ownerDocument.removeEventListener( eventName, onEvent, true );
		iframeDocument?.removeEventListener( eventName, onEvent, true );
		canvasRoot?.removeEventListener( 'load', attachToIframe, true );
	};
}

function ProtectedBlockShortcutGuard( { postId, postType, canvasRootRef } ) {
	const record = useDocumentRecord( postType, postId );
	const ownerBlockName = getCanvasOwnerBlockNameForRecord( record );
	const { protectedClientIdsKey, selectedClientIds } = useSelect(
		( select ) => {
			const store = select( blockEditorStore );
			const blocks = store.getBlocks();
			const protectedIds = [];
			const selectedIds = store.getSelectedBlockClientIds();

			blocks.forEach( ( block ) => {
				const isProtected =
					isHeaderBlock( block, ownerBlockName, record, postId ) ||
					isCollectionBodyBlock(
						block,
						ownerBlockName,
						record,
						postId
					);
				if ( isProtected ) {
					protectedIds.push( block.clientId );
				}
			} );

			// A string keeps the result equal while the ids stay the same.
			return {
				protectedClientIdsKey: JSON.stringify( protectedIds ),
				selectedClientIds: selectedIds,
			};
		},
		[ ownerBlockName, postId, record ]
	);
	const protectedClientIds = useMemo(
		() => JSON.parse( protectedClientIdsKey ),
		[ protectedClientIdsKey ]
	);

	useEffect( () => {
		const protectedSet = new Set( protectedClientIds );
		if ( protectedSet.size === 0 ) {
			return undefined;
		}

		const getCandidateClientIds = ( event, fallbackClientIds ) => {
			const eventClientId = selectedClientIdFromEvent( event );
			return eventClientId ? [ eventClientId ] : fallbackClientIds;
		};
		const includesProtected = ( clientIds ) =>
			clientIds.some( ( clientId ) => protectedSet.has( clientId ) );
		const stopProtectedShortcut = ( event ) => {
			event.preventDefault();
			event.stopPropagation();
			event.stopImmediatePropagation?.();
		};
		const onKeyDown = ( event ) => {
			if ( event.defaultPrevented ) {
				return;
			}
			if ( isKeyboardEvent.primaryShift( event, 'd' ) ) {
				const clientIds = getCandidateClientIds(
					event,
					selectedClientIds
				);
				if ( includesProtected( clientIds ) ) {
					stopProtectedShortcut( event );
				}
				return;
			}
			if ( isKeyboardEvent.primaryAlt( event, 't' ) ) {
				const clientIds = getCandidateClientIds(
					event,
					selectedClientIds.slice( 0, 1 )
				);
				if ( includesProtected( clientIds ) ) {
					stopProtectedShortcut( event );
				}
				return;
			}
			if ( isKeyboardEvent.primaryAlt( event, 'y' ) ) {
				const clientIds = getCandidateClientIds(
					event,
					selectedClientIds.slice( -1 )
				);
				if ( includesProtected( clientIds ) ) {
					stopProtectedShortcut( event );
				}
			}
		};

		return listenToCanvas( canvasRootRef?.current, 'keydown', onKeyDown );
	}, [ canvasRootRef, protectedClientIds, selectedClientIds ] );

	return null;
}

// Enter in the title starts a line below the whole header. The editor would add
// it right after the title, above the properties, and moving it down from there
// takes the cursor out of it.
function TitleEnter( { postId, postType, canvasRootRef } ) {
	const record = useDocumentRecord( postType, postId );
	const ownerBlockName = getCanvasOwnerBlockNameForRecord( record );
	const registry = useRegistry();

	useEffect( () => {
		// A collection has no lines to write.
		if ( ownerBlockName ) {
			return undefined;
		}
		return listenToCanvas(
			canvasRootRef?.current,
			'beforeinput',
			( event ) => {
				const store = registry.select( blockEditorStore );
				if (
					event.inputType !== 'insertParagraph' ||
					store.getBlockName( selectedClientIdFromEvent( event ) ) !==
						POST_TITLE_BLOCK
				) {
					return;
				}
				event.preventDefault();
				event.stopPropagation();
				registry
					.dispatch( blockEditorStore )
					.insertDefaultBlock(
						undefined,
						ROOT_BLOCK_LIST,
						getHeaderEndIndex(
							store.getBlocks(),
							ownerBlockName,
							record,
							postId
						) + 1
					);
			}
		);
	}, [ canvasRootRef, ownerBlockName, postId, record, registry ] );

	return null;
}

function HeaderAwareRootAppender( { ownerBlockName, postId, record } ) {
	// tech-debt.md#td-gutenberg-header-boundary: Gutenberg's root appender only treats a fully empty
	// root list as empty. Cortext's locked header blocks are chrome, so the
	// body still needs a first-block prompt after them.
	const { bodyEmpty, insertionIndex } = useSelect(
		( select ) => {
			const blocks = select( blockEditorStore ).getBlocks();
			const headerEndIndex = blocks.reduce(
				( lastIndex, block, index ) =>
					isHeaderChromeBlock( block, ownerBlockName, record, postId )
						? index
						: lastIndex,
				-1
			);
			return {
				bodyEmpty:
					blocks.length > 0 &&
					blocks.every( ( block ) =>
						isHeaderChromeBlock(
							block,
							ownerBlockName,
							record,
							postId
						)
					),
				insertionIndex: headerEndIndex + 1,
			};
		},
		[ ownerBlockName, postId, record ]
	);
	const { insertDefaultBlock, startTyping } = useDispatch( blockEditorStore );

	if ( ! bodyEmpty ) {
		return null;
	}

	const onAppend = () => {
		insertDefaultBlock( undefined, ROOT_BLOCK_LIST, insertionIndex );
		startTyping();
	};

	return (
		<div className="block-editor-default-block-appender has-visible-prompt">
			<p
				tabIndex="0"
				// Match core's default appender semantics so focusing the
				// prompt immediately creates the first editable body block.
				// eslint-disable-next-line jsx-a11y/no-noninteractive-element-to-interactive-role
				role="button"
				aria-label={ __( 'Add default block', 'cortext' ) }
				className="block-editor-default-block-appender__content"
				onKeyDown={ ( event ) => {
					if ( ENTER === event.keyCode || SPACE === event.keyCode ) {
						onAppend();
					}
				} }
				onClick={ onAppend }
				onFocus={ onAppend }
			>
				{ __( 'Type / to choose a block', 'cortext' ) }
			</p>
			<Inserter
				rootClientId={ ROOT_BLOCK_LIST }
				position="bottom right"
				isAppender
				__experimentalIsQuick
			/>
		</div>
	);
}

function coverSource( media ) {
	return (
		media?.media_details?.sizes?.large?.source_url ??
		media?.source_url ??
		null
	);
}

export function waitForImageReady( image ) {
	const ownerWindow = image.ownerDocument?.defaultView ?? window;
	const isLoaded = image.complete && image.naturalWidth > 0;
	const waitForLoad = isLoaded
		? Promise.resolve()
		: new Promise( ( resolve ) => {
				const cleanup = () => {
					ownerWindow.clearTimeout( timeoutId );
					image.removeEventListener( 'load', cleanup );
					image.removeEventListener( 'error', cleanup );
					resolve();
				};
				const timeoutId = ownerWindow.setTimeout(
					cleanup,
					CANVAS_READY_IMAGE_TIMEOUT
				);
				image.addEventListener( 'load', cleanup, { once: true } );
				image.addEventListener( 'error', cleanup, { once: true } );
		  } );

	// decode() on an image that never loaded, like a deferred lazy one, stays
	// pending, so only decode once the bytes are in.
	return waitForLoad.then( () =>
		image.complete && image.naturalWidth > 0
			? image.decode?.().catch( () => {} )
			: undefined
	);
}

function imageMatchesSource( image, expectedSource ) {
	if ( ! expectedSource ) {
		return true;
	}
	return (
		image.currentSrc === expectedSource ||
		image.src === expectedSource ||
		image.getAttribute( 'src' ) === expectedSource
	);
}

const COVER_IMAGE_SELECTOR = '.cortext-document-cover-block__image';
// Scoped to the header icon block, so a row icon in an embedded collection
// can't stand in for it.
const ICON_IMAGE_SELECTOR =
	'.cortext-document-icon-block .cortext-document-icon--image';

function findImageNode( ownerDocument, selector, expectedSource ) {
	const images = [ ...ownerDocument.querySelectorAll( selector ) ];
	if ( expectedSource ) {
		return (
			images.find( ( image ) =>
				imageMatchesSource( image, expectedSource )
			) ?? null
		);
	}
	return images[ 0 ] ?? null;
}

function waitForImageNode( ownerDocument, selector, expectedSource ) {
	const existing = findImageNode( ownerDocument, selector, expectedSource );
	if ( existing ) {
		return Promise.resolve( existing );
	}
	const ownerWindow = ownerDocument.defaultView ?? window;
	const MutationObserver = ownerWindow.MutationObserver;
	if ( ! MutationObserver ) {
		return Promise.resolve( null );
	}
	return new Promise( ( resolve ) => {
		const cleanup = ( image = null ) => {
			ownerWindow.clearTimeout( timeoutId );
			observer.disconnect();
			resolve( image );
		};
		const observer = new MutationObserver( () => {
			const image = findImageNode(
				ownerDocument,
				selector,
				expectedSource
			);
			if ( image ) {
				cleanup( image );
			}
		} );
		const timeoutId = ownerWindow.setTimeout(
			() => cleanup(),
			CANVAS_READY_IMAGE_TIMEOUT
		);
		observer.observe( ownerDocument.documentElement, {
			attributeFilter: [ 'src' ],
			attributes: true,
			childList: true,
			subtree: true,
		} );
	} );
}

// Hold the reveal until the header images have painted, so they don't pop in
// once the canvas is shown. The cover is matched by its resolved source. An
// uploaded icon image fetches its media record and bytes async, so the icon slot
// would otherwise sit empty for a moment mid-transition.
async function waitForCriticalImages(
	canvasRoot,
	expectedCoverSource,
	{ iconNeedsImage = false } = {}
) {
	const iframe = canvasRoot?.querySelector( 'iframe' );
	const ownerDocument = iframe?.contentDocument ?? canvasRoot?.ownerDocument;
	if ( ! ownerDocument ) {
		return;
	}
	const waits = [];
	if ( expectedCoverSource ) {
		waits.push(
			waitForImageNode(
				ownerDocument,
				COVER_IMAGE_SELECTOR,
				expectedCoverSource
			).then( ( image ) => image && waitForImageReady( image ) )
		);
	}
	if ( iconNeedsImage ) {
		waits.push(
			waitForImageNode( ownerDocument, ICON_IMAGE_SELECTOR ).then(
				( image ) => image && waitForImageReady( image )
			)
		);
	}
	await Promise.all( waits );
}

function DocumentSurfaceFocusEffect( {
	isActive,
	isEditorSurfaceDisplayed,
	isReadOnly,
	isSurfaceFocusPending,
	postId,
	ownerBlockName,
	record,
	canvasRootRef,
	surfaceFocusRequest,
	completeSurfaceFocus,
} ) {
	const requestRef = useRef( surfaceFocusRequest );
	requestRef.current = surfaceFocusRequest;
	const { blocks, title } = useSelect(
		( select ) => ( {
			blocks: select( blockEditorStore ).getBlocks(),
			title: select( editorStore ).getEditedPostAttribute( 'title' ),
		} ),
		[]
	);
	const { selectBlock } = useDispatch( blockEditorStore );
	const registry = useRegistry();

	useEffect( () => {
		const request = surfaceFocusRequest;
		if (
			! request ||
			! isActive ||
			! isEditorSurfaceDisplayed ||
			ownerBlockName ||
			Number( request.documentId ) !== Number( postId )
		) {
			return undefined;
		}

		const token = request.token;
		let cancelled = false;
		let cancelScheduledFocus = null;
		const ownerWindow =
			canvasRootRef.current?.ownerDocument?.defaultView ?? window;
		const requestIsCurrent = () => requestRef.current?.token === token;
		const originIsCurrent = () =>
			isSurfaceFocusOriginCurrent( requestRef.current?.originElement );

		async function focusDocumentSurface() {
			await whenViewTransitionsSettled( 0 );
			// `DOCUMENT_DISPLAYED` may fire in the same commit that hydrates the
			// editor registry. Wait for one paint before reading the block list so a
			// transient empty list does not consume the request.
			await afterNextPaint( ownerWindow );
			if ( cancelled || ! requestIsCurrent() ) {
				return;
			}
			if ( ! originIsCurrent() ) {
				completeSurfaceFocus?.( token );
				return;
			}

			if ( isSurfaceFocusPending || request.isComposing ) {
				return;
			}
			if ( isReadOnly ) {
				completeSurfaceFocus?.( token );
				return;
			}

			const knownTitle = request.title || title;
			const clientId = getDocumentSurfaceFocusClientId( {
				blocks,
				title: knownTitle,
				ownerBlockName,
				record,
				postId,
			} );
			if ( ! clientId ) {
				// Header repair will update the block list and rerun this effect. Leave
				// the request pending until a title or body block exists.
				return;
			}

			// Reset the selection across a paint so the current document can receive
			// focus again. Keep the token pending until focus returns so later input
			// can still cancel it.
			cancelScheduledFocus = scheduleDocumentSurfaceFocus( {
				clientId,
				completeSurfaceFocus,
				originIsCurrent: () =>
					Boolean( canvasRootRef.current?.isConnected ) &&
					originIsCurrent(),
				ownerWindow,
				placeCursor: ( field ) => {
					const leavesCursor =
						requestRef.current.leavesCursor ||
						( field &&
							hasCursorElsewhere(
								field,
								canvasRootRef.current
							) );
					const write = createTypedTextWriter( registry, {
						needsTitle: String( knownTitle ?? '' ).trim() === '',
						ownerBlockName,
						record,
						postId,
						leavesCursor,
					} );
					const typed = field?.value;
					if ( typed ) {
						// Now, so the next key finds the cursor after the text.
						flushSync( () => write( typed ) );
					} else if ( ! leavesCursor ) {
						selectBlock( clientId, 0 );
					}
					return ( text ) => text === typed || write( text );
				},
				requestIsCurrent: () =>
					requestIsCurrent() && ! requestRef.current.isComposing,
				selectBlock,
				token,
			} );
		}

		focusDocumentSurface();
		return () => {
			cancelled = true;
			cancelScheduledFocus?.();
		};
	}, [
		blocks,
		canvasRootRef,
		completeSurfaceFocus,
		isActive,
		isEditorSurfaceDisplayed,
		isReadOnly,
		isSurfaceFocusPending,
		ownerBlockName,
		postId,
		record,
		registry,
		selectBlock,
		surfaceFocusRequest,
		title,
	] );

	return null;
}

function CanvasReadyEffect( {
	featuredMedia,
	postId,
	postType,
	canvasRootRef,
	ownerContentReady = true,
	isReadOnlyLifecycle = false,
	isLocked = false,
	onReady,
} ) {
	// Header repair waits for the edit lock, which can take long or never come.
	// Give it a moment, so the title doesn't pop in, then show the document.
	const isWaitingForLock = useHoldUntil( ! isLocked, MAX_LOCK_WAIT_MS );
	const [ featuredId ] = useEntityProp(
		'postType',
		postType,
		'featured_media',
		postId
	);
	const [ meta ] = useEntityProp( 'postType', postType, 'meta', postId );
	const { iconMeta, featuredId: displayFeaturedId } =
		useRevisionedDocumentIdentity( {
			postId,
			postType,
			meta,
			featuredId,
		} );
	const numericFeaturedId = Number( displayFeaturedId ?? featuredMedia ) || 0;
	const needsCover = numericFeaturedId > 0;
	const needsIcon = Boolean( iconMeta );
	const iconNeedsImage = parseDocumentIcon( iconMeta )?.type === 'image';
	const propertiesCtx = useDocumentPropertiesContext();
	const isPropertiesResolving = Boolean( propertiesCtx?.isResolving );
	const needsProperties =
		! isPropertiesResolving && Boolean( propertiesCtx?.collectionId );
	const record = useDocumentRecord( postType, postId );
	const ownerBlockName = getCanvasOwnerBlockNameForRecord( record );
	const needsOwner = Boolean( ownerBlockName );
	const {
		record: coverMedia,
		isResolving: isResolvingCoverMedia,
		hasResolved: hasResolvedCoverMedia,
	} = useEntityRecord( 'root', 'media', numericFeaturedId, {
		enabled: needsCover,
	} );
	const src = coverSource( coverMedia );
	const { hasCover, hasIcon, hasTitle, hasProperties, hasOwner } = useSelect(
		( select ) => {
			const blocks = select( blockEditorStore ).getBlocks();
			return {
				hasCover: blocks.some(
					( block ) => block.name === DOCUMENT_COVER_BLOCK
				),
				hasIcon: blocks.some(
					( block ) => block.name === DOCUMENT_ICON_BLOCK
				),
				hasTitle: blocks.some(
					( block ) => block.name === POST_TITLE_BLOCK
				),
				hasProperties: blocks.some(
					( block ) => block.name === DOCUMENT_PROPERTIES_BLOCK
				),
				hasOwner: ownerBlockName
					? Boolean( findCanvasOwnerBlock( blocks, record, postId ) )
					: true,
			};
		},
		[ ownerBlockName, postId, record ]
	);
	const isCoverRecordReady =
		! needsCover ||
		Boolean( src ) ||
		( ! isResolvingCoverMedia && hasResolvedCoverMedia );
	const isEditorPostReady = useIsEditorPostReady( postType, postId );
	const areHeaderBlocksReady = areCanvasReadyRequirementsMet( {
		hasTitle,
		needsCover,
		hasCover,
		needsIcon,
		hasIcon,
		isCoverRecordReady,
		isPropertiesResolving,
		needsProperties,
		hasProperties,
		needsOwner,
		hasOwner,
		isOwnerContentReady: ownerContentReady,
		canRepairHeader:
			! isReadOnlyLifecycle && ( ! isLocked || isWaitingForLock ),
		isEditorPostReady,
	} );

	useLayoutEffect( () => {
		if ( ! areHeaderBlocksReady ) {
			return undefined;
		}

		let cancelled = false;
		async function signalReady() {
			if ( ( needsCover && src ) || iconNeedsImage ) {
				await waitForCriticalImages( canvasRootRef.current, src, {
					iconNeedsImage,
				} );
			}
			await afterNextPaint(
				canvasRootRef.current?.ownerDocument?.defaultView
			);
			if ( ! cancelled ) {
				onReady?.( postId, postType );
			}
		}
		signalReady();
		return () => {
			cancelled = true;
		};
	}, [
		areHeaderBlocksReady,
		canvasRootRef,
		featuredMedia,
		iconNeedsImage,
		needsCover,
		onReady,
		postId,
		postType,
		src,
	] );

	return null;
}

// core-data parses a post's blocks when it resolves the record and caches
// them by content. A record resolved before the editor chunk registered the
// block types caches an empty list, and the block editor keeps using it while
// the content is unchanged. Parse again once the block types exist; `blocks`
// is a transient edit, so this does not mark the post as changed.
function useRepairStaleParsedBlocks( postType, postId ) {
	const [ blocks ] = useEntityBlockEditor( 'postType', postType, {
		id: postId,
	} );
	const content = useSelect(
		( select ) => {
			const record = select( coreStore ).getEditedEntityRecord(
				'postType',
				postType,
				postId
			);
			return typeof record?.content === 'string' ? record.content : '';
		},
		[ postType, postId ]
	);
	const { editEntityRecord } = useDispatch( coreStore );

	useLayoutEffect( () => {
		if ( ! postId || blocks?.length || ! content ) {
			return;
		}
		const parsed = parse( content );
		if ( parsed.length === 0 ) {
			return;
		}
		editEntityRecord(
			'postType',
			postType,
			postId,
			{ blocks: parsed },
			{ undoIgnore: true }
		);
	}, [ blocks, content, editEntityRecord, postId, postType ] );
}

/**
 * Freezes every block of a frozen collection's canvas except the owner
 * data-view, which keeps its rows editable and locks its own schema and view
 * controls.
 *
 * @param {Object} props
 * @param {string} props.ownerBlockName Block name of the collection's owner block.
 */
function FrozenCollectionHeader( { ownerBlockName } ) {
	const ownerClientId = useSelect(
		( select ) =>
			select( blockEditorStore )
				.getBlocks()
				.find( ( block ) => block.name === ownerBlockName )?.clientId ??
			null,
		[ ownerBlockName ]
	);
	const { setBlockEditingMode, unsetBlockEditingMode } =
		useDispatch( blockEditorStore );

	useEffect( () => {
		setBlockEditingMode( '', 'disabled' );
		if ( ownerClientId ) {
			setBlockEditingMode( ownerClientId, 'default' );
		}
		return () => {
			unsetBlockEditingMode( '' );
			if ( ownerClientId ) {
				unsetBlockEditingMode( ownerClientId );
			}
		};
	}, [ ownerClientId, setBlockEditingMode, unsetBlockEditingMode ] );

	return null;
}

export default function EditorBody( {
	featuredMedia,
	isActive = true,
	isEditorSurfaceDisplayed = false,
	isDocumentCanvas = false,
	isLocked = false,
	isSurfaceFocusPending = false,
	showIdentityActions = true,
	postId,
	postType,
	extraStyles,
	surfaceFocusRequest = null,
	completeSurfaceFocus = null,
	onReady,
	onRestored,
} ) {
	useRepairStaleParsedBlocks( postType, postId );
	const baseStyles = useSelect(
		( select ) => select( editorStore ).getEditorSettings().styles,
		[]
	);
	const styles = useEditorBodyStyles(
		baseStyles,
		extraStyles,
		isDocumentCanvas
	);
	const { themeSupportsLayout, hasRootPaddingAwareAlignments } = useSelect(
		( select ) => {
			const settings = select( blockEditorStore ).getSettings();
			return {
				themeSupportsLayout: settings.supportsLayout,
				hasRootPaddingAwareAlignments:
					settings.__experimentalFeatures
						?.useRootPaddingAwareAlignments,
			};
		},
		[]
	);
	const canvasLayout = useCanvasLayout( themeSupportsLayout );
	const canvasClassName = [
		'wp-block-post-content',
		themeSupportsLayout ? 'is-layout-constrained' : 'is-layout-flow',
		hasRootPaddingAwareAlignments ? 'has-global-padding' : '',
	]
		.filter( Boolean )
		.join( ' ' );
	const blockCanvasRef = useRef( null );
	const mobileToolbarRef = useRef( null );
	// The canvas iframe outlives a document switch, so without this the next
	// document opens at the scroll position the previous one was left at.
	useLayoutEffect( () => {
		blockCanvasRef.current
			?.querySelector( 'iframe' )
			?.contentWindow?.scrollTo( 0, 0 );
	}, [ postId ] );
	const [ readyOwnerKey, setReadyOwnerKey ] = useState( null );
	const readOnlyState = useSelect( selectCurrentPostReadOnlyState, [] );
	const isRevisionsMode = useSelect(
		( select ) =>
			unlock( select( editorStore ) ).isRevisionsMode?.() ?? false,
		[]
	);
	const record = useDocumentRecord( postType, postId );
	const ownerBlockName = getCanvasOwnerBlockNameForRecord( record );
	useBlockDropCopy(
		blockCanvasRef,
		( blocks ) =>
			getHeaderEndIndex( blocks, ownerBlockName, record, postId ) + 1
	);
	// A frozen collection keeps its header, schema and views, but its rows
	// stay editable, so the canvas stays live and only the header is frozen.
	const isFrozenCollection =
		readOnlyState === READ_ONLY_FROZEN && Boolean( ownerBlockName );
	const isCanvasDisabled =
		( readOnlyState !== null && ! isFrozenCollection ) || isLocked;
	// A revision is a preview, so header repairs and surface focus treat it as
	// read-only. The canvas skips the Disabled wrapper, which would keep its
	// text from being selected: the editor renders the block list in preview
	// mode, and VersionSelectionGuard keeps blocks unselected.
	const isReadOnly = isCanvasDisabled || isRevisionsMode;
	const ownerKey = ownerBlockName ? `${ postType }:${ postId }` : null;
	const ownerContentReady = ! ownerKey || readyOwnerKey === ownerKey;
	const signalCollectionReady = useCallback(
		( collectionId ) => {
			if ( Number( collectionId ) === Number( postId ) ) {
				setReadyOwnerKey( ownerKey );
			}
		},
		[ ownerKey, postId ]
	);
	const canvasReadySignals = useMemo(
		() => ( {
			signalCollectionReady,
			surfaceFocusRequest,
			isEditorSurfaceDisplayed,
			isSurfaceFocusPending,
			isSurfaceFocusReadOnly: isReadOnly,
			completeSurfaceFocus,
		} ),
		[
			completeSurfaceFocus,
			isEditorSurfaceDisplayed,
			isReadOnly,
			isSurfaceFocusPending,
			signalCollectionReady,
			surfaceFocusRequest,
		]
	);
	const shouldUseHeaderAwareAppender = useSelect(
		( select ) => {
			if ( ownerBlockName ) {
				return false;
			}
			const blocks = select( blockEditorStore ).getBlocks();
			return (
				blocks.length > 0 &&
				blocks.every( ( block ) =>
					isHeaderChromeBlock( block, ownerBlockName, record, postId )
				)
			);
		},
		[ ownerBlockName, postId, record ]
	);
	const renderAppender =
		shouldUseHeaderAwareAppender && ! isReadOnly
			? () => (
					<HeaderAwareRootAppender
						ownerBlockName={ ownerBlockName }
						postId={ postId }
						record={ record }
					/>
			  )
			: undefined;

	const isNarrow = useViewportMatch( 'medium', '<' );
	// A collection's body is its view, which brings its own controls.
	const hasMobileToolbar =
		isNarrow && isActive && ! isReadOnly && ! ownerBlockName;
	const blockCanvas = (
		<CanvasReadyProvider value={ canvasReadySignals }>
			{ hasMobileToolbar ? (
				<MobileBlockToolbar barRef={ mobileToolbarRef } />
			) : null }
			<div
				className="cortext-canvas__block-canvas"
				ref={ blockCanvasRef }
			>
				<BlockCanvas height="100%" styles={ styles }>
					<>
						{ /* First, so the rest mounts in a themed canvas. */ }
						<BlockCanvasTheme />
						<RevisionDiffStyles />
						{ isRevisionsMode && <VersionSelectionGuard /> }
						{ ! isReadOnly && <PasteAsMenu /> }
						{ ! isReadOnly && isActive && (
							<NotionPaste
								key={ postId }
								postId={ postId }
								getBodyStart={
									ownerBlockName ? null : getBodyStart
								}
							/>
						) }
						{ showIdentityActions ? (
							<DocumentIdentityActions
								isLocked={ isReadOnly }
								postId={ postId }
								postType={ postType }
							/>
						) : null }
						{ ownerBlockName ? <CollectionBlockTypes /> : null }
						<EnsureHeaderBlocks
							isLocked={ isReadOnly }
							isRevisionsMode={ isRevisionsMode }
							postId={ postId }
							postType={ postType }
						/>
						<OpenEditor postId={ postId } />
						<HideHeaderBlockKebab
							postId={ postId }
							postType={ postType }
						/>
						<ProtectedBlockShortcutGuard
							postId={ postId }
							postType={ postType }
							canvasRootRef={ blockCanvasRef }
						/>
						<TitleEnter
							postId={ postId }
							postType={ postType }
							canvasRootRef={ blockCanvasRef }
						/>
						{ isFrozenCollection && (
							<FrozenCollectionHeader
								ownerBlockName={ ownerBlockName }
							/>
						) }
						<HeaderPrefixToolbarGuard
							isActive={ isActive }
							isLocked={ isReadOnly || isFrozenCollection }
							postId={ postId }
							postType={ postType }
							toolbarRootRef={
								hasMobileToolbar
									? mobileToolbarRef
									: blockCanvasRef
							}
						/>
						<div
							className={ [
								'cortext-canvas__editor',
								ownerBlockName
									? 'cortext-canvas__editor--owner'
									: '',
							]
								.filter( Boolean )
								.join( ' ' ) }
						>
							<BlockList
								className={ canvasClassName }
								layout={ canvasLayout }
								renderAppender={ renderAppender }
							/>
						</div>
						<DocumentSurfaceFocusEffect
							isActive={ isActive }
							isEditorSurfaceDisplayed={
								isEditorSurfaceDisplayed
							}
							isReadOnly={ isReadOnly }
							isSurfaceFocusPending={ isSurfaceFocusPending }
							postId={ postId }
							ownerBlockName={ ownerBlockName }
							record={ record }
							canvasRootRef={ blockCanvasRef }
							surfaceFocusRequest={ surfaceFocusRequest }
							completeSurfaceFocus={ completeSurfaceFocus }
						/>
						<CanvasReadyEffect
							// `NotionPaste` has the plain id as its key.
							key={ `ready-${ postId }` }
							featuredMedia={ featuredMedia }
							postId={ postId }
							postType={ postType }
							canvasRootRef={ blockCanvasRef }
							ownerContentReady={ ownerContentReady }
							isReadOnlyLifecycle={ readOnlyState !== null }
							isLocked={ isLocked }
							onReady={ onReady }
						/>
					</>
				</BlockCanvas>
			</div>
		</CanvasReadyProvider>
	);

	return (
		<div className="cortext-canvas__visual">
			{ ( readOnlyState === READ_ONLY_TRASHED ||
				readOnlyState === READ_ONLY_ARCHIVED ) && (
				<LifecycleNotice
					state={
						readOnlyState === READ_ONLY_TRASHED ? TRASH : ARCHIVED
					}
					postId={ postId }
					postType={ postType }
					onRestored={ onRestored }
				/>
			) }
			{ /* Always mounted, so locking and unlocking keep the canvas iframe
			and its selection. `display: contents` leaves the canvas layout
			to the surrounding flex containers. */ }
			<Disabled
				isDisabled={ isCanvasDisabled }
				className="cortext-canvas__locked"
				style={ CANVAS_LOCK_STYLE }
			>
				{ blockCanvas }
			</Disabled>
		</div>
	);
}
