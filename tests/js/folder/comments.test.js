import { parse, serialize } from '@wordpress/blocks';
import { registerCoreBlocks } from '@wordpress/block-library';

// The comments of a Markdown file stay in the text as HTML comments, which
// depends on the editor keeping them (see `includes/Markdown/Comments.php`).
describe( 'comments in the text', () => {
	beforeAll( () => registerCoreBlocks() );

	it.each( [
		[
			'paragraph',
			'<p>One <!-- a & b\nc --> two</p>',
			( block ) => block.attributes,
		],
		[
			'heading',
			'<h2 class="wp-block-heading"><!-- c --> One</h2>',
			( block ) => block.attributes,
		],
		[
			'list',
			'<ul class="wp-block-list"><!-- wp:list-item --><li>One <!-- c --></li><!-- /wp:list-item --></ul>',
			( block ) => block.innerBlocks[ 0 ].attributes,
		],
		[
			'table',
			'<figure class="wp-block-table"><table class="has-fixed-layout"><tbody><tr><td>One <!-- c --></td></tr></tbody></table></figure>',
			( block ) => block.attributes.body[ 0 ].cells[ 0 ],
		],
	] )( 'stay when someone edits a %s', ( name, html, text ) => {
		const [ block ] = parse(
			`<!-- wp:${ name } -->${ html }<!-- /wp:${ name } -->`
		);
		expect( block.isValid ).toBe( true );

		const attributes = text( block );
		attributes.content = attributes.content.constructor.fromHTMLString(
			attributes.content.toHTMLString().replace( 'One', 'Three' )
		);
		const comment = html.match( /<!-- (?!\/?wp:)[^]*?-->/ )[ 0 ];
		expect( serialize( [ block ] ) ).toContain( comment );
		expect( serialize( [ block ] ) ).toContain( 'Three' );
	} );
} );
