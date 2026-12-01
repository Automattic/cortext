<?php
/**
 * Tests for turning Notion page content into block markup.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Notion\BlockConverter;
use WorDBless\BaseTestCase;

final class Test_Notion_Block_Converter extends BaseTestCase {

	public function test_paragraph_with_formats(): void {
		$markup = $this->convert(
			array(
				$this->block(
					'paragraph',
					array(
						$this->text( 'Plain, ' ),
						$this->text( 'bold ', array( 'bold' => true ) ),
						$this->text(
							'both',
							array(
								'bold'   => true,
								'italic' => true,
							)
						),
						$this->text( ', ' ),
						$this->text( 'struck', array( 'strikethrough' => true ) ),
						$this->text( ' and ' ),
						$this->text( 'code', array( 'code' => true ) ),
					)
				),
			)
		);

		$this->assertSame(
			'<!-- wp:paragraph --><p>Plain, <strong>bold <em>both</em></strong>, <s>struck</s> and <code>code</code></p><!-- /wp:paragraph -->',
			$markup
		);
	}

	public function test_links_wrap_their_formats(): void {
		$markup = $this->convert(
			array(
				$this->block(
					'paragraph',
					array(
						$this->text( 'see ', array(), 'https://example.com/?a=1&b=2' ),
						$this->text( 'this', array( 'bold' => true ), 'https://example.com/?a=1&b=2' ),
					)
				),
			)
		);

		$this->assertSame(
			'<!-- wp:paragraph --><p><a href="https://example.com/?a=1&#038;b=2">see <strong>this</strong></a></p><!-- /wp:paragraph -->',
			$markup
		);
	}

	public function test_text_is_escaped_and_line_breaks_kept(): void {
		$markup = $this->convert(
			array( $this->block( 'paragraph', array( $this->text( "<b> & &amp;\nnext" ) ) ) )
		);

		$this->assertSame(
			'<!-- wp:paragraph --><p>&lt;b&gt; &amp; &amp;amp;<br>next</p><!-- /wp:paragraph -->',
			$markup
		);
	}

	public function test_headings_shift_down_one_level(): void {
		$markup = $this->convert(
			array(
				$this->block( 'heading_1', array( $this->text( 'One' ) ) ),
				$this->block( 'heading_2', array( $this->text( 'Two' ) ) ),
				$this->block( 'heading_3', array( $this->text( 'Three' ) ) ),
			)
		);

		$this->assertSame(
			'<!-- wp:heading --><h2 class="wp-block-heading">One</h2><!-- /wp:heading -->'
			. '<!-- wp:heading {"level":3} --><h3 class="wp-block-heading">Two</h3><!-- /wp:heading -->'
			. '<!-- wp:heading {"level":4} --><h4 class="wp-block-heading">Three</h4><!-- /wp:heading -->',
			$markup
		);
	}

	public function test_toggles_and_toggleable_headings_become_details(): void {
		$heading                               = $this->block( 'heading_2', array( $this->text( 'Open me' ) ), array( $this->block( 'paragraph', array( $this->text( 'Hidden' ) ) ) ) );
		$heading['heading_2']['is_toggleable'] = true;

		$markup = $this->convert(
			array(
				$this->block( 'toggle', array( $this->text( 'Toggle' ) ), array( $this->block( 'paragraph', array( $this->text( 'Inside' ) ) ) ) ),
				$heading,
				$this->block( 'toggle', array() ),
			)
		);

		$this->assertSame(
			'<!-- wp:details --><details class="wp-block-details"><summary>Toggle</summary><!-- wp:paragraph --><p>Inside</p><!-- /wp:paragraph --></details><!-- /wp:details -->'
			. '<!-- wp:details --><details class="wp-block-details"><summary>Open me</summary><!-- wp:paragraph --><p>Hidden</p><!-- /wp:paragraph --></details><!-- /wp:details -->'
			. '<!-- wp:details --><details class="wp-block-details"><summary>Details</summary></details><!-- /wp:details -->',
			$markup
		);
	}

	public function test_consecutive_list_items_group_and_nest(): void {
		$markup = $this->convert(
			array(
				$this->block(
					'bulleted_list_item',
					array( $this->text( 'A' ) ),
					array(
						$this->block( 'numbered_list_item', array( $this->text( 'A.1' ) ) ),
						$this->block( 'paragraph', array( $this->text( 'Note' ) ) ),
					)
				),
				$this->block( 'bulleted_list_item', array( $this->text( 'B' ) ) ),
				$this->block( 'numbered_list_item', array( $this->text( 'One' ) ) ),
			)
		);

		$this->assertSame(
			'<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>A<!-- wp:list {"ordered":true} --><ol class="wp-block-list"><!-- wp:list-item --><li>A.1</li><!-- /wp:list-item --></ol><!-- /wp:list -->'
			. '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>Note</li><!-- /wp:list-item --></ul><!-- /wp:list --></li><!-- /wp:list-item -->'
			. '<!-- wp:list-item --><li>B</li><!-- /wp:list-item --></ul><!-- /wp:list -->'
			. '<!-- wp:list {"ordered":true} --><ol class="wp-block-list"><!-- wp:list-item --><li>One</li><!-- /wp:list-item --></ol><!-- /wp:list -->',
			$markup
		);
	}

	public function test_blocks_under_list_items_follow_the_list(): void {
		$code = $this->block( 'code', array( $this->text( 'npm ci' ) ) );

		$markup = $this->convert(
			array(
				$this->block( 'numbered_list_item', array( $this->text( 'One' ) ) ),
				$this->block( 'numbered_list_item', array( $this->text( 'Two' ) ), array( $code ) ),
				$this->block( 'numbered_list_item', array( $this->text( 'Three' ) ) ),
				$this->block(
					'bulleted_list_item',
					array( $this->text( 'Outer' ) ),
					array( $this->block( 'bulleted_list_item', array( $this->text( 'Inner' ) ), array( $code ) ) )
				),
			)
		);

		$this->assertSame(
			'<!-- wp:list {"ordered":true} --><ol class="wp-block-list"><!-- wp:list-item --><li>One</li><!-- /wp:list-item --><!-- wp:list-item --><li>Two</li><!-- /wp:list-item --></ol><!-- /wp:list -->'
			. '<!-- wp:code --><pre class="wp-block-code"><code>npm ci</code></pre><!-- /wp:code -->'
			. '<!-- wp:list {"ordered":true,"start":3} --><ol start="3" class="wp-block-list"><!-- wp:list-item --><li>Three</li><!-- /wp:list-item --></ol><!-- /wp:list -->'
			. '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>Outer<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>Inner</li><!-- /wp:list-item --></ul><!-- /wp:list --></li><!-- /wp:list-item --></ul><!-- /wp:list -->'
			. '<!-- wp:code --><pre class="wp-block-code"><code>npm ci</code></pre><!-- /wp:code -->',
			$markup
		);
	}

	public function test_quote_divider_code_and_equation(): void {
		$markup = $this->convert(
			array(
				$this->block( 'quote', array( $this->text( 'Said' ) ) ),
				array(
					'type'    => 'divider',
					'divider' => array(),
				),
				$this->block( 'code', array( $this->text( "if (a && b) [x]\nhttps://example.com" ) ) ),
				array(
					'type'     => 'equation',
					'equation' => array( 'expression' => 'e^{i\pi} + 1 = 0' ),
				),
			)
		);

		$this->assertSame(
			'<!-- wp:quote --><blockquote class="wp-block-quote"><!-- wp:paragraph --><p>Said</p><!-- /wp:paragraph --></blockquote><!-- /wp:quote -->'
			. '<!-- wp:separator --><hr class="wp-block-separator has-alpha-channel-opacity"/><!-- /wp:separator -->'
			. '<!-- wp:code --><pre class="wp-block-code"><code>if (a &amp;&amp; b) &#91;x]' . "\n" . 'https:&#47;&#47;example.com</code></pre><!-- /wp:code -->'
			. '<!-- wp:math {"latex":"e^{i\\u005cpi} + 1 = 0"} --><div class="wp-block-math"><math display="block"></math></div><!-- /wp:math -->',
			$markup
		);
	}

	public function test_paragraph_children_follow_it(): void {
		$markup = $this->convert(
			array(
				$this->block( 'paragraph', array( $this->text( 'Parent' ) ), array( $this->block( 'paragraph', array( $this->text( 'Indented' ) ) ) ) ),
			)
		);

		$this->assertSame(
			'<!-- wp:paragraph --><p>Parent</p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p>Indented</p><!-- /wp:paragraph -->',
			$markup
		);
	}

	public function test_unmapped_blocks_keep_their_text_and_are_counted(): void {
		$converter = new BlockConverter();
		$markup    = $converter->to_markup(
			array(
				$this->block( 'callout', array( $this->text( 'Heads up' ) ) ),
				array(
					'type'       => 'child_page',
					'child_page' => array( 'title' => 'Sub & page' ),
				),
				array(
					'type'        => 'column_list',
					'column_list' => array(),
					'children'    => array(
						array(
							'type'     => 'column',
							'column'   => array(),
							'children' => array( $this->block( 'paragraph', array( $this->text( 'Left' ) ) ) ),
						),
						array(
							'type'     => 'column',
							'column'   => array(),
							'children' => array( $this->block( 'paragraph', array( $this->text( 'Right' ) ) ) ),
						),
					),
				),
				array(
					'type'  => 'image',
					'image' => array( 'type' => 'external' ),
				),
				array(
					'type'  => 'image',
					'image' => array( 'type' => 'external' ),
				),
			)
		);

		$this->assertSame(
			'<!-- wp:paragraph --><p>Heads up</p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p>Sub &amp; page</p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p>Left</p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p>Right</p><!-- /wp:paragraph -->',
			$markup
		);
		$this->assertSame(
			array(
				'callout'     => 1,
				'child_page'  => 1,
				'column_list' => 1,
				'image'       => 2,
			),
			$converter->skipped()
		);
	}

	private function convert( array $blocks ): string {
		return ( new BlockConverter() )->to_markup( $blocks );
	}

	private function block( string $type, array $rich_text, array $children = array() ): array {
		return array(
			'type'     => $type,
			$type      => array( 'rich_text' => $rich_text ),
			'children' => $children,
		);
	}

	private function text( string $content, array $annotations = array(), ?string $href = null ): array {
		return array(
			'type'        => 'text',
			'plain_text'  => $content,
			'href'        => $href,
			'annotations' => $annotations,
		);
	}
}
