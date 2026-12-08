import {
	NOTION_BLOCKS_TYPE,
	getNotionBlocks,
	isBlockPasteTarget,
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

	it( 'ignores pastes from anywhere else', () => {
		expect(
			getNotionBlocks( clipboard( { 'text/html': '<p>x</p>' } ) )
		).toBeNull();
		expect( getNotionBlocks( null ) ).toBeNull();
	} );
} );

describe( 'isBlockPasteTarget', () => {
	it( 'takes editable content and leaves fields alone', () => {
		expect( isBlockPasteTarget( { isContentEditable: true } ) ).toBe(
			true
		);
		expect( isBlockPasteTarget( { isContentEditable: false } ) ).toBe(
			false
		);
		expect( isBlockPasteTarget( null ) ).toBe( false );
	} );
} );
