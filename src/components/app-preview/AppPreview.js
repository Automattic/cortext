import {
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalUseDialog as useDialog,
	useMergeRefs,
} from '@wordpress/compose';
import {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from '@wordpress/element';

import useMediaQuery from '../../hooks/useMediaQuery';
import { updateAppearanceState } from '../../theming/appearanceStore';
import { loadPaletteCss } from '../../theming/paletteStyle';
import { BackdropThemeProvider } from '../AppearanceProvider';
import catchClicks from './catchClicks';
import scrollApp from './scrollApp';
import './AppPreview.scss';

// Wide enough for the choices and the app side by side. A phone on its side has
// no height for a panel under the app, so it gets them that way too.
const BESIDE =
	'(min-width: 960px), (orientation: landscape) and (max-height: 480px)';

const keepOpen = () => {};

export const useIsBeside = () => useMediaQuery( BESIDE );

const getShell = () => document.querySelector( '.cortext-shell' );

// Every look's palettes, so the first pick of each shows at once.
function loadLookPalettes() {
	loadPaletteCss(
		( window.cortextBootstrap?.looks ?? [] ).flatMap( ( { palettes } ) =>
			Object.values( palettes )
		)
	);
}

function whenStill( element ) {
	return Promise.allSettled(
		( element?.getAnimations?.() ?? [] ).map( ( { finished } ) => finished )
	);
}

/**
 * Choices about how Cortext looks, with the app itself in sight, smaller, so
 * each pick shows on it: a column beside it, or a panel under it where there's
 * no room for both. Until it's left, the app is only there to look at and to
 * scroll.
 *
 * @param {Object}   props
 * @param {string}   props.name       Whose choices they are, for their styles.
 * @param {string}   props.labelledBy The id of the title.
 * @param {*}        props.bar        What goes over the app, if anything.
 * @param {*}        props.children   The choices.
 * @param {*}        props.actions    Buttons that stay in sight under them.
 * @param {boolean}  props.isEntering Whether the app shrinks into place, from
 *                                    filling the window.
 * @param {boolean}  props.isLeaving  Whether the app is growing back.
 * @param {Function} props.onClose    Called on Escape.
 * @param {Function} props.onLeft     Called once the app fills the window.
 */
export default function AppPreview( {
	name,
	labelledBy,
	bar = null,
	children,
	actions = null,
	isEntering = false,
	isLeaving = false,
	onClose,
	onLeft,
} ) {
	const layout = useIsBeside() ? 'beside' : 'below';
	const hasBar = Boolean( bar );
	const surfaceRef = useRef();
	const [ dialogRef, dialogProps ] = useDialog( {
		focusOnMount: true,
		onClose,
		__unstableOnClose: keepOpen,
	} );
	const ref = useMergeRefs( [ surfaceRef, dialogRef ] );

	useEffect( loadLookPalettes, [] );

	// Nothing in the app takes the keyboard, even when the editor loads after
	// the preview opens.
	useLayoutEffect( () => {
		if ( isLeaving ) {
			return;
		}
		const shell = getShell();
		let stopScrolling;
		if ( shell ) {
			shell.inert = true;
			stopScrolling = scrollApp( surfaceRef.current, shell );
		}
		updateAppearanceState( { isPreviewing: true } );
		return () => {
			stopScrolling?.();
			if ( shell ) {
				shell.inert = false;
			}
			updateAppearanceState( {
				isPreviewing: false,
				previewTarget: 'page',
			} );
		};
	}, [ isLeaving ] );

	// Fits the app in the room that's left; see AppPreview.scss.
	useLayoutEffect( () => {
		const root = document.getElementById( 'cortext-root' );
		if ( ! root ) {
			return;
		}
		root.dataset.appPreview = layout;
		root.dataset.appPreviewFor = name;
		root.toggleAttribute( 'data-app-preview-bar', hasBar );
		return () => {
			delete root.dataset.appPreview;
			delete root.dataset.appPreviewFor;
			delete root.dataset.appPreviewBar;
		};
	}, [ layout, name, hasBar ] );

	// Only the first time: a change of layout takes its place at once.
	const [ isMovingIn, setIsMovingIn ] = useState( isEntering );
	useLayoutEffect( () => {
		const root = document.getElementById( 'cortext-root' );
		if ( ! isMovingIn || ! root ) {
			return;
		}
		let isCurrent = true;
		root.dataset.appPreviewEntering = '';
		whenStill( getShell() ).then(
			() => isCurrent && setIsMovingIn( false )
		);
		return () => {
			isCurrent = false;
			delete root.dataset.appPreviewEntering;
		};
	}, [ isMovingIn ] );

	// Leaving, the app grows back and the choices go, and only then is it over.
	const leftRef = useRef( onLeft );
	useLayoutEffect( () => {
		leftRef.current = onLeft;
	} );
	useLayoutEffect( () => {
		if ( ! isLeaving ) {
			return;
		}
		const root = document.getElementById( 'cortext-root' );
		let isCurrent = true;
		const releaseClicks = catchClicks();
		root?.setAttribute( 'data-app-preview-leaving', '' );
		whenStill( getShell() ).then( () => isCurrent && leftRef.current() );
		return () => {
			isCurrent = false;
			releaseClicks();
			root?.removeAttribute( 'data-app-preview-leaving' );
		};
	}, [ isLeaving ] );

	return (
		<div
			ref={ ref }
			className={ `cortext-app-preview is-${ layout } is-for-${ name }` }
			role="dialog"
			aria-modal="true"
			aria-labelledby={ labelledBy }
			tabIndex={ -1 }
			{ ...dialogProps }
		>
			<div className="cortext-app-preview__panel">
				<div className="cortext-app-preview__scroll">{ children }</div>
				{ actions && (
					<div className="cortext-app-preview__actions">
						{ actions }
					</div>
				) }
			</div>
			{ bar && (
				<div className="cortext-app-preview__bar">
					<BackdropThemeProvider>{ bar }</BackdropThemeProvider>
				</div>
			) }
		</div>
	);
}
