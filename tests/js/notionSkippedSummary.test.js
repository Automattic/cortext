/**
 * Tests for `src/components/notionSkippedSummary.js`: the wording for what
 * an import couldn't bring across from Notion.
 */

import {
	kindLabels,
	notesSummary,
} from '../../src/components/notionSkippedSummary';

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

	it( 'says which formulas and rollups an export brought as values', () => {
		expect(
			notesSummary(
				[ { property: 'Task count', reason: 'values_only' } ],
				titleOf
			)
		).toEqual( [
			'Task count came in as the values Notion calculated: the export doesn’t say how to work them out.',
		] );
	} );

	it( 'says once that people came in by name', () => {
		expect(
			notesSummary(
				[ { collection: 'Tasks', reason: 'people_by_name' } ],
				titleOf,
				true
			)
		).toEqual( [
			'People came in by name only: Notion didn’t share their emails, so nobody could be matched to an account here.',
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
					{ property: 'Board', reason: 'view_column_order' },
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
			'“Board” came in with its columns in the order of the property’s options.',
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

	it( 'gives the views a database left out one line', () => {
		const notes = [
			{
				property: 'Board',
				reason: 'view_not_imported',
				collection: 'Tasks',
				collection_id: 1,
			},
			{
				property: 'Calendar',
				reason: 'view_not_imported',
				collection: 'Tasks',
				collection_id: 1,
			},
			{
				property: 'Score',
				reason: 'formula_static',
				collection: 'Tasks',
				collection_id: 1,
			},
			{
				property: 'Gallery',
				reason: 'view_not_imported',
				collection: 'Tasks',
				collection_id: 1,
			},
			{
				property: 'Map',
				reason: 'view_not_imported',
				collection: 'Projects',
				collection_id: 2,
			},
		];

		expect( notesSummary( notes, titleOf, true ) ).toEqual( [
			'3 other views of Tasks weren’t imported: Cortext brings in the first view of each database.',
			'Score in Tasks came in as the values Notion calculated: Cortext can’t run its formula yet.',
			'“Map” in Projects wasn’t imported: Cortext brings in the first view of each database.',
		] );
	} );

	it( 'counts the left-out views without naming the collection of a single import', () => {
		const notes = [ 'Board', 'Calendar' ].map( ( property ) => ( {
			property,
			reason: 'view_not_imported',
			collection: 'Tasks',
			collection_id: 1,
		} ) );

		expect( notesSummary( notes, titleOf ) ).toEqual( [
			'2 other views weren’t imported: Cortext brings in the first view of each database.',
		] );
	} );
} );
