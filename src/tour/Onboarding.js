import { Button } from '@wordpress/components';
import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalUseDialog as useDialog,
} from '@wordpress/compose';
import {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';
import { Drawer } from '@wordpress/ui';

import BrandMark from '../components/BrandMark';
import UsageStatsToggle, {
	useSaveUsageStats,
} from '../components/UsageStatsToggle';
import useMediaQuery from '../hooks/useMediaQuery';
import {
	canChangeUsageStats,
	getUsageStats,
	hasSampleContent,
} from '../settings';
import { updateAppearanceState } from '../theming/appearanceStore';
import { loadPaletteCss } from '../theming/paletteStyle';
import TourSettings from './TourSettings';
import WelcomeCharacter from './WelcomeCharacter';

const TITLE_ID = 'cortext-onboarding-title';

// Wide enough for the setup and the app side by side. A phone on its side has
// no height for a panel under the app, so it gets them that way too.
const BESIDE =
	'(min-width: 960px), (orientation: landscape) and (max-height: 480px)';

const keepOpen = () => {};

// The pages for this person. Usage statistics are one choice for the whole
// site, so only someone who can make it sees that page, and only while nobody
// has.
function onboardingPages() {
	const pages = [
		{
			id: 'look',
			title: __( 'Welcome to Cortext', 'cortext' ),
			body: hasSampleContent()
				? __(
						'Everything you write and track, in one place. Pick a look, then poke around the demo content. Move its pages to Trash when you’re done with it.',
						'cortext'
				  )
				: __(
						'Everything you write and track, in one place. First, make it yours.',
						'cortext'
				  ),
			Content: TourSettings,
			note: __(
				'Find more palettes, or make your own, in Appearance in the sidebar.',
				'cortext'
			),
		},
	];
	if ( canChangeUsageStats() && ! getUsageStats().decided ) {
		pages.push( {
			id: 'stats',
			title: __( 'Help make Cortext better', 'cortext' ),
			body: __(
				'A few anonymous counts tell us what to fix first. You can change this anytime in Settings.',
				'cortext'
			),
			Content: UsageStatsToggle,
		} );
	}
	return pages;
}

// Every look's palettes, so the first pick of each shows at once.
function loadLookPalettes() {
	loadPaletteCss(
		( window.cortextBootstrap?.looks ?? [] ).flatMap( ( { palettes } ) =>
			Object.values( palettes )
		)
	);
}

// The setup in a column of its own, with the app beside it.
function BesideApp( { children, actions, onClose } ) {
	const [ ref, dialogProps ] = useDialog( {
		focusOnMount: true,
		onClose,
		__unstableOnClose: keepOpen,
	} );
	return (
		<div
			ref={ ref }
			className="cortext-onboarding is-beside"
			role="dialog"
			aria-modal="true"
			aria-labelledby={ TITLE_ID }
			tabIndex={ -1 }
			{ ...dialogProps }
		>
			<div className="cortext-onboarding__scroll">{ children }</div>
			<div className="cortext-onboarding__actions">{ actions }</div>
		</div>
	);
}

// The setup in a panel from below, with the app in sight over it. Only its
// buttons and Escape close it, so it doesn't follow a finger.
function BelowApp( { children, actions, isLeaving, onClose } ) {
	// Mounted open, it would show without coming up.
	const [ isMounted, setIsMounted ] = useState( false );
	const panelRef = useRef();
	useEffect( () => setIsMounted( true ), [] );
	return (
		<Drawer.Root
			open={ isMounted && ! isLeaving }
			// Keeps the keyboard in, without dimming the app.
			modal="trap-focus"
			swipeDirection="down"
			disablePointerDismissal
			onOpenChange={ ( isOpen ) => {
				if ( ! isOpen ) {
					onClose();
				}
			} }
		>
			<Drawer.Popup
				ref={ panelRef }
				className="cortext-onboarding is-below"
				aria-modal="true"
				initialFocus={ panelRef }
				finalFocus={ false }
				data-base-ui-swipe-ignore
			>
				<Drawer.Content className="cortext-onboarding__scroll">
					{ children }
				</Drawer.Content>
				<Drawer.Footer className="cortext-onboarding__actions">
					{ actions }
				</Drawer.Footer>
			</Drawer.Popup>
		</Drawer.Root>
	);
}

// The app answers clicks while it grows, but it moves under the pointer. A
// press on a button counts even when the button has moved on by the release,
// and the second click of a double one on the setup's buttons, which would
// land on the app, doesn't.
function catchClicks() {
	let pressed;
	let isHandled = false;
	const swallow = ( event ) => {
		event.preventDefault();
		event.stopPropagation();
	};
	const onMouseDown = ( event ) => {
		isHandled = false;
		pressed = null;
		if ( event.detail > 1 ) {
			swallow( event );
			return;
		}
		pressed = event.target.closest?.( 'button, a, [role="button"]' );
	};
	// A release over the document's frame sends no click, so this can't wait
	// for one.
	const onMouseUp = ( event ) => {
		if ( pressed?.isConnected && ! pressed.contains( event.target ) ) {
			pressed.click();
			isHandled = true;
		}
		pressed = null;
	};
	const onClick = ( event ) => {
		if ( isHandled || event.detail > 1 ) {
			swallow( event );
		}
	};
	const listeners = {
		mousedown: onMouseDown,
		mouseup: onMouseUp,
		click: onClick,
	};
	const documents = [
		document,
		document.querySelector( 'iframe[name="editor-canvas"]' )
			?.contentDocument,
	].filter( Boolean );
	const each = ( method ) =>
		documents.forEach( ( doc ) =>
			Object.entries( listeners ).forEach( ( [ type, listener ] ) =>
				doc[ method ]( type, listener, true )
			)
		);
	each( 'addEventListener' );
	return () => each( 'removeEventListener' );
}

// The first visit's setup, a page at a time, with the app in sight so each
// pick shows on it. Finishing it or leaving it for later lets the app and its
// tips through.
export default function Onboarding( { onFinish } ) {
	const [ pages ] = useState( onboardingPages );
	const [ index, setIndex ] = useState( 0 );
	const [ isLeaving, setIsLeaving ] = useState( false );
	const isBeside = useMediaQuery( BESIDE );
	const { id, title, body, Content, note } = pages[ index ];
	const saveUsageStats = useSaveUsageStats();

	const leave = () => setIsLeaving( true );

	// Getting started from the statistics step keeps what the box shows, so the
	// site counts as decided even when nobody touched it. Leaving the setup for
	// later saves nothing.
	const getStarted = () => {
		if ( isLeaving ) {
			return;
		}
		if ( id === 'stats' ) {
			saveUsageStats( getUsageStats().enabled );
		}
		leave();
	};

	// Each step redraws the page, buttons included, so the keyboard goes to
	// the new title instead of falling out of the dialog.
	const titleRef = useRef();
	const firstStep = useRef( true );
	useEffect( () => {
		if ( firstStep.current ) {
			firstStep.current = false;
			return;
		}
		titleRef.current?.focus();
	}, [ index ] );

	useEffect( loadLookPalettes, [] );

	// Until the setup is left, the app is only there to look at: nothing in it
	// takes the keyboard, even when the editor loads after the setup opens.
	useLayoutEffect( () => {
		if ( isLeaving ) {
			return;
		}
		const shell = document.querySelector( '.cortext-shell' );
		if ( shell ) {
			shell.inert = true;
		}
		updateAppearanceState( { isWelcoming: true } );
		return () => {
			if ( shell ) {
				shell.inert = false;
			}
			updateAppearanceState( { isWelcoming: false } );
		};
	}, [ isLeaving ] );

	// Fits the app in the room that's left; see tour.scss.
	const layout = isBeside ? 'beside' : 'below';
	useLayoutEffect( () => {
		const root = document.getElementById( 'cortext-root' );
		root?.setAttribute( 'data-onboarding', layout );
		return () => root?.removeAttribute( 'data-onboarding' );
	}, [ layout ] );

	// Leaving, the app grows back and the setup goes, and only then does the
	// tour go on.
	const finishRef = useRef( onFinish );
	useLayoutEffect( () => {
		finishRef.current = onFinish;
	} );
	useLayoutEffect( () => {
		if ( ! isLeaving ) {
			return;
		}
		const root = document.getElementById( 'cortext-root' );
		const shell = document.querySelector( '.cortext-shell' );
		let isCurrent = true;
		const releaseClicks = catchClicks();
		root?.setAttribute( 'data-onboarding-leaving', '' );
		Promise.allSettled(
			( shell?.getAnimations?.() ?? [] ).map(
				( { finished } ) => finished
			)
		).then( () => isCurrent && finishRef.current() );
		return () => {
			isCurrent = false;
			releaseClicks();
			root?.removeAttribute( 'data-onboarding-leaving' );
		};
	}, [ isLeaving ] );

	const isLast = index === pages.length - 1;
	const Title = isBeside ? 'h1' : Drawer.Title;

	const page = (
		<div className="cortext-onboarding__page" key={ id }>
			{ isBeside &&
				( id === 'look' ? (
					<div className="cortext-onboarding__mark">
						<WelcomeCharacter />
					</div>
				) : (
					<BrandMark className="cortext-onboarding__mark" />
				) ) }
			{ pages.length > 1 && (
				<p className="cortext-onboarding__progress">
					{ sprintf(
						/* translators: 1: current step, 2: number of steps. */
						__( 'Step %1$d of %2$d', 'cortext' ),
						index + 1,
						pages.length
					) }
				</p>
			) }
			<Title
				ref={ titleRef }
				id={ TITLE_ID }
				className="cortext-onboarding__title"
				tabIndex={ -1 }
				{ ...( isBeside ? {} : { render: <h1 /> } ) }
			>
				{ title }
			</Title>
			<p className="cortext-onboarding__body">{ body }</p>
			<div className="cortext-onboarding__content">
				<Content />
			</div>
			{ isBeside && note && (
				<p className="cortext-onboarding__note">{ note }</p>
			) }
		</div>
	);

	const actions = (
		<>
			<Button
				className="cortext-onboarding__later"
				variant="link"
				onClick={ leave }
			>
				{ __( 'Set up later', 'cortext' ) }
			</Button>
			<div className="cortext-onboarding__nav">
				{ index > 0 && (
					<Button
						variant="tertiary"
						onClick={ () => setIndex( index - 1 ) }
					>
						{ __( 'Back', 'cortext' ) }
					</Button>
				) }
				<Button
					variant="primary"
					onClick={
						isLast ? getStarted : () => setIndex( index + 1 )
					}
				>
					{ isLast
						? __( 'Get started', 'cortext' )
						: __( 'Continue', 'cortext' ) }
				</Button>
			</div>
		</>
	);

	return isBeside ? (
		<BesideApp actions={ actions } onClose={ leave }>
			{ page }
		</BesideApp>
	) : (
		<BelowApp actions={ actions } isLeaving={ isLeaving } onClose={ leave }>
			{ page }
		</BelowApp>
	);
}
