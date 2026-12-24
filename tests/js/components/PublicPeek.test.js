/**
 * Tests for `src/components/PublicPeek.js`.
 */
import { act, screen, waitFor } from '@testing-library/react';

import { mountPublicPeek } from '../../../src/components/PublicPeek';

// A row's published page in the Cortext look, with page-wide styles of its
// own and the styles of a block this page doesn't have.
const ROW_PAGE = `<!DOCTYPE html><html><head>
<style id="global-styles-inline-css">body{background-color:white}</style>
<style id="cortext-frontend-inline-css">:root{--cortext-canvas-surface:#fff}</style>
<style id="wp-block-quote-inline-css">.wp-block-quote{margin:0}</style>
</head><body class="cortext-public-page cortext-public-page--cortext-look">
<main class="cortext-public-page__content"><article>
<h1 class="wp-block-post-title">Knowledge graph</h1><p>See how documents connect.</p>
</article></main></body></html>`;

function respond( overrides = {} ) {
	return Promise.resolve( {
		ok: true,
		url: 'http://localhost/cortext/knowledge-graph/',
		headers: new Map( [ [ 'content-type', 'text/html; charset=UTF-8' ] ] ),
		text: () => Promise.resolve( ROW_PAGE ),
		...overrides,
	} );
}

describe( 'mountPublicPeek', () => {
	let open;

	beforeEach( () => {
		// jsdom lays nothing out, so it has nothing to scroll.
		window.HTMLElement.prototype.scrollTo = () => {};
		document.head.innerHTML =
			'<style id="global-styles-inline-css">body{background-color:#020817}</style>' +
			'<style id="cortext-frontend-inline-css">:root{--cortext-text:#191e28}</style>';
		document.body.style.backgroundColor = 'rgb(2, 8, 23)';
		window.fetch = jest.fn( () => respond() );
		open = mountPublicPeek( () => {} );
	} );

	afterEach( () => {
		document.body.innerHTML = '';
		document.body.removeAttribute( 'style' );
	} );

	it( "keeps this page's look, and brings over the row's block styles", async () => {
		const link = document.createElement( 'a' );
		link.href = 'http://localhost/cortext/knowledge-graph/';
		document.body.appendChild( link );

		await act( async () => open( link.href, link ) );
		await waitFor( () =>
			expect(
				screen.getByText( 'See how documents connect.' )
			).toBeInTheDocument()
		);

		const styles = [ ...document.head.querySelectorAll( 'style' ) ].map(
			( style ) => style.textContent
		);
		expect( styles ).not.toContain( 'body{background-color:white}' );
		expect( styles ).not.toContain(
			':root{--cortext-canvas-surface:#fff}'
		);
		expect( styles ).toContain( '.wp-block-quote{margin:0}' );
	} );

	it( "lays the panel on the page's own color", async () => {
		const link = document.createElement( 'a' );
		link.href = 'http://localhost/cortext/knowledge-graph/';
		document.body.appendChild( link );

		await act( async () => open( link.href, link ) );

		const panel = document.querySelector( '.cortext-public-peek' );
		expect(
			panel.parentElement.style.getPropertyValue(
				'--cortext-public-peek-surface'
			)
		).toBe( 'rgb(2, 8, 23)' );
	} );

	it.each( [
		[
			'a text file',
			{ headers: new Map( [ [ 'content-type', 'text/plain' ] ] ) },
		],
		[ 'a response without a type', { headers: new Map() } ],
		[ 'a page of another site', { url: 'https://example.com/page/' } ],
	] )( 'shows only pages of this site, not %s', async ( name, response ) => {
		window.fetch = jest.fn( () => respond( response ) );
		const link = document.createElement( 'a' );
		link.href = 'http://localhost/cortext/knowledge-graph/';
		document.body.appendChild( link );

		await act( async () => open( link.href, link ) );

		expect( window.fetch ).toHaveBeenCalled();
		expect( screen.queryByText( 'See how documents connect.' ) ).toBeNull();
		// jsdom can't navigate; it says so when the link opens on its own.
		expect( console ).toHaveErrored();
	} );
} );
