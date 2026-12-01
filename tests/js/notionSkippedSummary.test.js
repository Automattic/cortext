/**
 * Tests for `src/components/notionSkippedSummary.js`: the line that says
 * which Notion blocks an import couldn't bring across.
 */

import { skippedSummary } from '../../src/components/notionSkippedSummary';

describe( 'skippedSummary', () => {
	it( 'returns null when nothing was skipped', () => {
		expect( skippedSummary( {} ) ).toBeNull();
		expect( skippedSummary( undefined ) ).toBeNull();
	} );

	it( 'names known block types and adds up the rest', () => {
		expect(
			skippedSummary( {
				child_page: 3,
				page: 1,
				mention: 1,
				media: 2,
				ai_block: 1,
				breadcrumb: 1,
			} )
		).toBe(
			'Not everything came across: 3 child pages, 1 page that couldn’t be read, 1 link to a page that wasn’t imported, 2 files that couldn’t be copied, 2 other blocks.'
		);
	} );

	it( 'names icons and covers that could not be copied', () => {
		expect( skippedSummary( { icon: 2, cover: 1 } ) ).toBe(
			'Not everything came across: 2 icons, 1 cover.'
		);
	} );
} );
