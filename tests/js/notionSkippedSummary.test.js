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

	it( 'tells a database’s templates from Notion’s template buttons', () => {
		expect( kindLabels( { database_template: 2, template: 1 } ) ).toEqual( [
			'2 templates',
			'1 other block',
		] );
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
					property: 'Roadmap',
					reason: 'view_layout',
					detail: 'timeline',
				},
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
				{
					property: 'Overview',
					type: 'dashboard',
					reason: 'view_not_imported',
				},
				{ property: '', reason: 'view_unreadable' },
			] )
		).toEqual( [
			'“Roadmap” is a timeline, which Cortext doesn’t have yet, so it was imported as a table.',
			'“Calendar” is a calendar by a date that wasn’t imported, so it was imported as a table.',
			'“Calendar” shows weekends, which it hid in Notion: Cortext’s calendar always shows them.',
			'“Board” was imported without its groups: Cortext can’t group by that property.',
			'“Board” was imported without its subgroups: Cortext groups by one property.',
			'“Board” was imported with its columns in the order of the property’s options.',
			'“Gallery” shows each row’s cover on its cards, instead of the image Notion shows.',
			'“All tasks” was imported without sorting by Owners, Created time.',
			'“All tasks” was imported without its filter, so it shows every row: Cortext can’t filter the same way yet.',
			'“Overview” is a dashboard, which Cortext doesn’t have yet, so it wasn’t imported.',
			'A view wasn’t imported: Notion didn’t let Cortext read it.',
		] );
	} );

	it( 'says that sub-items stayed as a relation', () => {
		expect(
			notesSummary( [
				{ property: '', collection: 'Tasks', reason: 'sub_items_off' },
				{
					property: '',
					collection: 'Tasks',
					reason: 'sub_items_unclear',
				},
			] )
		).toEqual( [
			'The sub-items of Tasks were imported as a relation: in Cortext, a document has one parent and nests up to 10 levels.',
			'The sub-items of Tasks were imported as a relation: Cortext couldn’t tell which side is the parent.',
		] );
	} );

	it( 'adds up the settings views lost in one line', () => {
		const wrapped = {
			property: 'All tasks',
			reason: 'view_details',
			detail: 'wrap,quick_filters',
		};
		expect( notesSummary( [ wrapped ] ) ).toEqual( [
			'“All tasks” was imported without some of its settings: wrapped text, quick filters.',
		] );
		expect(
			notesSummary( [
				wrapped,
				{ property: '', collection: 'Tasks', reason: 'rows_limit' },
				{
					property: 'Board',
					reason: 'view_details',
					detail: 'card_size,quick_filters',
				},
			] )
		).toEqual( [
			'Documents past the first 10000 in Tasks weren’t imported: Notion doesn’t give more.',
			'2 views were imported without some of their settings: wrapped text, card size and layout, quick filters.',
		] );
	} );

	it( 'says which way of grouping a view lost', () => {
		expect(
			notesSummary(
				[ 'week', 'relative', 'range', 'quarter' ].map(
					( detail ) => ( {
						property: 'Due',
						reason: 'view_group',
						detail,
					} )
				)
			)
		).toEqual( [
			'“Due” was imported without its groups: Cortext doesn’t group by week yet.',
			'“Due” was imported without its groups: Cortext doesn’t group by relative date yet.',
			'“Due” was imported without its groups: Cortext doesn’t group numbers in ranges yet.',
			'“Due” was imported without its groups: Cortext can’t group that way yet.',
		] );
	} );

	it( 'names the collection of a view when an import brought in several', () => {
		expect(
			notesSummary(
				[
					{
						property: 'Overview',
						collection: 'Tasks',
						type: 'dashboard',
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
			'“Overview” in Tasks is a dashboard, which Cortext doesn’t have yet, so it wasn’t imported.',
			'A view of Tasks wasn’t imported: Notion didn’t let Cortext read it.',
		] );
	} );

	it( 'says plainly that a view an earlier import left out wasn’t imported', () => {
		expect(
			notesSummary( [
				{
					property: 'Board',
					type: 'board',
					reason: 'view_not_imported',
				},
			] )
		).toEqual( [ '“Board” wasn’t imported.' ] );
	} );
} );
