/**
 * Tests for `src/components/notionSkippedSummary.js`: the line that says
 * what an import couldn't bring across from Notion.
 */

import {
	kindLabels,
	skippedSummary,
} from '../../src/components/notionSkippedSummary';

const entry = ( kinds ) => ( {
	count: Object.values( kinds ).reduce( ( sum, n ) => sum + n, 0 ),
	kinds,
	documents: {},
} );

describe( 'skippedSummary', () => {
	it( 'returns null when nothing was skipped', () => {
		expect( skippedSummary( {} ) ).toBeNull();
		expect( skippedSummary( undefined ) ).toBeNull();
	} );

	it( 'names known block types and adds up the rest', () => {
		expect(
			skippedSummary( {
				unsupported_block: entry( {
					child_page: 3,
					ai_block: 1,
				} ),
				unreadable: entry( { page: 1, toggle: 1 } ),
				link_not_imported: entry( { mention: 1 } ),
				file_not_copied: entry( { image: 1, pdf: 1 } ),
			} )
		).toBe(
			'Not everything came across: 3 child pages, 1 page that couldn’t be read, 1 link to a page that wasn’t imported, 2 files that couldn’t be copied, 2 other blocks.'
		);
	} );

	it( 'names icons and covers that could not be copied', () => {
		expect(
			skippedSummary( {
				file_not_copied: entry( { icon: 2, cover: 1 } ),
			} )
		).toBe( 'Not everything came across: 2 icons, 1 cover.' );
	} );

	it( 'adds up links, properties and failed saves whatever their kind', () => {
		expect(
			skippedSummary( {
				unsupported_property: entry( { relation: 2, rollup: 1 } ),
				link_not_imported: entry( { mention: 1, link_to_page: 1 } ),
				save_failed: entry( { document: 1, content: 1 } ),
			} )
		).toBe(
			'Not everything came across: 3 properties, 2 links to pages that weren’t imported, 2 documents that couldn’t be saved.'
		);
	} );
} );

describe( 'kindLabels', () => {
	it( 'labels block counts and leaves out zeros', () => {
		expect(
			kindLabels( { child_page: 2, to_do: 0, breadcrumb: 1 } )
		).toEqual( [ '2 child pages', '1 other block' ] );
	} );
} );
