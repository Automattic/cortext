import { parse, registerBlockType, serialize } from '@wordpress/blocks';
import { InnerBlocks } from '@wordpress/block-editor';
import { registerCoreBlocks } from '@wordpress/block-library';

import copy from '../../fixtures/notion-copy-with-databases.json';
import '../../../src/blocks/to-do-list';
import {
	convertNotionHtml,
	isBlank,
	isEmptyNotionCopy,
	linkOmittedBlocks,
} from '../../../src/components/notionPasteFallback';

const names = ( markup ) => parse( markup ).map( ( { name } ) => name );

beforeAll( () => {
	registerCoreBlocks();
	registerBlockType( 'cortext/callout', {
		apiVersion: 3,
		title: 'Callout',
		category: 'text',
		attributes: { icon: { type: 'object' } },
		save: () => <InnerBlocks.Content />,
	} );
} );

describe( 'linkOmittedBlocks', () => {
	it( 'stands a link in for each database Notion left out', () => {
		const { records, links, missing } = linkOmittedBlocks(
			JSON.stringify( copy.blocks ),
			copy.html
		);

		expect( [ links, missing ] ).toEqual( [ 3, 0 ] );
		const { blocks } = JSON.parse( records );
		expect( blocks ).toHaveLength( copy.blocks.blocks.length );
		const added = blocks
			.filter(
				( block, index ) => ! copy.blocks.blocks[ index ].blockSubtree
			)
			.map(
				( { blockId, blockSubtree } ) =>
					blockSubtree.block[ blockId ].value.properties.title[ 0 ]
			);
		expect( added.map( ( [ title ] ) => title ) ).toEqual( [
			'Courses',
			'To-do’s',
			'Clubs',
		] );
		expect( added[ 0 ][ 1 ][ 0 ][ 1 ] ).toMatch(
			/^https:\/\/www\.notion\.so\/[0-9a-f]{32}$/
		);
	} );

	it( 'links a database a drag skipped, which the HTML lacks', () => {
		const { records, links, missing } = linkOmittedBlocks(
			'{"blocks":[{"blockId":"d4e48c40-9da4","skipped":true}]}',
			'<p>Around it</p>'
		);
		expect( [ links, missing ] ).toEqual( [ 1, 0 ] );
		expect( records ).toContain(
			'[["Notion database",[["a","https://www.notion.so/d4e48c409da4"]]]]'
		);
	} );

	it( 'does it for blocks inside others, and counts those without a link', () => {
		const block = ( value ) => ( { value } );
		const { records, links, missing } = linkOmittedBlocks(
			JSON.stringify( {
				blocks: [
					{
						blockId: 'a',
						blockSubtree: {
							__version__: 3,
							block: {
								a: block( {
									type: 'callout',
									content: [
										'c1000000-0000-4000-8000-000000000001',
										'gone',
										'page',
									],
								} ),
								page: block( {
									type: 'page',
									content: [ 'x' ],
								} ),
							},
						},
					},
					{ blockId: 'columns' },
				],
			} ),
			'<a href="https://app.notion.com/Tasks-c1000000000040008000000000000001?pvs=21">Tasks</a>'
		);
		expect( [ links, missing ] ).toEqual( [ 1, 2 ] );
		expect( records ).toContain( '"Tasks"' );
	} );
} );

describe( 'convertNotionHtml', () => {
	it( 'turns the asides of a copy into callouts', () => {
		const markup = convertNotionHtml( copy.html );

		// Core logs what it pastes.
		expect( console ).toHaveLogged();
		expect( names( markup ) ).toEqual( [
			'core/heading',
			'cortext/callout',
			'core/paragraph',
			'cortext/callout',
			'core/paragraph',
			'cortext/callout',
			'core/separator',
			'core/paragraph',
		] );
		expect( markup ).not.toContain( 'aside' );
		const [ , callout, , second ] = parse( markup );
		expect( callout.attributes.icon ).toEqual( {
			type: 'emoji',
			value: '💡',
		} );
		expect( serialize( callout.innerBlocks ) ).toContain(
			'<p>Sort the courses by semester.</p>'
		);
		expect( second.innerBlocks ).toHaveLength( 2 );
	} );

	it( 'keeps to-dos ticked and images as their name', () => {
		const markup = convertNotionHtml(
			'<ul><li>[x]  Done</li><li>[ ]  Left</li></ul><p>Then</p><ul><li>Bullet</li></ul><p><img src="photo.png" alt="photo.png"></p>'
		);
		expect( console ).toHaveLogged();
		const [ toDos, , bullets, name ] = parse( markup );
		expect( toDos.attributes.toDo ).toBe( true );
		expect(
			toDos.innerBlocks.map( ( { attributes } ) => [
				String( attributes.content ),
				attributes.checked,
			] )
		).toEqual( [
			[ 'Done', true ],
			[ 'Left', false ],
		] );
		expect( bullets.attributes.toDo ).toBeUndefined();
		expect( String( name.attributes.content ) ).toBe( 'photo.png' );
	} );
} );

describe( 'isBlank', () => {
	it( 'is true for a copy with nothing in it', () => {
		expect( isBlank( '' ) ).toBe( true );
		expect(
			isBlank( '<!-- wp:paragraph --><p></p><!-- /wp:paragraph -->' )
		).toBe( true );
		expect( isBlank( convertNotionHtml( '<!-- notionvc: 1 -->' ) ) ).toBe(
			true
		);
		expect( console ).toHaveLogged();
	} );

	it( 'is false for anything to see', () => {
		expect(
			isBlank( '<!-- wp:paragraph --><p>Hi</p><!-- /wp:paragraph -->' )
		).toBe( false );
		expect(
			isBlank( '<!-- wp:separator --><hr/><!-- /wp:separator -->' )
		).toBe( false );
	} );
} );

describe( 'isEmptyNotionCopy', () => {
	const clipboard = ( html, text = '' ) => ( {
		getData: ( type ) => ( type === 'text/html' ? html : text ),
	} );

	it( 'knows a copy of a database title, which holds nothing', () => {
		expect(
			isEmptyNotionCopy(
				clipboard( '<meta charset="utf-8"><!-- notionvc: 1 -->' )
			)
		).toBe( true );
	} );

	it( 'leaves any other paste alone', () => {
		expect(
			isEmptyNotionCopy(
				clipboard( '<p>Hi</p><!-- notionvc: 1 -->', 'Hi' )
			)
		).toBe( false );
		expect( isEmptyNotionCopy( clipboard( '', 'Hi' ) ) ).toBe( false );
		expect( isEmptyNotionCopy( null ) ).toBe( false );
	} );
} );
