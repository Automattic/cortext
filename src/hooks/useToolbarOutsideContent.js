/**
 * WordPress dependencies
 */
import { store as blockEditorStore } from '@wordpress/block-editor';
import { useRefEffect } from '@wordpress/compose';
import { useDispatch, useSelect } from '@wordpress/data';
import {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from '@wordpress/element';
import { useShortcut } from '@wordpress/keyboard-shortcuts';

/**
 * Internal dependencies
 */
import { unlock } from '../lock-unlock';

// What a press is meant for, even when it can't take focus, like the edge of
// a cell or an empty day. A press anywhere else in the block is on the block.
const CONTENT_SELECTOR =
	'a, button, input, textarea, select, label, [contenteditable="true"], [role="button"], [role="tab"], [role="row"], tr, .cortext-board__card, .cortext-calendar__week';
// Where Escape already has a job: a field, an open menu's button, or a handle
// that is moving something.
const OWN_ESCAPE_SELECTOR =
	'input:not([type="checkbox"]), textarea, select, [contenteditable="true"], .cortext-editable-cell__overlay, [aria-expanded="true"], [class*="drag-handle"], [class*="card-handle"]';
// The editor's list of blocks, where picking a block is picking it whole.
const LIST_VIEW_SELECTOR = '.block-editor-list-view-leaf';
const TOOLBAR_SELECTOR = '.block-editor-block-contextual-toolbar';

/**
 * Hides a block's floating toolbar while someone works inside the block, and
 * shows it when the block itself is selected.
 *
 * The toolbar sits right above its block, so on a collection it covers the
 * title or the text before it. Escape moves from the content to the block,
 * and the shortcut for the toolbar works from both.
 *
 * @param {string}  clientId  The block.
 * @param {boolean} isEnabled Whether the block has content to work in.
 * @return {Function} Ref callback for the block's wrapper.
 */
export default function useToolbarOutsideContent( clientId, isEnabled ) {
	const wrapperRef = useRef( null );
	const [ isInContent, setIsInContent ] = useState( false );
	const isInContentRef = useRef( false );
	isInContentRef.current = isInContent;
	const { isSelected, isHidden, hasFixedToolbar } = useSelect(
		( select ) => {
			const store = unlock( select( blockEditorStore ) );
			return {
				isSelected: store.isBlockSelected( clientId ),
				isHidden: store.isBlockInterfaceHidden(),
				hasFixedToolbar: store.getSettings().hasFixedToolbar,
			};
		},
		[ clientId ]
	);
	const { hideBlockInterface, showBlockInterface } = unlock(
		useDispatch( blockEditorStore )
	);
	// When a command or a list selects the block, the editor then moves focus
	// to the first field inside it, and that's still the whole block. Focus
	// that was already inside is someone's own, and it's what selected it.
	const isBeingSelectedRef = useRef( false );
	useLayoutEffect( () => {
		if ( ! isSelected ) {
			return undefined;
		}
		const wrapper = wrapperRef.current;
		isBeingSelectedRef.current = ! wrapper?.contains(
			wrapper.ownerDocument.activeElement
		);
		const timeout = setTimeout( () => {
			isBeingSelectedRef.current = false;
		} );
		return () => {
			clearTimeout( timeout );
			isBeingSelectedRef.current = false;
			setIsInContent( false );
		};
	}, [ isSelected ] );
	const shouldHide = isEnabled && isSelected && isInContent;

	useLayoutEffect( () => {
		if ( shouldHide ) {
			return () => showBlockInterface();
		}
		return undefined;
	}, [ shouldHide, showBlockInterface ] );
	// Apart from the cleanup above, so that another collection letting go of
	// the toolbar later than this one hides it doesn't bring it back.
	useLayoutEffect( () => {
		if ( shouldHide && ! isHidden ) {
			hideBlockInterface();
		}
	}, [ shouldHide, isHidden, hideBlockInterface ] );

	useEffect( () => {
		if ( ! shouldHide ) {
			return undefined;
		}
		const onFocusIn = ( event ) => {
			if ( event.target.closest?.( LIST_VIEW_SELECTOR ) ) {
				setIsInContent( false );
			}
		};
		document.addEventListener( 'focusin', onFocusIn );
		return () => document.removeEventListener( 'focusin', onFocusIn );
	}, [ shouldHide ] );

	// WordPress listens for this shortcut in the toolbar, which isn't there
	// while it's hidden. A toolbar fixed to the top always is.
	const [ isToolbarRequested, setIsToolbarRequested ] = useState( false );
	useShortcut(
		'core/block-editor/focus-toolbar',
		( event ) => {
			// The canvas sends its keys on from its frame, so the event
			// doesn't say where in the canvas it came from.
			const { ownerDocument } = wrapperRef.current;
			if (
				ownerDocument.hasFocus() &&
				wrapperRef.current.contains( ownerDocument.activeElement )
			) {
				event.preventDefault();
				setIsInContent( false );
				setIsToolbarRequested( true );
			}
		},
		{ isDisabled: ! shouldHide || hasFixedToolbar }
	);
	useLayoutEffect( () => {
		if ( ! isToolbarRequested || isHidden ) {
			return undefined;
		}
		const focusToolbar = () => {
			const control = document.querySelector(
				`${ TOOLBAR_SELECTOR } button:not([disabled])`
			);
			control?.focus();
			return Boolean( control );
		};
		const stop = () => setIsToolbarRequested( false );
		if ( focusToolbar() ) {
			stop();
			return undefined;
		}
		const observer = new window.MutationObserver( () => {
			if ( focusToolbar() ) {
				stop();
			}
		} );
		observer.observe( document.body, { childList: true, subtree: true } );
		return () => observer.disconnect();
	}, [ isToolbarRequested, isHidden ] );

	return useRefEffect(
		( node ) => {
			if ( ! isEnabled ) {
				return undefined;
			}
			wrapperRef.current = node;
			// A press on something that can't take focus gives it to the
			// block, right after the press.
			let isPressing = false;
			let timeout;
			const onMouseDown = ( event ) => {
				isPressing = true;
				clearTimeout( timeout );
				timeout = setTimeout( () => {
					isPressing = false;
				} );
				setIsInContent(
					Boolean( event.target.closest?.( CONTENT_SELECTOR ) )
				);
			};
			const onFocusIn = ( event ) => {
				if ( event.target !== node ) {
					if ( ! isBeingSelectedRef.current ) {
						setIsInContent( true );
					}
				} else if ( ! isPressing ) {
					setIsInContent( false );
				}
			};
			const onKeyDown = ( event ) => {
				if (
					event.key !== 'Escape' ||
					event.altKey ||
					event.ctrlKey ||
					event.metaKey ||
					event.shiftKey ||
					event.target.closest?.( OWN_ESCAPE_SELECTOR )
				) {
					return;
				}
				if ( event.target !== node ) {
					event.preventDefault();
					node.focus( { preventScroll: true } );
				} else if ( isInContentRef.current ) {
					event.preventDefault();
					setIsInContent( false );
				}
			};
			node.addEventListener( 'mousedown', onMouseDown, true );
			node.addEventListener( 'focusin', onFocusIn );
			node.addEventListener( 'keydown', onKeyDown );
			return () => {
				clearTimeout( timeout );
				node.removeEventListener( 'mousedown', onMouseDown, true );
				node.removeEventListener( 'focusin', onFocusIn );
				node.removeEventListener( 'keydown', onKeyDown );
				wrapperRef.current = null;
			};
		},
		[ isEnabled ]
	);
}
