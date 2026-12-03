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
			suggestions.map( ( { from, to, via, within } ) => [
				from.id,
				to.id,
				via,
				within,
			] )
		).toEqual( [ [ 'tasks', 'projects', null, null ] ] );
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

	it( 'warns when the target comes in with a picked page, in another job', () => {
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
			suggestions.map( ( { from, to, via, within } ) => [
				from.id,
				to.id,
				via?.id,
				within?.id,
			] )
		).toEqual( [
			[ 'tasks', 'projects', undefined, 'handbook' ],
			[ 'notes', 'tasks', 'handbook', undefined ],
		] );
	} );

	it( 'warns when a collection in a picked page links outside it', () => {
		const { nodes } = buildTree( pages, collections );
		const items = toImport( nodes, new Set( [ 'handbook', 'projects' ] ) );

		const suggestions = missingRelations( nodes, items );

		expect(
			suggestions.map( ( { from, to, via, within } ) => [
				from.id,
				to.id,
				via,
				within.id,
			] )
		).toEqual( [ [ 'tasks', 'projects', null, 'handbook' ] ] );
	} );
} );
