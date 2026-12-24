import { Button, Spinner } from '@wordpress/components';
import {
	createRoot,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { closeSmall, fullscreen } from '@wordpress/icons';

import { PEEK_LINKS } from './PublicPeekLinks';

// Inline styles the row's page shares with this one by id, whose rules
// differ because they describe the whole page: its look (the theme's
// global styles, Cortext's palette and fonts). Taking the row page's would
// restyle this page, and the panel follows this page's look.
const PAGE_STYLES = [
	'global-styles-inline-css',
	'cortext-frontend-inline-css',
];

// WordPress loads a block's styles only on the pages that use the block, so
// a row can need stylesheets this page never loaded. Brings over the files
// this page lacks, by id. Inline styles keep their id from page to page but
// not their rules (the layouts WordPress writes for each page's blocks), so
// those come over unless this page has the same rules already; the layout
// rules are named after their values, so adding them can't clash.
function adoptStyles( doc ) {
	doc.querySelectorAll( 'link[rel="stylesheet"][id]' ).forEach( ( link ) => {
		if ( ! document.getElementById( link.id ) ) {
			document.head.appendChild( document.importNode( link, true ) );
		}
	} );
	const present = new Set(
		[ ...document.querySelectorAll( 'style' ) ].map(
			( style ) => style.textContent
		)
	);
	doc.querySelectorAll( 'style[id]' ).forEach( ( style ) => {
		if (
			present.has( style.textContent ) ||
			( PAGE_STYLES.includes( style.id ) &&
				document.getElementById( style.id ) )
		) {
			return;
		}
		const copy = document.createElement( 'style' );
		copy.textContent = style.textContent;
		document.head.appendChild( copy );
		present.add( style.textContent );
	} );
}

// Whether a response is a page of this site, not a file or somewhere a
// redirect led.
function isSitePage( response ) {
	const type = response.headers.get( 'content-type' ) ?? '';
	return (
		new URL( response.url ).origin === window.location.origin &&
		type.split( ';' )[ 0 ].trim().toLowerCase() === 'text/html'
	);
}

// What a published page shows: its article, as the template renders it.
async function fetchPage( url ) {
	const response = await window.fetch( url, { credentials: 'same-origin' } );
	if ( ! response.ok ) {
		throw new Error( response.statusText );
	}
	if ( ! isSitePage( response ) ) {
		throw new Error( 'Not a page' );
	}
	const doc = new window.DOMParser().parseFromString(
		await response.text(),
		'text/html'
	);
	const article = doc.querySelector(
		'.cortext-public-page__content article'
	);
	if ( ! article ) {
		throw new Error( 'No document' );
	}
	adoptStyles( doc );
	return {
		html: article.innerHTML,
		title:
			doc.querySelector( '.wp-block-post-title' )?.textContent.trim() ??
			'',
	};
}

// A row's published page in a panel beside the page, as the app's peek.
// The page's own markup goes in as it is, so its collection views hydrate
// like the page's; links in it open in the same panel.
function PublicPeek( { url, opener, onClose, hydrate } ) {
	const [ page, setPage ] = useState( null );
	const panelRef = useRef();
	const bodyRef = useRef();

	useEffect( () => {
		let current = true;
		setPage( null );
		if ( bodyRef.current ) {
			bodyRef.current.innerHTML = '';
		}
		fetchPage( url ).then(
			( next ) => current && setPage( next ),
			// A page that won't load opens on its own.
			() => current && window.location.assign( url )
		);
		return () => {
			current = false;
		};
	}, [ url ] );

	useLayoutEffect( () => {
		if ( ! page || ! bodyRef.current ) {
			return;
		}
		bodyRef.current.innerHTML = page.html;
		hydrate( bodyRef.current );
		panelRef.current?.scrollTo( 0, 0 );
		panelRef.current?.focus();
	}, [ page, hydrate ] );

	const close = useCallback( () => {
		onClose();
		opener?.focus();
	}, [ onClose, opener ] );

	// Escape and clicks outside close it; links that open in the peek
	// just change what it shows.
	useEffect( () => {
		const onKeyDown = ( event ) => {
			if ( event.key === 'Escape' ) {
				close();
			}
		};
		const onPointerDown = ( event ) => {
			if (
				! panelRef.current?.contains( event.target ) &&
				! event.target.closest?.( PEEK_LINKS )
			) {
				close();
			}
		};
		document.addEventListener( 'keydown', onKeyDown );
		document.addEventListener( 'pointerdown', onPointerDown );
		return () => {
			document.removeEventListener( 'keydown', onKeyDown );
			document.removeEventListener( 'pointerdown', onPointerDown );
		};
	}, [ close ] );

	return (
		<aside
			ref={ panelRef }
			className="cortext-public-peek"
			aria-label={ page?.title || __( 'Document', 'cortext' ) }
			aria-busy={ ! page }
			tabIndex={ -1 }
		>
			<div className="cortext-public-peek__bar">
				<Button
					icon={ closeSmall }
					label={ __( 'Close', 'cortext' ) }
					onClick={ close }
					size="compact"
				/>
				<Button
					icon={ fullscreen }
					label={ __( 'Open as page', 'cortext' ) }
					href={ url }
					size="compact"
				/>
			</div>
			{ page ? null : (
				<div className="cortext-public-peek__loading">
					<Spinner />
				</div>
			) }
			<div
				ref={ bodyRef }
				className="cortext-public-page__body is-layout-constrained cortext-public-peek__body"
			/>
		</aside>
	);
}

// The color the page is drawn on, from the body or, where the theme paints
// the root instead, from there.
function pageSurface() {
	for ( const element of [ document.body, document.documentElement ] ) {
		const color = window.getComputedStyle( element ).backgroundColor;
		if ( color && ! /^(transparent|rgba\(.*,\s*0\))$/.test( color ) ) {
			return color;
		}
	}
}

// Mounts the peek once and returns how to open a page in it.
export function mountPublicPeek( hydrate ) {
	const container = document.createElement( 'div' );
	// The panel lies on the page's own color, so the theme's text reads on
	// it whether the theme names that color in its palette or not.
	const surface = pageSurface();
	if ( surface ) {
		container.style.setProperty( '--cortext-public-peek-surface', surface );
	}
	document.body.appendChild( container );
	const root = createRoot( container );
	const close = () => root.render( null );
	// Focus goes back to the link that opened the peek, not to one inside it.
	let opener;
	return ( url, link ) => {
		if ( ! container.contains( link ) ) {
			opener = link;
		}
		root.render(
			<PublicPeek
				url={ url }
				opener={ opener }
				onClose={ close }
				hydrate={ hydrate }
			/>
		);
	};
}
