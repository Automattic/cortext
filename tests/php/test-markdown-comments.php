<?php
/**
 * Tests for the comments someone types in a Markdown file: they stay in the
 * text, wherever they are, and in the file when it's written again.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Html\HtmlToBlocks;
use Cortext\Markdown\Blocks;
use Cortext\Markdown\BlocksToMarkdown;
use Cortext\Markdown\MarkdownToBlocks;
use WorDBless\BaseTestCase;

final class Test_Markdown_Comments extends BaseTestCase {

	/**
	 * Files that come back as they were.
	 *
	 * @return array<string,array{0:string}>
	 */
	public static function places(): array {
		return array(
			'between words'                => array( 'One <!-- c --> two' ),
			'between words, no spaces'     => array( 'One<!-- c -->two' ),
			'at the end of a line'         => array( 'One <!-- c -->' ),
			'at the start'                 => array( '<!-- c --> One **two** [three](https://example.com)' ),
			'at the start, several lines'  => array( "<!-- c --> One\\\ntwo" ),
			'several'                      => array( 'One <!-- 1 --> two <!-- 2 --> three <!-- 1 -->' ),
			'in bold'                      => array( 'One **two <!-- c --> three** four' ),
			'in a link'                    => array( '[One <!-- c -->](https://example.com)' ),
			'over two lines'               => array( "One <!-- a\n=> 1. b --> two" ),
			'over two lines, at the start' => array( "<!-- a\nb --> One **two**" ),
			'on its own'                   => array( '<!-- c -->' ),
			'between paragraphs'           => array( "One\n\n<!-- c -->\n\ntwo" ),
			'with a blank line'            => array( "One\n\n<!-- a\n\nb -->\n\ntwo" ),
			'two on a line'                => array( '<!-- a --> <!-- b -->' ),
			'a heading'                    => array( '# One <!-- c -->' ),
			'the start of a heading'       => array( '## <!-- c --> One' ),
			'an underlined heading'        => array( "One <!-- c -->\n==============" ),
			'a list'                       => array( "- One <!-- a -->\n- <!-- b --> two\n- <!-- c -->\n- three <!-- d --> four" ),
			'a list, over two lines'       => array( "- One <!-- a\n  b --> two\n- three" ),
			'a numbered list'              => array( "1. One <!-- a --> two\n2. Three\n   - Four <!-- b -->" ),
			'a to-do list'                 => array( "- [ ] One <!-- a -->\n- [x] <!-- b --> two" ),
			'between two lists'            => array( "- One\n\n<!-- c -->\n\n- two" ),
			'a quote'                      => array( "> One <!-- a --> two\n>\n> <!-- b -->\n>\n> three" ),
			'an alert'                     => array( "> [!NOTE]\n> One <!-- c -->" ),
			'details'                      => array( "<details>\n<summary>One <!-- a --></summary>\n\nTwo <!-- b -->\n\n</details>" ),
			'a table'                      => array( "| One <!-- a --> | Two |\n| -------------- | --- |\n| <!-- b -->     | x   |\n| y <!-- c --> z | w   |" ),
			'after an image'               => array( '![Tram](https://example.com/a.png) <!-- c -->' ),
			'right after an image'         => array( '![Tram](https://example.com/a.png)<!-- c -->' ),
			'before an image'              => array( '<!-- c --> ![Tram](https://example.com/a.png)' ),
			'after an image in the text'   => array( 'One ![Tram](https://example.com/a.png) <!-- c -->' ),
			'after an aligned image'       => array( "![Tram](https://example.com/a.png)<!-- image {\"align\":\"right\"} --> <!-- c -->\n\nOne" ),
			'between images'               => array( '![A](https://example.com/a.png) <!-- c --> ![B](https://example.com/b.png)' ),
			'with markup'                  => array( 'One <!-- <b>a</b> & "b" <script>c</script> --> two' ),
			'with an address'              => array( 'One <!-- https://example.com/?a=1&b=2 --> two' ),
			'with dashes'                  => array( 'One <!-- a -- b --> two' ),
			'like a block'                 => array( 'One <!-- wp:paragraph --> two <!-- /wp:paragraph -->' ),
			'like a page break'            => array( 'One <!--nextpage--> two <!--more-->' ),
			'with an end only HTML takes'  => array( 'One <!-- a --!> b --> two' ),
			'a comment in Markdown'        => array( "One\n\n[//]: # (Ask \"Ana\" & co.)\n\ntwo" ),
			'in code'                      => array( 'One `<!-- c -->`' ),
			'of Obsidian'                  => array( 'One %%c%% two' ),
		);
	}

	/**
	 * Reading a file and writing it again.
	 *
	 * @dataProvider places
	 *
	 * @param string $markdown Markdown.
	 */
	public function test_a_comment_comes_back_as_typed( string $markdown ): void {
		$blocks = ( new MarkdownToBlocks() )->convert( $markdown );
		$this->assertSame( $markdown . "\n", ( new BlocksToMarkdown() )->convert( $blocks ) );
		// Saved by someone who can't post any HTML.
		$this->assertSame( $markdown . "\n", ( new BlocksToMarkdown() )->convert( wp_unslash( wp_filter_post_kses( wp_slash( $blocks ) ) ) ) );
	}

	/**
	 * Forms that change, with what they become. No text goes.
	 *
	 * @return array<string,array{0:string,1:string}>
	 */
	public static function forms(): array {
		return array(
			'on the next line'           => array( "One\n<!-- c -->\ntwo", "One\n\n<!-- c -->\n\ntwo\n" ),
			'on its own in a list item'  => array( "- One\n  <!-- c -->\n- two", "- One <!-- c -->\n- two\n" ),
			'after a blank line in one'  => array( "- One\n\n  <!-- c -->\n- two", "- One <!-- c -->\n- two\n" ),
			'under an image'             => array( "![Tram](https://example.com/a.png)\n<!-- c -->", "![Tram](https://example.com/a.png)\n\n<!-- c -->\n" ),
			'around the rows of a table' => array( "| A |\n| --- |\n| b | <!-- 1 -->\n<!-- 2 --> | c |\n\nd | <!-- 3 -->", "| A            |\n| ------------ |\n| b <!-- 1 --> |\n| <!-- 2 --> c |\n\nd \\| <!-- 3 -->\n" ),
			'never closed'               => array( "One\n\n<!-- two\n\nthree", "One\n\n<!-- two\n\nthree-->\n" ),
		);
	}

	/**
	 * The same for the ones Cortext writes in another way.
	 *
	 * @dataProvider forms
	 *
	 * @param string $markdown Markdown.
	 * @param string $expected What Cortext writes.
	 */
	public function test_a_comment_somewhere_else_is_kept_too( string $markdown, string $expected ): void {
		$written = ( new BlocksToMarkdown() )->convert( ( new MarkdownToBlocks() )->convert( $markdown ) );
		$this->assertSame( $expected, $written );
		$this->assertSame( $expected, ( new BlocksToMarkdown() )->convert( ( new MarkdownToBlocks() )->convert( $written ) ) );
	}

	public function test_a_comment_in_html_with_a_blank_line_takes_nothing_away(): void {
		foreach ( array( "<div>\n<!-- one\n\ntwo -->\n</div>\n\nthree", "<details>\n<summary>Zero</summary>\n<!-- one\n\ntwo -->\n</details>\n\nthree" ) as $markdown ) {
			$written = ( new BlocksToMarkdown() )->convert( ( new MarkdownToBlocks() )->convert( $markdown ) );
			foreach ( array( 'one', 'two', 'three' ) as $word ) {
				$this->assertStringContainsString( $word, $written );
			}
		}
	}

	public function test_a_comment_stays_when_its_text_is_edited(): void {
		$edits = array(
			array( 'One <!-- a & b --> two', 'two', 'three', 'One <!-- a & b --> three' ),
			array( '<!-- wp:x --> One two', 'One ', '', '<!-- wp:x --> two' ),
			array( 'One <!-- c -->', 'One ', '', '<!-- c -->' ),
			array( "- One <!-- <i> -->\n- two", 'One', '<strong>Three</strong>', "- **Three** <!-- <i> -->\n- two" ),
			array( '# One <!-- c --> two', 'One', 'Three', '# Three <!-- c --> two' ),
			array( "| One |\n| --- |\n| two <!-- c --> |", 'two', 'three', "| One            |\n| -------------- |\n| three <!-- c --> |" ),
			array( '![Tram](https://example.com/a.png) <!-- c -->', 'alt="Tram"', 'alt="Bus"', '![Bus](https://example.com/a.png) <!-- c -->' ),
			array( '[//]: # (one)', '<p>', '<p>Two ', 'Two <!-- one -->' ),
		);
		foreach ( $edits as list( $markdown, $from, $to, $expected ) ) {
			$blocks = ( new MarkdownToBlocks() )->convert( $markdown );
			$this->assertStringContainsString( $from, $blocks );
			$written = ( new BlocksToMarkdown() )->convert( str_replace( $from, $to, $blocks ) );
			$this->assertSame( preg_replace( '/ +|-{3,}/', ' ', $expected ), preg_replace( '/ +|-{3,}/', ' ', trim( $written ) ) );
		}
	}

	/**
	 * PCRE gives up on long text it has to go back over, and what was
	 * there would be gone without a word.
	 */
	public function test_a_very_long_comment_loses_nothing(): void {
		$comment = '<!-- ' . str_repeat( 'a-b -- ', 200000 ) . '-->';
		foreach ( array( "One\n\n$comment\n\nTwo\n", "One\n\n$comment two\n", "| A |\n| --- |\n| b | $comment\n" ) as $markdown ) {
			$blocks = ( new MarkdownToBlocks() )->convert( $markdown );
			$this->assertTrue( str_contains( $blocks, trim( $comment, '<!->' ) ) );
			$this->assertTrue( Blocks::same( $blocks, ( new MarkdownToBlocks() )->convert( ( new BlocksToMarkdown() )->convert( $blocks ) ) ) );
			$this->assertFalse( Blocks::same( $blocks, str_replace( 'b -- -->', 'c -- -->', $blocks ) ) );
		}
	}

	/**
	 * What a comment can say to end early or to read as a block.
	 *
	 * @return array<string,array{0:string}>
	 */
	public static function texts(): array {
		return array(
			'an end'             => array( '--><b title="x">y</b>' ),
			'an end at once'     => array( '><b title="x">y</b>' ),
			'a dash and an end'  => array( '-><b title="x">y</b>' ),
			'the other end'      => array( '--!><b title="x">y</b>' ),
			'a comment'          => array( '<!--><b title="x">y</b>' ),
			'a block'            => array( ' wp:latest-posts /' ),
			'a block on a line'  => array( "\n\twp:latest-posts /" ),
			'a block in another' => array( ' <!-- wp:latest-posts /' ),
			'the end of a block' => array( ' /wp:paragraph ' ),
			'a page break'       => array( 'nextpage' ),
			'a broken character' => array( "\xff><b title=\"x\">y</b>" ),
			'a split end'        => array( "--\x01><b title=\"x\">y</b>" ),
			'a split block'      => array( "\x01 wp:latest-posts /" ),
		);
	}

	/**
	 * A comment is only ever a comment, even if the HTML someone pastes or
	 * imports has one ready made.
	 *
	 * @dataProvider texts
	 *
	 * @param string $text Text of the comment.
	 */
	public function test_a_comment_stays_a_comment( string $text ): void {
		$span = '<span data-md-comment="' . rawurlencode( $text ) . '"></span>';
		foreach ( array( "One $span two", "<p>One $span two</p>", "<div>One $span two</div>", "<div title='$span'>One</div>" ) as $html ) {
			foreach ( array( new MarkdownToBlocks(), new HtmlToBlocks() ) as $converter ) {
				$blocks = wp_kses_no_null( $converter->convert( $html ) );
				$parsed = parse_blocks( $blocks );

				$this->assertCount( 1, $parsed, $blocks );
				$this->assertSame( array(), $parsed[0]['innerBlocks'], $blocks );
				$this->assertStringNotContainsString( '<!--nextpage', $blocks );
				$this->assertFalse( ( new \WP_HTML_Tag_Processor( $blocks ) )->next_tag( 'B' ), $blocks );
			}
		}
	}
}
