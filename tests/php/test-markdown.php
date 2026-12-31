<?php
/**
 * Tests for keeping document bodies as Markdown: blocks to Markdown and
 * back, and block fences.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Markdown\Blocks;
use Cortext\Markdown\BlocksToMarkdown;
use Cortext\Markdown\MarkdownToBlocks;
use WorDBless\BaseTestCase;

final class Test_Markdown extends BaseTestCase {

	private const BODY = <<<'HTML'
<!-- wp:paragraph --><p>Plain <strong>bold</strong>, <em>italic</em>, <s>gone</s>, <code>a `tick`</code>, <kbd>Ctrl</kbd> and <a href="https://example.com/a_(b)">a link</a>. Stars * and [brackets] &amp;copy; stay text.</p><!-- /wp:paragraph -->

<!-- wp:paragraph --><p>1. Not a list<br>- nor this</p><!-- /wp:paragraph -->

<!-- wp:heading {"level":3} --><h3 class="wp-block-heading">Notes</h3><!-- /wp:heading -->

<!-- wp:list {"ordered":true,"start":3} --><ol start="3" class="wp-block-list"><!-- wp:list-item --><li>Third<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>Nested</li><!-- /wp:list-item --></ul><!-- /wp:list --></li><!-- /wp:list-item --><!-- wp:list-item --><li>Fourth</li><!-- /wp:list-item --></ol><!-- /wp:list -->

<!-- wp:list {"toDo":true} --><ul class="wp-block-list"><!-- wp:list-item {"checked":true} --><li>Done</li><!-- /wp:list-item --><!-- wp:list-item {"checked":false} --><li>Open</li><!-- /wp:list-item --></ul><!-- /wp:list -->

<!-- wp:quote --><blockquote class="wp-block-quote"><!-- wp:paragraph --><p>Quoted</p><!-- /wp:paragraph --></blockquote><!-- /wp:quote -->

<!-- wp:code --><pre class="wp-block-code"><code>```
echo 1;</code></pre><!-- /wp:code -->

<!-- wp:separator --><hr class="wp-block-separator has-alpha-channel-opacity"/><!-- /wp:separator -->
HTML;

	public function test_core_blocks_round_trip_as_plain_markdown(): void {
		$writer   = new BlocksToMarkdown();
		$markdown = $writer->convert( self::BODY );

		$this->assertSame( array(), $writer->stats['fenced'] );
		$this->assertStringContainsString( '- [x] Done', $markdown );
		$this->assertStringContainsString( '### Notes', $markdown );
		// Reading back also records the longer fence the code needed.
		$this->assertTrue( Blocks::same( self::BODY, ( new MarkdownToBlocks() )->convert( $markdown ) ) );
	}

	/**
	 * Tables, with what they look like in the file; null for one that needs
	 * a `block` fence.
	 *
	 * @return array<string,array{0:string,1:?string}>
	 */
	public static function tables(): array {
		$right = ' class="has-text-align-right" data-align="right"';
		$mid   = ' class="has-text-align-center" data-align="center"';
		return array(
			'with a header'         => array(
				"<thead><tr><th>Name</th><th$right>Año</th></tr></thead><tbody><tr><td><strong>Emma</strong></td><td$right>1815</td></tr><tr><td></td><td$right>1</td></tr></tbody>",
				"| Name     |  Año |\n| -------- | ---: |\n| **Emma** | 1815 |\n|          |    1 |",
			),
			'without a header'      => array(
				'<tbody><tr><td>One</td><td>Two</td></tr></tbody>',
				"|     |     |\n| --- | --- |\n| One | Two |",
			),
			'aligned, no header'    => array( "<tbody><tr><td$mid>One</td></tr><tr><td$mid>Two</td></tr></tbody>", "|     |\n| :-: |\n| One |\n| Two |" ),
			'pipes and line breaks' => array(
				'<thead><tr><th>a|b</th><th>Code</th></tr></thead><tbody><tr><td>One<br>two</td><td><code>x | y</code></td></tr></tbody>',
				"| a\\|b       | Code     |\n| ---------- | -------- |\n| One<br>two | `x \\| y` |",
			),
			'a header alone'        => array( '<thead><tr><th>One</th></tr></thead>', "| One |\n| --- |" ),
			'an empty header'       => array( '<thead><tr><th></th></tr></thead><tbody><tr><td>One</td></tr></tbody>', null ),
			'a caption'             => array( '<tbody><tr><td>One</td></tr></tbody></table><figcaption class="wp-element-caption">Two</figcaption>', null ),
			'a footer'              => array( '<tbody><tr><td>One</td></tr></tbody><tfoot><tr><td>Two</td></tr></tfoot>', null ),
			'merged cells'          => array( '<tbody><tr><td colspan="2">One</td></tr><tr><td>Two</td><td>Three</td></tr></tbody>', null ),
			'two header rows'       => array( '<thead><tr><th>One</th></tr><tr><th>Two</th></tr></thead><tbody><tr><td>Three</td></tr></tbody>', null ),
			'cells not lined up'    => array( "<tbody><tr><td$mid>One</td></tr><tr><td>Two</td></tr></tbody>", null ),
			'a header in a row'     => array( '<tbody><tr><th>One</th><td>Two</td></tr></tbody>', null ),
			'a list in a cell'      => array( '<tbody><tr><td><ul><li>One</li></ul></td></tr></tbody>', null ),
			'a color in a cell'     => array( '<tbody><tr><td><mark style="color:red">One</mark></td></tr></tbody>', null ),
		);
	}

	/**
	 * Tables come back from the file as they were, whether or not Markdown
	 * can carry them.
	 *
	 * @dataProvider tables
	 *
	 * @param string      $table    Table HTML.
	 * @param string|null $expected Its Markdown.
	 */
	public function test_tables_round_trip( string $table, ?string $expected ): void {
		$content  = '<!-- wp:table --><figure class="wp-block-table"><table class="has-fixed-layout">' . $table . ( str_contains( $table, '</table>' ) ? '' : '</table>' ) . '</figure><!-- /wp:table -->';
		$writer   = new BlocksToMarkdown();
		$markdown = $writer->convert( $content );

		$this->assertSame( null === $expected ? array( 'core/table' => 1 ) : array(), $writer->stats['fenced'] );
		if ( null !== $expected ) {
			$this->assertSame( $expected . "\n", $markdown );
		}
		$this->assertTrue( Blocks::same( $content, ( new MarkdownToBlocks() )->convert( $markdown ) ) );
	}

	public function test_custom_html_has_no_marks_of_how_the_file_was_written(): void {
		$blocks = ( new MarkdownToBlocks() )->convert( "<div>\n\n* _One_\n\n~~~js\nx\n~~~\n\nTwo\n===\n\n</div>" );

		$this->assertStringContainsString( '<em>One</em>', $blocks );
		$this->assertStringNotContainsString( 'data-md-', $blocks );
	}

	public function test_blocks_without_a_markdown_form_are_fenced_whole(): void {
		$content = '<!-- wp:paragraph {"align":"center"} --><p class="has-text-align-center">Centered</p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p>Hi <a class="cortext-mention" data-crtxt-mention="missing-12" href="https://example.com/x">X</a></p><!-- /wp:paragraph -->';

		$writer   = new BlocksToMarkdown();
		$markdown = $writer->convert( $content );

		$this->assertSame( array( 'core/paragraph' => 2 ), $writer->stats['fenced'] );
		$this->assertStringStartsWith( "```block\n", $markdown );
		$this->assertSame( Blocks::normalize( $content ), ( new MarkdownToBlocks() )->convert( $markdown ) );
	}

	public function test_old_format_lists_come_back_as_the_editor_upgrades_them(): void {
		$content = '<!-- wp:list --><ul class="wp-block-list"><li>One</li><li>Two</li></ul><!-- /wp:list -->';

		$markdown = ( new BlocksToMarkdown() )->convert( $content );

		$this->assertSame( "- One\n- Two\n", $markdown );
		$this->assertSame( Blocks::normalize( $content ), ( new MarkdownToBlocks() )->convert( $markdown ) );
	}

	public function test_blocks_saved_by_the_editor_round_trip(): void {
		$content = "<!-- wp:paragraph -->\n<p>Saved by the editor.</p>\n<!-- /wp:paragraph -->\n\n<!-- wp:list -->\n<ul class=\"wp-block-list\"><!-- wp:list-item -->\n<li>One</li>\n<!-- /wp:list-item --></ul>\n<!-- /wp:list -->";

		$writer   = new BlocksToMarkdown();
		$markdown = $writer->convert( $content );

		$this->assertSame( "Saved by the editor.\n\n- One\n", $markdown );
		$this->assertSame( Blocks::normalize( $content ), ( new MarkdownToBlocks() )->convert( $markdown ) );
	}

	public function test_lists_in_a_row_stay_apart(): void {
		$content = '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>A</li><!-- /wp:list-item --></ul><!-- /wp:list -->'
			. '<!-- wp:list {"toDo":true} --><ul class="wp-block-list"><!-- wp:list-item {"checked":true} --><li>B</li><!-- /wp:list-item --></ul><!-- /wp:list -->'
			. '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>C</li><!-- /wp:list-item --></ul><!-- /wp:list -->'
			. '<!-- wp:list {"ordered":true} --><ol class="wp-block-list"><!-- wp:list-item --><li>D</li><!-- /wp:list-item --></ol><!-- /wp:list -->'
			. '<!-- wp:list {"ordered":true} --><ol class="wp-block-list"><!-- wp:list-item --><li>E</li><!-- /wp:list-item --></ol><!-- /wp:list -->';

		$markdown = ( new BlocksToMarkdown() )->convert( $content );

		$this->assertSame( "- A\n\n* [x] B\n\n- C\n\n1. D\n\n1) E\n", $markdown );
		$this->assertTrue( Blocks::same( $content, ( new MarkdownToBlocks() )->convert( $markdown ) ) );
	}

	public function test_blocks_keep_the_markdown_style_they_were_written_in(): void {
		$markdown = "* One\n* _Two_ and __three__\n\n~~~php\necho 1;\n~~~\n\nTitle\n=====\n";

		$blocks = ( new MarkdownToBlocks() )->convert( $markdown );

		$this->assertStringContainsString( '"markdownStyle":{"em":"_","marker":"*","strong":"__"}', $blocks );
		$this->assertStringContainsString( '"markdownStyle":{"fence":"~~~","info":"php"}', $blocks );
		$this->assertStringContainsString( '"markdownStyle":{"heading":"setext"}', $blocks );
		$this->assertSame( $markdown, ( new BlocksToMarkdown() )->convert( $blocks ) );
	}

	public function test_alerts_and_details_become_their_blocks(): void {
		$names = static fn( string $blocks ): array => array_map( static fn( array $block ): string => (string) $block['blockName'], Blocks::parse( $blocks ) );

		$alert   = ( new MarkdownToBlocks() )->convert( "> [!NOTE]\n> Read this.\n" );
		$quote   = ( new MarkdownToBlocks() )->convert( "> [!NOTE] inline is a quote\n" );
		$details = ( new MarkdownToBlocks() )->convert( "<details>\n<summary>More</summary>\n\nInside.\n\n</details>\n" );

		$this->assertSame( array( 'cortext/callout' ), $names( $alert ) );
		$this->assertStringContainsString( '"backgroundColor":"blue-tint","markdownStyle":{"alert":"NOTE"}', $alert );
		$this->assertSame( array( 'core/quote' ), $names( $quote ) );
		$this->assertSame( array( 'core/details' ), $names( $details ) );
		$this->assertSame( "> [!NOTE]\n> Read this.\n", ( new BlocksToMarkdown() )->convert( $alert ) );
	}

	public function test_wiki_links_stay_as_typed(): void {
		$content = '<!-- wp:paragraph --><p>See [[Launch plan]], [[my_plan#Goals|the plan]], [[*a*]] and [x] here.</p><!-- /wp:paragraph -->';

		$markdown = ( new BlocksToMarkdown() )->convert( $content );

		$this->assertSame( 'See [[Launch plan]], [[my_plan#Goals|the plan]], \[\[\*a\*\]\] and \[x\] here.' . "\n", $markdown );
		$this->assertSame( Blocks::normalize( $content ), ( new MarkdownToBlocks() )->convert( $markdown ) );
	}

	public function test_markdown_written_by_hand_becomes_blocks(): void {
		$blocks = ( new MarkdownToBlocks() )->convert( "# Title\n\nSome *text*.\n\n* [ ] Task\n\n| A | B |\n|---|---|\n| 1 | 2 |\n" );

		$names = array_map( static fn( array $block ): string => (string) $block['blockName'], Blocks::parse( $blocks ) );
		$this->assertSame( array( 'core/heading', 'core/paragraph', 'core/list', 'core/table' ), $names );
		$this->assertStringContainsString( '"toDo":true', $blocks );
	}

	/**
	 * What someone can write in Cortext: its blocks, and text that Markdown
	 * could take for something else.
	 *
	 * @return array<string,array{0:string}>
	 */
	public static function documents(): array {
		$paragraph = static fn( string $html ): string => "<!-- wp:paragraph --><p>$html</p><!-- /wp:paragraph -->";
		$item      = static fn( string $html ): string => "<!-- wp:list-item --><li>$html</li><!-- /wp:list-item -->";
		$list      = static fn( string $items ): string => "<!-- wp:list --><ul class=\"wp-block-list\">$items</ul><!-- /wp:list -->";
		$quote     = static fn( string $inner ): string => "<!-- wp:quote --><blockquote class=\"wp-block-quote\">$inner</blockquote><!-- /wp:quote -->";
		$code      = static fn( string $html ): string => "<!-- wp:code --><pre class=\"wp-block-code\"><code>$html</code></pre><!-- /wp:code -->";
		$samples   = array(
			'nothing'                  => '',
			'an empty paragraph'       => $paragraph( '' ),
			'an empty heading'         => '<!-- wp:heading --><h2 class="wp-block-heading"></h2><!-- /wp:heading -->',
			'an empty list'            => $list( $item( '' ) ),
			'an empty item'            => $list( $item( 'One' ) . $item( '' ) . $item( 'Three' ) ),
			'an empty quote'           => $quote( $paragraph( '' ) ),
			'empty code'               => $code( '' ),
			'a deep list'              => $list( $item( 'One' . $list( $item( 'Two' . $list( $item( 'Three' ) . $item( 'Four' ) ) ) . $item( 'Five' ) ) ) . $item( 'Six' ) ),
			'a list with a line break' => $list( $item( 'One<br>two' ) ),
			'a list in a quote'        => $quote( $paragraph( 'One' ) . $list( $item( 'Two' . $list( $item( 'Three' ) ) ) ) ),
			'a quote in a quote'       => $quote( $paragraph( 'One' ) . $quote( $paragraph( 'Two' ) ) ),
			'a quote with its author'  => '<!-- wp:quote --><blockquote class="wp-block-quote">' . $paragraph( 'One' ) . '<cite>Two</cite></blockquote><!-- /wp:quote -->',
			'code with blank lines'    => $code( "one\n\n\n\ttwo\n  three  " ),
			'code that ends in lines'  => $code( "\none\n\n" ),
			'code like markup'         => $code( '&lt;!-- wp:list --&gt; &lt;b&gt; &amp;amp; `` ~~~ [link](x)' ),
			'other alphabets'          => $paragraph( '日本語の<strong>太字</strong>です。 <em>العربية</em> עברית Ελληνικά ру́сский हिन्दी 👩‍👩‍👧 é' ),
			'bold inside a word'       => $paragraph( 'un<strong>believ</strong>able, <strong>one </strong>two<em>, three</em>' ),
			'formats in formats'       => $paragraph( '<strong>one <em>two</em></strong><em>three</em> <strong><em>four</em></strong> <s>five <code>six</code></s>' ),
			'text like Markdown'       => $paragraph( '# one * two _three_ ~~four~~ `five` &lt;six&gt; &amp;amp; \ 7. | &gt; ![x](y) https://example.com/a_b_c www.example.com ana@example.com' ),
			'lines like Markdown'      => $paragraph( 'one<br># two<br>- three<br>4. four<br>&gt; five<br>---<br>===<br>```<br>    six<br>| a | b |' ),
			'spaces'                   => $paragraph( ' one  two&nbsp;three ' ),
			'line breaks'              => $paragraph( 'one<br><br>two<br>' ),
			'an open comment'          => $paragraph( '%% one' ),
			'open math'                => $paragraph( 'one<br>$$ two' ),
			'a mark in details'        => '<!-- wp:details --><details class="wp-block-details"><summary>One</summary>' . $code( '%% two' ) . '</details><!-- /wp:details -->',
			'a color'                  => $paragraph( '<mark style="background-color:rgba(0, 0, 0, 0)" class="has-inline-color has-red-color">one</mark> <sub>2</sub>' ),
			'a relative link'          => $paragraph( '<a href="plan%20b.md">one</a> <a href="../files/a.pdf">two</a> <a href="/a?b=1&amp;c=2#d">three</a>' ),
			'a link in a new tab'      => $paragraph( '<a href="https://example.com" target="_blank" rel="noreferrer noopener">one</a>' ),
			'an image'                 => '<!-- wp:image {"id":12,"sizeSlug":"large"} --><figure class="wp-block-image size-large"><img src="https://example.com/a.png" alt="One" class="wp-image-12"/></figure><!-- /wp:image -->',
			'a gallery'                => '<!-- wp:gallery {"linkTo":"none"} --><figure class="wp-block-gallery has-nested-images columns-default is-cropped"><!-- wp:image --><figure class="wp-block-image"><img src="https://example.com/a.png" alt=""/></figure><!-- /wp:image --></figure><!-- /wp:gallery -->',
			'a file'                   => '<!-- wp:file {"href":"https://example.com/a.pdf"} --><div class="wp-block-file"><a href="https://example.com/a.pdf">One</a></div><!-- /wp:file -->',
			'an embed'                 => '<!-- wp:embed {"url":"https://example.com/v","type":"video"} --><figure class="wp-block-embed is-type-video"><div class="wp-block-embed__wrapper">' . "\nhttps://example.com/v\n" . '</div></figure><!-- /wp:embed -->',
			'columns'                  => '<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column {"width":"50%"} --><div class="wp-block-column" style="flex-basis:50%">' . $paragraph( 'One' ) . '</div><!-- /wp:column --><!-- wp:column --><div class="wp-block-column"></div><!-- /wp:column --></div><!-- /wp:columns -->',
			'a group'                  => '<!-- wp:group {"layout":{"type":"constrained"}} --><div class="wp-block-group">' . $list( $item( 'One' ) ) . '</div><!-- /wp:group -->',
			'a button'                 => '<!-- wp:buttons --><div class="wp-block-buttons"><!-- wp:button --><div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="https://example.com">One</a></div><!-- /wp:button --></div><!-- /wp:buttons -->',
			'details'                  => '<!-- wp:details --><details class="wp-block-details"><summary>One</summary>' . $paragraph( 'Two' ) . $list( $item( 'Three' ) ) . '</details><!-- /wp:details -->',
			'empty details'            => '<!-- wp:details --><details class="wp-block-details"><summary></summary>' . $paragraph( '' ) . '</details><!-- /wp:details -->',
			'a verse'                  => "<!-- wp:verse --><pre class=\"wp-block-verse\">one\n  two</pre><!-- /wp:verse -->",
			'preformatted text'        => "<!-- wp:preformatted --><pre class=\"wp-block-preformatted\">one\n\ntwo</pre><!-- /wp:preformatted -->",
			'a pullquote'              => '<!-- wp:pullquote --><figure class="wp-block-pullquote"><blockquote><p>One</p><cite>Two</cite></blockquote></figure><!-- /wp:pullquote -->',
			'math'                     => '<!-- wp:math {"latex":"a_b"} --><div class="wp-block-math"><math display="block"><msub><mi>a</mi><mi>b</mi></msub></math></div><!-- /wp:math -->',
			'a spacer'                 => '<!-- wp:spacer {"height":"20px"} --><div style="height:20px" aria-hidden="true" class="wp-block-spacer"></div><!-- /wp:spacer -->',
			'a separator'              => '<!-- wp:separator --><hr class="wp-block-separator has-alpha-channel-opacity"/><!-- /wp:separator -->',
			'HTML'                     => "<!-- wp:html --><div class=\"one\">\n\n<b>two</b>\n</div><!-- /wp:html -->",
			'a table of contents'      => '<!-- wp:table-of-contents /-->',
			'a callout'                => '<!-- wp:cortext/callout {"icon":{"type":"emoji","value":"🎈"},"backgroundColor":"red-tint"} -->' . $paragraph( 'One' ) . '<!-- /wp:cortext/callout -->',
			'a bookmark'               => '<!-- wp:cortext/bookmark {"url":"https://example.com/?a=1\u0026b=2","title":"One \u002d\u002d two"} /-->',
			'a collection'             => '<!-- wp:cortext/data-view {"collectionId":12,"view":{"type":"table","filters":[]}} /-->',
			'a page'                   => '<!-- wp:cortext/page {"id":12} /-->',
			'the document header'      => '<!-- wp:cortext/document-cover /--><!-- wp:cortext/document-icon /--><!-- wp:post-title {"level":1} /--><!-- wp:cortext/document-properties /-->',
			'an unknown block'         => '<!-- wp:example/chart {"rows":[[1,2],[]],"empty":{}} --><div>```' . "\n" . 'One</div><!-- /wp:example/chart -->',
			'text outside blocks'      => '<p>One</p> two',
			'a comment'                => $paragraph( 'One <!-- two --> three' ),
		);
		return array_map( static fn( string $sample ): array => array( $sample ), $samples );
	}

	/**
	 * A document written and read back is the same, on its own and next to
	 * any other, and so is its file.
	 *
	 * @dataProvider documents
	 *
	 * @param string $content Serialized blocks.
	 */
	public function test_documents_round_trip( string $content ): void {
		foreach ( self::documents() as $name => list( $other ) ) {
			$document = $content . "\n\n" . $other;
			$markdown = ( new BlocksToMarkdown() )->convert( $document );
			$blocks   = ( new MarkdownToBlocks() )->convert( $markdown );

			$this->assertTrue( Blocks::same( $document, $blocks ), "Followed by $name:\n$markdown\n$blocks" );
			$this->assertSame( $markdown, ( new BlocksToMarkdown() )->convert( $blocks ), "Followed by $name" );
		}
	}

	/**
	 * Files, each with the ways of writing Markdown that it has to keep.
	 *
	 * @return array<string,array{0:string}>
	 */
	public static function files(): array {
		$files = array();
		foreach ( (array) glob( __DIR__ . '/fixtures/markdown/*.md' ) as $file ) {
			$files[ basename( (string) $file ) ] = array( (string) $file );
		}
		return $files;
	}

	/**
	 * A file read and written again is the same, byte for byte.
	 *
	 * @dataProvider files
	 *
	 * @param string $file Path.
	 */
	public function test_files_come_back_byte_for_byte( string $file ): void {
		$markdown = (string) file_get_contents( $file ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- Local fixture.

		$writer = new BlocksToMarkdown();
		$this->assertSame( $markdown, $writer->convert( ( new MarkdownToBlocks() )->convert( $markdown ) ) );
		$this->assertSame( array(), $writer->stats['fenced'] );
	}

	/**
	 * Footnotes, with how they're written back.
	 *
	 * @return array<string,array{0:string,1:string}>
	 */
	public static function footnotes(): array {
		return array(
			'on lines in a row'     => array( "One[^1] two[^2].\n\n[^1]: A\n[^2]: B\n", "One[^1] two[^2].\n\n[^1]: A\n\n[^2]: B\n" ),
			'in a quote'            => array( "> [^1]: A\n> [^2]: B\n", "> [^1]: A\n>\n> [^2]: B\n" ),
			'in a comment'          => array( "<!--\n[^1]: A\n\n[^2]: B\n-->\n\n[^3]: C\n", "<!--\n[^1]: A\n\n[^2]: B\n-->\n\n[^3]: C\n" ),
			'in a comment in text'  => array( "One <!-- a\n[^1]: A\n--> two\n", "One <!-- a\n[^1]: A\n--> two\n" ),
			'after indented code'   => array( "    <!-- one\n\n[^1]: https://example.org/a\n", "```\n<!-- one\n```\n\n[^1]: https://example.org/a\n" ),
			'after an open comment' => array( "Type `<!--` first.\n\n[^1]: A\n", "Type `<!--` first.\n\n[^1]: A\n" ),
		);
	}

	/**
	 * Each footnote is a paragraph, and those in comments aren't footnotes.
	 *
	 * @dataProvider footnotes
	 *
	 * @param string $markdown Markdown.
	 * @param string $expected What's written back.
	 */
	public function test_footnotes_stay_apart( string $markdown, string $expected ): void {
		$this->assertSame( $expected, ( new BlocksToMarkdown() )->convert( ( new MarkdownToBlocks() )->convert( $markdown ) ) );
	}

	/**
	 * Addresses, with what a link to them has in the document; null for
	 * none.
	 *
	 * @return array<string,array{0:string,1:?string}>
	 */
	public static function addresses(): array {
		return array(
			'a file'                 => array( '<a href="plan.md">x</a>', 'plan.md' ),
			'a file in a folder'     => array( '<a href="../Plans/a b.md?c&amp;d#e">x</a>', '../Plans/a b.md?c&d#e' ),
			'a site'                 => array( '<a href="https://example.com/a">x</a>', 'https://example.com/a' ),
			'a script'               => array( '<a href="javascript:alert(1)">x</a>', null ),
			'a script on two lines'  => array( '<a href="java&#10;script:alert(1)">x</a>', null ),
			'a script after a space' => array( '<a href="&#1; javascript:alert(1)">x</a>', null ),
			'one typed as ours'      => array( '<a href="https://cortext.invalid/relative/javascript%3Aalert(1)">x</a>', 'https://cortext.invalid/relative/javascript%3Aalert(1)' ),
		);
	}

	/**
	 * Relative addresses stay as typed, and nothing else goes through as one.
	 *
	 * @dataProvider addresses
	 *
	 * @param string      $link     Link.
	 * @param string|null $expected Address in the document.
	 */
	public function test_links_keep_their_address( string $link, ?string $expected ): void {
		$processor = new \WP_HTML_Tag_Processor( ( new MarkdownToBlocks() )->convert( "One $link" ) );
		$this->assertSame( $expected, $processor->next_tag( 'A' ) ? $processor->get_attribute( 'href' ) : null );
	}
}
