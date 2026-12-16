import { useEffect, useState } from '@wordpress/element';

import { mirrorDesignTokens } from '../components/AppearanceProvider';
import { followPaletteCss } from '../theming/paletteStyle';
import useAppearance, { applyAppearance } from './useAppearance';

const NO_DOCUMENTS = [];

// Block previews render in iframes of their own; give them what the canvas
// iframe gets: the stamp, the design tokens and palettes made this session.
// Returns a ref for the element the previews' iframes render in.
export default function useStampPreviewFrame() {
	const {
		canvas: { palette, scheme, style, interface: shell },
	} = useAppearance();
	const [ container, setContainer ] = useState( null );
	const [ frameDocuments, setFrameDocuments ] = useState( NO_DOCUMENTS );

	useEffect( () => {
		if ( ! container ) {
			return undefined;
		}
		let current = NO_DOCUMENTS;
		const find = () => {
			const found = Array.from(
				container.querySelectorAll( 'iframe' ),
				( frame ) => frame.contentDocument
			).filter( ( doc ) => doc?.documentElement && doc.head );
			// Most changes in the pane are inside the documents already found.
			if (
				found.length !== current.length ||
				found.some( ( doc, index ) => doc !== current[ index ] )
			) {
				current = found;
				setFrameDocuments( found );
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
		const stops = frameDocuments.flatMap( ( frameDocument ) => [
			mirrorDesignTokens( document, frameDocument ),
			followPaletteCss( frameDocument ),
		] );
		return () => stops.forEach( ( stop ) => stop() );
	}, [ frameDocuments ] );

	useEffect( () => {
		frameDocuments.forEach( ( frameDocument ) =>
			applyAppearance( frameDocument, {
				palette,
				scheme,
				style,
				interface: shell,
			} )
		);
	}, [ frameDocuments, palette, scheme, style, shell ] );

	return setContainer;
}
