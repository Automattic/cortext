/**
 * Tests for the tree helpers in `src/components/NotionPicker.js`: where each
 * Notion item sits, what a pick imports and which links it would lose.
 */

import {
	buildTree,
	missingRelations,
	toImport,
} from '../../src/components/NotionPicker';

const pages = [
	{ id: 'handbook', title: 'Handbook', parent_id: '' },
	{ id: 'onboarding', title: 'Onboarding', parent_id: 'handbook' },
	{ id: 'stray', title: 'Stray', parent_id: 'not-shared' },
];
const collections = [
	{
		id: 'tasks',
		title: 'Tasks',
		parent_id: 'handbook',
		relation_targets: [ 'projects' ],
	},
	{ id: 'projects', title: 'Projects', parent_id: '', relation_targets: [] },
	{
		id: 'people',
		title: 'People',
		parent_id: 'onboarding',
		relation_targets: [ 'not-shared' ],
	},
];

describe( 'buildTree', () => {
	it( 'puts each item under the page that holds it', () => {
		const { childrenOf } = buildTree( pages, collections );

		expect( childrenOf.get( '' ) ).toEqual( [
			'handbook',
			'stray',
			'projects',
		] );
		expect( childrenOf.get( 'handbook' ) ).toEqual( [
			'onboarding',
			'tasks',
		] );
		expect( childrenOf.get( 'onboarding' ) ).toEqual( [ 'people' ] );
	} );
} );

describe( 'toImport', () => {
	it( 'leaves out what a picked page already brings', () => {
		const { nodes } = buildTree( pages, collections );

		const items = toImport(
			nodes,
			new Set( [ 'handbook', 'people', 'projects' ] )
		);

		expect( items.map( ( item ) => item.id ) ).toEqual( [
			'handbook',
			'projects',
		] );
	} );
} );

describe( 'missingRelations', () => {
	it( 'suggests the collections a picked one links to', () => {
		const { nodes } = buildTree( pages, collections );
		const items = toImport( nodes, new Set( [ 'tasks' ] ) );

		const suggestions = missingRelations( nodes, items );

		expect(
			suggestions.map( ( { from, to, within } ) => [
				from.id,
				to.id,
				within,
			] )
		).toEqual( [ [ 'tasks', 'projects', null ] ] );
	} );

	it( 'says nothing once the target is picked, or when it isn’t shared', () => {
		const { nodes } = buildTree( pages, collections );

		expect(
			missingRelations(
				nodes,
				toImport( nodes, new Set( [ 'tasks', 'projects', 'people' ] ) )
			)
		).toEqual( [] );
	} );

	it( 'says nothing when the target was imported before and isn’t picked', () => {
		const { nodes } = buildTree(
			pages,
			collections.map( ( collection ) =>
				collection.id === 'projects'
					? { ...collection, document_id: 12 }
					: collection
			)
		);

		expect(
			missingRelations( nodes, toImport( nodes, new Set( [ 'tasks' ] ) ) )
		).toEqual( [] );
		expect(
			missingRelations(
				nodes,
				toImport( nodes, new Set( [ 'handbook', 'projects' ] ) )
			)
		).toEqual( [] );
	} );

	it( 'says nothing when the target is imported with a page imported first', () => {
		const { nodes } = buildTree( pages, [
			...collections,
			{
				id: 'notes',
				title: 'Notes',
				parent_id: '',
				relation_targets: [ 'tasks' ],
			},
		] );
		const items = toImport( nodes, new Set( [ 'handbook', 'notes' ] ) );

		const suggestions = missingRelations( nodes, items );

		expect(
			suggestions.map( ( { from, to, within } ) => [
				from.id,
				to.id,
				within.id,
			] )
		).toEqual( [ [ 'tasks', 'projects', 'handbook' ] ] );
	} );

	it( 'warns when a one-way target is imported with a page imported later', () => {
		const { nodes } = buildTree(
			[ ...pages, { id: 'archive', title: 'Archive', parent_id: '' } ],
			[
				{
					id: 'tasks',
					title: 'Tasks',
					parent_id: 'handbook',
					relation_targets: [],
				},
				{
					id: 'notes',
					title: 'Notes',
					parent_id: 'archive',
					relation_targets: [ 'tasks' ],
				},
			]
		);

		const later = missingRelations(
			nodes,
			toImport( nodes, new Set( [ 'archive', 'handbook' ] ) )
		);
		const earlier = missingRelations(
			nodes,
			toImport( nodes, new Set( [ 'handbook', 'archive' ] ) )
		);

		expect(
			later.map( ( { from, to, within, later: afterwards } ) => [
				from.id,
				to.id,
				within.id,
				afterwards,
			] )
		).toEqual( [ [ 'notes', 'tasks', 'archive', true ] ] );
		expect( earlier ).toEqual( [] );
	} );

	it( 'says nothing when a two-way target is imported later', () => {
		const { nodes } = buildTree(
			pages,
			collections.map( ( collection ) =>
				collection.id === 'projects'
					? { ...collection, relation_targets: [ 'tasks' ] }
					: collection
			)
		);

		expect(
			missingRelations(
				nodes,
				toImport( nodes, new Set( [ 'handbook', 'projects' ] ) )
			)
		).toEqual( [] );
	} );

	it( 'says nothing when the target is imported or queued in this session', () => {
		const { nodes } = buildTree( pages, collections );
		const items = toImport( nodes, new Set( [ 'handbook' ] ) );

		expect(
			missingRelations( nodes, items, ( id ) => id === 'projects' )
		).toEqual( [] );
	} );

	it( 'warns when a collection in a picked page links outside it', () => {
		const { nodes } = buildTree( pages, collections );
		const items = toImport( nodes, new Set( [ 'handbook', 'projects' ] ) );

		const suggestions = missingRelations( nodes, items );

		expect(
			suggestions.map( ( { from, to, within } ) => [
				from.id,
				to.id,
				within.id,
			] )
		).toEqual( [ [ 'tasks', 'projects', 'handbook' ] ] );
	} );
} );
