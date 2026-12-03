/**
 * Tests for `src/components/importReport.js`: wording for what an import
 * couldn't bring across, by reason and by document.
 */

import {
	documentCount,
	documentDetail,
	reasonLabel,
} from '../../src/components/importReport';

describe( 'reasonLabel', () => {
	it( 'names each reason with its count', () => {
		expect( reasonLabel( 'unsupported_block', 2 ) ).toBe(
			'2 blocks Cortext doesn’t have yet'
		);
		expect( reasonLabel( 'unreadable', 1 ) ).toBe(
			'1 page or block that couldn’t be read'
		);
		expect( reasonLabel( 'link_not_imported', 3 ) ).toBe(
			'3 links to pages that weren’t imported'
		);
		expect( reasonLabel( 'unsupported_property', 1 ) ).toBe(
			'1 property Cortext doesn’t have yet'
		);
		expect( reasonLabel( 'save_failed', 2 ) ).toBe(
			'Couldn’t save 2 documents'
		);
	} );

	it( 'still says something for a reason it has no words for', () => {
		expect( reasonLabel( 'download_failed', 4 ) ).toBe(
			'4 things that didn’t come across'
		);
	} );
} );

describe( 'documentDetail', () => {
	it( 'quotes the names a document carries', () => {
		expect(
			documentDetail( 'unsupported_property', {
				kinds: { relation: 1, rollup: 1 },
				labels: [ 'Tasks', 'Total' ],
			} )
		).toBe( '“Tasks”, “Total”' );
	} );

	it( 'counts blocks by type', () => {
		expect(
			documentDetail( 'unsupported_block', {
				kinds: { child_page: 2, ai_block: 1 },
			} )
		).toBe( '2 child pages, 1 other block' );
	} );

	it( 'adds up links whatever their kind', () => {
		expect(
			documentDetail( 'link_not_imported', {
				kinds: { mention: 1, link_to_page: 1 },
			} )
		).toBe( '2 links' );
	} );

	it( 'names icons and covers and adds up files that weren’t copied', () => {
		expect(
			documentDetail( 'file_not_copied', {
				kinds: { cover: 1, image: 2, pdf: 1 },
			} )
		).toBe( '1 cover, 3 files that couldn’t be copied' );
	} );

	it( 'names the properties whose files weren’t copied next to the rest', () => {
		expect(
			documentDetail( 'file_not_copied', {
				kinds: { cover: 1, image: 1, files: 2 },
				labels: [ 'Attachments' ],
			} )
		).toBe( '1 cover, 1 file that couldn’t be copied, “Attachments”' );
	} );

	it( 'has nothing to add for a document whose content wasn’t saved', () => {
		expect(
			documentDetail( 'save_failed', { kinds: { content: 1 } } )
		).toBe( '' );
	} );
} );

describe( 'documentCount', () => {
	it( 'adds up every kind', () => {
		expect( documentCount( { kinds: { child_page: 2, to_do: 3 } } ) ).toBe(
			5
		);
	} );
} );
