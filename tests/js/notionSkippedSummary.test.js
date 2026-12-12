/**
 * Tests for `src/components/notionSkippedSummary.js`: the wording for block
 * counts and for what Notion views lost on the way in.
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
	it( 'says once that people came in by name', () => {
		expect(
			notesSummary(
				[ { collection: 'Tasks', reason: 'people_by_name' } ],
				true
			)
		).toEqual( [
			'Notion didn’t share some people’s emails, so they were matched by name: to the one member with that exact name, or as a guest when there isn’t one.',
		] );
	} );

	it( 'says what a Notion view lost on the way in', () => {
		expect(
			notesSummary( [
				{
					property: 'Hours',
					reason: 'view_layout',
					detail: 'chart',
				},
				{ property: 'Roadmap', reason: 'view_timeline_date' },
				{ property: 'Roadmap', reason: 'view_timeline_end' },
				{ property: 'Calendar', reason: 'view_calendar_date' },
				{ property: 'Calendar', reason: 'view_weekends' },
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
			] )
		).toEqual( [
			'“Hours” is a chart, which Cortext doesn’t have yet, so it was imported as a table.',
			'“Roadmap” is a timeline by a date that wasn’t imported, so it was imported as a table.',
			'“Roadmap” ends its bars on a date that wasn’t imported, so each bar ends on its start’s own end.',
			'“Calendar” is a calendar by a date that wasn’t imported, so it was imported as a table.',
			'“Calendar” shows weekends, which it hid in Notion: Cortext’s calendar always shows them.',
			'“Board” was imported without its groups: Cortext can’t group by that property.',
			'“Board” was imported without its subgroups: Cortext groups by one property.',
			'“Board” was imported with its columns in the order of the property’s options.',
			'“Gallery” shows each row’s cover on its cards, instead of the image Notion shows.',
			'“All tasks” was imported without sorting by Owners, Created time.',
			'“All tasks” was imported without its filter, so it shows every row: Cortext can’t filter the same way yet.',
			'“Timeline” wasn’t imported: Cortext imports the first view of each database.',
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
				true
			)
		).toEqual( [
			'“Timeline” in Tasks wasn’t imported: Cortext imports the first view of each database.',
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

		expect( notesSummary( notes, true ) ).toEqual( [
			'3 other views of Tasks weren’t imported: Cortext imports the first view of each database.',
			'“Map” in Projects wasn’t imported: Cortext imports the first view of each database.',
		] );
	} );

	it( 'counts the left-out views without naming the collection of a single import', () => {
		const notes = [ 'Board', 'Calendar' ].map( ( property ) => ( {
			property,
			reason: 'view_not_imported',
			collection: 'Tasks',
			collection_id: 1,
		} ) );

		expect( notesSummary( notes ) ).toEqual( [
			'2 other views weren’t imported: Cortext imports the first view of each database.',
		] );
	} );
} );
