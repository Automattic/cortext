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
	getDocumentIdFromLink,
	getPasteAsOptions,
	getPastedLink,
	isKnownEmbed,
	isWorkspaceLink,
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

	it( 'starts on Mention when the link can be one', () => {
		expect(
			getDefaultPasteAsOption( 'https://youtube.com/watch?v=x', {
				mention: true,
			} )
		).toBe( 'mention' );
	} );
} );

describe( 'getPasteAsOptions', () => {
	it( 'offers the link and the blocks on an empty line', () => {
		expect( getPasteAsOptions() ).toEqual( [ 'url', 'bookmark', 'embed' ] );
	} );

	it( 'puts Mention first when the link can be one', () => {
		expect( getPasteAsOptions( { mention: true } ) ).toEqual( [
			'mention',
			'url',
			'bookmark',
			'embed',
		] );
	} );

	it( 'offers only inline options inside text', () => {
		expect( getPasteAsOptions( { mention: true, inText: true } ) ).toEqual(
			[ 'mention', 'url' ]
		);
	} );
} );

describe( 'getDocumentIdFromLink', () => {
	const settings = {
		adminUrl: 'https://site.test/wp-admin/',
		menuSlug: 'cortext',
	};
	const link = ( query ) =>
		getDocumentIdFromLink(
			`https://site.test/wp-admin/admin.php?${ query }`,
			settings
		);

	it( 'reads the id from a workspace address', () => {
		expect( link( 'page=cortext&p=/meeting-notes-42' ) ).toBe( 42 );
		expect( link( 'page=cortext&p=%2Fmeeting-notes-42' ) ).toBe( 42 );
		expect( link( 'page=cortext&p=/42' ) ).toBe( 42 );
	} );

	it( 'reads the page, not a peek open over it', () => {
		expect(
			link( 'page=cortext&p=/notes-42&peek=side:launch-plan-838' )
		).toBe( 42 );
	} );

	it( 'leaves out other screens and templates', () => {
		expect( link( 'page=cortext&p=/settings' ) ).toBeNull();
		expect( link( 'page=cortext&p=/traits' ) ).toBeNull();
		expect( link( 'page=cortext&p=/templates/12' ) ).toBeNull();
		expect( link( 'page=cortext&p=/' ) ).toBeNull();
		expect( link( 'page=cortext' ) ).toBeNull();
	} );

	it( 'leaves out other admin pages and other sites', () => {
		expect( link( 'page=other&p=/notes-42' ) ).toBeNull();
		expect(
			getDocumentIdFromLink(
				'https://elsewhere.test/wp-admin/admin.php?page=cortext&p=/notes-42',
				settings
			)
		).toBeNull();
		expect(
			getDocumentIdFromLink(
				'https://site.test/wp-admin/post.php?page=cortext&p=/notes-42',
				settings
			)
		).toBeNull();
	} );

	it( 'leaves out public permalinks, which hold no id', () => {
		expect(
			getDocumentIdFromLink(
				'https://site.test/cortext/projects/notes/',
				settings
			)
		).toBeNull();
	} );

	it( 'reads a relative admin address against the current site', () => {
		expect(
			getDocumentIdFromLink(
				`${ window.location.origin }/wp-admin/admin.php?page=cortext&p=/notes-42`,
				{ adminUrl: '/wp-admin', menuSlug: 'cortext' }
			)
		).toBe( 42 );
	} );
} );

describe( 'isWorkspaceLink', () => {
	const settings = {
		adminUrl: 'https://site.test/wp-admin/',
		menuSlug: 'cortext',
	};

	it( 'is true for any workspace address, document or not', () => {
		expect(
			isWorkspaceLink(
				'https://site.test/wp-admin/admin.php?page=cortext&p=/settings',
				settings
			)
		).toBe( true );
		expect(
			isWorkspaceLink(
				'https://site.test/wp-admin/admin.php?page=cortext&p=/notes-42',
				settings
			)
		).toBe( true );
	} );

	it( 'is false for other pages and sites', () => {
		expect(
			isWorkspaceLink(
				'https://site.test/wp-admin/admin.php?page=other',
				settings
			)
		).toBe( false );
		expect( isWorkspaceLink( 'https://example.com/post', settings ) ).toBe(
			false
		);
	} );
} );
