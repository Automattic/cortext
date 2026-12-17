import { useParams } from '@tanstack/react-router';
import { speak } from '@wordpress/a11y';
import { Popover } from '@wordpress/components';
import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalUseDialog as useDialog,
} from '@wordpress/compose';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import { POST_TYPE } from '../components/page-queries';
import { definesTrait } from '../documents/capabilities';
import isEditableTarget from '../hooks/isEditableTarget';
import { parseTarget } from '../router/entityRouteReducer';
import { DOCUMENT_CREATED_EVENT } from '../hooks/productEvents';
import { getIconUrl, isPublicWebAffordancesEnabled } from '../settings';
import { resolveAnchor, sameRect } from './anchors';
import STEPS from './steps';
import TourCard, { TOUR_BODY_ID, TOUR_TITLE_ID } from './TourCard';
import { useTour } from './TourContext';
import { eligibleSteps, pickStep, previousIntroStep } from './tourState';

import './tour.scss';

const CHECK_INTERVAL = 250;
const SPOTLIGHT_PADDING = 4;
const LINGER = 800;
const SETTLE = 1500;
const OPEN_DIALOG = '.components-modal__screen-overlay';
const NOTHING = { step: null, anchor: null };

const dialogLabels = {
	role: 'dialog',
	'aria-labelledby': TOUR_TITLE_ID,
	'aria-describedby': TOUR_BODY_ID,
};

// The app moves focus on its own (a new document starts a rename, the editor
// takes the caret), so losing focus doesn't close a step. Only a click
// elsewhere hides it.
const keepOpen = () => {};

// Where the user is: the screen, whether it belongs to Trash or Archived,
// whether the open document is a collection,
// how many times they have moved since the page loaded and whether they have
// stayed put for a moment.
function useTourContext() {
	const splat = useParams( { strict: false } )._splat ?? '';
	const target = useMemo(
		() =>
			parseTarget( splat, {
				publicWebAffordances: isPublicWebAffordancesEnabled(),
			} ),
		[ splat ]
	);
	// A template opens in the document canvas but isn't a document.
	const documentId =
		target.kind === 'document' && ! target.postType ? target.id : null;
	const isCollection = useSelect(
		( select ) => {
			const record = documentId
				? select( coreStore ).getEntityRecord(
						'postType',
						POST_TYPE,
						documentId
				  )
				: null;
			return record ? definesTrait( record ) : undefined;
		},
		[ documentId ]
	);

	// Moving to another screen bumps the count and unsettles it in the same
	// render, so no step sees the new screen as settled. A screen counts as
	// settled once the user has stayed on it for a moment, which keeps a step
	// that fits any screen from slipping in while one is loading.
	const [ visit, setVisit ] = useState( {
		splat,
		navigations: 0,
		settled: false,
	} );
	if ( visit.splat !== splat ) {
		setVisit( {
			splat,
			navigations: visit.navigations + 1,
			settled: false,
		} );
	}
	const { navigations, settled } = visit;
	useEffect( () => {
		const timer = window.setTimeout(
			() => setVisit( ( current ) => ( { ...current, settled: true } ) ),
			SETTLE
		);
		return () => window.clearTimeout( timer );
	}, [ navigations ] );

	// A document made in this page load is still blank, so steps that want
	// something to show wait for the next visit.
	const [ createdHere, setCreatedHere ] = useState( false );
	useEffect( () => {
		const onCreated = () => setCreatedHere( true );
		window.addEventListener( DOCUMENT_CREATED_EVENT, onCreated );
		return () =>
			window.removeEventListener( DOCUMENT_CREATED_EVENT, onCreated );
	}, [] );

	// Trash and Archived show their documents too, at `trash/<id>`.
	const lifecycle =
		target.fromLifecycle ??
		( [ 'trash', 'archived' ].includes( target.kind )
			? target.kind
			: null );

	return {
		screen: target.kind,
		lifecycle,
		isCollection,
		navigations,
		settled,
		createdHere,
	};
}

// Keeps the step to show, and where its target is, in step with the page.
// Targets come and go without the tour being told (a pane loads, the sidebar
// folds, the editor swaps its iframe), so it looks again a few times a second.
function useShownStep( tour, context ) {
	const [ shown, setShown ] = useState( NOTHING );
	const shownRef = useRef( NOTHING );
	const pendingRef = useRef( NOTHING );
	const show = useCallback( ( next ) => {
		const current = shownRef.current;
		if ( next === current ) {
			return;
		}
		// Keep the same list of lit elements while only their place moves,
		// so whatever depends on them doesn't redo its work.
		if (
			next.anchor &&
			current.step === next.step &&
			sameElements( current.anchor?.elements, next.anchor.elements )
		) {
			next = {
				...next,
				anchor: { ...next.anchor, elements: current.anchor.elements },
			};
		}
		shownRef.current = next;
		setShown( next );
	}, [] );

	useEffect( () => {
		const check = () => {
			let anchor = null;
			const step = document.querySelector( OPEN_DIALOG )
				? null
				: pickStep( STEPS, tour, context, ( candidate ) => {
						anchor = candidate.anchor
							? resolveAnchor( candidate.anchor )
							: null;
						return ! candidate.anchor || anchor !== null;
				  } );
			const current = shownRef.current;
			const sameAs = ( other ) =>
				other.step === step &&
				other.anchor?.element === anchor?.element &&
				sameRect( other.anchor?.rect, anchor?.rect );

			if ( ! step ) {
				pendingRef.current = NOTHING;
				show( NOTHING );
			} else if ( current.step === step ) {
				pendingRef.current = NOTHING;
				if ( ! sameAs( current ) ) {
					show( { step, anchor } );
				}
			} else if ( sameAs( pendingRef.current ) ) {
				// A new step waits until its target stays put for two checks,
				// so it doesn't show over a page that is still loading.
				pendingRef.current = NOTHING;
				show( { step, anchor } );
			} else {
				pendingRef.current = { step, anchor };
				show( NOTHING );
			}
		};
		check();
		// Watch only where a pending step belongs. Most screens have none
		// once the tour is through, and those cost nothing.
		if ( eligibleSteps( STEPS, tour, context ).length === 0 ) {
			return undefined;
		}
		const interval = window.setInterval( check, CHECK_INTERVAL );
		return () => window.clearInterval( interval );
	}, [ tour, context, show ] );

	// Follow the target between checks when something scrolls or resizes,
	// at most once a frame.
	const stepId = shown.step?.id;
	const litElements = shown.anchor?.elements;
	useEffect( () => {
		if ( ! stepId || ! litElements?.length ) {
			return undefined;
		}
		let frame = null;
		const follow = () => {
			frame = null;
			const current = shownRef.current;
			const anchor =
				current.step?.anchor && resolveAnchor( current.step.anchor );
			if (
				anchor &&
				( current.anchor?.element !== anchor.element ||
					! sameRect( current.anchor?.rect, anchor.rect ) )
			) {
				show( { ...current, anchor } );
			}
		};
		const schedule = () => {
			if ( frame === null ) {
				frame = window.requestAnimationFrame( follow );
			}
		};
		const views = [
			window,
			...new Set(
				litElements.map(
					( element ) => element.ownerDocument.defaultView
				)
			),
		].filter( ( view, index, all ) => all.indexOf( view ) === index );
		views.forEach( ( view ) => {
			view.addEventListener( 'scroll', schedule, true );
			view.addEventListener( 'resize', schedule );
		} );
		const observer = new window.ResizeObserver( schedule );
		litElements.forEach( ( element ) => observer.observe( element ) );
		return () => {
			views.forEach( ( view ) => {
				view.removeEventListener( 'scroll', schedule, true );
				view.removeEventListener( 'resize', schedule );
			} );
			observer.disconnect();
			if ( frame !== null ) {
				window.cancelAnimationFrame( frame );
			}
		};
	}, [ stepId, litElements, show ] );

	return shown;
}

// A step that points at nothing: a card in the middle of the window.
function CenteredStep( { takeFocus, onClose, children } ) {
	const [ ref, dialogProps ] = useDialog( {
		focusOnMount: takeFocus,
		onClose,
		__unstableOnClose: keepOpen,
	} );
	return (
		<div
			ref={ ref }
			className="cortext-tour__centered"
			{ ...dialogLabels }
			{ ...dialogProps }
		>
			{ children }
		</div>
	);
}

// A step that takes the place of what it points at, as a screen of its own.
function CoverStep( { rect, takeFocus, onClose, children } ) {
	const [ ref, dialogProps ] = useDialog( {
		focusOnMount: takeFocus,
		onClose,
		__unstableOnClose: keepOpen,
	} );
	const iconUrl = getIconUrl();
	return (
		<div
			ref={ ref }
			className="cortext-tour__cover"
			style={ {
				left: rect.left,
				top: rect.top,
				width: rect.right - rect.left,
				height: rect.bottom - rect.top,
			} }
			{ ...dialogLabels }
			{ ...dialogProps }
		>
			{ iconUrl && (
				<img className="cortext-tour__logo" src={ iconUrl } alt="" />
			) }
			{ children }
		</div>
	);
}

function ShownStep( { step, anchor, onHide } ) {
	const { tour, complete, reopen, skip } = useTour();
	const { createNotice } = useDispatch( noticesStore );
	const cardRef = useRef( null );
	const anchorRef = useRef( anchor );
	anchorRef.current = anchor;

	// A step that shows up while the user is typing stays out of the way: it
	// is announced instead of taking the keyboard.
	const [ takeFocus ] = useState(
		// The step has no node of its own to ask before it mounts.
		// eslint-disable-next-line @wordpress/no-global-active-element
		() => ! isEditableTarget( document.activeElement )
	);
	useEffect( () => {
		if ( ! takeFocus ) {
			speak( `${ step.title() }. ${ step.body() }` );
		}
	}, [ step, takeFocus ] );

	const previous = previousIntroStep( STEPS, tour, step );
	const onNext = () =>
		[ step.id, ...( step.alsoCompletes ?? [] ) ].forEach( complete );
	const onSkip = () => {
		skip();
		createNotice(
			'info',
			__(
				'Tour skipped. Run “Take the tour” from the command palette whenever you want it back.',
				'cortext'
			),
			{ type: 'snackbar', id: 'cortext-tour-skipped' }
		);
	};

	// With the keyboard on the step, the arrow keys move like Back and Next.
	const previousId = previous?.id;
	useEffect( () => {
		const onKeyDown = ( event ) => {
			const dialog = cardRef.current?.closest( '[role="dialog"]' );
			if (
				! dialog?.contains( event.target ) ||
				event.target.closest( '[role="radiogroup"], input, textarea' )
			) {
				return;
			}
			if ( event.key === 'ArrowRight' ) {
				complete( step.id );
			} else if ( event.key === 'ArrowLeft' && previousId ) {
				reopen( previousId );
			}
		};
		document.addEventListener( 'keydown', onKeyDown );
		return () => document.removeEventListener( 'keydown', onKeyDown );
	}, [ step, previousId, complete, reopen ] );

	// Clicking what the step points at counts as having done it, and the next
	// step can follow on the same screen. A click anywhere else hides the
	// tour until the next screen.
	useEffect( () => {
		const onPointerDown = ( event ) => {
			if (
				cardRef.current?.contains( event.target ) ||
				event.target.closest?.( '.cortext-tour__cover' )
			) {
				return;
			}
			const lit = anchorRef.current?.elements ?? [];
			if ( lit.some( ( element ) => element.contains( event.target ) ) ) {
				complete( step.id );
				return;
			}
			onHide();
		};
		// Clicks in an editor canvas stay in its iframe, so listen there too.
		// Canvases come and go while the step shows, so look for new ones.
		const listened = new Set();
		const listen = ( doc ) => {
			if ( doc && ! listened.has( doc ) ) {
				listened.add( doc );
				doc.addEventListener( 'pointerdown', onPointerDown, true );
			}
		};
		const listenToCanvases = () =>
			document
				.querySelectorAll( 'iframe[name="editor-canvas"]' )
				.forEach( ( frame ) => listen( frame.contentDocument ) );
		listen( document );
		listen( anchorRef.current?.element.ownerDocument );
		listenToCanvases();
		const interval = window.setInterval( listenToCanvases, CHECK_INTERVAL );
		return () => {
			window.clearInterval( interval );
			listened.forEach( ( doc ) =>
				doc.removeEventListener( 'pointerdown', onPointerDown, true )
			);
		};
	}, [ step, complete, onHide, anchor?.element ] );

	// Marks what the step points at, so controls that only show on hover can
	// stay visible while they are lit.
	const anchorElements = anchor?.elements;
	useEffect( () => {
		anchorElements?.forEach( ( element ) =>
			element.setAttribute( 'data-cortext-tour-target', '' )
		);
		return () =>
			anchorElements?.forEach( ( element ) =>
				element.removeAttribute( 'data-cortext-tour-target' )
			);
	}, [ anchorElements ] );

	const rect = anchor?.rect;
	const popoverAnchor = useMemo(
		() =>
			rect && {
				ownerDocument: document,
				getBoundingClientRect: () =>
					new window.DOMRect(
						rect.left - SPOTLIGHT_PADDING,
						rect.top - SPOTLIGHT_PADDING,
						rect.right - rect.left + 2 * SPOTLIGHT_PADDING,
						rect.bottom - rect.top + 2 * SPOTLIGHT_PADDING
					),
			},
		[ rect ]
	);

	const card = (
		<div ref={ cardRef }>
			<TourCard
				step={ step }
				onNext={ onNext }
				onBack={ previous ? () => reopen( previous.id ) : undefined }
				onClose={ step.cover ? undefined : onNext }
				onSkip={ onSkip }
			/>
		</div>
	);

	if ( ! rect ) {
		return (
			<CenteredStep takeFocus={ takeFocus } onClose={ onNext }>
				{ card }
			</CenteredStep>
		);
	}

	if ( step.cover ) {
		return (
			<CoverStep rect={ rect } takeFocus={ takeFocus } onClose={ onNext }>
				{ card }
			</CoverStep>
		);
	}

	return (
		<Popover
			inline
			className="cortext-tour__popover"
			anchor={ popoverAnchor }
			placement={ step.placement ?? 'bottom-start' }
			offset={ 12 }
			noArrow={ false }
			resize={ false }
			shift
			focusOnMount={ takeFocus }
			onClose={ onNext }
			onFocusOutside={ keepOpen }
			{ ...dialogLabels }
		>
			{ card }
		</Popover>
	);
}

// Where the lit area goes: around the target, or a point in the middle of
// the window, which dims everything, for a step that points at nothing.
function spotlightBox( rect ) {
	if ( ! rect ) {
		return {
			left: window.innerWidth / 2,
			top: window.innerHeight / 2,
			width: 0,
			height: 0,
		};
	}
	return {
		left: rect.left - SPOTLIGHT_PADDING,
		top: rect.top - SPOTLIGHT_PADDING,
		width: rect.right - rect.left + 2 * SPOTLIGHT_PADDING,
		height: rect.bottom - rect.top + 2 * SPOTLIGHT_PADDING,
	};
}

function sameElements( first = [], second = [] ) {
	return (
		first.length === second.length &&
		first.every( ( element, index ) => element === second[ index ] )
	);
}

// The same place with nothing lit: a point in the middle of the box.
function closedBox( box ) {
	return {
		left: box.left + box.width / 2,
		top: box.top + box.height / 2,
		width: 0,
		height: 0,
	};
}

// One dimmed layer for the whole tour. It stays put from one step to the
// next and glides to the new target, instead of going dark and coming back.
function TourSpotlight( { stepId, rect } ) {
	const [ box, setBox ] = useState( null );
	const [ isGliding, setIsGliding ] = useState( false );
	const shownIdRef = useRef( null );
	const isVisibleRef = useRef( false );

	// With no step showing, the dimming waits a moment before it fades: a
	// click that leads to another screen usually brings the next step in that
	// time, and the lit area moves to it instead of going dark and back.
	const [ isVisible, setIsVisible ] = useState( false );
	useEffect( () => {
		if ( stepId ) {
			setIsVisible( true );
			return undefined;
		}
		const timer = window.setTimeout( () => setIsVisible( false ), LINGER );
		return () => window.clearTimeout( timer );
	}, [ stepId ] );

	// The new place and the glide land in the same update, so the browser
	// animates from the old place instead of jumping. With no step showing,
	// the lit area closes where it was while the dimming waits.
	const glideTimerRef = useRef();
	const glide = () => {
		setIsGliding( true );
		window.clearTimeout( glideTimerRef.current );
		glideTimerRef.current = window.setTimeout(
			() => setIsGliding( false ),
			350
		);
	};
	useLayoutEffect( () => {
		if ( ! stepId ) {
			shownIdRef.current = null;
			if ( isVisibleRef.current ) {
				glide();
				setBox( ( current ) => current && closedBox( current ) );
			}
			return;
		}
		const isNewStep = shownIdRef.current !== stepId;
		shownIdRef.current = stepId;
		if ( isNewStep && isVisibleRef.current ) {
			glide();
		}
		setBox( spotlightBox( rect ) );
	}, [ stepId, rect ] );
	useEffect( () => () => window.clearTimeout( glideTimerRef.current ), [] );

	isVisibleRef.current = isVisible;

	if ( ! box ) {
		return null;
	}
	return (
		<div
			className={ [
				'cortext-tour__spotlight',
				isVisible && 'is-visible',
				isGliding && 'is-gliding',
			]
				.filter( Boolean )
				.join( ' ' ) }
			style={ box }
		/>
	);
}

function PendingTour() {
	const { tour } = useTour();
	const [ hiddenAt, setHiddenAt ] = useState( null );
	const {
		screen,
		lifecycle,
		isCollection,
		navigations,
		settled,
		createdHere,
	} = useTourContext();
	const context = useMemo(
		() => ( {
			screen,
			lifecycle,
			isCollection,
			navigations,
			settled,
			createdHere,
			hiddenAt,
		} ),
		[
			screen,
			lifecycle,
			isCollection,
			navigations,
			settled,
			createdHere,
			hiddenAt,
		]
	);
	const { step, anchor } = useShownStep( tour, context );
	const hide = useMemo(
		() => () => setHiddenAt( navigations ),
		[ navigations ]
	);

	return (
		<div className="cortext-tour">
			<TourSpotlight
				stepId={ step?.cover ? undefined : step?.id }
				rect={ anchor?.rect }
			/>
			{ step && (
				<ShownStep
					key={ step.id }
					step={ step }
					anchor={ anchor }
					onHide={ hide }
				/>
			) }
		</div>
	);
}

// The guided tour: one step at a time, on the screen it belongs to.
export default function Tour() {
	const { tour, round } = useTour();
	const hasPendingSteps =
		! tour.off && STEPS.some( ( step ) => ! tour.done.includes( step.id ) );
	return hasPendingSteps ? <PendingTour key={ round } /> : null;
}
