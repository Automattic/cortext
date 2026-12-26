/**
 * Tests for `src/components/importReport.js`: wording for what an import
 * couldn't bring across, by reason and by document.
 */

import {
	causeLines,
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
		expect( reasonLabel( 'property_not_imported', 2 ) ).toBe(
			'2 properties that couldn’t be imported'
		);
		expect( reasonLabel( 'values_only', 1 ) ).toBe(
			'1 property imported as plain values'
		);
	} );

	it( 'adds up what the values of properties and mentions lost', () => {
		expect( reasonLabel( 'relation_link_not_imported', 12 ) ).toBe(
			'12 links to documents that weren’t imported'
		);
		expect( reasonLabel( 'formatting_not_imported', 1 ) ).toBe(
			'1 text imported without its formatting or links'
		);
		expect( reasonLabel( 'people_limit', 2 ) ).toBe(
			'2 documents with 25 people in a property, the most Notion gives, so some may be missing'
		);
		expect( reasonLabel( 'mention_as_text', 3 ) ).toBe(
			'3 mentions imported as plain text'
		);
	} );

	it( 'still says something for a reason it has no words for', () => {
		expect( reasonLabel( 'download_failed', 4 ) ).toBe(
			'4 things that weren’t imported'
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

	it( 'counts the dates and people mentioned', () => {
		expect(
			documentDetail( 'mention_as_text', { kinds: { user: 1, date: 2 } } )
		).toBe( '2 dates, 1 person' );
		expect(
			documentDetail( 'mention_as_text', { kinds: { user: 3 } } )
		).toBe( '3 people' );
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

	it( 'leaves names to the lines that say why', () => {
		expect(
			documentDetail( 'property_not_imported', {
				kinds: { rollup: 1 },
				labels: [ 'Total' ],
				causes: [ { cause: 'rollup_unsupported', label: 'Total' } ],
			} )
		).toBe( '' );
		expect(
			documentDetail( 'save_failed', {
				kinds: { document: 1 },
				labels: [ 'Plan' ],
				causes: [
					{ cause: 'save_error', label: 'Plan', detail: 'Nope.' },
				],
			} )
		).toBe( '' );
		expect(
			documentDetail( 'save_failed', {
				kinds: { document: 1 },
				labels: [ 'Plan' ],
			} )
		).toBe( '“Plan”' );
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

describe( 'causeLines', () => {
	it( 'says why each property wasn’t imported, and what to do', () => {
		expect(
			causeLines( 'property_not_imported', {
				causes: [
					{
						cause: 'relation_target_not_imported',
						label: 'Project',
						detail: 'Projects',
					},
					{ cause: 'relation_target_not_imported', label: 'Sprint' },
					{
						cause: 'relation_target_unavailable',
						label: 'Owner',
						detail: 'People',
					},
					{
						cause: 'rollup_relation_skipped',
						label: 'Project count',
						detail: 'Project',
					},
					{
						cause: 'rollup_target_not_imported',
						label: 'Files',
						detail: 'Attachments',
					},
					{
						cause: 'rollup_unsupported',
						label: 'Done',
						detail: 'percent_checked',
					},
					{
						cause: 'rollup_reads_title',
						label: 'Task names',
						detail: 'Name',
					},
					{
						cause: 'rollup_target_type',
						label: 'Notes total',
						detail: 'Notes',
					},
				],
			} )
		).toEqual( [
			{
				text: '“Project” wasn’t imported: it links to Projects, which wasn’t part of this import.',
				action: 'Import Projects too, then import this again.',
			},
			{
				text: '“Sprint” wasn’t imported: it links to a collection that wasn’t part of this import.',
				action: 'Import that collection too, then import this again.',
			},
			{
				text: '“Owner” wasn’t imported: it links to People, which can’t take new links right now.',
				action: 'Check that People isn’t archived, locked or still importing, then import this again.',
			},
			{
				text: '“Project count” wasn’t imported: it rolls up “Project”, which wasn’t imported.',
			},
			{
				text: '“Files” wasn’t imported: it reads “Attachments”, which wasn’t imported.',
			},
			{
				text: '“Done” wasn’t imported: Cortext can’t calculate “Percent checked” yet.',
			},
			{
				text: '“Task names” wasn’t imported: Cortext can only count titles in a rollup for now.',
			},
			{
				text: '“Notes total” wasn’t imported: Cortext can’t calculate it on “Notes”.',
			},
		] );
	} );

	it( 'says which formulas were imported as values', () => {
		expect(
			causeLines( 'values_only', {
				causes: [
					{ cause: 'formula_static', label: 'Overdue' },
					{ cause: 'values_only', label: 'Task count' },
				],
			} ).map( ( { text } ) => text )
		).toEqual( [
			'“Overdue” was imported as the values Notion calculated: Cortext can’t run its formula yet.',
			'“Task count” was imported as the values Notion calculated: the export doesn’t say how to work them out.',
		] );
	} );

	it( 'puts formulas imported as values for the same reason on one line', () => {
		const values = ( label ) => ( { cause: 'values_only', label } );
		expect(
			causeLines( 'values_only', {
				causes: [
					values( 'Budget' ),
					{ cause: 'formula_static', label: 'Overdue' },
					values( 'Is big' ),
					values( 'Label' ),
					{ cause: 'formula_static', label: 'Due soon' },
					values( 'Task count' ),
				],
			} ).map( ( { text } ) => text )
		).toEqual( [
			'“Budget”, “Is big”, “Label” and 1 more were imported as the values Notion calculated: the export doesn’t say how to work them out.',
			'“Overdue” and “Due soon” were imported as the values Notion calculated: Cortext can’t run their formulas yet.',
		] );
	} );

	it( 'says why Cortext couldn’t run each formula imported as values', () => {
		const unknown = 'No property named “Hours total” was found.';
		expect(
			causeLines( 'values_only', {
				causes: [
					{
						cause: 'formula_static',
						label: 'Double hours',
						detail: unknown,
					},
					{
						cause: 'formula_static',
						label: 'Owner name',
						detail: 'For now, formulas can’t use person properties.',
					},
					{
						cause: 'formula_static',
						label: 'Triple hours',
						detail: unknown,
					},
				],
			} ).map( ( { text } ) => text )
		).toEqual( [
			'“Double hours” and “Triple hours” were imported as the values Notion calculated. Cortext can’t run their formulas: No property named “Hours total” was found.',
			'“Owner name” was imported as the values Notion calculated. Cortext can’t run its formula: For now, formulas can’t use person properties.',
		] );
	} );

	it( 'says why each rollup was imported as values', () => {
		expect(
			causeLines( 'values_only', {
				causes: [
					{
						cause: 'rollup_relation_skipped',
						label: 'Task count',
						detail: 'Tasks',
					},
					{
						cause: 'rollup_target_not_imported',
						label: 'Files',
						detail: 'Attachments',
					},
					{
						cause: 'rollup_reads_title',
						label: 'Task names',
						detail: 'Name',
					},
					{
						cause: 'rollup_target_type',
						label: 'Notes total',
						detail: 'Notes',
					},
					{
						cause: 'rollup_unsupported',
						label: 'Per stage',
						detail: 'count_per_group',
					},
				],
			} ).map( ( { text } ) => text )
		).toEqual( [
			'“Task count” was imported as the values Notion calculated: Cortext can’t calculate it without “Tasks”, the relation it rolls up.',
			'“Files” was imported as the values Notion calculated: Cortext can’t calculate it without “Attachments”, the property it reads.',
			'“Task names” was imported as the values Notion calculated: Cortext can only count titles in a rollup for now.',
			'“Notes total” was imported as the values Notion calculated: Cortext can’t calculate it on “Notes”.',
			'“Per stage” was imported as the values Notion calculated: Cortext can’t calculate “Count per group” yet.',
		] );
	} );

	it( 'tells a page that isn’t shared from one Notion won’t let it read', () => {
		expect(
			causeLines( 'unreadable', {
				causes: [ { cause: 'not_shared' }, { cause: 'no_access' } ],
			} )
		).toEqual( [
			{
				text: 'Cortext can’t see it in Notion: it isn’t shared with your integration, or it was deleted.',
				action: 'Share it with the integration in Notion, then import again.',
			},
			{
				text: 'Notion didn’t let your integration read it.',
				action: 'Check what the integration can do in Notion’s settings, then import again.',
			},
		] );
	} );

	it( 'gives each reason a file wasn’t copied one line', () => {
		expect(
			causeLines( 'file_not_copied', {
				causes: [
					{ cause: 'file_too_large', detail: '8 MB' },
					{
						cause: 'file_not_in_export',
						label: 'Attachments',
					},
					{ cause: 'file_not_in_export' },
					{ cause: 'file_expired' },
					{ cause: 'file_type_not_allowed' },
					{ cause: 'file_failed', detail: 'Timed out.' },
				],
			} ).map( ( { text } ) => text )
		).toEqual( [
			'It’s bigger than this site accepts (up to 8 MB).',
			'The export file doesn’t include it.',
			'The link Notion gave for the file ran out before it could be copied.',
			'This site doesn’t accept that kind of file.',
			'Couldn’t copy it: Timed out.',
		] );
	} );

	it( 'speaks of the files in the plural when one line covers several', () => {
		expect(
			causeLines( 'file_not_copied', {
				kinds: { icon: 1, cover: 1 },
				causes: [ { cause: 'file_failed', detail: 'Not Found' } ],
			} )
		).toEqual( [
			{
				text: 'Couldn’t copy them: Not Found',
				action: 'Import again to give them another try.',
			},
		] );
		expect(
			causeLines( 'file_not_copied', {
				kinds: { icon: 1, cover: 1 },
				causes: [
					{ cause: 'file_failed', detail: 'Not Found' },
					{ cause: 'file_expired' },
				],
			} )[ 0 ].text
		).toBe( 'Couldn’t copy it: Not Found' );
	} );

	it( 'says when Notion lost a file, and how to put it back', () => {
		expect(
			causeLines( 'file_not_copied', {
				kinds: { cover: 1 },
				causes: [ { cause: 'file_damaged' } ],
			} )
		).toEqual( [
			{
				text: 'Notion no longer has the file, or it’s damaged there.',
				action: 'Upload it again in Notion, then import again.',
			},
		] );
	} );

	it( 'names the documents that couldn’t be saved with the error', () => {
		expect(
			causeLines( 'save_failed', {
				causes: [
					{ cause: 'save_error', label: 'Plan', detail: 'Nope.' },
					{ cause: 'save_error', label: 'Ideas', detail: 'Nope.' },
				],
			} )
		).toEqual( [
			{
				text: 'Couldn’t save “Plan”, “Ideas”: Nope.',
				action: 'Import again to give it another try.',
			},
		] );
	} );

	it( 'says links lead to Notion once, however many there are', () => {
		expect(
			causeLines( 'link_not_imported', {
				kinds: { mention: 1 },
				causes: [ { cause: 'page_not_imported', detail: 'a' } ],
			} ).map( ( { text } ) => text )
		).toEqual( [
			'It still leads to Notion: the page it links to wasn’t part of this import.',
		] );
		expect(
			causeLines( 'link_not_imported', {
				kinds: { mention: 1, link: 1 },
				causes: [
					{ cause: 'page_not_imported', detail: 'a' },
					{ cause: 'page_not_imported', detail: 'b' },
				],
			} ).map( ( { text } ) => text )
		).toEqual( [
			'They still lead to Notion: what they link to wasn’t part of this import.',
		] );
	} );

	it( 'has nothing to say for a report saved without causes', () => {
		expect(
			causeLines( 'unsupported_property', {
				kinds: { relation: 1 },
				labels: [ 'Tasks' ],
			} )
		).toEqual( [] );
	} );
} );
