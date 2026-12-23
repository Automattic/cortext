<?php
/**
 * Tests for turning Notion page content into block markup.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Import\Report;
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

	public function test_to_dos_become_list_items_that_keep_their_state(): void {
		$converter = new BlockConverter();
		$markup    = $converter->to_markup(
			array(
				$this->to_do( 'Write the plan', true ),
				$this->to_do(
					'Ship it',
					false,
					array(
						$this->to_do( 'Tests', true ),
						$this->block( 'bulleted_list_item', array( $this->text( 'Notes' ) ) ),
					)
				),
				$this->block( 'bulleted_list_item', array( $this->text( 'A bullet' ) ) ),
			)
		);

		$this->assertSame(
			'<!-- wp:list {"toDo":true} --><ul class="wp-block-list"><!-- wp:list-item {"checked":true} --><li>Write the plan</li><!-- /wp:list-item -->'
			. '<!-- wp:list-item {"checked":false} --><li>Ship it'
			. '<!-- wp:list {"toDo":true} --><ul class="wp-block-list"><!-- wp:list-item {"checked":true} --><li>Tests</li><!-- /wp:list-item --></ul><!-- /wp:list -->'
			. '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>Notes</li><!-- /wp:list-item --></ul><!-- /wp:list --></li><!-- /wp:list-item --></ul><!-- /wp:list -->'
			. '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>A bullet</li><!-- /wp:list-item --></ul><!-- /wp:list -->',
			$markup
		);
		$this->assertSame( array(), $converter->skipped() );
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
				$this->block( 'template', array( $this->text( 'Heads up' ) ) ),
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
			)
		);

		$this->assertSame(
			'<!-- wp:paragraph --><p>Heads up</p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p>Sub &amp; page</p><!-- /wp:paragraph -->'
			. '<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column --><div class="wp-block-column"><!-- wp:paragraph --><p>Left</p><!-- /wp:paragraph --></div><!-- /wp:column --><!-- wp:column --><div class="wp-block-column"><!-- wp:paragraph --><p>Right</p><!-- /wp:paragraph --></div><!-- /wp:column --></div><!-- /wp:columns -->',
			$markup
		);
		$this->assertSame(
			array(
				Report::UNSUPPORTED_BLOCK => array(
					'template'   => 1,
					'child_page' => 1,
				),
			),
			$converter->skipped()
		);
	}

	public function test_links_are_counted_once_in_unmapped_blocks_and_not_in_code(): void {
		$link      = $this->text( 'elsewhere', array(), '/ffffffffffffffffffffffffffffffff' );
		$converter = new BlockConverter();
		$converter->to_markup(
			array(
				$this->block( 'template', array( $link ) ),
				$this->block( 'code', array( $link ) ),
			)
		);

		$this->assertSame( array( Report::UNSUPPORTED_BLOCK => array( 'template' => 1 ) ), $converter->skipped() );
		$this->assertSame( array( array( 'link', 'ffffffff-ffff-ffff-ffff-ffffffffffff' ) ), $converter->links() );
	}

	public function test_callouts_keep_their_icon_color_and_content(): void {
		$callout             = $this->block(
			'callout',
			array( $this->text( 'Heads up' ) ),
			array( $this->block( 'paragraph', array( $this->text( 'Inside' ) ) ) )
		);
		$callout['callout'] += array(
			'icon'  => array(
				'type'  => 'emoji',
				'emoji' => '⚠️',
			),
			'color' => 'orange_background',
		);

		$this->assertSame(
			'<!-- wp:cortext/callout {"icon":{"type":"emoji","value":"⚠️"},"backgroundColor":"orange-tint"} -->'
			. '<!-- wp:paragraph --><p>Heads up</p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p>Inside</p><!-- /wp:paragraph -->'
			. '<!-- /wp:cortext/callout -->',
			$this->convert( array( $callout ) )
		);
	}

	public function test_callout_colors_map_to_the_callout_palette(): void {
		$attrs = array();
		foreach ( array( 'red', 'red_background', 'default', 'not_a_color' ) as $color ) {
			$block             = $this->block( 'callout', array( $this->text( 'Note' ) ) );
			$block['callout'] += array( 'color' => $color );
			$attrs[ $color ]   = parse_blocks( $this->convert( array( $block ) ) )[0]['attrs'];
		}

		$this->assertSame(
			array(
				'red'            => array(
					'icon'      => null,
					'textColor' => 'red',
				),
				'red_background' => array(
					'icon'            => null,
					'backgroundColor' => 'red-tint',
				),
				'default'        => array( 'icon' => null ),
				'not_a_color'    => array( 'icon' => null ),
			),
			$attrs
		);
	}

	public function test_callout_icons_without_a_copy_are_left_out_and_counted(): void {
		$converter = new BlockConverter();
		$copied    = $this->block( 'callout', array( $this->text( 'Copied' ) ) );
		$native    = $this->block( 'callout', array( $this->text( 'Native' ) ) );

		$copied['callout']['icon'] = array(
			'type'               => 'external',
			'external'           => array( 'url' => 'https://images.test/icon.png' ),
			'cortext_attachment' => 42,
		);
		$native['callout']['icon'] = array(
			'type' => 'icon',
			'icon' => array( 'name' => 'pizza' ),
		);

		$blocks = parse_blocks( $converter->to_markup( array( $copied, $native ) ) );

		$this->assertSame(
			array(
				'type' => 'image',
				'id'   => 42,
			),
			$blocks[0]['attrs']['icon']
		);
		$this->assertNull( $blocks[1]['attrs']['icon'] );
		$this->assertSame( array( Report::FILE_NOT_COPIED => array( 'icon' => 1 ) ), $converter->skipped() );
	}

	public function test_a_callout_with_a_fetched_notion_icon_shows_its_drawing(): void {
		$converter = new BlockConverter();
		$callout   = $this->block( 'callout', array( $this->text( 'Native' ) ) );
		$svg       = array(
			'type'    => 'svg',
			'viewBox' => '0 0 20 20',
			'paths'   => array( array( 'd' => 'M1 1h2v2z' ) ),
			'color'   => 'blue',
		);

		$callout['callout']['icon'] = array(
			'type'        => 'icon',
			'icon'        => array(
				'name'  => 'pizza',
				'color' => 'blue',
			),
			'cortext_svg' => $svg,
		);

		$blocks = parse_blocks( $converter->to_markup( array( $callout ) ) );

		$this->assertSame( $svg, $blocks[0]['attrs']['icon'] );
		$this->assertSame( array(), $converter->skipped() );
	}

	public function test_columns_keep_their_widths(): void {
		$markup = $this->convert(
			array(
				array(
					'type'        => 'column_list',
					'column_list' => array(),
					'children'    => array(
						$this->column( 0.25, 'Narrow' ),
						$this->column( 0.75, 'Wide' ),
					),
				),
				array(
					'type'        => 'column_list',
					'column_list' => array(),
					'children'    => array( $this->column( null, 'Even' ) ),
				),
			)
		);

		$this->assertSame(
			'<!-- wp:columns --><div class="wp-block-columns">'
			. '<!-- wp:column {"width":"25%"} --><div class="wp-block-column" style="flex-basis:25%"><!-- wp:paragraph --><p>Narrow</p><!-- /wp:paragraph --></div><!-- /wp:column -->'
			. '<!-- wp:column {"width":"75%"} --><div class="wp-block-column" style="flex-basis:75%"><!-- wp:paragraph --><p>Wide</p><!-- /wp:paragraph --></div><!-- /wp:column -->'
			. '</div><!-- /wp:columns -->'
			. '<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column --><div class="wp-block-column"><!-- wp:paragraph --><p>Even</p><!-- /wp:paragraph --></div><!-- /wp:column --></div><!-- /wp:columns -->',
			$markup
		);
	}

	public function test_tables_keep_their_headers(): void {
		$markup = $this->convert(
			array(
				array(
					'type'     => 'table',
					'table'    => array(
						'has_column_header' => true,
						'has_row_header'    => true,
					),
					'children' => array(
						$this->table_row( array( '', 'Price' ) ),
						$this->table_row( array( 'Tea', '2 €' ) ),
					),
				),
			)
		);

		$this->assertSame(
			'<!-- wp:table --><figure class="wp-block-table"><table class="has-fixed-layout">'
			. '<thead><tr><th></th><th>Price</th></tr></thead>'
			. '<tbody><tr><th>Tea</th><td>2 €</td></tr></tbody>'
			. '</table></figure><!-- /wp:table -->',
			$markup
		);
	}

	public function test_merged_table_cells_stay_merged(): void {
		$merge = static fn( int $row, int $column, int $height, int $width ): array => array(
			'row_index'    => $row,
			'column_index' => $column,
			'row_span'     => $height,
			'column_span'  => $width,
		);
		$table = array(
			'type'     => 'table',
			'table'    => array(
				'has_column_header' => true,
				'merged_cells'      => array( $merge( 0, 0, 2, 2 ), $merge( 2, 1, 2, 2 ) ),
			),
			'children' => array(
				$this->table_row( array( 'Prices', '', 'Notes' ) ),
				$this->table_row( array( '', '', 'a' ) ),
				$this->table_row( array( 'Tea', 'Green', '' ) ),
				$this->table_row( array( 'Coffee', '', '' ) ),
			),
		);

		$this->assertSame(
			'<!-- wp:table --><figure class="wp-block-table"><table class="has-fixed-layout">'
			. '<thead><tr><th colspan="2">Prices</th><th>Notes</th></tr></thead>'
			. '<tbody><tr><td></td><td></td><td>a</td></tr><tr><td>Tea</td><td colspan="2" rowspan="2">Green</td></tr><tr><td>Coffee</td></tr></tbody>'
			. '</table></figure><!-- /wp:table -->',
			$this->convert( array( $table ) ),
			'A merge from the head into the body stays in the head.'
		);
	}

	public function test_a_code_caption_goes_below_the_code(): void {
		$code                    = $this->block( 'code', array( $this->text( 'npm ci' ) ) );
		$code['code']['caption'] = array( $this->text( 'Install first' ) );

		$this->assertSame(
			'<!-- wp:code --><pre class="wp-block-code"><code>npm ci</code></pre><!-- /wp:code -->'
			. '<!-- wp:paragraph --><p>Install first</p><!-- /wp:paragraph -->',
			$this->convert( array( $code ) )
		);
	}

	public function test_media_embeds_and_bookmarks(): void {
		$caption = array( $this->text( 'A cat' ) );
		$markup  = $this->convert(
			array(
				array(
					'type'  => 'image',
					'image' => array(
						'type'    => 'file',
						'file'    => array( 'url' => 'https://files.notion.so/cat.png?X-Amz=1&b=2' ),
						'caption' => $caption,
					),
				),
				array(
					'type'  => 'video',
					'video' => array(
						'type'     => 'external',
						'external' => array( 'url' => 'https://www.youtube.com/watch?v=abc' ),
						'caption'  => array(),
					),
				),
				array(
					'type'  => 'video',
					'video' => array(
						'type' => 'file',
						'file' => array( 'url' => 'https://files.notion.so/clip.mp4' ),
					),
				),
				array(
					'type'  => 'audio',
					'audio' => array(
						'type'     => 'external',
						'external' => array( 'url' => 'https://example.com/song.mp3' ),
					),
				),
				array(
					'type' => 'file',
					'file' => array(
						'type' => 'file',
						'file' => array( 'url' => 'https://files.notion.so/report.docx' ),
						'name' => 'Q3 report.docx',
					),
				),
				array(
					'type' => 'pdf',
					'pdf'  => array(
						'type'     => 'external',
						'external' => array( 'url' => 'https://example.com/a%20b.pdf' ),
					),
				),
				array(
					'type'  => 'embed',
					'embed' => array( 'url' => 'https://codepen.io/x/pen/y' ),
				),
				array(
					'type'     => 'bookmark',
					'bookmark' => array( 'url' => 'https://example.com' ),
				),
				array(
					'type'     => 'bookmark',
					'bookmark' => array(
						'url'     => 'https://example.com',
						'caption' => array( $this->text( 'Example' ) ),
					),
				),
			)
		);

		$this->assertSame(
			'<!-- wp:image --><figure class="wp-block-image"><img src="https://files.notion.so/cat.png?X-Amz=1&#038;b=2" alt=""/><figcaption class="wp-element-caption">A cat</figcaption></figure><!-- /wp:image -->'
			. '<!-- wp:embed {"url":"https://www.youtube.com/watch?v=abc"} --><figure class="wp-block-embed"><div class="wp-block-embed__wrapper">' . "\n" . 'https://www.youtube.com/watch?v=abc' . "\n" . '</div></figure><!-- /wp:embed -->'
			. '<!-- wp:video --><figure class="wp-block-video"><video controls src="https://files.notion.so/clip.mp4"></video></figure><!-- /wp:video -->'
			. '<!-- wp:audio --><figure class="wp-block-audio"><audio controls src="https://example.com/song.mp3"></audio></figure><!-- /wp:audio -->'
			. '<!-- wp:file {"href":"https://files.notion.so/report.docx","showDownloadButton":false} --><div class="wp-block-file"><a href="https://files.notion.so/report.docx">Q3 report.docx</a></div><!-- /wp:file -->'
			. '<!-- wp:file {"href":"https://example.com/a%20b.pdf","showDownloadButton":false} --><div class="wp-block-file"><a href="https://example.com/a%20b.pdf">a b.pdf</a></div><!-- /wp:file -->'
			. '<!-- wp:embed {"url":"https://codepen.io/x/pen/y"} --><figure class="wp-block-embed"><div class="wp-block-embed__wrapper">' . "\n" . 'https://codepen.io/x/pen/y' . "\n" . '</div></figure><!-- /wp:embed -->'
			. '<!-- wp:paragraph --><p><a href="https://example.com">https://example.com</a></p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p><a href="https://example.com">Example</a></p><!-- /wp:paragraph -->',
			$markup
		);
	}

	public function test_files_copied_to_the_media_library_point_at_the_copy(): void {
		$copied = array();
		$urls   = array();
		foreach ( array(
			'image' => 'photo.png',
			'video' => 'clip.mp4',
			'audio' => 'song.mp3',
			'file'  => 'notes.txt',
			'pdf'   => 'paper.pdf',
		) as $type => $file ) {
			$copied[ "block-{$type}" ] = (int) wp_insert_attachment( array( 'post_title' => $file ), $file );
			$urls[ $type ]             = (string) wp_get_attachment_url( $copied[ "block-{$type}" ] );
		}
		$hosted = static fn( string $type, string $file ): array => array(
			'id'   => "block-{$type}",
			'type' => $type,
			$type  => array(
				'type'               => 'file',
				'file'               => array( 'url' => "https://files.notion.so/{$file}?signature=1" ),
				'name'               => $file,
				'cortext_attachment' => $copied[ "block-{$type}" ] ?? 0,
			),
		);

		$converter = new BlockConverter();
		$markup    = $converter->to_markup(
			array(
				$hosted( 'image', 'photo.png' ),
				$hosted( 'video', 'clip.mp4' ),
				$hosted( 'audio', 'song.mp3' ),
				$hosted( 'file', 'notes.txt' ),
				$hosted( 'pdf', 'paper.pdf' ),
				// Not copied: keeps the address Notion gave.
				array(
					'id'    => 'block-other',
					'type'  => 'image',
					'image' => array(
						'type' => 'file',
						'file' => array( 'url' => 'https://files.notion.so/other.png?signature=1' ),
					),
				),
			)
		);

		$this->assertSame(
			'<!-- wp:image {"id":' . $copied['block-image'] . ',"sizeSlug":"full"} --><figure class="wp-block-image size-full"><img src="' . $urls['image'] . '" alt="" class="wp-image-' . $copied['block-image'] . '"/></figure><!-- /wp:image -->'
			. '<!-- wp:video {"id":' . $copied['block-video'] . '} --><figure class="wp-block-video"><video controls src="' . $urls['video'] . '"></video></figure><!-- /wp:video -->'
			. '<!-- wp:audio {"id":' . $copied['block-audio'] . '} --><figure class="wp-block-audio"><audio controls src="' . $urls['audio'] . '"></audio></figure><!-- /wp:audio -->'
			. '<!-- wp:file {"id":' . $copied['block-file'] . ',"href":"' . $urls['file'] . '","showDownloadButton":false} --><div class="wp-block-file"><a href="' . $urls['file'] . '">notes.txt</a></div><!-- /wp:file -->'
			. '<!-- wp:file {"id":' . $copied['block-pdf'] . ',"href":"' . $urls['pdf'] . '","showDownloadButton":false} --><div class="wp-block-file"><a href="' . $urls['pdf'] . '">paper.pdf</a></div><!-- /wp:file -->'
			. '<!-- wp:image --><figure class="wp-block-image"><img src="https://files.notion.so/other.png?signature=1" alt=""/></figure><!-- /wp:image -->',
			$markup
		);
	}

	public function test_synced_blocks_bring_their_content(): void {
		$markup = $this->convert(
			array(
				array(
					'type'         => 'synced_block',
					'synced_block' => array( 'synced_from' => array( 'block_id' => 'original' ) ),
					'children'     => array( $this->block( 'paragraph', array( $this->text( 'Shared' ) ) ) ),
				),
			)
		);

		$this->assertSame( '<!-- wp:paragraph --><p>Shared</p><!-- /wp:paragraph -->', $markup );
	}

	public function test_mentions_and_links_point_at_imported_documents(): void {
		$document_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_title'  => 'Tea & cake',
				'post_status' => 'publish',
			)
		);
		$imported    = '1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f';
		$converter   = new BlockConverter(
			static fn( string $id ): int => $imported === $id ? $document_id : 0
		);
		$permalink   = esc_url( (string) get_permalink( $document_id ) );
		$mention     = '<a class="cortext-mention" data-crtxt-mention="' . $document_id . '" href="' . $permalink . '">Tea &amp; cake</a>';

		$markup = $converter->to_markup(
			array(
				$this->block(
					'paragraph',
					array(
						$this->text( 'See ', array( 'bold' => true ) ),
						$this->page_mention( $imported, 'Old title' ),
						$this->text( ', ' ),
						$this->page_mention( 'ffffffff-ffff-ffff-ffff-ffffffffffff', 'Elsewhere' ),
						$this->text( ', ' ),
						$this->text( 'this', array(), '/1a2b3c4d1a2b1a2b1a2b1a2b3c4d5e6f' ),
						$this->text( ', ' ),
						$this->text( 'here', array(), 'https://app.notion.com/p/1a2b3c4d1a2b1a2b1a2b1a2b3c4d5e6f' ),
						$this->text( ' and ' ),
						$this->text( 'that', array(), '/ffffffffffffffffffffffffffffffff' ),
					)
				),
				array(
					'type'         => 'link_to_page',
					'link_to_page' => array(
						'type'    => 'page_id',
						'page_id' => $imported,
					),
				),
				array(
					'type'         => 'link_to_page',
					'link_to_page' => array(
						'type'    => 'page_id',
						'page_id' => 'ffffffff-ffff-ffff-ffff-ffffffffffff',
					),
				),
			)
		);

		$this->assertSame(
			'<!-- wp:paragraph --><p><strong>See </strong>' . $mention
			. ', <a href="https://www.notion.so/ffffffffffffffffffffffffffffffff">Elsewhere</a>'
			. ', <a href="' . $permalink . '">this</a>'
			. ', <a href="' . $permalink . '">here</a>'
			. ' and <a href="https://www.notion.so/ffffffffffffffffffffffffffffffff">that</a></p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p>' . $mention . '</p><!-- /wp:paragraph -->',
			$markup
		);
		$this->assertSame( array(), $converter->skipped() );
		$this->assertSame(
			array(
				array( 'mention', 'ffffffff-ffff-ffff-ffff-ffffffffffff' ),
				array( 'link', 'ffffffff-ffff-ffff-ffff-ffffffffffff' ),
				array( 'link_to_page', 'ffffffff-ffff-ffff-ffff-ffffffffffff' ),
			),
			$converter->links(),
			'Each link that wasn\'t imported keeps the page it links to.'
		);
	}

	public function test_child_pages_and_databases_sit_where_they_were(): void {
		$page       = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_title'  => 'Onboarding',
				'post_status' => 'publish',
			)
		);
		$collection = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_title'  => 'Reading list',
				'post_status' => 'publish',
			)
		);
		$converter  = new BlockConverter();

		$markup = $converter->to_markup(
			array(
				array(
					'id'         => 'page-1',
					'type'       => 'child_page',
					'child_page' => array(
						'title'            => 'Onboarding',
						'cortext_document' => $page,
					),
				),
				array(
					'id'             => 'db-1',
					'type'           => 'child_database',
					'child_database' => array(
						'title'               => 'Reading list',
						'cortext_collections' => array( $collection ),
						'cortext_inline'      => true,
					),
				),
				array(
					'id'             => 'db-2',
					'type'           => 'child_database',
					'child_database' => array(
						'title'               => 'Reading list',
						'cortext_collections' => array( $collection ),
						'cortext_inline'      => false,
					),
				),
				array(
					'id'             => 'db-3',
					'type'           => 'child_database',
					'child_database' => array( 'title' => 'Not shared' ),
				),
			)
		);

		$mention = static fn( int $id, string $title ): string => '<a class="cortext-mention" data-crtxt-mention="' . $id . '" href="' . esc_url( (string) get_permalink( $id ) ) . '">' . $title . '</a>';
		$this->assertSame(
			'<!-- wp:paragraph --><p>' . $mention( $page, 'Onboarding' ) . '</p><!-- /wp:paragraph -->'
			. '<!-- wp:cortext/data-view {"collectionId":' . $collection . '} /-->'
			. '<!-- wp:paragraph --><p>' . $mention( $collection, 'Reading list' ) . '</p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p>Not shared</p><!-- /wp:paragraph -->',
			$markup
		);
		$this->assertSame( array( Report::UNSUPPORTED_BLOCK => array( 'child_database' => 1 ) ), $converter->skipped() );
	}

	public function test_a_linked_database_shows_its_data_source_collection_when_it_was_imported(): void {
		$converter = new BlockConverter(
			static fn( string $notion_id ): int => '41eb53d3-f058-81eb-a8a0-000bbd806043' === $notion_id ? 12 : 0,
			static fn(): array => array(
				'view'  => array( 'type' => 'table' ),
				'notes' => array( array( 'reason' => 'view_filter' ) ),
			)
		);
		$linked    = static fn( string $data_source ): array => array(
			'id'             => '42bb53d3-f058-818f-95f5-deced6d1ea34',
			'type'           => 'child_database',
			'child_database' => array(
				'title'               => 'Untitled',
				'cortext_collections' => array(),
				'cortext_inline'      => true,
				'cortext_data_source' => $data_source,
				'cortext_view'        => array( 'type' => 'list' ),
				'cortext_properties'  => array(),
			),
		);

		list( $markup, $source ) = $converter->markups( array( $linked( '41eb53d3-f058-81eb-a8a0-000bbd806043' ), $linked( '41eb53d3-f058-812b-98c5-000b19cdf5d0' ) ) );

		$this->assertSame(
			'<!-- wp:cortext/data-view {"collectionId":12,"view":{"type":"table"}} /-->'
			. '<!-- wp:paragraph --><p>Untitled</p><!-- /wp:paragraph -->',
			$markup
		);
		// The body's hash takes the view as Notion has it.
		$this->assertSame(
			'<!-- wp:cortext/data-view {"collectionId":12,"view":{"type":"list"}} /-->'
			. '<!-- wp:paragraph --><p>Untitled</p><!-- /wp:paragraph -->',
			$source
		);
		$this->assertSame(
			array(
				array(
					'collection_id' => 12,
					'reason'        => 'view_filter',
				),
			),
			$converter->notes()
		);
		$this->assertSame( array( Report::UNSUPPORTED_BLOCK => array( 'child_database' => 1 ) ), $converter->skipped() );
	}

	public function test_people_mentions_keep_their_name_as_text(): void {
		$markup = $this->convert(
			array(
				$this->block(
					'paragraph',
					array(
						$this->text( 'Ask ' ),
						array(
							'type'       => 'mention',
							'plain_text' => '@Ada Lovelace',
							'mention'    => array(
								'type' => 'user',
								'user' => array( 'id' => 'u1' ),
							),
						),
					)
				),
			)
		);

		$this->assertSame( '<!-- wp:paragraph --><p>Ask @Ada Lovelace</p><!-- /wp:paragraph -->', $markup );
	}

	public function test_mentions_that_stay_as_text_are_counted(): void {
		$mention   = fn( string $type, string $text ): array => array( 'type' => 'mention', 'mention' => array( 'type' => $type ) ) + $this->text( $text );
		$converter = new BlockConverter();

		$converter->to_markup( array( $this->block( 'paragraph', array( $mention( 'date', '2026-12-16' ), $mention( 'user', '@Ada' ), $mention( 'date', '2026-12-17' ) ) ) ) );

		$this->assertSame(
			array(
				Report::MENTION_AS_TEXT => array(
					'date' => 2,
					'user' => 1,
				),
			),
			$converter->skipped()
		);
	}

	public function test_people_mentions_of_a_matched_person_become_person_mentions(): void {
		$ada       = (int) wp_insert_user(
			array(
				'user_login'   => uniqid( 'ada_', false ),
				'user_pass'    => 'password',
				'display_name' => 'Ada & Co',
				'role'         => 'editor',
			)
		);
		$seen      = array();
		$converter = new BlockConverter(
			null,
			null,
			static function ( array $user ) use ( $ada, &$seen ): int {
				$seen[] = $user['id'];
				return 'u1' === $user['id'] ? $ada : 0;
			}
		);
		$mention   = static fn( string $id, string $text ): array => array(
			'type'       => 'mention',
			'plain_text' => $text,
			'mention'    => array(
				'type' => 'user',
				'user' => array( 'id' => $id ),
			),
		);

		$markup = $converter->to_markup(
			array(
				$this->block(
					'paragraph',
					array(
						$this->text( 'Ask ' ),
						$mention( 'u1', '@Ada' ),
						$this->text( ' or ' ),
						$mention( 'u2', '@Grace' ),
					)
				),
			)
		);

		$this->assertSame(
			'<!-- wp:paragraph --><p>Ask <span class="cortext-person-mention" data-crtxt-user="' . $ada . '">Ada &amp; Co</span> or @Grace</p><!-- /wp:paragraph -->',
			$markup
		);
		$this->assertSame( array( 'u1', 'u2' ), $seen );
	}

	public function test_mentions_of_untitled_documents_still_show(): void {
		$document_id = (int) wp_insert_post(
			array(
				'post_type'    => 'post',
				'post_title'   => '',
				// WordPress won't create a post with no title and no content.
				'post_content' => 'Body',
				'post_status'  => 'publish',
			)
		);
		$imported    = '1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f';
		$converter   = new BlockConverter(
			static fn( string $id ): int => $imported === $id ? $document_id : 0
		);

		$markup = $converter->to_markup(
			array( $this->block( 'paragraph', array( $this->page_mention( $imported, '' ) ) ) )
		);

		$this->assertStringContainsString( '">(untitled)</a>', $markup );
	}

	private function column( ?float $ratio, string $text ): array {
		return array(
			'type'     => 'column',
			'column'   => null === $ratio ? array() : array( 'width_ratio' => $ratio ),
			'children' => array( $this->block( 'paragraph', array( $this->text( $text ) ) ) ),
		);
	}

	private function table_row( array $cells ): array {
		return array(
			'type'      => 'table_row',
			'table_row' => array(
				'cells' => array_map( fn( string $cell ): array => '' === $cell ? array() : array( $this->text( $cell ) ), $cells ),
			),
		);
	}

	private function page_mention( string $id, string $title ): array {
		return array(
			'type'        => 'mention',
			'plain_text'  => $title,
			'href'        => 'https://www.notion.so/' . str_replace( '-', '', $id ),
			'annotations' => array(),
			'mention'     => array(
				'type' => 'page',
				'page' => array( 'id' => $id ),
			),
		);
	}

	public function test_heading_4_shifts_down_and_toggles_like_the_others(): void {
		$toggle                               = $this->block( 'heading_4', array( $this->text( 'Open' ) ), array( $this->block( 'paragraph', array( $this->text( 'Hidden' ) ) ) ) );
		$toggle['heading_4']['is_toggleable'] = true;

		$markup = $this->convert(
			array(
				$this->block( 'heading_4', array( $this->text( 'Four' ) ) ),
				$toggle,
			)
		);

		$this->assertSame(
			'<!-- wp:heading {"level":5} --><h5 class="wp-block-heading">Four</h5><!-- /wp:heading -->'
			. '<!-- wp:details --><details class="wp-block-details"><summary>Open</summary><!-- wp:paragraph --><p>Hidden</p><!-- /wp:paragraph --></details><!-- /wp:details -->',
			$markup
		);
	}

	public function test_tabs_become_one_toggle_each(): void {
		$with_emoji                      = $this->block( 'paragraph', array( $this->text( 'Plan' ) ), array( $this->block( 'paragraph', array( $this->text( 'Step one' ) ) ) ) );
		$with_emoji['paragraph']['icon'] = array(
			'type'  => 'emoji',
			'emoji' => '📋',
		);
		$with_icon                       = $this->block( 'paragraph', array( $this->text( 'Notes' ) ) );
		$with_icon['paragraph']['icon']  = array(
			'type' => 'icon',
			'icon' => array( 'name' => 'pizza' ),
		);

		$converter = new BlockConverter();
		$markup    = $converter->to_markup(
			array(
				array(
					'type'     => 'tab',
					'tab'      => array(),
					'children' => array( $with_emoji, $this->block( 'heading_2', array( $this->text( 'Not a tab' ) ) ), $with_icon ),
				),
			)
		);

		$this->assertSame(
			'<!-- wp:details --><details class="wp-block-details"><summary>📋 Plan</summary><!-- wp:paragraph --><p>Step one</p><!-- /wp:paragraph --></details><!-- /wp:details -->'
			. '<!-- wp:details --><details class="wp-block-details"><summary>Notes</summary></details><!-- /wp:details -->',
			$markup
		);
		$this->assertSame( array( Report::FILE_NOT_COPIED => array( 'icon' => 1 ) ), $converter->skipped() );
	}

	public function test_meeting_notes_keep_title_date_and_sections(): void {
		update_option( 'date_format', 'Y-m-d' );
		update_option( 'time_format', 'H:i' );
		update_option( 'timezone_string', 'Europe/Madrid' );

		$section = static fn( string $name, array $children ): array => array(
			'type'                  => 'meeting_notes_section',
			'meeting_notes_section' => array( 'section' => $name ),
			'children'              => $children,
		);

		$converter = new BlockConverter();
		$markup    = $converter->to_markup(
			array(
				array(
					'type'          => 'meeting_notes',
					'meeting_notes' => array(
						'title'          => array( $this->text( 'Weekly sync' ) ),
						'calendar_event' => array( 'start_time' => '2026-12-03T09:30:00.000Z' ),
					),
					'children'      => array(
						$section( 'summary', array( $this->block( 'paragraph', array( $this->text( 'Shipped it' ) ) ) ) ),
						$section( 'notes', array() ),
						$section( 'transcript', array( $this->block( 'paragraph', array( $this->text( 'Hi all' ) ) ) ) ),
					),
				),
				array(
					'type'          => 'meeting_notes',
					'meeting_notes' => array( 'is_full_page' => false ),
				),
			)
		);

		delete_option( 'date_format' );
		delete_option( 'time_format' );
		delete_option( 'timezone_string' );

		$this->assertSame(
			'<!-- wp:heading --><h2 class="wp-block-heading">Weekly sync</h2><!-- /wp:heading -->'
			. '<!-- wp:paragraph --><p>2026-12-03 10:30</p><!-- /wp:paragraph -->'
			. '<!-- wp:details --><details class="wp-block-details"><summary>Summary</summary><!-- wp:paragraph --><p>Shipped it</p><!-- /wp:paragraph --></details><!-- /wp:details -->'
			. '<!-- wp:details --><details class="wp-block-details"><summary>Transcript</summary><!-- wp:paragraph --><p>Hi all</p><!-- /wp:paragraph --></details><!-- /wp:details -->',
			$markup
		);
		$this->assertSame( array(), $converter->skipped() );
	}

	public function test_tables_of_contents_and_breadcrumbs_are_left_out_quietly(): void {
		$converter = new BlockConverter();
		$markup    = $converter->to_markup(
			array(
				array(
					'type'              => 'table_of_contents',
					'table_of_contents' => array( 'color' => 'default' ),
				),
				array(
					'type'       => 'breadcrumb',
					'breadcrumb' => array(),
				),
			)
		);

		$this->assertSame( '', $markup );
		$this->assertSame( array(), $converter->skipped() );
	}

	public function test_block_colors_are_written_out_from_the_callout_colors(): void {
		$colored = function ( string $type, string $color, array $children = array() ): array {
			$block                   = $this->block( $type, array( $this->text( ucfirst( $type ) ) ), $children );
			$block[ $type ]['color'] = $color;
			return $block;
		};

		$markup = $this->convert(
			array(
				$colored( 'paragraph', 'red' ),
				$colored( 'paragraph', 'blue_background' ),
				$colored( 'paragraph', 'default' ),
				$colored( 'heading_2', 'green' ),
				$colored( 'quote', 'gray_background' ),
				$colored( 'toggle', 'purple' ),
				$colored( 'bulleted_list_item', 'orange' ),
				$this->block( 'bulleted_list_item', array( $this->text( 'Plain' ) ), array( $colored( 'paragraph', 'red' ) ) ),
				$colored( 'to_do', 'pink_background' ),
			)
		);

		$this->assertSame(
			'<!-- wp:paragraph {"style":{"color":{"text":"#98403d"}}} --><p class="has-text-color" style="color:#98403d">Paragraph</p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph {"style":{"color":{"background":"#3b82f629"}}} --><p class="has-background" style="background-color:#3b82f629">Paragraph</p><!-- /wp:paragraph -->'
			. '<!-- wp:paragraph --><p>Paragraph</p><!-- /wp:paragraph -->'
			. '<!-- wp:heading {"level":3,"style":{"color":{"text":"#2a6b5b"}}} --><h3 class="wp-block-heading has-text-color" style="color:#2a6b5b">Heading_2</h3><!-- /wp:heading -->'
			. '<!-- wp:quote {"style":{"color":{"background":"#9ca3af29"}}} --><blockquote class="wp-block-quote has-background" style="background-color:#9ca3af29"><!-- wp:paragraph --><p>Quote</p><!-- /wp:paragraph --></blockquote><!-- /wp:quote -->'
			. '<!-- wp:details {"style":{"color":{"text":"#5e4691"}}} --><details class="wp-block-details has-text-color" style="color:#5e4691"><summary>Toggle</summary></details><!-- /wp:details -->'
			. '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item {"style":{"color":{"text":"#a8642a"}}} --><li class="has-text-color" style="color:#a8642a">Bulleted_list_item</li><!-- /wp:list-item --><!-- wp:list-item --><li>Plain<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item {"style":{"color":{"text":"#98403d"}}} --><li class="has-text-color" style="color:#98403d">Paragraph</li><!-- /wp:list-item --></ul><!-- /wp:list --></li><!-- /wp:list-item --></ul><!-- /wp:list -->'
			. '<!-- wp:list {"toDo":true} --><ul class="wp-block-list"><!-- wp:list-item {"checked":false,"style":{"color":{"background":"#ec489929"}}} --><li class="has-background" style="background-color:#ec489929">To_do</li><!-- /wp:list-item --></ul><!-- /wp:list -->',
			$markup
		);
	}

	public function test_numbered_lists_keep_their_start_and_format(): void {
		$first = $this->block( 'numbered_list_item', array( $this->text( 'Three' ) ), array( $this->block( 'code', array( $this->text( 'x' ) ) ) ) );
		$first['numbered_list_item']['list_start_index'] = 3;
		$first['numbered_list_item']['list_format']      = 'letters';
		$roman                                        = $this->block( 'numbered_list_item', array( $this->text( 'One' ) ) );
		$roman['numbered_list_item']['list_format']   = 'roman';
		$numbers                                      = $this->block( 'numbered_list_item', array( $this->text( 'Uno' ) ) );
		$numbers['numbered_list_item']['list_format'] = 'numbers';

		$markup = $this->convert(
			array(
				$first,
				$this->block( 'numbered_list_item', array( $this->text( 'Four' ) ) ),
				$this->block( 'paragraph', array( $this->text( 'Between' ) ) ),
				$roman,
				$this->block( 'paragraph', array( $this->text( 'Between' ) ) ),
				$numbers,
			)
		);

		$this->assertSame(
			'<!-- wp:list {"ordered":true,"type":"lower-alpha","start":3} --><ol start="3" style="list-style-type:lower-alpha" class="wp-block-list"><!-- wp:list-item --><li>Three</li><!-- /wp:list-item --></ol><!-- /wp:list -->'
			. '<!-- wp:code --><pre class="wp-block-code"><code>x</code></pre><!-- /wp:code -->'
			. '<!-- wp:list {"ordered":true,"type":"lower-alpha","start":4} --><ol start="4" style="list-style-type:lower-alpha" class="wp-block-list"><!-- wp:list-item --><li>Four</li><!-- /wp:list-item --></ol><!-- /wp:list -->'
			. '<!-- wp:paragraph --><p>Between</p><!-- /wp:paragraph -->'
			. '<!-- wp:list {"ordered":true,"type":"lower-roman"} --><ol style="list-style-type:lower-roman" class="wp-block-list"><!-- wp:list-item --><li>One</li><!-- /wp:list-item --></ol><!-- /wp:list -->'
			. '<!-- wp:paragraph --><p>Between</p><!-- /wp:paragraph -->'
			. '<!-- wp:list {"ordered":true} --><ol class="wp-block-list"><!-- wp:list-item --><li>Uno</li><!-- /wp:list-item --></ol><!-- /wp:list -->',
			$markup
		);
	}

	public function test_inline_colors_underline_and_equations(): void {
		$markup = $this->convert(
			array(
				$this->block(
					'paragraph',
					array(
						$this->text( 'red ', array( 'color' => 'red' ) ),
						$this->text(
							'bold red',
							array(
								'color' => 'red',
								'bold'  => true,
							),
							'https://example.com'
						),
						$this->text( ' tinted', array( 'color' => 'yellow_background' ) ),
						$this->text( ' under', array( 'underline' => true ) ),
						$this->text(
							' both',
							array(
								'underline' => true,
								'italic'    => true,
							)
						),
						$this->text( ' ', array( 'color' => 'default' ) ),
						array(
							'type'        => 'equation',
							'equation'    => array( 'expression' => 'a<b' ),
							'plain_text'  => 'a<b',
							'annotations' => array(),
						),
					)
				),
			)
		);

		$this->assertSame(
			'<!-- wp:paragraph --><p>'
			. '<mark style="background-color:rgba(0, 0, 0, 0);color:#98403d" class="has-inline-color">red </mark>'
			. '<a href="https://example.com"><mark style="background-color:rgba(0, 0, 0, 0);color:#98403d" class="has-inline-color"><strong>bold red</strong></mark></a>'
			. '<mark style="background-color:#eab30829" class="has-inline-color"> tinted</mark>'
			. '<span style="text-decoration: underline;"> under</span>'
			. '<em><span style="text-decoration: underline;"> both</span></em> '
			. '<math data-latex="a&lt;b"><mtext>a&lt;b</mtext></math>'
			. '</p><!-- /wp:paragraph -->',
			$markup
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

	private function to_do( string $text, bool $checked, array $children = array() ): array {
		return array(
			'type'     => 'to_do',
			'to_do'    => array(
				'rich_text' => array( $this->text( $text ) ),
				'checked'   => $checked,
			),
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
