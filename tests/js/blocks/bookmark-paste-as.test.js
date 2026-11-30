jest.mock( '@wordpress/blocks', () => ( {
	getBlockVariations: () => [
		{
			name: 'youtube',
			patterns: [ /^https?:\/\/(www\.)?youtube\.com\/.+/i ],
		},
		{ name: 'wordpress', patterns: [] },
	],
} ) );

import {
	getDefaultPasteAsOption,
	getPastedLink,
	isKnownEmbed,
} from '../../../src/blocks/bookmark/pasteAs';

describe( 'getPastedLink', () => {
	it( 'returns a lone http(s) link, trimmed', () => {
		expect( getPastedLink( '  https://example.com/a?b=c \n' ) ).toBe(
			'https://example.com/a?b=c'
		);
		expect( getPastedLink( 'http://example.com' ) ).toBe(
			'http://example.com'
		);
	} );

	it( 'ignores text around a link', () => {
		expect( getPastedLink( 'see https://example.com' ) ).toBeNull();
	} );

	it( 'ignores other protocols and plain text', () => {
		expect( getPastedLink( 'mailto:a@example.com' ) ).toBeNull();
		expect( getPastedLink( 'hello' ) ).toBeNull();
		expect( getPastedLink( '' ) ).toBeNull();
		expect( getPastedLink( undefined ) ).toBeNull();
	} );
} );

describe( 'isKnownEmbed', () => {
	it( 'matches a provider pattern', () => {
		expect( isKnownEmbed( 'https://www.youtube.com/watch?v=x' ) ).toBe(
			true
		);
	} );

	it( 'is false for other links', () => {
		expect( isKnownEmbed( 'https://example.com/post' ) ).toBe( false );
	} );
} );

describe( 'getDefaultPasteAsOption', () => {
	it( 'starts on Embed for a known provider', () => {
		expect(
			getDefaultPasteAsOption( 'https://youtube.com/watch?v=x' )
		).toBe( 'embed' );
	} );

	it( 'starts on Bookmark for other links', () => {
		expect( getDefaultPasteAsOption( 'https://example.com/post' ) ).toBe(
			'bookmark'
		);
	} );
} );
