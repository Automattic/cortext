import { store as blockEditorStore } from '@wordpress/block-editor';
import { Button, NavigableMenu } from '@wordpress/components';
import { useInstanceId, useReducedMotion } from '@wordpress/compose';
import { useSelect } from '@wordpress/data';
import { useEffect, useMemo, useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { getDocumentHeadings } from '../documents/headings';
import { findCanvasFrame } from './canvasFrame';
import './OutlineRail.scss';

const OPEN_DELAY_MS = 150;
const CLOSE_DELAY_MS = 200;
// The rail needs this much free space to the right of the text column.
const MIN_ROOM_PX = 48;
// A heading becomes the current one once it reaches this part of the canvas.
const CURRENT_LINE_RATIO = 0.3;
// Room left above a heading the canvas scrolls to.
const SCROLL_MARGIN_PX = 24;

/**
 * Follows the canvas iframe as it scrolls and resizes: which heading the
 * reader is in, and whether the margin next to the text fits the rail.
 *
 * @param {import('react').RefObject<HTMLElement>} railRef  The rail's wrapper.
 * @param {Array<Object>}                          headings From getDocumentHeadings.
 * @return {{ currentId: ?string, hasRoom: boolean }} Canvas state.
 */
function useCanvasPosition( railRef, headings ) {
	// The rail mounts only once there are two headings; attach then.
	const isShown = headings.length >= 2;
	const [ currentId, setCurrentId ] = useState( null );
	const [ hasRoom, setHasRoom ] = useState( false );
	// The iframe swaps its document when it loads; reattach to the new one.
	const [ frameLoads, setFrameLoads ] = useState( 0 );

	useEffect( () => {
		const iframe = findCanvasFrame( railRef.current );
		if ( ! iframe ) {
			return undefined;
		}
		const onLoad = () => setFrameLoads( ( count ) => count + 1 );
		iframe.addEventListener( 'load', onLoad );
		return () => iframe.removeEventListener( 'load', onLoad );
	}, [ railRef, isShown ] );

	useEffect( () => {
		const win = findCanvasFrame( railRef.current )?.contentWindow;
		if ( ! win ) {
			return undefined;
		}
		let frame = null;
		const update = () => {
			frame = null;
			const doc = win.document;
			const column =
				doc.querySelector( '.wp-block-post-title' ) ??
				doc.getElementById( `block-${ headings[ 0 ]?.clientId }` );
			setHasRoom(
				!! column &&
					doc.documentElement.clientWidth -
						column.getBoundingClientRect().right >=
						MIN_ROOM_PX
			);

			// Above the first heading the reader isn't in any section yet.
			const line = win.innerHeight * CURRENT_LINE_RATIO;
			let current = null;
			for ( const heading of headings ) {
				const element = doc.getElementById(
					`block-${ heading.clientId }`
				);
				if ( element && element.getBoundingClientRect().top <= line ) {
					current = heading.clientId;
				}
			}
			// A short last section can't scroll its heading up to the line;
			// at the bottom of the document, that's the section in view.
			const root = doc.documentElement;
			if (
				win.scrollY > 0 &&
				win.scrollY + win.innerHeight >= root.scrollHeight - 1
			) {
				current = headings.at( -1 )?.clientId ?? current;
			}
			setCurrentId( current );
		};
		const schedule = () => {
			if ( frame === null ) {
				frame = win.requestAnimationFrame( update );
			}
		};

		schedule();
		win.addEventListener( 'scroll', schedule, { passive: true } );
		win.addEventListener( 'resize', schedule );
		return () => {
			win.removeEventListener( 'scroll', schedule );
			win.removeEventListener( 'resize', schedule );
			if ( frame !== null ) {
				win.cancelAnimationFrame( frame );
			}
		};
	}, [ railRef, headings, frameLoads ] );

	return { currentId, hasRoom };
}

/**
 * A thin line per heading on the canvas's right edge. Hovering it, or opening
 * it from the keyboard, shows the headings; picking one scrolls the canvas
 * to it without selecting the block.
 */
export default function OutlineRail() {
	const railRef = useRef();
	const buttonRef = useRef();
	const timer = useRef();
	const [ isOpen, setIsOpen ] = useState( false );
	const cardId = useInstanceId( OutlineRail, 'cortext-outline-rail-card' );
	const isReducedMotion = useReducedMotion();

	const blocks = useSelect(
		( select ) => select( blockEditorStore ).getBlocks(),
		[]
	);
	// Every edit gives new blocks; keep the same headings array until the
	// outline itself changes, so the rail doesn't follow the canvas anew on
	// each keystroke.
	const outline = useMemo(
		() => JSON.stringify( getDocumentHeadings( blocks ) ),
		[ blocks ]
	);
	const headings = useMemo( () => JSON.parse( outline ), [ outline ] );
	const { currentId, hasRoom } = useCanvasPosition( railRef, headings );

	useEffect( () => () => clearTimeout( timer.current ), [] );

	// A card opened from the keyboard stays open when the pointer leaves it;
	// one opened by hovering or clicking closes with the pointer.
	const isKeyboardOpen = useRef( false );
	const openAfter = ( delay ) => {
		isKeyboardOpen.current = false;
		clearTimeout( timer.current );
		timer.current = setTimeout( () => setIsOpen( true ), delay );
	};
	const closeAfter = ( delay ) => {
		clearTimeout( timer.current );
		timer.current = setTimeout( () => setIsOpen( false ), delay );
	};
	const close = ( { returnFocus = false } = {} ) => {
		clearTimeout( timer.current );
		setIsOpen( false );
		if ( returnFocus ) {
			buttonRef.current?.focus();
		}
	};

	// Scroll the iframe's own window: scrollIntoView would also scroll the
	// admin page around it and push the top bar out of view.
	const scrollTo = ( clientId ) => {
		const win = findCanvasFrame( railRef.current )?.contentWindow;
		const element = win?.document.getElementById( `block-${ clientId }` );
		if ( ! element ) {
			return;
		}
		win.scrollTo( {
			top:
				element.getBoundingClientRect().top +
				win.scrollY -
				SCROLL_MARGIN_PX,
			behavior: isReducedMotion ? 'auto' : 'smooth',
		} );
	};

	// Opening from the keyboard moves focus to the heading the reader is in.
	const shouldFocusCard = useRef( false );
	useEffect( () => {
		if ( ! isOpen || ! shouldFocusCard.current ) {
			return;
		}
		shouldFocusCard.current = false;
		const card = railRef.current?.querySelector(
			'.cortext-outline-rail__card'
		);
		(
			card?.querySelector( '[aria-current="location"]' ) ??
			card?.querySelector( 'button' )
		)?.focus();
	}, [ isOpen ] );

	if ( headings.length < 2 ) {
		return null;
	}

	return (
		// Hover only adds a shortcut to the card; the rail's button opens it
		// from the keyboard, and Escape inside the card closes it.
		// eslint-disable-next-line jsx-a11y/no-static-element-interactions
		<div
			ref={ railRef }
			className="cortext-outline-rail"
			hidden={ ! hasRoom }
			onMouseEnter={ () => openAfter( OPEN_DELAY_MS ) }
			onMouseLeave={ () => {
				if ( ! isKeyboardOpen.current ) {
					closeAfter( CLOSE_DELAY_MS );
				}
			} }
			onBlur={ ( event ) => {
				if ( ! railRef.current?.contains( event.relatedTarget ) ) {
					close();
				}
			} }
			onKeyDown={ ( event ) => {
				if ( event.key === 'Escape' && isOpen ) {
					event.stopPropagation();
					close( { returnFocus: true } );
				}
			} }
		>
			<Button
				ref={ buttonRef }
				className="cortext-outline-rail__lines"
				label={ __( 'Outline', 'cortext' ) }
				showTooltip={ false }
				aria-expanded={ isOpen }
				aria-controls={ isOpen ? cardId : undefined }
				onClick={ ( event ) => {
					if ( isOpen ) {
						close();
						return;
					}
					// A click from Enter or Space has no pointer details.
					const isFromKeyboard = event.detail === 0;
					isKeyboardOpen.current = isFromKeyboard;
					shouldFocusCard.current = isFromKeyboard;
					clearTimeout( timer.current );
					setIsOpen( true );
				} }
			>
				{ headings.map( ( heading ) => (
					<span
						key={ heading.clientId }
						aria-hidden="true"
						className={ [
							'cortext-outline-rail__line',
							`is-level-${ Math.min( heading.level, 4 ) }`,
							heading.clientId === currentId && 'is-current',
						]
							.filter( Boolean )
							.join( ' ' ) }
					/>
				) ) }
			</Button>
			{ isOpen && (
				<NavigableMenu
					id={ cardId }
					className="cortext-outline-rail__card"
					aria-label={ __( 'Outline', 'cortext' ) }
					orientation="vertical"
				>
					{ headings.map( ( heading ) => (
						<Button
							key={ heading.clientId }
							role="menuitem"
							className="cortext-outline-rail__item"
							style={ {
								'--cortext-outline-indent': Math.max(
									heading.level - 2,
									0
								),
							} }
							aria-current={
								heading.clientId === currentId
									? 'location'
									: undefined
							}
							onClick={ () => scrollTo( heading.clientId ) }
						>
							{ heading.text }
						</Button>
					) ) }
				</NavigableMenu>
			) }
		</div>
	);
}
