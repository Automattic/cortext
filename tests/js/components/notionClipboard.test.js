import {
	NOTION_BLOCKS_TYPE,
	NOTION_CELLS_TYPE,
	NOTION_TEXT_SELECTION_TYPE,
	getNotionBlocks,
	getNotionCells,
	hasDatabaseRows,
	getCopyAttributes,
	getPastePlace,
	isLineOfText,
	isNotionFile,
} from '../../../src/components/notionClipboard';

function clipboard( data ) {
	return { getData: ( type ) => data[ type ] ?? '' };
}

describe( 'getNotionBlocks', () => {
	it( "returns Notion's records of the copied blocks", () => {
		expect(
			getNotionBlocks(
				clipboard( {
					[ NOTION_BLOCKS_TYPE ]: '{"blocks":[]}',
					'text/html': '<p>x</p>',
				} )
			)
		).toBe( '{"blocks":[]}' );
	} );

	it( 'finds them in a selection made by dragging', () => {
		expect(
			getNotionBlocks(
				clipboard( {
					[ NOTION_TEXT_SELECTION_TYPE ]:
						'{"blockSelection":{"blocks":[]},"action":"copy"}',
				} )
			)
		).toBe( '{"blocks":[]}' );
		expect(
			getNotionBlocks(
				clipboard( { [ NOTION_TEXT_SELECTION_TYPE ]: '{"tree":{}}' } )
			)
		).toBeNull();
	} );

	it( 'gives the databases a drag skipped their place', () => {
		const node = ( id, ...children ) => ( { value: { id }, children } );
		const entry = ( blockId, ...inside ) => ( {
			blockId,
			blockSubtree: {
				block: Object.fromEntries(
					[ blockId, ...inside ].map( ( id ) => [ id, {} ] )
				),
			},
		} );
		const { blocks } = JSON.parse(
			getNotionBlocks(
				clipboard( {
					[ NOTION_TEXT_SELECTION_TYPE ]: JSON.stringify( {
						blockSelection: {
							blocks: [
								entry( 'question' ),
								entry( 'columns', 'text' ),
								entry( 'end' ),
							],
						},
						// The callout is only partly selected, so its
						// question is copied without it.
						tree: node(
							'page',
							node( 'callout', node( 'question' ) ),
							node( 'tasks' ),
							node( 'columns', node( 'text' ) ),
							node( 'courses' ),
							node( 'clubs' ),
							node( 'end' )
						),
					} ),
				} )
			)
		);
		expect(
			blocks.map( ( { blockId, skipped } ) => [ blockId, !! skipped ] )
		).toEqual( [
			[ 'question', false ],
			[ 'tasks', true ],
			[ 'columns', false ],
			[ 'courses', true ],
			[ 'clubs', true ],
			[ 'end', false ],
		] );
	} );

	it( 'ignores pastes from anywhere else', () => {
		expect(
			getNotionBlocks( clipboard( { 'text/html': '<p>x</p>' } ) )
		).toBeNull();
		expect( getNotionBlocks( null ) ).toBeNull();
	} );
} );

describe( 'getNotionCells', () => {
	const row = { table: 'block', id: 'x', spaceId: 'y' };
	const cells = ( rows, text ) =>
		getNotionCells(
			clipboard( {
				[ NOTION_CELLS_TYPE ]: JSON.stringify(
					rows.map( ( runs ) => runs.map( ( run ) => [ run, row ] ) )
				),
				'text/plain': text,
			} )
		);
	const read = ( records ) => {
		const { blockId, blockSubtree } = JSON.parse( records ).blocks[ 0 ];
		const { format, content } = blockSubtree.block[ blockId ].value;
		return content.map( ( id ) =>
			format.table_block_column_order.map(
				( column ) =>
					blockSubtree.block[ id ].value.properties[ column ]
			)
		);
	};

	it( 'makes a table of them, with their formatting', () => {
		const link = [ [ 'Docs', [ [ 'a', 'https://example.com' ] ] ] ];
		expect(
			read(
				cells(
					[
						[ [ [ 'Kate Lewis' ] ], [ [ 'Marketing' ] ] ],
						[ link, null ],
					],
					'Kate Lewis\tMarketing\nDocs\t'
				)
			)
		).toEqual( [
			[ [ [ 'Kate Lewis' ] ], [ [ 'Marketing' ] ] ],
			[ link, [] ],
		] );
	} );

	it( 'takes the names of people and pages from the text', () => {
		const person = [ [ '‣', [ [ 'u', 'id' ] ] ] ];
		const names = [ [ [ [ 'Plan' ] ], person ] ];
		expect( read( cells( names, 'Plan\tKate' ) )[ 0 ][ 1 ] ).toEqual( [
			[ 'Kate' ],
		] );
		// Text that doesn't line up with the cells can't tell.
		expect( read( cells( names, 'Plan' ) )[ 0 ][ 1 ] ).toEqual( person );
	} );

	it( 'leaves a single cell, and any other paste, alone', () => {
		expect( cells( [ [ [ [ 'Kate' ] ] ] ], 'Kate' ) ).toBeNull();
		expect(
			getNotionCells( clipboard( { 'text/plain': 'a\tb' } ) )
		).toBeNull();
		expect( getNotionCells( null ) ).toBeNull();
	} );
} );

function copied( ...records ) {
	return JSON.stringify( {
		blocks: records.map( ( value, id ) => ( {
			blockId: String( id ),
			blockSubtree: { block: { [ id ]: { value } } },
		} ) ),
	} );
}

const LINE = copied( { type: 'header' } );
const BLOCKS = copied( { type: 'text' }, { type: 'text' } );

describe( 'isLineOfText', () => {
	it( 'is one text block with nothing inside', () => {
		expect( isLineOfText( LINE ) ).toBe( true );
		expect(
			isLineOfText(
				copied( { value: { type: 'text' }, role: 'reader' } )
			)
		).toBe( true );
	} );

	it( 'is nothing else', () => {
		expect( isLineOfText( BLOCKS ) ).toBe( false );
		expect( isLineOfText( copied( { type: 'image' } ) ) ).toBe( false );
		expect(
			isLineOfText( copied( { type: 'text', content: [ 'x' ] } ) )
		).toBe( false );
		expect( isLineOfText( '{"blocks":[{"blockId":"x"}]}' ) ).toBe( false );
	} );
} );

describe( 'hasDatabaseRows', () => {
	it( 'tells a row from a page', () => {
		const row = { type: 'page', parent_table: 'collection' };
		const page = { type: 'page', parent_table: 'block' };
		expect( hasDatabaseRows( copied( page, row ) ) ).toBe( true );
		expect( hasDatabaseRows( copied( { value: row } ) ) ).toBe( true );
		expect( hasDatabaseRows( copied( page ) ) ).toBe( false );
		expect( hasDatabaseRows( '{"blocks":[{"blockId":"x"}]}' ) ).toBe(
			false
		);
	} );
} );

describe( 'getPastePlace', () => {
	function element( html ) {
		document.body.innerHTML = html;
		const target = document.querySelector( '.target' );
		// jsdom has no `isContentEditable`.
		target.isContentEditable = target.hasAttribute( 'contenteditable' );
		return target;
	}

	const CANVAS = { isInCanvas: true, hasSelection: true };
	const NOTHING = { isInCanvas: false, hasSelection: false };

	it( 'leaves a paste in the text, or on a selected block, to core', () => {
		const text = element( '<p class="target" contenteditable>' );
		expect( getPastePlace( text, BLOCKS, CANVAS ) ).toBe( 'cursor' );
		const block = element( '<figure class="target">' );
		expect( getPastePlace( block, BLOCKS, CANVAS ) ).toBe( 'cursor' );
	} );

	it( 'sends blocks pasted on the title to the body', () => {
		const title = element(
			'<h1 class="target" contenteditable data-type="core/post-title">'
		);
		expect( getPastePlace( title, BLOCKS, CANVAS ) ).toBe( 'start' );
		expect( getPastePlace( title, LINE, CANVAS ) ).toBe( 'cursor' );
	} );

	it( 'goes to the end with nothing selected', () => {
		const link = element( '<a class="target">' );
		expect( getPastePlace( link, BLOCKS, NOTHING ) ).toBe( 'end' );
	} );

	it( 'leaves the rest of the page alone', () => {
		[
			'<input class="target">',
			'<p class="target" contenteditable>',
			'<div role="dialog"><a class="target"></a></div>',
		].forEach( ( html ) =>
			expect(
				getPastePlace( element( html ), BLOCKS, NOTHING )
			).toBeNull()
		);
		expect(
			getPastePlace( element( '<a class="target">' ), BLOCKS, {
				isInCanvas: false,
				hasSelection: true,
			} )
		).toBeNull();
	} );
} );

describe( 'isNotionFile', () => {
	it( 'knows the addresses a paste leaves', () => {
		const query = '?table=block&id=a1&cache=v2';
		expect(
			isNotionFile(
				`https://www.notion.so/image/attachment%3Aa${ query }`
			)
		).toBe( true );
		expect(
			isNotionFile(
				`https://www.notion.so/signed/attachment%3Aa${ query }`
			)
		).toBe( true );
		expect( isNotionFile( 'https://www.notion.so/image/a' ) ).toBe( false );
		expect( isNotionFile( 'https://example.com/a.png' ) ).toBe( false );
		expect( isNotionFile( undefined ) ).toBe( false );
	} );
} );

describe( 'getCopyAttributes', () => {
	it( 'points each block at the copy', () => {
		const file = { id: 7, url: '/a' };
		expect( getCopyAttributes( 'core/image', file ) ).toEqual( {
			id: 7,
			url: '/a',
			sizeSlug: 'full',
		} );
		expect( getCopyAttributes( 'core/video', file ) ).toEqual( {
			id: 7,
			src: '/a',
		} );
		expect( getCopyAttributes( 'core/media-text', file ) ).toEqual( {
			mediaId: 7,
			mediaUrl: '/a',
		} );
		expect( getCopyAttributes( 'core/file', file ) ).toEqual( {
			id: 7,
			href: '/a',
			textLinkHref: '/a',
		} );
	} );
} );
