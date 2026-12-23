/**
 * Frontend entry point for public Cortext pages.
 *
 * Hydrates interactive DataViews instances into containers rendered by the
 * cortext/data-view block's PHP render callback, fills WordPress-icon
 * document glyphs that PHP can't render server-side, and opens rows and
 * related documents in a side peek.
 */
import './frontend.scss';

import { createRoot } from '@wordpress/element';

import { PEEK_LINKS } from './components/PublicPeekLinks';
import { shouldUseNativeLink } from './components/relations/relationUtils';
import {
	PublicDataViews,
	PublicDataViewErrorBoundary,
	PublicDataViewErrorFallback,
} from './components/PublicDataView';
import { hydrateMentionIcons } from './components/mention/hydrateIcons';

// The document-icon block's `wp` variant emits an empty marker because
// @wordpress/icons is JS-only. Render the glyph into each marker; the color
// rides on the span's inline style (the glyph uses currentColor). The icon
// namespace is heavy, so load it only when a page actually has a wp glyph.
function hydrateDocumentIcons( container ) {
	const markers = container.querySelectorAll(
		'.cortext-document-icon--wp[data-icon]'
	);
	if ( ! markers.length ) {
		return;
	}
	import(
		/* webpackChunkName: "document-icon-wp" */ './components/DocumentIconWp'
	).then( ( { default: DocumentIconWp } ) => {
		markers.forEach( ( el ) => {
			const name = el.getAttribute( 'data-icon' );
			if ( ! name ) {
				return;
			}
			createRoot( el ).render(
				<DocumentIconWp name={ name } size={ 44 } />
			);
		} );
	} );
}

// The readers' picker, where the site turns it on (SiteAppearance).
const readerAppearance = document.getElementById( 'cortext-reader-appearance' );
if ( readerAppearance && window.cortextReaderAppearance ) {
	import(
		/* webpackChunkName: "reader-appearance" */ './components/ReaderAppearance'
	).then( ( { default: ReaderAppearance } ) => {
		createRoot( readerAppearance ).render(
			<ReaderAppearance data={ window.cortextReaderAppearance } />
		);
	} );
}

// Hydrates the collection views under `container`.
function hydrateDataViews( container ) {
	container
		.querySelectorAll( '[data-cortext-data-view]' )
		.forEach( ( el ) => {
			const script = el.querySelector( '.cortext-dv-init' );
			if ( ! script ) {
				return;
			}

			const root = createRoot( el );
			let init;
			try {
				init = JSON.parse( script.textContent );
			} catch {
				root.render( <PublicDataViewErrorFallback /> );
				return;
			}

			root.render(
				<PublicDataViewErrorBoundary>
					<PublicDataViews init={ init } />
				</PublicDataViewErrorBoundary>
			);
		} );
}

// Runs the page's custom blocks, each in its own isolated frame.
function hydrateCustomBlocks( container ) {
	const blocks = container.querySelectorAll( '[data-cortext-custom-block]' );
	if ( ! blocks.length ) {
		return;
	}
	import(
		/* webpackChunkName: "custom-block" */ './blocks/custom-block/CustomBlockFrame'
	).then( ( { default: CustomBlockFrame } ) => {
		blocks.forEach( ( el ) => {
			const init = el.querySelector( '.cortext-custom-block-init' );
			createRoot( el ).render(
				<CustomBlockFrame { ...JSON.parse( init.textContent ) } />
			);
		} );
	} );
}

// Brings the published page under `container` to life, on load and in the
// peek.
function hydrate( container ) {
	hydrateDocumentIcons( container );
	hydrateMentionIcons( container );
	hydrateDataViews( container );
	hydrateCustomBlocks( container );
}

hydrate( document );

// Rows and related documents open in a side peek, as in the app; links that
// aren't plain clicks, and pages without JavaScript, open the page itself.
// Listening on the way down, since chips in collection views stop clicks.
let peek;
document.addEventListener(
	'click',
	( event ) => {
		const link = event.target.closest?.( PEEK_LINKS );
		if (
			! link ||
			shouldUseNativeLink( event ) ||
			new URL( link.href ).origin !== window.location.origin
		) {
			return;
		}
		event.preventDefault();
		peek ??= import(
			/* webpackChunkName: "public-peek" */ './components/PublicPeek'
		).then( ( { mountPublicPeek } ) => mountPublicPeek( hydrate ) );
		peek.then(
			( open ) => open( link.href, link ),
			// Without the peek, the link opens as usual.
			() => window.location.assign( link.href )
		);
	},
	true
);
