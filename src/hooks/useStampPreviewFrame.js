import { useEffect, useState } from '@wordpress/element';

import { mirrorDesignTokens } from '../components/AppearanceProvider';
import { followPaletteCss } from '../theming/paletteStyle';
import useAppearance, { applyAppearance } from './useAppearance';

// Block previews render in an iframe of their own; give it what the canvas
// iframe gets: the stamp, the design tokens and palettes made this session.
// Returns a ref for the element the preview's iframe renders in.
export default function useStampPreviewFrame() {
	const {
		canvas: { palette, scheme, style, interface: shell },
	} = useAppearance();
	const [ container, setContainer ] = useState( null );
	const [ frameDocument, setFrameDocument ] = useState( null );

	useEffect( () => {
		if ( ! container ) {
			return undefined;
		}
		const find = () => {
			const frame = container.querySelector( 'iframe' );
			const doc = frame?.contentDocument;
			if ( doc?.documentElement && doc.head ) {
				setFrameDocument( doc );
			}
		};
		find();
		const observer = new window.MutationObserver( find );
		observer.observe( container, { childList: true, subtree: true } );
		container.addEventListener( 'load', find, true );
		return () => {
			observer.disconnect();
			container.removeEventListener( 'load', find, true );
		};
	}, [ container ] );

	useEffect( () => {
		if ( ! frameDocument ) {
			return undefined;
		}
		const stopMirroring = mirrorDesignTokens( document, frameDocument );
		const stopFollowing = followPaletteCss( frameDocument );
		return () => {
			stopMirroring();
			stopFollowing();
		};
	}, [ frameDocument ] );

	useEffect( () => {
		if ( frameDocument ) {
			applyAppearance( frameDocument, {
				palette,
				scheme,
				style,
				interface: shell,
			} );
		}
	}, [ frameDocument, palette, scheme, style, shell ] );

	return setContainer;
}
