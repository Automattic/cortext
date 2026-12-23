import { RichTextData } from '@wordpress/rich-text';

import '../../../src/components/mention/format';
import {
	collectTargets,
	findWikiLinks,
	linkBlocks,
} from '../../../src/folder/wikiLinks';

const text = ( html ) => RichTextData.fromHTMLString( html );
const linked = { id: 9, link: 'https://example.test/nowhere' };

describe( 'findWikiLinks', () => {
	it( 'reads the target, the text and the link as typed', () => {
		expect( findWikiLinks( 'See [[Work/Plan#Goals|the plan]].' ) ).toEqual(
			[
				{
					start: 4,
					end: 32,
					target: 'Work/Plan',
					label: 'the plan',
					typed: 'Work/Plan#Goals|the plan',
				},
			]
		);
	} );
} );

describe( 'findWikiLinks, for embeds', () => {
	it( 'leaves out images and other embedded files', () => {
		expect(
			findWikiLinks( '![[image.png]] ![[image.png|300]] [[Plan]]' ).map(
				( { target } ) => target
			)
		).toEqual( [ 'Plan' ] );
	} );
} );

describe( 'collectTargets', () => {
	it( 'finds each target once, inside other blocks too, but not in code', () => {
		const blocks = [
			{
				attributes: {
					content: text( '[[Plan]], [[plan]] <code>[[Code]]</code>' ),
				},
				innerBlocks: [
					{ attributes: { content: text( '[[Other]]' ) } },
				],
			},
		];

		expect( collectTargets( blocks ) ).toEqual( [ 'plan', 'Other' ] );
	} );
} );

describe( 'linkBlocks', () => {
	it( 'turns every link to the document into a mention and keeps each as typed', () => {
		const changes = linkBlocks(
			[
				{
					clientId: 'p',
					name: 'core/paragraph',
					attributes: {
						content: text(
							'[[Nowhere]], <em>x</em> [[nowhere|here]] and [[Other]]'
						),
						markdownStyle: { em: '_' },
					},
				},
			],
			'Nowhere',
			linked
		).get( 'p' );

		const html = changes.content.toHTMLString();
		expect( html.match( /data-crtxt-mention="9"/g ) ).toHaveLength( 2 );
		expect( html ).toContain( '>here</a> and [[Other]]' );
		expect( html ).toContain( '<em>x</em>' );
		expect( changes.markdownStyle ).toEqual( {
			em: '_',
			wiki: [
				[ 9, 'Nowhere' ],
				[ 9, 'nowhere|here' ],
			],
		} );
	} );

	it( 'keeps a list item’s link in its list, where the file reads it from', () => {
		const item = ( clientId, html ) => ( {
			clientId,
			name: 'core/list-item',
			attributes: { content: text( html ) },
		} );
		const changes = linkBlocks(
			[
				{
					clientId: 'list',
					name: 'core/list',
					attributes: {},
					innerBlocks: [
						item( 'a', '[[Nowhere]]' ),
						item( 'b', '[[Nowhere|b]]' ),
					],
				},
			],
			'Nowhere',
			linked
		);

		expect( [ ...changes.keys() ].sort() ).toEqual( [ 'a', 'b', 'list' ] );
		expect( changes.get( 'list' ).markdownStyle.wiki ).toEqual( [
			[ 9, 'Nowhere' ],
			[ 9, 'Nowhere|b' ],
		] );
	} );
} );
