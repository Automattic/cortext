import {
	getSiteName,
	hasBookmarkDetails,
	toBookmarkAttributes,
} from '../../../src/blocks/bookmark/details';

describe( 'getSiteName', () => {
	it( 'drops a leading www.', () => {
		expect( getSiteName( 'https://www.example.com/a/b?c=d' ) ).toBe(
			'example.com'
		);
	} );

	it( 'keeps other subdomains', () => {
		expect( getSiteName( 'https://en.wikipedia.org/wiki/Atom' ) ).toBe(
			'en.wikipedia.org'
		);
	} );

	it( 'returns an empty string for an unparsable URL', () => {
		expect( getSiteName( 'not a url' ) ).toBe( '' );
	} );
} );

describe( 'toBookmarkAttributes', () => {
	it( 'maps url-details fields and adds the site name', () => {
		expect(
			toBookmarkAttributes( 'https://www.example.com/post', {
				title: 'A post',
				description: 'About things',
				image: 'https://example.com/og.png',
				icon: 'https://example.com/favicon.ico',
			} )
		).toEqual( {
			title: 'A post',
			description: 'About things',
			image: 'https://example.com/og.png',
			icon: 'https://example.com/favicon.ico',
			siteName: 'example.com',
		} );
	} );

	it( 'leaves empty fields unset', () => {
		expect(
			toBookmarkAttributes( 'https://example.com', {
				title: 'Example',
				description: '',
				image: '',
				icon: '',
			} )
		).toEqual( {
			title: 'Example',
			description: undefined,
			image: undefined,
			icon: undefined,
			siteName: 'example.com',
		} );
	} );

	it( 'keeps the site name when the request failed', () => {
		expect(
			toBookmarkAttributes( 'https://example.com/x', null ).siteName
		).toBe( 'example.com' );
	} );
} );

describe( 'hasBookmarkDetails', () => {
	it( 'is false for a link alone', () => {
		expect( hasBookmarkDetails( { url: 'https://example.com' } ) ).toBe(
			false
		);
	} );

	it( 'counts the site name so a failed request is not repeated', () => {
		expect(
			hasBookmarkDetails( {
				url: 'https://example.com',
				siteName: 'example.com',
			} )
		).toBe( true );
	} );
} );
