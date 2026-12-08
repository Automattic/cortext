/**
 * Tests for `src/documents/headings.js`.
 */

import { getDocumentHeadings } from '../../../src/documents/headings';

const heading = ( clientId, content, level ) => ( {
	clientId,
	name: 'core/heading',
	attributes: { content, ...( level ? { level } : {} ) },
	innerBlocks: [],
} );

const block = ( clientId, innerBlocks = [] ) => ( {
	clientId,
	name: 'core/group',
	attributes: {},
	innerBlocks,
} );

describe( 'getDocumentHeadings', () => {
	it( 'returns headings in reading order, nested ones included', () => {
		const blocks = [
			heading( 'a', 'First', 2 ),
			block( 'cols', [
				block( 'col', [ heading( 'b', 'Inside columns', 3 ) ] ),
			] ),
			heading( 'c', 'Last', 4 ),
		];

		expect( getDocumentHeadings( blocks ) ).toEqual( [
			{ clientId: 'a', level: 2, text: 'First' },
			{ clientId: 'b', level: 3, text: 'Inside columns' },
			{ clientId: 'c', level: 4, text: 'Last' },
		] );
	} );

	it( 'uses level 2 when the block has the default level', () => {
		expect( getDocumentHeadings( [ heading( 'a', 'Plain' ) ] ) ).toEqual( [
			{ clientId: 'a', level: 2, text: 'Plain' },
		] );
	} );

	it( 'keeps the text and drops the formatting', () => {
		const blocks = [
			heading( 'a', 'Ship <strong>small</strong> &amp; <em>often</em>' ),
		];

		expect( getDocumentHeadings( blocks )[ 0 ].text ).toBe(
			'Ship small & often'
		);
	} );

	it( 'keeps the name of a mention in the heading', () => {
		const blocks = [
			heading(
				'a',
				'Sync with <a class="cortext-mention" data-crtxt-id="4" href="#">Ana</a>'
			),
		];

		expect( getDocumentHeadings( blocks )[ 0 ].text ).toBe(
			'Sync with Ana'
		);
	} );

	it( 'reads rich text objects as well as strings', () => {
		const richText = { toString: () => 'From <em>rich</em> text' };

		expect(
			getDocumentHeadings( [ heading( 'a', richText ) ] )[ 0 ].text
		).toBe( 'From rich text' );
	} );

	it( 'skips empty headings', () => {
		const blocks = [ heading( 'a', '' ), heading( 'b', '  ' ) ];

		expect( getDocumentHeadings( blocks ) ).toEqual( [] );
	} );
} );
