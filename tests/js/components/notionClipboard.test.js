import {
	NOTION_BLOCKS_TYPE,
	NOTION_TEXT_SELECTION_TYPE,
	getNotionBlocks,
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

	it( 'ignores pastes from anywhere else', () => {
		expect(
			getNotionBlocks( clipboard( { 'text/html': '<p>x</p>' } ) )
		).toBeNull();
		expect( getNotionBlocks( null ) ).toBeNull();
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
