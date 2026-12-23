<?php
/**
 * Tests for keeping document bodies as Markdown: blocks to Markdown and
 * back, block fences, and front matter.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Markdown\Blocks;
use Cortext\Markdown\BlocksToMarkdown;
use Cortext\Markdown\FolderPaths;
use Cortext\Markdown\FolderSync;
use Cortext\Markdown\FrontMatter;
use Cortext\Markdown\Links;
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

	public function test_wiki_links_to_documents_become_mentions_and_go_back_as_typed(): void {
		$wiki     = static fn( string $name ): int => 'launch' === strtolower( $name ) ? 12 : 0;
		$markdown = "See [[Launch]], [[launch|the plan]] and [[Missing]], not `[[code]]`.\n";

		$blocks = ( new MarkdownToBlocks( null, $wiki ) )->convert( $markdown );

		$this->assertSame( 2, substr_count( $blocks, 'data-crtxt-mention="12"' ) );
		$this->assertStringContainsString( '>the plan</a>', $blocks );
		$this->assertStringContainsString( 'and [[Missing]], not <code>[[code]]</code>', $blocks );
		$this->assertSame( $markdown, ( new BlocksToMarkdown() )->convert( $blocks ) );

		// As the editor saves it: attributes in another order, current title.
		$saved = preg_replace( '#<a class="cortext-mention" (data-crtxt-mention="12" href="[^"]*")>[^<]*#', '<a $1 class="cortext-mention">Launch day', $blocks );
		$this->assertNotSame( $blocks, $saved );
		$this->assertSame( $markdown, ( new BlocksToMarkdown() )->convert( $saved ) );
	}

	public function test_wiki_links_stay_as_typed(): void {
		$content = '<!-- wp:paragraph --><p>See [[Launch plan]], [[my_plan#Goals|the plan]], [[*a*]] and [x] here.</p><!-- /wp:paragraph -->';

		$markdown = ( new BlocksToMarkdown() )->convert( $content );

		$this->assertSame( 'See [[Launch plan]], [[my_plan#Goals|the plan]], \[\[\*a\*\]\] and \[x\] here.' . "\n", $markdown );
		$this->assertSame( Blocks::normalize( $content ), ( new MarkdownToBlocks() )->convert( $markdown ) );
	}

	/**
	 * Images as people and other editors write them.
	 *
	 * @return array<string,array{0:string}>
	 */
	public static function images(): array {
		return array(
			'next to the file'        => array( '![Desk](photo.png)' ),
			'in another folder'       => array( '![Desk](../attachments/2026/photo.png)' ),
			'from here'               => array( '![Desk](./photo.png)' ),
			'encoded'                 => array( '![Desk](my%20photo%20%28caf%C3%A9%29.png)' ),
			'accents'                 => array( '![Desk](café.png)' ),
			'spaces'                  => array( '![Desk](<my photo.png>)' ),
			'parentheses'             => array( '![Desk](photo(1).png)' ),
			'a colon'                 => array( '![Desk](Screenshot%2010:30.png)' ),
			'an ampersand'            => array( '![A & B](a&b.png)' ),
			'title'                   => array( '![Desk](photo.png "My \"new\" desk")' ),
			'title in single quotes'  => array( "![Desk](photo.png 'My desk')" ),
			'title in parentheses'    => array( '![Desk](<my photo.png> (My desk))' ),
			'title of a web image'    => array( '![Desk](https://example.com/a.png "My desk")' ),
			'width'                   => array( '![Desk|300](photo.png)' ),
			'only a width'            => array( '![300](photo.png)' ),
			'no text'                 => array( '![](photo.png)' ),
			'formatted text'          => array( '![My **desk** at_home](photo.png)' ),
			'on this disk'            => array( '![Desk](file:///Users/me/photo.png)' ),
			'data'                    => array( '![Dot](data:image/gif;base64,R0lGODlhAQABAAAAACw=)' ),
			'embed'                   => array( '![[image.png]]' ),
			'embed with a width'      => array( '![[image.png|300]]' ),
			'embed with a size'       => array( '![[Files/image.png|300x200]]' ),
			'embed with a page'       => array( '![[Report.pdf#page=3]]' ),
			'embed, odd name'         => array( '![[_my_ * photo_-_2 &amp; ~x~.png]]' ),
			'embed, double space'     => array( '![[my  photo.png|300]]' ),
			'in text'                 => array( 'Before ![Desk](<my photo.png> "T") and ![[a_ b.png|20]] after.' ),
			'twice in text'           => array( 'A ![x](<a b.png>) B ![x](a%20b.png) C ![x](<a b.png>).' ),
			'inside a link'           => array( '[![Desk](photo.png)](https://example.com/)' ),
			'inside a link to a file' => array( '[![Desk](<my photo.png>)](photo.png)' ),
			'in a heading'            => array( '## Desk ![x](<a b.png>)' ),
			'in a list'               => array( "- ![x](<a b.png>)\n- ![[a_ b.png|300]]\n- ![y](b.png 'T')" ),
			'in a quote'              => array( "> ![x](<a b.png>)\n>\n> ![[image.png]]" ),
			'in a table'              => array( "| A                   | B                   |\n| ------------------- | ------------------- |\n| ![x\\|20](<a b.png>) | ![[image.png\\|300]] |" ),
			'one per line'            => array( "![a](a.png)\n![b](<b c.png>)\n![c](c.png)" ),
			'side by side'            => array( '![a](a.png) ![b](b.png)' ),
			'HTML'                    => array( '<img src="photo.png" width="300" alt="Desk">' ),
			'HTML in text'            => array( 'See <img src="photo.png" width="20"> here.' ),
			'HTML, centered'          => array( "<p align=\"center\">\n  <img src=\"../photo.png\" width=\"300\">\n</p>" ),
		);
	}

	/**
	 * Files hold the image as it was typed, also once WordPress has filtered
	 * the content of someone who can't post any HTML.
	 *
	 * @dataProvider images
	 *
	 * @param string $image Markdown.
	 */
	public function test_images_go_back_as_typed( string $image ): void {
		$markdown = $image . "\n";
		$blocks   = ( new MarkdownToBlocks() )->convert( $markdown );

		$this->assertStringNotContainsString( 'cortext.invalid', $blocks );
		$this->assertStringNotContainsString( 'http://photo', $blocks );
		$this->assertSame( $markdown, ( new BlocksToMarkdown() )->convert( $blocks ) );
		$this->assertSame( $markdown, ( new BlocksToMarkdown() )->convert( filter_block_content( $blocks, 'post' ) ) );
	}

	public function test_an_image_changed_in_cortext_is_not_written_as_it_was_typed(): void {
		$blocks = ( new MarkdownToBlocks() )->convert( "![Desk](<my photo.png> 'Old')\n" );

		$this->assertSame( "![Table](my%20photo.png \"Old\")\n", ( new BlocksToMarkdown() )->convert( str_replace( 'alt="Desk"', 'alt="Table"', $blocks ) ) );
		$this->assertSame( "![Desk](other.png \"Old\")\n", ( new BlocksToMarkdown() )->convert( str_replace( 'my%20photo.png"', 'other.png"', $blocks ) ) );
	}

	public function test_an_image_in_text_reads_the_same_as_the_editor_saves_it(): void {
		$blocks = ( new MarkdownToBlocks() )->convert( "See ![Desk](<my photo.png>) here.\n" );
		$saved  = (string) preg_replace( '#<img [^>]*>#', '<img src="my%20photo.png" alt="Desk">', str_replace( 'here', 'there', $blocks ) );

		$this->assertSame( "See ![Desk](<my photo.png>) there.\n", ( new BlocksToMarkdown() )->convert( $saved ) );
	}

	public function test_relation_entries_read_as_links_or_titles(): void {
		$this->assertSame(
			array(
				'text' => 'Los Ángeles [x] Azules',
				'href' => '../Musicians/Los%20A.md',
			),
			Links::parse_link( '[Los Ángeles \\[x\\] Azules](../Musicians/Los%20A.md)' )
		);
		$this->assertSame(
			array(
				'text' => 'Dune',
				'href' => '',
			),
			Links::parse_link( '[[Dune|the book]]' )
		);
		$this->assertNull( Links::parse_link( 'Dune' ) );
	}

	public function test_markdown_written_by_hand_becomes_blocks(): void {
		$blocks = ( new MarkdownToBlocks() )->convert( "# Title\n\nSome *text*.\n\n* [ ] Task\n\n| A | B |\n|---|---|\n| 1 | 2 |\n" );

		$names = array_map( static fn( array $block ): string => (string) $block['blockName'], Blocks::parse( $blocks ) );
		$this->assertSame( array( 'core/heading', 'core/paragraph', 'core/list', 'core/table' ), $names );
		$this->assertStringContainsString( '"toDo":true', $blocks );
	}

	public function test_front_matter_round_trips_keys_and_types(): void {
		$data = array(
			'title'        => 'Abbey Road',
			'Track #'      => 2,
			'Year'         => '1969',
			'Done'         => true,
			'Genres'       => array( 'Rock', 'Pop' ),
			'Note'         => 'Has: a colon',
			'Empty'        => null,
			'icon'         => array(
				'type'  => 'emoji',
				'value' => '📚',
			),
			'Leading '     => 'yes',
			'Read?'        => false,
			'Year (Books)' => 'x',
			'true'         => 1,
		);

		$file = FrontMatter::compose( $data, "Body\n" );

		$this->assertStringContainsString( "\ntitle: Abbey Road\n", $file );
		$this->assertStringContainsString( "\n\"Track #\": 2\n", $file );
		$this->assertStringContainsString( "\nRead?: false\n", $file );
		$this->assertStringContainsString( "\nYear (Books): x\n", $file );
		$this->assertSame( array( $data, "Body\n" ), FrontMatter::split( $file ) );
	}

	public function test_front_matter_writes_one_line_per_record(): void {
		$data = array(
			'title'      => 'Books',
			'properties' => array(
				array(
					'name' => 'Year',
					'type' => 'number',
				),
				array(
					'name'    => 'Genre',
					'type'    => 'select',
					'options' => array( array( 'value' => 'Novel' ) ),
				),
			),
			'traits'     => array( 'Library' ),
		);

		$file = FrontMatter::compose( $data, '' );

		$this->assertStringContainsString( "\nproperties:\n  - {\"name\":\"Year\",\"type\":\"number\"}\n  - {", $file );
		$this->assertStringContainsString( "\ntraits: [\"Library\"]\n", $file );
		$this->assertSame( array( $data, '' ), FrontMatter::split( $file ) );
	}

	public function test_a_broken_list_line_stays_in_the_list(): void {
		list( $data ) = FrontMatter::split( "---\nproperties:\n  - {\"name\":\"A\",\"type\":\"text\"}\n  {\"name\":\"B\",\"type\":\"text\"}\n  - {\"name\":\"C\",\"type\":\"text\"}\n---\n" );

		$this->assertCount( 3, $data['properties'] );
		$this->assertSame( '{"name":"B","type":"text"}', $data['properties'][1] );

		list( $data ) = FrontMatter::split( "---\ntraits:\n- Books\n- Notes\n---\n" );
		$this->assertSame( array( 'Books', 'Notes' ), $data['traits'] );
	}

	/**
	 * Obsidian writes all the front matter again in its own style.
	 */
	public function test_front_matter_reads_blocks_and_text_over_several_lines(): void {
		$lines = array(
			'---',
			'title: Books',
			'Quoted: "It has a colon: and goes',
			'  on \\"there\\"',
			'',
			'  and there"',
			'Plain: one',
			'  two',
			'Kept: |-',
			'  if (',
			'    a: 1',
			'',
			'  )',
			'Folded: >-',
			'  one',
			'  two',
			'',
			'  three',
			'traits:',
			'  - Books',
			'  - "B: c"',
			'layout:',
			'  order:',
			'    - a',
			'    - b',
			'  wide: true',
			'properties:',
			'  - name: Kind',
			'    type: select',
			'    options:',
			'      - value: x',
			'        label: "X: y"',
			'      - value: "2"',
			'    number_format:',
			'      style: plain',
			'  - name: Sum',
			'    type: formula',
			'    formula: |-',
			'      1 +',
			'',
			'      # 2',
			'  # A comment.',
			'  - formula: |-',
			'      3 +',
			'      4',
			'  -',
			'',
			'  - 5',
			'tags: []',
			'---',
			'',
		);
		$data  = array(
			'title'      => 'Books',
			'Quoted'     => "It has a colon: and goes on \"there\"\nand there",
			'Plain'      => 'one two',
			'Kept'       => "if (\n  a: 1\n\n)",
			'Folded'     => "one two\nthree",
			'traits'     => array( 'Books', 'B: c' ),
			'layout'     => array(
				'order' => array( 'a', 'b' ),
				'wide'  => true,
			),
			'properties' => array(
				array(
					'name'          => 'Kind',
					'type'          => 'select',
					'options'       => array(
						array(
							'value' => 'x',
							'label' => 'X: y',
						),
						array( 'value' => '2' ),
					),
					'number_format' => array( 'style' => 'plain' ),
				),
				array(
					'name'    => 'Sum',
					'type'    => 'formula',
					'formula' => "1 +\n\n# 2",
				),
				array( 'formula' => "3 +\n4" ),
				null,
				5,
			),
			'tags'       => array(),
		);
		$file  = implode( "\n", $lines );
		$this->assertSame( array( $data, '' ), FrontMatter::split( $file ) );

		// The same values keep their lines, and a new one takes all of its own.
		$this->assertSame( $file . "\n", FrontMatter::merge( $file, $data, array(), '' ) );
		$data['Kept'] = 'New';
		$merged       = FrontMatter::merge( $file, $data, array(), '' );
		$this->assertStringContainsString( "\n  two\nKept: New\nFolded: >-\n", $merged );
	}

	public function test_front_matter_keeps_what_cortext_does_not_own(): void {
		$existing = "---\n# From Obsidian\ntags:\n  - reading\n  - fiction\ntitle:   Dune\nYear: 1965\nStatus: Reading\naliases: [Arrakis]\n---\n\nOld body.\n";
		$data     = array(
			'id'     => 'abc',
			'title'  => 'Dune',
			'Year'   => 1966,
			'Rating' => 5,
		);

		$merged = FrontMatter::merge( $existing, $data, array( 'id', 'title', 'Year', 'Status', 'Rating' ), "New body.\n" );

		$this->assertSame(
			"---\nid: abc\n# From Obsidian\ntags:\n  - reading\n  - fiction\ntitle:   Dune\nYear: 1966\nRating: 5\naliases: [Arrakis]\n---\n\nNew body.\n",
			$merged
		);
	}

	public function test_files_without_front_matter_are_all_body(): void {
		$this->assertSame( array( array(), "# Hi\n" ), FrontMatter::split( "# Hi\n" ) );
	}

	/**
	 * Obsidian writes text with quotes only where YAML 1.2 needs them, and
	 * reads nothing in a file with one line that isn't YAML.
	 *
	 * @dataProvider data_text_and_its_lines
	 *
	 * @param string $text    Text.
	 * @param string $written How Cortext writes it.
	 * @param string $there   How Obsidian does.
	 */
	public function test_front_matter_text_is_the_same_with_and_without_quotes( string $text, string $written, string $there ): void {
		$file = FrontMatter::compose( array( 'Note' => $text ), '' );

		$this->assertStringStartsWith( "---\nNote: $written\n---\n", $file );
		$this->assertSame( array( 'Note' => $text ), FrontMatter::split( $file )[0] );
		$this->assertSame( array( 'Note' => $text ), FrontMatter::split( "---\nNote: $there\n---\n" )[0] );
	}

	public function data_text_and_its_lines(): array {
		return array(
			'ends in a colon' => array( 'To do:', '"To do:"', '"To do:"' ),
			'colon and tab'   => array( "a:\tb", '"a:\tb"', '"a:\tb"' ),
			'no'              => array( 'No', '"No"', 'No' ),
			'yes'             => array( 'yes', '"yes"', 'yes' ),
			'on'              => array( 'On', '"On"', 'On' ),
			'true'            => array( 'true', '"true"', '"true"' ),
		);
	}

	public function test_front_matter_flags_can_be_typed_by_hand(): void {
		$data = FrontMatter::split( "---\narchived: yes\nfrozen: true\ndraft: Off\npublished: 2024-03-01\n---\n" )[0];

		$this->assertTrue( FrontMatter::flag( $data, 'archived' ) );
		$this->assertTrue( FrontMatter::flag( $data, 'frozen' ) );
		$this->assertFalse( FrontMatter::flag( $data, 'draft' ) );
		$this->assertNull( FrontMatter::flag( $data, 'published' ) );
		$this->assertNull( FrontMatter::flag( $data, 'default' ) );
	}

	public function test_front_matter_reads_lists_typed_by_hand(): void {
		$this->assertSame(
			array(
				array(
					'traits' => array( 'Books', 'Notes' ),
					'Read?'  => 'no',
				),
				'',
			),
			FrontMatter::split( "---\ntraits: [Books, Notes]\nRead?: no\n---\n" )
		);
	}

	public function test_with_entry_adds_one_line_and_keeps_the_rest(): void {
		$file = "---\ntitle: Dune\nWeird:   spacing kept\n---\n\nBody *as typed*.\n";

		$this->assertSame( "---\nid: abc\ntitle: Dune\nWeird:   spacing kept\n---\n\nBody *as typed*.\n", FrontMatter::with_entry( $file, 'id', 'abc' ) );
		$this->assertSame( "---\nid: abc\n---\n\n# Hi\n", FrontMatter::with_entry( "# Hi\n", 'id', 'abc' ) );
		$this->assertSame( "---\nid: new\ntitle: Dune\n---\n", FrontMatter::with_entry( "---\nid: old\ntitle: Dune\n---\n", 'id', 'new' ) );
	}

	public function test_links_between_files_are_relative(): void {
		$this->assertSame( 'Books/Dune.md', Links::relative( 'Library.md', 'Books/Dune.md' ) );
		$this->assertSame( '../Authors/Jane Austen.md', Links::relative( 'Books/Emma.md', 'Authors/Jane Austen.md' ) );
		$this->assertSame( 'Dune.md', Links::relative( 'Books/Emma.md', 'Books/Dune.md' ) );
		$this->assertSame( '../../Top.md', Links::relative( 'A/B/C.md', 'Top.md' ) );

		$this->assertSame( 'Authors/Jane Austen.md', Links::resolve( 'Books', '../Authors/Jane Austen.md' ) );
		$this->assertNull( Links::resolve( '', '../outside.md' ) );
	}

	public function test_outer_files_are_read_first(): void {
		$files = array(
			array( 'Vault/Projects/Ideas/Rocket.md', 'file' ),
			array( 'Books/Dune.md', 'file' ),
			array( 'Books.md', 'collection' ),
			array( 'Authors.md', 'file' ),
			array( 'Vault/Projects.md', 'file' ),
		);

		$this->assertSame(
			array( 'Books.md', 'Authors.md', 'Books/Dune.md', 'Vault/Projects.md', 'Vault/Projects/Ideas/Rocket.md' ),
			array_column( FolderSync::creation_order( $files ), 0 )
		);
	}

	public function test_file_names_are_safe_everywhere(): void {
		$this->assertSame( 'Grand Theft Autumn-Where Is Your Boy', FolderPaths::file_name( 'Grand Theft Autumn/Where Is Your Boy' ) );
		$this->assertSame( 'Untitled', FolderPaths::file_name( '  ...  ' ) );
		$this->assertSame( 'What- Why-', FolderPaths::file_name( 'What? Why*' ) );
		$this->assertSame( 'Ideas', FolderPaths::stem( 'Ideas.md' ) );
		$this->assertSame( '', FolderPaths::dir( 'Ideas.md' ) );
	}
}
