import { speak } from '@wordpress/a11y';
import { createSlotFill } from '@wordpress/components';
import { useReducedMotion } from '@wordpress/compose';
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';

import { findCanvasFrame } from './canvasFrame';
import { useDocumentEditedInfo } from './DocumentEditedInfo';
import { isCreationRevision } from './RevisionHistoryList';
import RevisionArrows from './RevisionArrows';
import RevisionSteps, { useOpenVersion } from './RevisionSteps';
import {
	areSameStops,
	collectRevisionStops,
	isStopInView,
	scrollToStop,
} from './revisionStops';
import useCloseWatcher from '../hooks/useCloseWatcher';
import usePhoneScreen, { usePhoneOnItsSide } from '../hooks/usePhoneScreen';
import {
	useRevisionControls,
	useRevisionedDocumentIdentity,
} from '../hooks/useRevisions';
import { revisionDayAndTime } from '../utils/revisionDate';
import { titleLabelIn } from '../documents/titleProperty';
import { useDocumentPropertiesContext } from './DocumentPropertiesContext';

// On a phone on its side the bar sits in the top bar, as the document has no
// height to spare.
const { Fill, Slot } = createSlotFill( 'CortextRevisionBar' );
export const RevisionBarSlot = Slot;

// The changes of a version show up in a few steps, and a reader going through
// versions only needs to hear the last one.
const SPEAK_DELAY_MS = 300;

const DOUBLE_TAP_MS = 300;

// How long the canvas takes to settle after the list folds or a scroll ends.
const SETTLE_MS = 300;

// How much of the canvas the bar covers: nothing when it's in the top bar.
function coveredHeight( frame, bar ) {
	const canvas = frame.getBoundingClientRect();
	const top = bar?.getBoundingClientRect().top;
	return top > canvas.top ? Math.max( 0, canvas.bottom - top ) : 0;
}

/**
 * The changes the canvas marks in the open version, and which one the reader
 * is at. The canvas opens at the first one, and stays there while the version
 * is still loading, until the reader moves.
 *
 * @param {import('react').RefObject<HTMLElement>} anchorRef  An element beside the canvas.
 * @param {import('react').RefObject<HTMLElement>} coverRef   What covers the end of the canvas.
 * @param {Object}                                 version    The version's `revisionId`, and whether it changed the
 *                                                            title, the icon and the cover.
 * @param {boolean}                                isListOpen Whether the list of versions is open.
 * @return {{ stops: ?Array, index: number, goTo: Function }} The changes, or
 *         null until they're on screen.
 */
function useRevisionStops( anchorRef, coverRef, version, isListOpen ) {
	const { revisionId, titleChanged, titleLabel, iconChanged, coverChanged } =
		version;
	// The stops of the version before stay out while this one loads.
	const [ found, setFound ] = useState( {} );
	const stops = found.revisionId === revisionId ? found.stops : null;
	const [ wantedIndex, setIndex ] = useState( 0 );
	const index = Math.min(
		wantedIndex,
		Math.max( 0, stops?.length - 1 || 0 )
	);
	const hasReaderMoved = useRef( false );
	const isReducedMotion = useReducedMotion();

	const show = useCallback(
		( stop, behavior ) => {
			const frame = findCanvasFrame( anchorRef.current );
			if ( frame?.contentWindow && stop ) {
				scrollToStop( frame.contentWindow, stop, {
					covered: coveredHeight( frame, coverRef.current ),
					behavior,
				} );
			}
		},
		[ anchorRef, coverRef ]
	);

	useLayoutEffect( () => {
		hasReaderMoved.current = false;
		setIndex( 0 );
	}, [ revisionId ] );

	const showCurrentRef = useRef();
	showCurrentRef.current = () => {
		if ( ! hasReaderMoved.current ) {
			show( stops?.[ index ], 'instant' );
		}
	};
	useEffect( () => showCurrentRef.current(), [ stops ] );

	useEffect( () => {
		const win = findCanvasFrame( anchorRef.current )?.contentWindow;
		if ( ! win ) {
			return undefined;
		}
		const canvas = win.document;
		let frame = null;
		const update = () => {
			frame = null;
			// RevisionDiffStyles says which version the marks are for.
			const next =
				canvas.documentElement.dataset.cortextChanges ===
				String( revisionId )
					? collectRevisionStops( canvas, {
							titleChanged,
							titleLabel,
							iconChanged,
							coverChanged,
					  } )
					: null;
			setFound( ( current ) =>
				current.revisionId === revisionId &&
				areSameStops( current.stops, next )
					? current
					: { revisionId, stops: next }
			);
			// Images above it may have moved it.
			showCurrentRef.current();
		};
		const schedule = () => {
			frame ??= window.requestAnimationFrame( update );
		};
		const onReaderMove = () => {
			hasReaderMoved.current = true;
		};
		const marks = new window.MutationObserver( schedule );
		marks.observe( canvas.documentElement, {
			attributeFilter: [ 'class', 'data-cortext-changes' ],
			childList: true,
			subtree: true,
		} );
		const size = new window.ResizeObserver( schedule );
		size.observe( canvas.body );
		const moves = [ 'touchmove', 'wheel', 'keydown', 'mousedown' ];
		moves.forEach( ( type ) =>
			win.addEventListener( type, onReaderMove, { passive: true } )
		);
		schedule();
		return () => {
			marks.disconnect();
			size.disconnect();
			moves.forEach( ( type ) =>
				win.removeEventListener( type, onReaderMove )
			);
			window.cancelAnimationFrame( frame );
		};
	}, [
		anchorRef,
		revisionId,
		titleChanged,
		titleLabel,
		iconChanged,
		coverChanged,
	] );

	// With several, the canvas sets the one the reader is at apart.
	useEffect( () => {
		if ( ! ( stops?.length > 1 ) ) {
			return undefined;
		}
		stops.forEach( ( stop, position ) =>
			stop.elements.forEach( ( element ) => {
				element.dataset.cortextChange =
					position === index ? 'current' : 'other';
			} )
		);
		return () =>
			stops.forEach( ( stop ) =>
				stop.elements.forEach( ( element ) => {
					delete element.dataset.cortextChange;
				} )
			);
	}, [ stops, index ] );

	const goTo = ( next ) => {
		hasReaderMoved.current = false;
		setIndex( next );
		show( stops[ next ], isReducedMotion ? 'instant' : 'smooth' );
	};

	// The list of versions covers half the screen; what the reader was looking
	// at stays in view.
	const keepInViewRef = useRef();
	keepInViewRef.current = () => {
		const stop = stops?.[ index ];
		if ( ! stop ) {
			return;
		}
		const { innerHeight } = findCanvasFrame(
			anchorRef.current
		).contentWindow;
		const { top, bottom } = stop.elements[ 0 ].getBoundingClientRect();
		if ( bottom > innerHeight && top > 0 && top < window.innerHeight ) {
			show( stop, 'instant' );
		}
	};
	useEffect( () => {
		const win = findCanvasFrame( anchorRef.current )?.contentWindow;
		if ( ! isListOpen || ! win ) {
			return undefined;
		}
		// Only as it opens: afterwards the reader scrolls freely.
		const onResize = () => keepInViewRef.current();
		win.addEventListener( 'resize', onResize, { once: true } );
		return () => win.removeEventListener( 'resize', onResize );
	}, [ anchorRef, isListOpen ] );

	return { stops, index, goTo };
}

// What a tap sends, besides the touches that scroll.
const TAP_EVENTS = [
	'pointerdown',
	'pointerup',
	'mousedown',
	'mouseup',
	'click',
	'dblclick',
];

/**
 * While the list of versions is open, a tap anywhere on the document folds it
 * and does nothing else: no link opens and nothing takes focus. The browser
 * tells a tap from a scroll.
 *
 * @param {import('react').RefObject<HTMLElement>} anchorRef  An element beside the canvas.
 * @param {boolean}                                isListOpen Whether the list is open.
 * @param {Function}                               onTap      Folds it.
 */
function useDocumentTap( anchorRef, isListOpen, onTap ) {
	const isListOpenRef = useRef( isListOpen );
	isListOpenRef.current = isListOpen;
	useEffect( () => {
		const win = findCanvasFrame( anchorRef.current )?.contentWindow;
		if ( ! isListOpen || ! win ) {
			return undefined;
		}
		const onEvent = ( event ) => {
			event.preventDefault();
			event.stopImmediatePropagation();
			if ( event.type === 'click' && isListOpenRef.current ) {
				onTap();
			}
		};
		TAP_EVENTS.forEach( ( type ) =>
			win.addEventListener( type, onEvent, true )
		);
		// An embed would keep its taps to itself.
		const style = win.document.createElement( 'style' );
		style.textContent = 'iframe { pointer-events: none; }';
		win.document.head.append( style );
		return () => {
			style.remove();
			// The second half of a double tap comes with the list on its way out.
			setTimeout(
				() =>
					TAP_EVENTS.forEach( ( type ) =>
						win.removeEventListener( type, onEvent, true )
					),
				DOUBLE_TAP_MS
			);
		};
	}, [ anchorRef, isListOpen, onTap ] );
}

/**
 * Whether the way between changes is needed: one of them has been out of
 * sight since the version opened. It stays then, so it doesn't go from under
 * a finger or take focus with it.
 *
 * @param {import('react').RefObject<HTMLElement>} anchorRef  An element beside the canvas.
 * @param {import('react').RefObject<HTMLElement>} coverRef   What covers the end of the canvas.
 * @param {?Array}                                 stops      The version's changes.
 * @param {number}                                 revisionId The version.
 * @param {boolean}                                isListOpen Whether the list of versions is open.
 * @return {boolean} Whether to show it.
 */
function useHasDistantStops(
	anchorRef,
	coverRef,
	stops,
	revisionId,
	isListOpen
) {
	const [ distantId, setDistantId ] = useState( null );
	const isDistant = distantId === revisionId;
	useEffect( () => {
		const frame = findCanvasFrame( anchorRef.current );
		const win = frame?.contentWindow;
		if ( ! win || isListOpen || isDistant || ! ( stops?.length > 1 ) ) {
			return undefined;
		}
		const check = () => {
			const covered = coveredHeight( frame, coverRef.current );
			if (
				stops.some( ( stop ) => ! isStopInView( win, stop, covered ) )
			) {
				setDistantId( revisionId );
			}
		};
		let timer;
		const schedule = () => {
			clearTimeout( timer );
			timer = setTimeout( check, SETTLE_MS );
		};
		schedule();
		win.addEventListener( 'scroll', schedule, { passive: true } );
		win.addEventListener( 'resize', schedule );
		return () => {
			clearTimeout( timer );
			win.removeEventListener( 'scroll', schedule );
			win.removeEventListener( 'resize', schedule );
		};
	}, [ anchorRef, coverRef, isDistant, isListOpen, revisionId, stops ] );
	return isDistant && stops?.length > 1;
}

/**
 * What the open version changed, for the bar that goes through it. The canvas
 * opens at the first change, and a screen reader hears how many there are and
 * then each one the reader goes to.
 *
 * @param {Object}                                 args
 * @param {number}                                 args.postId     Document ID.
 * @param {string}                                 args.postType   Document post type.
 * @param {import('react').RefObject<HTMLElement>} args.anchorRef  An element beside the canvas.
 * @param {import('react').RefObject<HTMLElement>} args.coverRef   What covers the end of the canvas.
 * @param {boolean}                                args.isListOpen Whether the list of versions covers the canvas.
 * @return {Object} The `version`, what sets it apart as a `note`, its `stops`,
 *                  the `index` of the one the reader is at, and `goTo`.
 */
export function useVersionChanges( {
	postId,
	postType,
	anchorRef,
	coverRef,
	isListOpen,
} ) {
	const { currentRevisionId, isShowingRevisionDiff } = useRevisionControls( {
		postId,
		postType,
	} );
	const {
		currentRevision,
		previousRevision,
		featuredMediaChanged,
		iconChanged,
		titleChanged,
	} = useRevisionedDocumentIdentity( { postId, postType } );
	const created = useDocumentEditedInfo( postId )?.created;
	const properties = useDocumentPropertiesContext();
	const { stops, index, goTo } = useRevisionStops(
		anchorRef,
		coverRef,
		{
			revisionId: currentRevisionId,
			titleChanged,
			titleLabel: titleLabelIn( properties?.fields ),
			iconChanged,
			coverChanged: featuredMediaChanged,
		},
		isListOpen
	);

	const version = useOpenVersion( { postId, postType } );
	const isCreation = isCreationRevision( currentRevision, created );
	const hasNoChanges = Boolean( previousRevision ) && stops?.length === 0;
	let note;
	if ( hasNoChanges ) {
		note = __( 'No changes', 'cortext' );
	} else if ( version?.isCurrent ) {
		note = __( 'Current', 'cortext' );
	} else if ( isCreation ) {
		note = __( 'Created', 'cortext' );
	}

	// A screen reader hears what the marks in the canvas show: how many changes
	// the version has as it opens, and then each one the reader goes to.
	let summary;
	let change;
	if ( ! isShowingRevisionDiff ) {
		summary = __( 'Changes hidden', 'cortext' );
	} else if ( ! previousRevision ) {
		summary = isCreation
			? __( 'First version', 'cortext' )
			: __( 'Oldest version kept', 'cortext' );
	} else if ( hasNoChanges ) {
		summary = note;
	} else if ( stops ) {
		summary = sprintf(
			/* translators: %d: how many changes a version has. */
			_n( '%d change', '%d changes', stops.length, 'cortext' ),
			stops.length
		);
		change = sprintf(
			/* translators: 1: what changed, e.g. "Title". 2: position of the change in the version. 3: how many changes the version has. */
			__( '%1$s, change %2$d of %3$d', 'cortext' ),
			stops[ index ].label,
			index + 1,
			stops.length
		);
	}
	const versionText = version
		? [
				version.author,
				revisionDayAndTime( version.date ),
				version.position,
		  ].join( ', ' )
		: null;
	const spokenRef = useRef( {} );
	useEffect( () => {
		if ( ! summary || ! versionText ) {
			return undefined;
		}
		const timer = setTimeout( () => {
			const { id, text } = spokenRef.current;
			const next = change ?? summary;
			spokenRef.current = { id: currentRevisionId, text: next };
			if ( id !== currentRevisionId ) {
				speak( `${ versionText }, ${ summary }` );
			} else if ( text !== next ) {
				speak( next );
			}
		}, SPEAK_DELAY_MS );
		return () => clearTimeout( timer );
	}, [ change, currentRevisionId, summary, versionText ] );

	return { version, note, stops, index, goTo };
}

function RevisionBarControls( { postId, postType, versionList } ) {
	const anchorRef = useRef();
	const barRef = useRef();
	const isOnItsSide = usePhoneOnItsSide();
	const { currentRevisionId, exitRevisions, selectRevision } =
		useRevisionControls( { postId, postType } );
	const { isOpen: isListOpen, open: openList } = versionList;
	const { version, note, stops, index, goTo } = useVersionChanges( {
		postId,
		postType,
		anchorRef,
		coverRef: barRef,
		isListOpen,
	} );

	// Back goes from the version to the list, and from there to the document.
	const getFrame = () => findCanvasFrame( anchorRef.current )?.contentWindow;
	useCloseWatcher( isListOpen, exitRevisions, getFrame );
	useCloseWatcher( ! isListOpen, openList, getFrame );

	const hasArrows =
		useHasDistantStops(
			anchorRef,
			barRef,
			stops,
			currentRevisionId,
			isListOpen
		) && ! isListOpen;

	const bar =
		version && ! isListOpen ? (
			<div
				ref={ barRef }
				className="cortext-revision-bar"
				role="group"
				aria-label={ __( 'Versions', 'cortext' ) }
			>
				<RevisionSteps
					version={ version }
					note={ note }
					selectRevision={ selectRevision }
				/>
			</div>
		) : null;
	return (
		<>
			<span ref={ anchorRef } hidden />
			{ hasArrows ? (
				<div
					className="cortext-revision-arrows"
					role="group"
					aria-label={ __( 'Changes in this version', 'cortext' ) }
				>
					<RevisionArrows
						index={ index }
						count={ stops.length }
						goTo={ goTo }
					/>
				</div>
			) : null }
			{ isOnItsSide ? <Fill>{ bar }</Fill> : bar }
		</>
	);
}

/**
 * On a phone, the version open from History has a bar under the document, with
 * who saved it and the way to the others, and arrows beside the document to go
 * between changes when they don't all fit on screen.
 *
 * @param {Object} props
 * @param {number} props.postId      Document ID.
 * @param {string} props.postType    Document post type.
 * @param {Object} props.versionList See `useVersionList`.
 */
export default function RevisionBar( { postId, postType, versionList } ) {
	const isPhone = usePhoneScreen();
	const { isRevisionsMode } = useRevisionControls( { postId, postType } );
	const anchorRef = useRef();
	// From the start, before the current version opens.
	useDocumentTap(
		anchorRef,
		isPhone && versionList.isOpen,
		versionList.fold
	);
	return (
		<>
			<span ref={ anchorRef } hidden />
			{ isPhone && isRevisionsMode ? (
				<RevisionBarControls
					postId={ postId }
					postType={ postType }
					versionList={ versionList }
				/>
			) : null }
		</>
	);
}
