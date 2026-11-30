import {
	canBecomeBookmark,
	cannotEmbed,
	isRemotePageError,
} from '../../../src/blocks/bookmark/embedFallback';

describe( 'cannotEmbed', () => {
	it( 'is true with no preview', () => {
		expect( cannotEmbed( undefined, false ) ).toBe( true );
	} );

	it( 'is true for a fallback preview', () => {
		expect( cannotEmbed( { html: '<a href="x">x</a>' }, true ) ).toBe(
			true
		);
	} );

	it( 'is true when no oEmbed provider exists', () => {
		expect( cannotEmbed( { html: false }, false ) ).toBe( true );
	} );

	it( 'is true for a WordPress 404', () => {
		expect( cannotEmbed( { data: { status: 404 } }, false ) ).toBe( true );
	} );

	it( 'is false for a real embed', () => {
		expect(
			cannotEmbed( { html: '<iframe></iframe>', type: 'video' }, false )
		).toBe( false );
	} );
} );

describe( 'canBecomeBookmark', () => {
	it( 'accepts a generic embed with a URL', () => {
		expect( canBecomeBookmark( { url: 'https://example.com/post' } ) ).toBe(
			true
		);
	} );

	it( 'skips provider variations', () => {
		expect(
			canBecomeBookmark( {
				url: 'https://youtube.com/watch?v=nope',
				providerNameSlug: 'youtube',
			} )
		).toBe( false );
	} );

	it( 'waits while core retries a URL without its trailing slash', () => {
		expect(
			canBecomeBookmark( { url: 'https://example.com/post/' } )
		).toBe( false );
	} );

	it( 'skips an embed with no URL', () => {
		expect( canBecomeBookmark( {} ) ).toBe( false );
	} );
} );

describe( 'isRemotePageError', () => {
	it( 'is true when the linked page refused WordPress', () => {
		expect( isRemotePageError( { code: 'no_response' }, true ) ).toBe(
			true
		);
		expect( isRemotePageError( { code: 'no_content' }, true ) ).toBe(
			true
		);
	} );

	it( 'is false while the browser is offline', () => {
		expect( isRemotePageError( { code: 'no_response' }, false ) ).toBe(
			false
		);
	} );

	it( 'is false for other failures', () => {
		expect(
			isRemotePageError( { code: 'internal_server_error' }, true )
		).toBe( false );
		expect( isRemotePageError( 'not a valid URL', true ) ).toBe( false );
	} );
} );
