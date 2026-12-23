<?php
/**
 * Tests for turning GitHub's rendered issue and comment HTML into blocks.
 * The fixtures follow the `body_html` the GitHub REST API returns.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Html\HtmlToBlocks;
use WorDBless\BaseTestCase;

final class Test_Html_To_Blocks extends BaseTestCase {

	public const ISSUE = <<<'HTML'
<div class="markdown-heading" dir="auto"><h2 tabindex="-1" class="heading-element" dir="auto">Steps to reproduce</h2><a id="user-content-steps-to-reproduce" class="anchor" aria-label="Permalink: Steps to reproduce" href="#steps-to-reproduce"><svg class="octicon octicon-link" viewBox="0 0 16 16" version="1.1" width="16" height="16" aria-hidden="true"><path d="m7.775 3.275 1.25-1.25a3.5 3.5 0 1 1 4.95 4.95l-2.5 2.5a3.5 3.5 0 0 1-4.95 0Z"></path></svg></a></div>
<p dir="auto">Hey <a class="user-mention notranslate" data-hovercard-type="user" data-hovercard-url="/users/octocat/hovercard" data-octo-click="hovercard-link-click" data-octo-dimensions="link_type:self" href="https://github.com/octocat">@octocat</a>, this broke in <a class="issue-link js-issue-link" data-error-text="Failed to load title" data-id="123456" data-permission-text="Title is private" data-url="https://github.com/acme/widgets/issues/12" data-hovercard-type="pull_request" data-hovercard-url="/acme/widgets/pull/12/hovercard" href="https://github.com/acme/widgets/pull/12">#12</a> <g-emoji class="g-emoji" alias="tada">🎉</g-emoji>. Don't use <code class="notranslate">wp_die()</code> &amp; <del>friends</del>.<br>
Second <em>line</em> with <b>bold</b> and <kbd>Ctrl</kbd>+<kbd>C</kbd>.</p>
<ol dir="auto" start="3">
<li>Open the <strong>settings</strong>
<ul dir="auto">
<li>Nested <em>item</em></li>
</ul>
</li>
<li>Click save</li>
</ol>
<ul class="contains-task-list">
<li class="task-list-item"><input type="checkbox" id="" disabled="" class="task-list-item-checkbox" checked=""> Write tests</li>
<li class="task-list-item"><input type="checkbox" id="" disabled="" class="task-list-item-checkbox"> Ship it</li>
</ul>
<div class="highlight highlight-source-php notranslate position-relative overflow-auto" dir="auto"><pre><span class="pl-s1"><span class="pl-c1">$</span>a</span> = <span class="pl-en">foo</span>( <span class="pl-s">"[x] &lt;b&gt;"</span> );
<span class="pl-k">echo</span> <span class="pl-s1"><span class="pl-c1">$</span>a</span>;</pre></div>
<div class="snippet-clipboard-content notranslate position-relative overflow-auto"><pre class="notranslate"><code>plain text
https://example.com/path
</code></pre></div>
<blockquote>
<p dir="auto">Quoted <strong>text</strong></p>
</blockquote>
<div class="markdown-alert markdown-alert-warning" dir="auto"><p class="markdown-alert-title" dir="auto"><svg class="octicon octicon-alert mr-2" viewBox="0 0 16 16" version="1.1" width="16" height="16" aria-hidden="true"><path d="M6.457 1.047c.659-1.234 2.427-1.234 3.086 0Z"></path></svg>Warning</p><p dir="auto">Back up first.</p>
</div>
<markdown-accessiblity-table><table>
<thead>
<tr>
<th>Name</th>
<th align="center">Status</th>
</tr>
</thead>
<tbody>
<tr>
<td><code>foo</code></td>
<td align="right"><a href="https://example.com">ok</a></td>
</tr>
</tbody>
</table></markdown-accessiblity-table>
<p dir="auto"><a target="_blank" rel="noopener noreferrer" href="https://github.com/user-attachments/assets/0b1c2d3e"><img src="https://github.com/user-attachments/assets/0b1c2d3e" alt="Screenshot of the bug" style="max-width: 100%;"></a></p>
<details open="" class="details-reset border rounded-2">
  <summary class="px-3 py-2">
    <svg aria-hidden="true" height="16" viewBox="0 0 16 16" version="1.1" width="16" class="octicon octicon-device-camera-video"><path d="M16 3.75v8.5Z"></path></svg>
    <span aria-label="Video description demo.mp4" class="m-1">demo.mp4</span>
    <span class="dropdown-caret"></span>
  </summary>

  <video src="https://github.com/user-attachments/assets/4f5a6b7c" data-canonical-src="https://github.com/user-attachments/assets/4f5a6b7c" controls="controls" muted="muted" class="d-block rounded-bottom-2 border-top width-fit" style="max-height:640px; min-height: 200px">

  </video>
</details>

<hr>
<details>
<summary>Logs</summary>
<p dir="auto">Some <img class="emoji" title=":shipit:" alt=":shipit:" src="https://github.githubassets.com/images/icons/emoji/shipit.png" height="20" width="20" align="absmiddle"> logs</p>
</details>
<iframe src="https://example.com/embed"></iframe>
HTML;

	public const LISTS = <<<'HTML'
<ol dir="auto">
<li>
<p dir="auto">Install it</p>
<div class="highlight highlight-source-shell notranslate position-relative overflow-auto" dir="auto"><pre>npm install</pre></div>
</li>
<li>
<p dir="auto">Run it</p>
<p dir="auto">Then wait.</p>
<ul class="contains-task-list">
<li class="task-list-item"><input type="checkbox" id="" disabled="" class="task-list-item-checkbox" checked=""> Nested to-do</li>
<li>Plain bullet</li>
</ul>
</li>
</ol>
HTML;

	public const MEDIA = <<<'HTML'
<p dir="auto"><a href="https://github.com/acme/widgets/actions"><img src="https://camo.githubusercontent.com/9a8b/7c6d" alt="CI" data-canonical-src="https://github.com/acme/widgets/workflows/CI/badge.svg" style="max-width: 100%;"></a></p>
<p dir="auto"><a target="_blank" rel="noopener noreferrer" href="https://camo.githubusercontent.com/1a2b/3c4d"><img src="https://camo.githubusercontent.com/1a2b/3c4d" alt="Before" data-canonical-src="https://example.com/before.png" style="max-width: 100%;"></a> <a target="_blank" rel="noopener noreferrer" href="https://camo.githubusercontent.com/5e6f/7a8b"><img src="https://camo.githubusercontent.com/5e6f/7a8b" alt="After" data-canonical-src="https://example.com/after.png" style="max-width: 100%;"></a></p>
<p dir="auto"><a target="_blank" rel="noopener noreferrer" href="https://example.com/light.png"><picture><source media="(prefers-color-scheme: dark)" srcset="https://example.com/dark.png"><img alt="Logo" src="https://example.com/light.png" style="max-width: 100%;"></picture></a></p>
<p dir="auto">See <a target="_blank" rel="noopener noreferrer" href="https://example.com/icon.png"><img src="https://example.com/icon.png" alt="icon" style="max-width: 100%;"></a> here.</p>
HTML;

	public const ALERTS = <<<'HTML'
<div class="markdown-alert markdown-alert-note" dir="auto"><p class="markdown-alert-title" dir="auto"><svg class="octicon octicon-info mr-2" viewBox="0 0 16 16" version="1.1" width="16" height="16" aria-hidden="true"><path d="M0 8a8 8 0 1 1 16 0Z"></path></svg>Note</p><p dir="auto">Useful information.</p>
</div>
<div class="markdown-alert markdown-alert-tip" dir="auto"><p class="markdown-alert-title" dir="auto"><svg class="octicon octicon-light-bulb mr-2" viewBox="0 0 16 16" version="1.1" width="16" height="16" aria-hidden="true"><path d="M8 1.5c-2.363 0Z"></path></svg>Tip</p><p dir="auto">Helpful advice.</p>
</div>
<div class="markdown-alert markdown-alert-important" dir="auto"><p class="markdown-alert-title" dir="auto"><svg class="octicon octicon-report mr-2" viewBox="0 0 16 16" version="1.1" width="16" height="16" aria-hidden="true"><path d="M0 1.75C0 .784Z"></path></svg>Important</p><p dir="auto">Key information.</p>
</div>
<div class="markdown-alert markdown-alert-caution" dir="auto"><p class="markdown-alert-title" dir="auto"><svg class="octicon octicon-stop mr-2" viewBox="0 0 16 16" version="1.1" width="16" height="16" aria-hidden="true"><path d="M4.47.22A.749.749 0 0 1 5 0Z"></path></svg>Caution</p><p dir="auto">Risky.</p>
<ul dir="auto">
<li>Really.</li>
</ul>
</div>
HTML;

	public const OTHERS = <<<'HTML'
Loose text with <strong>bold</strong>
<h3 dir="auto"><a id="user-content-older-heading" class="anchor" aria-hidden="true" href="#older-heading"><svg class="octicon octicon-link" viewBox="0 0 16 16" version="1.1" width="16" height="16" aria-hidden="true"><path d="M7.775 3.275Z"></path></svg></a>Older heading</h3>
<details open="">
<summary><strong>Stack</strong> trace</summary>
<pre class="notranslate"><code>Error: boom
    at main (index.js:1:1)
</code></pre>
</details>
<p dir="auto">Energy is <math-renderer class="js-inline-math" style="display: inline" data-static-url="https://github.githubassets.com/static" data-run-id="a1b2c3">$E = mc^2$</math-renderer>.</p>
<section class="js-render-needs-enrichment render-needs-enrichment position-relative" data-identity="d4e5f6" data-host="https://viewscreen.githubusercontent.com" data-src="https://viewscreen.githubusercontent.com/markdown/mermaid?docs_host=https%3A%2F%2Fdocs.github.com" data-type="mermaid" aria-label="mermaid rendered output container"><div class="js-render-enrichment-target" data-json="{&quot;data&quot;:&quot;graph TD\n  A--&amp;gt;B\n&quot;}" data-plain="graph TD
  A--&gt;B
" dir="auto"><div class="render-plaintext-hidden" dir="auto"><pre lang="mermaid" aria-label="Raw mermaid code">graph TD
  A--&gt;B
</pre></div></div><span class="js-render-enrichment-loader d-flex flex-justify-center flex-items-center width-full" style="min-height:100px" role="presentation"><span data-view-component="true"></span></span></section>
<div class="custom-widget" data-x="1"><span>Kept as HTML</span></div>
HTML;

	public function test_an_issue_body_becomes_core_blocks(): void {
		$blocks = parse_blocks( $this->convert( self::ISSUE ) );

		$this->assertSame(
			array(
				'core/heading',
				'core/paragraph',
				'core/list',
				'core/list',
				'core/code',
				'core/code',
				'core/quote',
				'cortext/callout',
				'core/table',
				'core/image',
				'core/video',
				'core/separator',
				'core/details',
			),
			array_column( $blocks, 'blockName' )
		);
	}

	public function test_headings_drop_their_permalink_anchor(): void {
		$issue  = parse_blocks( $this->convert( self::ISSUE ) );
		$others = parse_blocks( $this->convert( self::OTHERS ) );

		$this->assertSame( array(), $issue[0]['attrs'] );
		$this->assertSame( '<h2 class="wp-block-heading">Steps to reproduce</h2>', $issue[0]['innerHTML'] );
		$this->assertSame( array( 'level' => 3 ), $others[1]['attrs'] );
		$this->assertSame( '<h3 class="wp-block-heading">Older heading</h3>', $others[1]['innerHTML'] );
	}

	public function test_inline_formats_keep_only_what_the_editor_knows(): void {
		$blocks = parse_blocks( $this->convert( self::ISSUE ) );

		$this->assertSame(
			'<p>Hey <a href="https://github.com/octocat">@octocat</a>, this broke in <a href="https://github.com/acme/widgets/pull/12">#12</a> 🎉. Don\'t use <code>wp_die()</code> &amp; <s>friends</s>.<br>Second <em>line</em> with <strong>bold</strong> and <kbd>Ctrl</kbd>+<kbd>C</kbd>.</p>',
			$blocks[1]['innerHTML']
		);
	}

	public function test_lists_nest_and_keep_their_start(): void {
		$list = parse_blocks( $this->convert( self::ISSUE ) )[2];

		$this->assertSame(
			array(
				'ordered' => true,
				'start'   => 3,
			),
			$list['attrs']
		);
		$this->assertStringStartsWith( '<ol start="3" class="wp-block-list">', $list['innerHTML'] );
		$this->assertSame( '<li>Open the <strong>settings</strong></li>', $list['innerBlocks'][0]['innerHTML'] );
		$this->assertSame( 'core/list', $list['innerBlocks'][0]['innerBlocks'][0]['blockName'] );
		$this->assertSame( '<li>Nested <em>item</em></li>', $list['innerBlocks'][0]['innerBlocks'][0]['innerBlocks'][0]['innerHTML'] );
		$this->assertSame( '<li>Click save</li>', $list['innerBlocks'][1]['innerHTML'] );
	}

	public function test_task_lists_become_to_do_lists(): void {
		$list = parse_blocks( $this->convert( self::ISSUE ) )[3];

		$this->assertSame( array( 'toDo' => true ), $list['attrs'] );
		$this->assertSame( array( 'checked' => true ), $list['innerBlocks'][0]['attrs'] );
		$this->assertSame( '<li>Write tests</li>', $list['innerBlocks'][0]['innerHTML'] );
		$this->assertSame( array( 'checked' => false ), $list['innerBlocks'][1]['attrs'] );
		$this->assertSame( '<li>Ship it</li>', $list['innerBlocks'][1]['innerHTML'] );
	}

	public function test_blocks_a_list_item_cant_hold_split_the_list(): void {
		$blocks = parse_blocks( $this->convert( self::LISTS ) );

		$this->assertSame( array( 'core/list', 'core/code', 'core/list' ), array_column( $blocks, 'blockName' ) );
		$this->assertSame( '<li>Install it</li>', $blocks[0]['innerBlocks'][0]['innerHTML'] );
		$this->assertSame( '<pre class="wp-block-code"><code>npm install</code></pre>', $blocks[1]['innerHTML'] );
		// The numbering carries on after the code.
		$this->assertSame(
			array(
				'ordered' => true,
				'start'   => 2,
			),
			$blocks[2]['attrs']
		);
		$this->assertSame( '<li>Run it<br><br>Then wait.</li>', $blocks[2]['innerBlocks'][0]['innerHTML'] );

		$nested = $blocks[2]['innerBlocks'][0]['innerBlocks'][0];
		$this->assertSame( array( 'toDo' => true ), $nested['attrs'] );
		$this->assertSame( array( 'checked' => true ), $nested['innerBlocks'][0]['attrs'] );
		// Items without a checkbox stay bullets.
		$this->assertSame( array(), $nested['innerBlocks'][1]['attrs'] );
	}

	public function test_code_keeps_its_text_without_highlighting(): void {
		$blocks = parse_blocks( $this->convert( self::ISSUE ) );

		$this->assertSame(
			"<pre class=\"wp-block-code\"><code>\$a = foo( \"&#91;x] &lt;b&gt;\" );\necho \$a;</code></pre>",
			$blocks[4]['innerHTML']
		);
		$this->assertSame(
			"<pre class=\"wp-block-code\"><code>plain text\nhttps:&#47;&#47;example.com/path</code></pre>",
			$blocks[5]['innerHTML']
		);
	}

	public function test_quotes_hold_their_paragraphs(): void {
		$quote = parse_blocks( $this->convert( self::ISSUE ) )[6];

		$this->assertSame( '<blockquote class="wp-block-quote"></blockquote>', $quote['innerHTML'] );
		$this->assertSame( '<p>Quoted <strong>text</strong></p>', $quote['innerBlocks'][0]['innerHTML'] );
	}

	public function test_alerts_become_callouts_without_their_title(): void {
		$blocks = parse_blocks( $this->convert( self::ALERTS ) );

		$this->assertSame(
			array(
				array( 'ℹ️', 'blue-tint' ),
				array( '💡', 'green-tint' ),
				array( '❗', 'purple-tint' ),
				array( '🛑', 'red-tint' ),
			),
			array_map( static fn( array $block ): array => array( $block['attrs']['icon']['value'], $block['attrs']['backgroundColor'] ), $blocks )
		);
		$this->assertSame( array( 'core/paragraph' ), array_column( $blocks[0]['innerBlocks'], 'blockName' ) );
		$this->assertSame( '<p>Useful information.</p>', $blocks[0]['innerBlocks'][0]['innerHTML'] );
		$this->assertSame( array( 'core/paragraph', 'core/list' ), array_column( $blocks[3]['innerBlocks'], 'blockName' ) );

		$warning = parse_blocks( $this->convert( self::ISSUE ) )[7];
		$this->assertSame(
			array(
				'icon'            => array(
					'type'  => 'emoji',
					'value' => '⚠️',
				),
				'backgroundColor' => 'orange-tint',
			),
			$warning['attrs']
		);
	}

	public function test_tables_keep_their_head_and_alignment(): void {
		$table = parse_blocks( $this->convert( self::ISSUE ) )[8];

		$this->assertSame(
			'<figure class="wp-block-table"><table class="has-fixed-layout"><thead><tr><th>Name</th><th class="has-text-align-center" data-align="center">Status</th></tr></thead><tbody><tr><td><code>foo</code></td><td class="has-text-align-right" data-align="right"><a href="https://example.com">ok</a></td></tr></tbody></table></figure>',
			$table['innerHTML']
		);
	}

	public function test_images_and_videos_become_media_blocks(): void {
		$issue = parse_blocks( $this->convert( self::ISSUE ) );

		$this->assertSame( '<figure class="wp-block-image"><img src="https://github.com/user-attachments/assets/0b1c2d3e" alt="Screenshot of the bug"/></figure>', $issue[9]['innerHTML'] );
		// The uploaded video's `details` wrapper goes.
		$this->assertSame( '<figure class="wp-block-video"><video controls src="https://github.com/user-attachments/assets/4f5a6b7c"></video></figure>', $issue[10]['innerHTML'] );

		$media = parse_blocks( $this->convert( self::MEDIA ) );
		$this->assertSame( array( 'core/image', 'core/image', 'core/image', 'core/image', 'core/paragraph' ), array_column( $media, 'blockName' ) );
		// A badge links to somewhere else, so it keeps its link.
		$this->assertSame( array( 'linkDestination' => 'custom' ), $media[0]['attrs'] );
		$this->assertSame( '<figure class="wp-block-image"><a href="https://github.com/acme/widgets/actions"><img src="https://camo.githubusercontent.com/9a8b/7c6d" alt="CI"/></a></figure>', $media[0]['innerHTML'] );
		// Images GitHub links to themselves don't.
		$this->assertSame( '<figure class="wp-block-image"><img src="https://camo.githubusercontent.com/1a2b/3c4d" alt="Before"/></figure>', $media[1]['innerHTML'] );
		$this->assertSame( '<figure class="wp-block-image"><img src="https://camo.githubusercontent.com/5e6f/7a8b" alt="After"/></figure>', $media[2]['innerHTML'] );
		$this->assertSame( '<figure class="wp-block-image"><img src="https://example.com/light.png" alt="Logo"/></figure>', $media[3]['innerHTML'] );
		// An image in a sentence stays in it.
		// WordPress writes the image's attributes in an order that depends
		// on its version, so they're checked one at a time.
		$this->assertMatchesRegularExpression( '#^<p>See <a href="https://example\.com/icon\.png"><img [^>]+></a> here\.</p>$#', $media[4]['innerHTML'] );
		$this->assertStringContainsString( 'src="https://example.com/icon.png"', $media[4]['innerHTML'] );
		$this->assertStringContainsString( 'alt="icon"', $media[4]['innerHTML'] );
	}

	public function test_an_image_keeps_the_width_it_has_on_github(): void {
		$image = parse_blocks( $this->convert( '<p><img width="742" height="346" alt="Bug" src="https://example.com/a.png"></p>' ) )[0];
		$this->assertSame( array( 'width' => '742px' ), $image['attrs'] );
		$this->assertSame( '<figure class="wp-block-image is-resized"><img src="https://example.com/a.png" alt="Bug" style="width:742px;height:auto"/></figure>', $image['innerHTML'] );
	}

	public function test_a_video_in_a_table_cell_becomes_a_link(): void {
		$table = parse_blocks( $this->convert( '<table><tbody><tr><td><details open="" class="details-reset"><summary><svg></svg> <span>demo.mov</span></summary><video src="https://example.com/v"></video></details></td></tr></tbody></table>' ) )[0];
		$this->assertStringContainsString( '<td><a href="https://example.com/v">demo.mov</a></td>', $table['innerHTML'] );
	}

	public function test_code_github_shows_as_a_table_becomes_code(): void {
		$suggestion = parse_blocks( $this->convert( '<div class="js-suggested-changes-blob diff-view"><div class="blob-wrapper"><table><tbody><tr><td class="blob-num">1</td><td class="blob-code blob-code-deletion">old</td></tr><tr><td class="blob-num">1</td><td class="blob-code blob-code-addition">new</td></tr></tbody></table></div></div>' ) );
		$this->assertSame( array( 'core/code' ), array_column( $suggestion, 'blockName' ) );
		$this->assertStringContainsString( "<code>- old\n+ new</code>", $suggestion[0]['innerHTML'] );

		$lines = parse_blocks( $this->convert( '<div class="border"><div><p><a href="https://github.com/a/b/blob/c/x.php#L1-L2">b/x.php</a></p></div><div class="blob-wrapper blob-wrapper-embedded data"><table><tbody><tr><td class="blob-num"></td><td class="blob-code">if ( $a ) {</td></tr><tr><td class="blob-num"></td><td class="blob-code">	b();</td></tr></tbody></table></div></div>' ) );
		$lines = array_values( array_filter( $lines, static fn( $block ) => null !== $block['blockName'] ) );
		$this->assertSame( '<p><a href="https://github.com/a/b/blob/c/x.php#L1-L2">b/x.php</a></p>', $lines[0]['innerHTML'] );
		$this->assertStringContainsString( "<code>if ( \$a ) {\n	b();</code>", $lines[1]['innerHTML'] );
	}

	public function test_footnotes_centered_text_and_empty_lines(): void {
		$markup = $this->convert( '<p>A note<sup><a href="#fn-1" data-footnote-ref="">1</a></sup></p><br><div align="center"><b>Hi</b></div><section class="footnotes"><h2 class="sr-only">Footnotes</h2><ol><li><p>The note <a href="#ref" class="data-footnote-backref">↩</a></p></li></ol></section>' );
		$blocks = array_values( array_filter( parse_blocks( $markup ), static fn( $block ) => null !== $block['blockName'] ) );
		$this->assertSame( array( 'core/paragraph', 'core/paragraph', 'core/separator', 'core/list' ), array_column( $blocks, 'blockName' ) );
		$this->assertSame( '<p>A note<sup>1</sup></p>', $blocks[0]['innerHTML'] );
		$this->assertSame( '<li>The note</li>', $blocks[3]['innerBlocks'][0]['innerHTML'] );
	}

	public function test_separators_and_details(): void {
		$issue = parse_blocks( $this->convert( self::ISSUE ) );

		$this->assertSame( '<hr class="wp-block-separator has-alpha-channel-opacity"/>', $issue[11]['innerHTML'] );
		$this->assertSame( array(), $issue[12]['attrs'] );
		$this->assertSame( '<details class="wp-block-details"><summary>Logs</summary></details>', $issue[12]['innerHTML'] );
		// Custom emoji read as their name.
		$this->assertSame( '<p>Some :shipit: logs</p>', $issue[12]['innerBlocks'][0]['innerHTML'] );

		$open = parse_blocks( $this->convert( self::OTHERS ) )[2];
		$this->assertSame( array( 'showContent' => true ), $open['attrs'] );
		$this->assertSame( '<details class="wp-block-details" open><summary><strong>Stack</strong> trace</summary></details>', $open['innerHTML'] );
		$this->assertSame( "<pre class=\"wp-block-code\"><code>Error: boom\n    at main (index.js:1:1)</code></pre>", $open['innerBlocks'][0]['innerHTML'] );
	}

	public function test_loose_text_math_and_diagrams(): void {
		$blocks = parse_blocks( $this->convert( self::OTHERS ) );

		$this->assertSame( array( 'core/paragraph', 'core/heading', 'core/details', 'core/paragraph', 'core/code', 'core/html' ), array_column( $blocks, 'blockName' ) );
		$this->assertSame( '<p>Loose text with <strong>bold</strong></p>', $blocks[0]['innerHTML'] );
		// Math keeps its LaTeX as text.
		$this->assertSame( '<p>Energy is $E = mc^2$.</p>', $blocks[3]['innerHTML'] );
		// A Mermaid diagram keeps its source.
		$this->assertSame( "<pre class=\"wp-block-code\"><code>graph TD\n  A--&gt;B</code></pre>", $blocks[4]['innerHTML'] );
	}

	public function test_anything_else_is_kept_as_html(): void {
		$issue  = parse_blocks( $this->convert( self::ISSUE ) );
		$others = parse_blocks( $this->convert( self::OTHERS ) );

		// What WordPress wouldn't let an author post goes, like an iframe.
		$this->assertStringNotContainsString( 'iframe', serialize_blocks( $issue ) );
		$this->assertSame( '<div class="custom-widget" data-x="1"><span>Kept as HTML</span></div>', $others[5]['innerHTML'] );
	}

	public function test_empty_html_gives_no_blocks(): void {
		$this->assertSame( '', ( new HtmlToBlocks() )->convert( '' ) );
		$this->assertSame( '', ( new HtmlToBlocks() )->convert( "\n  \n" ) );
	}

	/**
	 * Converts HTML and checks the markup survives a parse and serialize
	 * unchanged.
	 *
	 * @param string $html GitHub HTML.
	 */
	private function convert( string $html ): string {
		$markup = ( new HtmlToBlocks() )->convert( $html );
		$this->assertSame( $markup, serialize_blocks( parse_blocks( $markup ) ) );
		return $markup;
	}
}
