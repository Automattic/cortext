/**
 * Tests for `src/components/notionSkippedSummary.js`: the line that says
 * what an import couldn't bring across from Notion.
 */

import {
	kindLabels,
	notesSummary,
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

	it( 'says apart links between documents that could not be saved', () => {
		expect(
			skippedSummary( {
				save_failed: entry( { document: 1, relation: 2 } ),
			} )
		).toBe(
			'Not everything came across: 1 document that couldn’t be saved, 2 documents’ links.'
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

describe( 'notesSummary', () => {
	const titleOf = ( id ) => ( { 'ds-2': 'Projects' } )[ id ];

	it( 'says which relation was left out and where it links', () => {
		expect(
			notesSummary(
				[
					{
						property: 'Project',
						reason: 'relation_target_not_imported',
						target: 'ds-2',
					},
					{
						property: 'Sprint',
						reason: 'relation_target_not_imported',
						target: 'ds-9',
					},
				],
				titleOf
			)
		).toEqual( [
			'Project wasn’t imported: it links to Projects, which wasn’t part of this import.',
			'Sprint wasn’t imported: it links to a collection that wasn’t part of this import.',
		] );
	} );

	it( 'names the collection when an import brought in several', () => {
		expect(
			notesSummary(
				[
					{
						property: 'Project',
						collection: 'Tasks',
						reason: 'relation_target_not_imported',
						target: 'ds-2',
					},
				],
				titleOf,
				true
			)
		).toEqual( [
			'Project in Tasks wasn’t imported: it links to Projects, which wasn’t part of this import.',
		] );
	} );

	it( 'says why a rollup was left out', () => {
		expect(
			notesSummary(
				[
					{
						property: 'Project budget',
						reason: 'rollup_relation_skipped',
						detail: 'Project',
					},
					{
						property: 'Files',
						reason: 'rollup_target_not_imported',
						detail: 'Attachments',
					},
					{
						property: 'Done',
						reason: 'rollup_unsupported',
						detail: 'percent_checked',
					},
					{
						property: 'Task names',
						reason: 'rollup_reads_title',
						detail: 'Name',
					},
				],
				titleOf
			)
		).toEqual( [
			'Project budget wasn’t imported: it rolls up Project, which wasn’t imported.',
			'Files wasn’t imported: it reads Attachments, which wasn’t imported.',
			'Done wasn’t imported: Cortext can’t calculate “Percent checked” yet.',
			'Task names wasn’t imported: Cortext can only count titles in a rollup for now.',
		] );
	} );

	it( 'says which formulas came in as values', () => {
		expect(
			notesSummary(
				[ { property: 'Overdue', reason: 'formula_static' } ],
				titleOf
			)
		).toEqual( [
			'Overdue came in as the values Notion calculated: Cortext can’t run its formula yet.',
		] );
	} );

	it( 'says what a Notion view lost on the way in', () => {
		expect(
			notesSummary(
				[
					{
						property: 'Calendar',
						reason: 'view_layout',
						detail: 'calendar',
					},
					{ property: 'Board', reason: 'view_group' },
					{ property: 'Board', reason: 'view_subgroup' },
					{ property: 'Gallery', reason: 'view_cover' },
					{
						property: 'All tasks',
						reason: 'view_sort',
						detail: 'Owners, Created time',
					},
					{ property: 'All tasks', reason: 'view_filter' },
					{ property: 'Timeline', reason: 'view_not_imported' },
					{ property: '', reason: 'view_unreadable' },
				],
				titleOf
			)
		).toEqual( [
			'“Calendar” is a calendar, which Cortext doesn’t have yet, so it came in as a table.',
			'“Board” came in without its groups: Cortext can’t group by that property.',
			'“Board” came in without its subgroups: Cortext groups by one property.',
			'“Gallery” shows each row’s cover on its cards, instead of the image Notion shows.',
			'“All tasks” came in without sorting by Owners, Created time.',
			'“All tasks” came in without its filter, so it shows every row: Cortext can’t filter the same way yet.',
			'“Timeline” wasn’t imported: Cortext brings in the first view of each database.',
			'A view wasn’t imported: Notion didn’t let Cortext read it.',
		] );
	} );

	it( 'names the collection of a view when an import brought in several', () => {
		expect(
			notesSummary(
				[
					{
						property: 'Timeline',
						collection: 'Tasks',
						reason: 'view_not_imported',
					},
					{
						property: '',
						collection: 'Tasks',
						reason: 'view_unreadable',
					},
				],
				titleOf,
				true
			)
		).toEqual( [
			'“Timeline” in Tasks wasn’t imported: Cortext brings in the first view of each database.',
			'A view of Tasks wasn’t imported: Notion didn’t let Cortext read it.',
		] );
	} );
} );
