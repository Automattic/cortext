import { useParams } from '@tanstack/react-router';
import { speak } from '@wordpress/a11y';
import { Popover } from '@wordpress/components';
import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalUseDialog as useDialog,
} from '@wordpress/compose';
import { store as coreStore } from '@wordpress/core-data';
import { useDispatch, useSelect } from '@wordpress/data';
import { useEffect, useMemo, useRef, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { store as noticesStore } from '@wordpress/notices';

import { POST_TYPE } from '../components/page-queries';
import { definesTrait } from '../documents/capabilities';
import isEditableTarget from '../hooks/isEditableTarget';
import { parseTarget } from '../router/entityRouteReducer';
import { isPublicWebAffordancesEnabled } from '../settings';
import { resolveAnchor, sameRect } from './anchors';
import STEPS from './steps';
import TourCard, { TOUR_BODY_ID, TOUR_TITLE_ID } from './TourCard';
import { useTour } from './TourContext';
import { pickStep, previousIntroStep } from './tourState';

import './tour.scss';

const CHECK_INTERVAL = 250;
const SPOTLIGHT_PADDING = 4;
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

// Where the user is: the screen, whether the open document is a collection
// and how many times they have moved since the page loaded.
function useTourContext() {
	const splat = useParams( { strict: false } )._splat ?? '';
	const target = useMemo(
		() =>
			parseTarget( splat, {
				publicWebAffordances: isPublicWebAffordancesEnabled(),
			} ),
		[ splat ]
	);
	const documentId = target.kind === 'document' ? target.id : null;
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

	const [ navigations, setNavigations ] = useState( 0 );
	const lastSplatRef = useRef( splat );
	useEffect( () => {
		if ( lastSplatRef.current !== splat ) {
			lastSplatRef.current = splat;
			setNavigations( ( count ) => count + 1 );
		}
	}, [ splat ] );

	return { screen: target.kind, isCollection, navigations };
}

// Keeps the step to show, and where its target is, in step with the page.
// Targets come and go without the tour being told (a pane loads, the sidebar
// folds, the editor swaps its iframe), so it looks again a few times a second.
function useShownStep( tour, context ) {
	const [ shown, setShown ] = useState( NOTHING );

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
			setShown( ( current ) =>
				current.step === step &&
				current.anchor?.element === anchor?.element &&
				sameRect( current.anchor?.rect, anchor?.rect )
					? current
					: { step, anchor: step ? anchor : null }
			);
		};
		check();
		const interval = window.setInterval( check, CHECK_INTERVAL );
		return () => window.clearInterval( interval );
	}, [ tour, context ] );

	// Follow the target between checks while it scrolls or resizes.
	const stepId = shown.step?.id;
	const hasAnchor = shown.anchor !== null;
	useEffect( () => {
		if ( ! stepId || ! hasAnchor ) {
			return undefined;
		}
		let frame;
		const follow = () => {
			setShown( ( current ) => {
				const anchor =
					current.step?.anchor &&
					resolveAnchor( current.step.anchor );
				return ! anchor ||
					( current.anchor?.element === anchor.element &&
						sameRect( current.anchor?.rect, anchor.rect ) )
					? current
					: { ...current, anchor };
			} );
			frame = window.requestAnimationFrame( follow );
		};
		frame = window.requestAnimationFrame( follow );
		return () => window.cancelAnimationFrame( frame );
	}, [ stepId, hasAnchor ] );

	return shown;
}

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
	const onNext = () => complete( step.id );
	const onSkip = () => {
		skip();
		createNotice(
			'info',
			__(
				'Tour skipped. To take it again, open the command palette and run “Take the tour”.',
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
			if ( ! dialog?.contains( event.target ) ) {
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

	// A click anywhere else hides the step until the next screen. Clicking
	// what it points at counts as having done it.
	useEffect( () => {
		const onPointerDown = ( event ) => {
			if ( cardRef.current?.contains( event.target ) ) {
				return;
			}
			if ( anchorRef.current?.element.contains( event.target ) ) {
				complete( step.id );
			}
			onHide();
		};
		const documents = [
			document,
			anchorRef.current?.element.ownerDocument,
		].filter( ( doc, index, all ) => doc && all.indexOf( doc ) === index );
		documents.forEach( ( doc ) =>
			doc.addEventListener( 'pointerdown', onPointerDown, true )
		);
		return () =>
			documents.forEach( ( doc ) =>
				doc.removeEventListener( 'pointerdown', onPointerDown, true )
			);
	}, [ step, complete, onHide, anchor?.element ] );

	// Marks what the step points at, so controls that only show on hover can
	// stay visible while they are lit.
	const anchorElement = anchor?.element;
	useEffect( () => {
		anchorElement?.setAttribute( 'data-cortext-tour-target', '' );
		return () =>
			anchorElement?.removeAttribute( 'data-cortext-tour-target' );
	}, [ anchorElement ] );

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
				onClose={ onNext }
				onSkip={ onSkip }
			/>
		</div>
	);

	if ( ! rect ) {
		return (
			<>
				<div className="cortext-tour__dim" />
				<CenteredStep takeFocus={ takeFocus } onClose={ onNext }>
					{ card }
				</CenteredStep>
			</>
		);
	}

	return (
		<>
			<div
				className="cortext-tour__spotlight"
				style={ {
					left: rect.left - SPOTLIGHT_PADDING,
					top: rect.top - SPOTLIGHT_PADDING,
					width: rect.right - rect.left + 2 * SPOTLIGHT_PADDING,
					height: rect.bottom - rect.top + 2 * SPOTLIGHT_PADDING,
				} }
			/>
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
		</>
	);
}

function PendingTour() {
	const { tour } = useTour();
	const [ hiddenAt, setHiddenAt ] = useState( null );
	const { screen, isCollection, navigations } = useTourContext();
	const context = useMemo(
		() => ( { screen, isCollection, navigations, hiddenAt } ),
		[ screen, isCollection, navigations, hiddenAt ]
	);
	const { step, anchor } = useShownStep( tour, context );
	const hide = useMemo(
		() => () => setHiddenAt( navigations ),
		[ navigations ]
	);

	if ( ! step ) {
		return null;
	}
	return (
		<div className="cortext-tour">
			<ShownStep
				key={ step.id }
				step={ step }
				anchor={ anchor }
				onHide={ hide }
			/>
		</div>
	);
}

// The guided tour: one step at a time, on the screen it belongs to.
export default function Tour() {
	const { tour } = useTour();
	const hasPendingSteps =
		! tour.off && STEPS.some( ( step ) => ! tour.done.includes( step.id ) );
	return hasPendingSteps ? <PendingTour /> : null;
}
