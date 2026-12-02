/**
 * Tests for the to-do list: the `checked` attribute on core list items, the
 * `[]` shortcut, and the helpers behind the editor toolbar and Enter.
 */
import { registerCoreBlocks } from '@wordpress/block-library';
import {
	findTransform,
	getBlockTransforms,
	parse,
	serialize,
} from '@wordpress/blocks';

import { TO_DO_PREFIX, isToDo } from '../../../src/blocks/to-do-list';
import {
	itemAddedByEnter,
	toggleListAttributes,
} from '../../../src/blocks/to-do-list/edit';

const LIST =
	'<!-- wp:list -->\n<ul class="wp-block-list"><!-- wp:list-item {"checked":true} -->\n<li>Done</li>\n<!-- /wp:list-item -->\n\n<!-- wp:list-item {"checked":false} -->\n<li>Open</li>\n<!-- /wp:list-item -->\n\n<!-- wp:list-item -->\n<li>Bullet</li>\n<!-- /wp:list-item --></ul>\n<!-- /wp:list -->';

beforeAll( () => {
	registerCoreBlocks();
} );

describe( 'to-do list items', () => {
	it( 'keep their state through a parse and save, with core list markup', () => {
		const [ list ] = parse( LIST );

		expect( list.isValid ).toBe( true );
		expect(
			list.innerBlocks.map( ( item ) => item.attributes.checked )
		).toEqual( [ true, false, undefined ] );
		expect( serialize( [ list ] ) ).toBe( LIST );
	} );

	it( 'are told apart from bullets', () => {
		expect( isToDo( { checked: false } ) ).toBe( true );
		expect( isToDo( { checked: true } ) ).toBe( true );
		expect( isToDo( {} ) ).toBe( false );
	} );
} );

describe( 'the [] shortcut', () => {
	it( 'turns a paragraph into a list with one unticked to-do', () => {
		const transform = findTransform(
			getBlockTransforms( 'from' ).filter(
				( { type } ) => type === 'prefix'
			),
			( { prefix } ) => prefix === TO_DO_PREFIX
		);
		const list = transform.transform( 'Buy milk' );

		expect( list.name ).toBe( 'core/list' );
		expect( list.attributes.ordered ).toBe( false );
		expect( list.innerBlocks ).toHaveLength( 1 );
		expect( list.innerBlocks[ 0 ].name ).toBe( 'core/list-item' );
		const { content, checked } = list.innerBlocks[ 0 ].attributes;
		expect( String( content ) ).toBe( 'Buy milk' );
		expect( checked ).toBe( false );
	} );
} );

describe( 'toggleListAttributes', () => {
	const items = [
		{ clientId: 'a', attributes: { checked: true } },
		{ clientId: 'b', attributes: {} },
	];

	it( 'makes bullets unticked to-dos and leaves to-dos alone', () => {
		expect( toggleListAttributes( items, true ) ).toEqual( {
			b: { checked: false },
		} );
	} );

	it( 'turns to-dos back into bullets', () => {
		expect( toggleListAttributes( items, false ) ).toEqual( {
			a: { checked: undefined },
		} );
	} );
} );

describe( 'itemAddedByEnter', () => {
	const selectFor = ( orders ) => ( {
		getBlockOrder: ( id ) => orders[ id ] ?? [],
	} );

	it( 'finds the item Enter added after the to-do', () => {
		expect(
			itemAddedByEnter(
				selectFor( { list: [ 'a', 'new', 'c' ] } ),
				'list',
				[ 'a', 'c' ]
			)
		).toBe( 'new' );
	} );

	it( 'finds the item Enter added before the to-do', () => {
		expect(
			itemAddedByEnter( selectFor( { list: [ 'new', 'a' ] } ), 'list', [
				'a',
			] )
		).toBe( 'new' );
	} );

	it( 'does nothing when Enter did not add an item to the list', () => {
		expect(
			itemAddedByEnter( selectFor( { list: [ 'a' ] } ), 'list', [ 'a' ] )
		).toBeUndefined();
		// Enter moved the empty item out of a nested list. The parent list
		// grew, but that list isn't the one being compared.
		expect(
			itemAddedByEnter(
				selectFor( { nested: [ 'x' ], parent: [ 'a', 'b', 'empty' ] } ),
				'nested',
				[ 'x', 'empty' ]
			)
		).toBeUndefined();
	} );
} );
