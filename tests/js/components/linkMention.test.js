import { create } from '@wordpress/rich-text';

import '../../../src/components/mention/format';
import {
	fillPendingLinkMention,
	getLinkMentionHtml,
	getLinkMentionLabel,
	linkMentionIconRules,
} from '../../../src/components/mention/linkMention';

const URL = 'https://www.example.com/articles/post';
const DETAILS = {
	title: 'A post',
	icon: 'https://www.example.com/favicon.png',
};

describe( 'getLinkMentionLabel', () => {
	it( 'shows the link while the details load', () => {
		expect( getLinkMentionLabel( URL, undefined ) ).toBe( URL );
	} );

	it( 'shows the page title once they arrive', () => {
		expect( getLinkMentionLabel( URL, DETAILS ) ).toBe( 'A post' );
	} );

	it( 'falls back to the hostname without a title or details', () => {
		expect( getLinkMentionLabel( URL, { icon: DETAILS.icon } ) ).toBe(
			'example.com'
		);
		expect( getLinkMentionLabel( URL, null ) ).toBe( 'example.com' );
	} );
} );

describe( 'getLinkMentionHtml', () => {
	it( 'saves a plain link with the icon and a trailing space', () => {
		expect( getLinkMentionHtml( URL, DETAILS ) ).toBe(
			`<a class="cortext-link-mention" href="${ URL }" data-crtxt-link-icon="${ DETAILS.icon }">A post</a> `
		);
	} );

	it( 'keeps only icons on the web', () => {
		expect(
			getLinkMentionHtml( URL, {
				title: 'A post',
				icon: 'data:image/png;base64,AAAA',
			} )
		).toBe( `<a class="cortext-link-mention" href="${ URL }">A post</a> ` );
	} );

	it( 'leaves the icon out when the site has none', () => {
		expect( getLinkMentionHtml( URL, { title: 'A post' } ) ).toBe(
			`<a class="cortext-link-mention" href="${ URL }">A post</a> `
		);
	} );

	it( 'is never a document mention', () => {
		const html = getLinkMentionHtml( URL, DETAILS );
		expect( html ).not.toContain( 'data-crtxt-mention' );
		expect( html ).not.toContain( 'class="cortext-mention"' );
	} );

	it( 'is kept by rich text as a link mention', () => {
		const html = getLinkMentionHtml( URL, DETAILS ).trimEnd();
		const [ chip ] = create( { html } ).replacements;
		expect( chip ).toMatchObject( {
			type: 'cortext/link-mention',
			attributes: { href: URL, icon: DETAILS.icon },
			innerHTML: 'A post',
		} );
	} );
} );

describe( 'fillPendingLinkMention', () => {
	const pending = `Before ${ getLinkMentionHtml( URL, undefined ) }after`;
	const chipOf = ( value ) =>
		value.replacements.find( ( replacement ) => replacement );

	it( 'fills the chip still showing its link', () => {
		const value = fillPendingLinkMention( pending, URL, DETAILS );
		expect( value.text ).toBe( create( { html: pending } ).text );
		expect( chipOf( value ) ).toMatchObject( {
			attributes: { href: URL, icon: DETAILS.icon },
			innerHTML: 'A post',
		} );
	} );

	it( 'fills a chip whose link has a query string', () => {
		const url = 'https://www.example.com/search?a=1&b=2';
		const value = fillPendingLinkMention(
			`Before ${ getLinkMentionHtml( url, undefined ) }after`,
			url,
			DETAILS
		);
		expect( chipOf( value ).innerHTML ).toBe( 'A post' );
	} );

	it( 'uses the hostname when the details failed', () => {
		const value = fillPendingLinkMention( pending, URL, null );
		expect( chipOf( value ).innerHTML ).toBe( 'example.com' );
	} );

	it( 'leaves a chip that already has its title', () => {
		expect(
			fillPendingLinkMention(
				`Before ${ getLinkMentionHtml( URL, DETAILS ) }after`,
				URL,
				DETAILS
			)
		).toBeNull();
	} );

	it( 'does nothing once the chip is gone', () => {
		expect(
			fillPendingLinkMention( 'Before after', URL, DETAILS )
		).toBeNull();
	} );
} );

describe( 'linkMentionIconRules', () => {
	it( 'writes one rule per icon', () => {
		const root = document.createElement( 'div' );
		root.innerHTML = [
			getLinkMentionHtml( URL, DETAILS ),
			getLinkMentionHtml( `${ URL }/2`, DETAILS ),
			getLinkMentionHtml( URL, { title: 'No icon' } ),
		].join( '' );

		expect( linkMentionIconRules( root ) ).toBe(
			`.cortext-link-mention[data-crtxt-link-icon="${ DETAILS.icon }"]{--cortext-link-mention-icon:url("${ DETAILS.icon }")}`
		);
	} );

	it( 'escapes quotes in the icon address', () => {
		const root = document.createElement( 'div' );
		root.innerHTML = getLinkMentionHtml( URL, {
			title: 'Quoted',
			icon: 'https://example.com/a"b.png',
		} );

		expect( linkMentionIconRules( root ) ).toBe(
			'.cortext-link-mention[data-crtxt-link-icon="https://example.com/a\\"b.png"]{--cortext-link-mention-icon:url("https://example.com/a\\"b.png")}'
		);
	} );
} );
