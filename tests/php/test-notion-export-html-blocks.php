<?php
/**
 * Tests for reading the blocks of a page in a Notion HTML export. The
 * markup comes from real exports.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Notion\BlockConverter;
use Cortext\Notion\Export\HtmlBlocks;
use Cortext\Notion\Export\HtmlTree;
use WorDBless\BaseTestCase;

final class Test_Notion_Export_Html_Blocks extends BaseTestCase {

	private const PAGE  = 'c1000000-0000-4000-8000-000000000001';
	private const CHILD = 'c1000000-0000-4000-8000-000000000002';
	private const TABLE = 'c1000000-0000-4000-8000-000000000003';
	private const ROW   = 'c1000000-0000-4000-8000-000000000004';

	public function test_headings_and_paragraphs_keep_their_ids_and_colors(): void {
		$blocks = $this->blocks(
			'<h2 id="d1000000-0000-4000-8000-000000000001" class="" dir="auto">Goals</h2>'
			. '<p id="d1000000-0000-4000-8000-000000000002" class="block-color-teal" data-notion-highlight="teal" dir="auto">A green paragraph.</p>'
		);

		$this->assertSame( 'd1000000-0000-4000-8000-000000000001', $blocks[0]['id'] );
		$this->assertSame( 'heading_2', $blocks[0]['type'] );
		$this->assertFalse( $blocks[0]['heading_2']['is_toggleable'] );
		$this->assertSame( 'teal', $blocks[1]['paragraph']['color'] );
		$this->assertSame( 'A green paragraph.', $blocks[1]['paragraph']['rich_text'][0]['plain_text'] );
	}

	public function test_inline_formats_become_annotations(): void {
		$blocks = $this->blocks(
			'<p id="d1000000-0000-4000-8000-000000000001" class="" dir="auto">Plain, <strong>bold</strong>, <em>italic</em>, <del>struck</del>, <span style="border-bottom:0.05em solid">underlined</span>, <code>code</code>, <mark class="highlight-red" data-notion-highlight="red">red</mark> and <a href="https://wordpress.org">a link</a>.</p>'
		);

		$fragments = array();
		foreach ( $blocks[0]['paragraph']['rich_text'] as $fragment ) {
			$fragments[ $fragment['plain_text'] ] = array_keys( array_filter( $fragment['annotations'], static fn( $value ): bool => true === $value || ( is_string( $value ) && 'default' !== $value ) ) );
		}
		$this->assertSame( array( 'bold' ), $fragments['bold'] );
		$this->assertSame( array( 'italic' ), $fragments['italic'] );
		$this->assertSame( array( 'strikethrough' ), $fragments['struck'] );
		$this->assertSame( array( 'underline' ), $fragments['underlined'] );
		$this->assertSame( array( 'code' ), $fragments['code'] );
		$this->assertSame( array( 'color' ), $fragments['red'] );
		$this->assertSame( 'https://wordpress.org', $blocks[0]['paragraph']['rich_text'][13]['href'] );
	}

	public function test_page_links_dates_and_equations_become_mentions_and_equations(): void {
		$blocks = $this->blocks(
			'<p id="d1000000-0000-4000-8000-000000000001" class="" dir="auto">'
			. '<a href="Projects/Website%20redesign%20c1000000000040008000000000000009.html" data-notion-page-id="c1000000-0000-4000-8000-000000000009"><span class="icon" data-emoji="🚀"></span>Website redesign</a>'
			. ' on <time datetime="2026-12-01" data-notion-date-format="relative">@December 1, 2026</time>'
			. ', <span data-notion-inline-equation="E = mc^2" class="notion-text-equation-token" contenteditable="false"><span class="katex">E=mc2</span></span>'
			. '</p>'
		);

		$text = $blocks[0]['paragraph']['rich_text'];
		$this->assertSame( 'mention', $text[0]['type'] );
		$this->assertSame( 'c1000000-0000-4000-8000-000000000009', $text[0]['mention']['page']['id'] );
		$this->assertSame( 'Website redesign', $text[0]['plain_text'] );
		$this->assertSame( '2026-12-01', $text[2]['mention']['date']['start'] );
		$this->assertSame( 'December 1, 2026', $text[2]['plain_text'] );
		$this->assertSame( 'equation', $text[4]['type'] );
		$this->assertSame( 'E = mc^2', $text[4]['equation']['expression'] );
	}

	public function test_people_mentions_become_user_mentions_by_name(): void {
		$blocks = $this->blocks(
			'<p id="d1000000-0000-4000-8000-000000000002" class="" dir="auto">'
			. 'Ask <span class="user">@Ana Lima</span> first'
			. '</p>'
		);

		$text = $blocks[0]['paragraph']['rich_text'];
		$this->assertSame( 'mention', $text[1]['type'] );
		$this->assertSame(
			array(
				'object' => 'user',
				'name'   => 'Ana Lima',
			),
			$text[1]['mention']['user']
		);
		$this->assertSame( '@Ana Lima', $text[1]['plain_text'] );
		$this->assertSame( ' first', $text[2]['plain_text'] );
	}

	public function test_list_items_take_their_lists_ids_and_hold_their_nested_blocks(): void {
		$blocks = $this->blocks(
			'<ul id="d1000000-0000-4000-8000-000000000001" class="bulleted-list" dir="auto"><li style="list-style-type:disc">Bullet two<ul id="d1000000-0000-4000-8000-000000000002" class="bulleted-list" dir="auto"><li style="list-style-type:circle">Nested bullet</li></ul></li></ul>'
			. '<ol type="1" id="d1000000-0000-4000-8000-000000000003" class="numbered-list" start="2" dir="auto"><li>Run the tests<pre id="d1000000-0000-4000-8000-000000000004" class="code code-wrap" data-notion-code-syntax="bash"><code class="language-bash">pnpm test</code></pre></li></ol>'
		);

		$this->assertSame( 'd1000000-0000-4000-8000-000000000001', $blocks[0]['id'] );
		$this->assertSame( 'Bullet two', $blocks[0]['bulleted_list_item']['rich_text'][0]['plain_text'] );
		$this->assertTrue( $blocks[0]['has_children'] );
		$this->assertSame( 'd1000000-0000-4000-8000-000000000002', $blocks[0]['children'][0]['id'] );
		$this->assertSame( 'numbered_list_item', $blocks[1]['type'] );
		$this->assertSame( 'code', $blocks[1]['children'][0]['type'] );
		$this->assertSame( 'pnpm test', $blocks[1]['children'][0]['code']['rich_text'][0]['plain_text'] );
		$this->assertSame( 'bash', $blocks[1]['children'][0]['code']['language'] );
	}

	public function test_to_dos_keep_whether_they_are_checked(): void {
		$blocks = $this->blocks(
			'<ul id="d1000000-0000-4000-8000-000000000001" class="to-do-list" dir="auto"><li><input type="checkbox" class="checkbox checkbox-off" disabled=""/> <span class="to-do-children-unchecked">Open</span><div class="indented"></div></li></ul>'
			. '<ul id="d1000000-0000-4000-8000-000000000002" class="to-do-list" dir="auto"><li><input type="checkbox" class="checkbox checkbox-on" disabled="" checked=""/> <span class="to-do-children-checked">Done</span><div class="indented"><p id="d1000000-0000-4000-8000-000000000003" class="" dir="auto">Note</p></div></li></ul>'
		);

		$this->assertSame( array( false, true ), array( $blocks[0]['to_do']['checked'], $blocks[1]['to_do']['checked'] ) );
		$this->assertSame( 'Open', $blocks[0]['to_do']['rich_text'][0]['plain_text'] );
		$this->assertSame( 'paragraph', $blocks[1]['children'][0]['type'] );
	}

	public function test_toggles_and_toggle_headings(): void {
		$blocks = $this->blocks(
			'<details id="d1000000-0000-4000-8000-000000000001" open="" class="toggle" dir="auto"><summary>A toggle</summary><div class="indented"><p id="d1000000-0000-4000-8000-000000000002" class="" dir="auto">Inside</p></div></details>'
			. '<details open="" class="" dir="auto"><summary style="font-weight:600"><h2 id="d1000000-0000-4000-8000-000000000003" style="display:inline-block">Toggle heading</h2></summary><div class="indented"><p id="d1000000-0000-4000-8000-000000000004" class="" dir="auto">Under it</p></div></details>'
		);

		$this->assertSame( 'toggle', $blocks[0]['type'] );
		$this->assertSame( 'A toggle', $blocks[0]['toggle']['rich_text'][0]['plain_text'] );
		$this->assertSame( 'Inside', $blocks[0]['children'][0]['paragraph']['rich_text'][0]['plain_text'] );
		$this->assertSame( 'd1000000-0000-4000-8000-000000000003', $blocks[1]['id'] );
		$this->assertTrue( $blocks[1]['heading_2']['is_toggleable'] );
		$this->assertSame( 'Under it', $blocks[1]['children'][0]['paragraph']['rich_text'][0]['plain_text'] );
	}

	public function test_callouts_keep_their_icon_color_text_and_children(): void {
		$blocks = $this->blocks(
			'<aside class="block-color-red_background callout" data-notion-callout="" data-notion-callout-icon="⚠️" data-notion-callout-background="red_background" style="white-space:pre-wrap;display:flex" id="d1000000-0000-4000-8000-000000000001" dir="ltr"><div style="font-size:1.5em"><span class="icon" data-emoji="⚠️"></span></div><div style="width:100%"><p id="d1000000-0000-4000-8000-000000000002" class="" dir="auto">A red warning.</p><ul id="d1000000-0000-4000-8000-000000000003" class="bulleted-list" dir="auto"><li style="list-style-type:disc">with a list</li></ul></div></aside>'
			. '<aside class="callout" data-notion-callout="" data-notion-callout-icon="💡" id="d1000000-0000-4000-8000-000000000004" dir="ltr"><div style="font-size:1.5em"><span class="icon" data-emoji="💡"></span></div><div style="width:100%">Inline text.</div></aside>'
		);

		$this->assertSame(
			array(
				'type'  => 'emoji',
				'emoji' => '⚠️',
			),
			$blocks[0]['callout']['icon']
		);
		$this->assertSame( 'red_background', $blocks[0]['callout']['color'] );
		$this->assertSame( 'A red warning.', $blocks[0]['callout']['rich_text'][0]['plain_text'] );
		$this->assertSame( array( 'bulleted_list_item' ), array_column( $blocks[0]['children'], 'type' ) );
		$this->assertSame( 'Inline text.', $blocks[1]['callout']['rich_text'][0]['plain_text'] );
		$this->assertSame( array(), $blocks[1]['children'] );
	}

	public function test_figures_become_media_embeds_bookmarks_and_equations(): void {
		$blocks = $this->blocks(
			'<figure id="d1000000-0000-4000-8000-000000000001" class="image" data-notion-image="Page/chart.png" dir="ltr"><a href="Page/chart.png"><img src="Page/chart.png"/></a><figcaption>A chart</figcaption></figure>'
			. '<figure id="d1000000-0000-4000-8000-000000000002" dir="ltr"><div class="source"><a href="https://www.youtube.com/watch?v=aqz-KE-bpKQ">https://www.youtube.com/watch?v=aqz-KE-bpKQ</a></div></figure>'
			. '<figure id="d1000000-0000-4000-8000-000000000003" dir="ltr"><div class="source"><a href="Page/brief.pdf">brief.pdf</a></div></figure>'
			. '<figure id="d1000000-0000-4000-8000-000000000004" dir="ltr"><a href="https://wordpress.org/" class="bookmark source"><div class="bookmark-info"><div class="bookmark-href">https://wordpress.org/</div></div></a></figure>'
			. '<figure id="d1000000-0000-4000-8000-000000000005" class="equation" data-notion-equation="\\int_0^1 x^2 \\, dx" dir="auto"><div class="equation-container">math</div></figure>'
		);

		$this->assertSame( array( 'image', 'embed', 'pdf', 'bookmark', 'equation' ), array_column( $blocks, 'type' ) );
		$this->assertSame( 'file:Page/chart.png', $blocks[0]['image']['file']['url'] );
		$this->assertSame( 'A chart', $blocks[0]['image']['caption'][0]['plain_text'] );
		$this->assertSame( 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', $blocks[1]['embed']['url'] );
		$this->assertSame( 'file:Page/brief.pdf', $blocks[2]['pdf']['file']['url'] );
		$this->assertSame( 'https://wordpress.org/', $blocks[3]['bookmark']['url'] );
		$this->assertSame( '\\int_0^1 x^2 \\, dx', $blocks[4]['equation']['expression'] );
	}

	public function test_tabs_are_paragraphs_holding_what_each_tab_shows(): void {
		$blocks = $this->blocks(
			'<div id="d1000000-0000-4000-8000-000000000001" class="tab" data-notion-tab-container="" dir="ltr">'
			. '<details id="d1000000-0000-4000-8000-000000000002" open="" class="tab-page" data-notion-tab-page="📋"><summary><span class="icon" data-emoji="📋"></span>Overview</summary><div class="indented"><p id="d1000000-0000-4000-8000-000000000003" class="" dir="auto">What the launch covers.</p></div></details>'
			. '<details id="d1000000-0000-4000-8000-000000000004" open="" class="tab-page" data-notion-tab-page=""><summary>Risks</summary><div class="indented"><p id="d1000000-0000-4000-8000-000000000005" class="" dir="auto">What could slip.</p></div></details>'
			. '</div>'
		);

		$tabs = $blocks[0]['children'];
		$this->assertSame( 'tab', $blocks[0]['type'] );
		$this->assertSame( array( 'paragraph', 'paragraph' ), array_column( $tabs, 'type' ) );
		$this->assertSame( 'Overview', $tabs[0]['paragraph']['rich_text'][0]['plain_text'] );
		$this->assertSame(
			array(
				'type'  => 'emoji',
				'emoji' => '📋',
			),
			$tabs[0]['paragraph']['icon']
		);
		$this->assertNull( $tabs[1]['paragraph']['icon'] );
		$this->assertSame( 'What could slip.', $tabs[1]['children'][0]['paragraph']['rich_text'][0]['plain_text'] );
	}

	public function test_simple_tables_keep_their_headers(): void {
		$blocks = $this->blocks(
			'<table id="d1000000-0000-4000-8000-000000000001" class="simple-table" dir="ltr"><thead class="simple-table-header"><tr id="d1000000-0000-4000-8000-000000000002" dir="ltr"><th id="iQQ@" class="simple-table-header-color simple-table-header">Name</th><th id="~D=D" class="simple-table-header-color simple-table-header">Role</th></tr></thead>'
			. '<tbody><tr id="d1000000-0000-4000-8000-000000000003" dir="ltr"><td id="iQQ@" class="">Ada</td><td id="~D=D" class="">Engineer</td></tr></tbody></table>'
		);

		$this->assertSame(
			array(
				'table_width'       => 2,
				'has_column_header' => true,
				'has_row_header'    => false,
			),
			$blocks[0]['table']
		);
		$this->assertSame( 'Engineer', $blocks[0]['children'][1]['table_row']['cells'][1][0]['plain_text'] );
	}

	public function test_columns_share_the_space_by_their_ratios(): void {
		$even   = $this->blocks(
			'<div id="d1000000-0000-4000-8000-000000000001" class="column-list" data-notion-column-list="" dir="auto"><div id="d1000000-0000-4000-8000-000000000002" class="column" data-notion-column-ratio="1"><p id="d1000000-0000-4000-8000-000000000003">Left</p></div><div id="d1000000-0000-4000-8000-000000000004" class="column" data-notion-column-ratio="1"><p id="d1000000-0000-4000-8000-000000000005">Right</p></div></div>'
		);
		$uneven = $this->blocks(
			'<div id="d1000000-0000-4000-8000-000000000001" class="column-list" data-notion-column-list="" dir="auto"><div id="d1000000-0000-4000-8000-000000000002" class="column" data-notion-column-ratio="3"></div><div id="d1000000-0000-4000-8000-000000000004" class="column" data-notion-column-ratio="1"></div></div>'
		);

		$this->assertSame( array( array(), array() ), array_column( array_column( $even[0]['children'], 'column' ), null ) );
		$this->assertSame( 'Right', $even[0]['children'][1]['children'][0]['paragraph']['rich_text'][0]['plain_text'] );
		$this->assertSame( array( 0.75, 0.25 ), array_column( array_column( $uneven[0]['children'], 'column' ), 'width_ratio' ) );
	}

	public function test_pages_and_databases_nested_in_the_page_are_its_children(): void {
		$blocks = $this->blocks(
			'<figure id="' . self::CHILD . '" class="link-to-page"><a href="Page/Child%20c1000000000040008000000000000002.html" data-notion-page-id="' . self::CHILD . '"><span class="icon" data-emoji="👋"></span>Child</a></figure>'
			. '<figure id="c1000000-0000-4000-8000-000000000009" class="link-to-page"><a href="../Elsewhere%20c1000000000040008000000000000009.html" data-notion-page-id="c1000000-0000-4000-8000-000000000009">Elsewhere</a></figure>'
			. '<div id="' . self::TABLE . '" class="collection-content" dir="ltr"><h4 class="collection-title">Reading list</h4><div class="collection-content-wrapper"><table class="collection-content"></table></div></div>'
		);

		$this->assertSame( array( 'child_page', 'link_to_page', 'child_database' ), array_column( $blocks, 'type' ) );
		$this->assertSame( self::CHILD, $blocks[0]['id'] );
		$this->assertSame( 'Child', $blocks[0]['child_page']['title'] );
		$this->assertSame( 'c1000000-0000-4000-8000-000000000009', $blocks[1]['link_to_page']['page_id'] );
		$this->assertSame( self::TABLE, $blocks[2]['id'] );
		$this->assertSame( 'Reading list', $blocks[2]['child_database']['title'] );
		$this->assertArrayNotHasKey( 'shows', $blocks[2], 'A database of the page shows itself.' );
	}

	public function test_a_linked_database_shows_the_database_of_the_rows_it_lists_by_title(): void {
		$row = static fn( string $id, string $cells ): string => '<tr id="' . $id . '">' . $cells . '</tr>';

		$blocks = $this->blocks(
			'<div id="c1000000-0000-4000-8000-000000000010" class="collection-content" dir="ltr"><h4 class="collection-title">Tasks</h4><div class="collection-content-wrapper"><table class="collection-content"><tbody>'
			// A relation names a row of another database first.
			. $row( 'c1000000-0000-4000-8000-000000000011', '<td class="cell-title">No page</td><td class="cell-rel"><a href="Other/Linked%20c1000000000040008000000000000012.html" data-notion-page-id="c1000000-0000-4000-8000-000000000012">Linked</a></td>' )
			. $row( self::ROW, '<td class="cell-title"><a href="Team%20tasks/Row%20c1000000000040008000000000000004.html" data-notion-page-id="' . self::ROW . '">Row</a></td>' )
			. '</tbody></table></div></div>'
			. '<div id="c1000000-0000-4000-8000-000000000020" class="collection-content" dir="ltr"><h4 class="collection-title">Unknown</h4><div class="collection-content-wrapper"><table class="collection-content"></table></div></div>'
		);

		$this->assertSame( array( 'Tasks', 'Unknown' ), array_column( array_column( $blocks, 'child_database' ), 'title' ) );
		$this->assertSame( 'tasks-database', $blocks[0]['shows'] );
		$this->assertSame( '', $blocks[1]['shows'] );
	}

	public function test_blocks_without_an_id_get_one_that_stays_the_same(): void {
		$html = '<details open="" class="" dir="auto"><summary>No id</summary><div class="indented"><hr/></div></details>';

		$first  = $this->blocks( $html );
		$second = $this->blocks( $html );

		$this->assertNotNull( BlockConverter::normalize_id( $first[0]['id'] ) );
		$this->assertSame( $first[0]['id'], $second[0]['id'] );
		$this->assertNotSame( $first[0]['id'], $first[0]['children'][0]['id'] );
	}

	public function test_empty_paragraphs_have_no_text(): void {
		$blocks = $this->blocks( "<p id=\"d1000000-0000-4000-8000-000000000001\" class=\"\" dir=\"auto\">\n</p>" );

		$this->assertSame( array(), $blocks[0]['paragraph']['rich_text'] );
	}

	public function test_converted_markup_matches_the_editor(): void {
		$blocks = $this->blocks(
			'<ul id="d1000000-0000-4000-8000-000000000001" class="bulleted-list" dir="auto"><li style="list-style-type:disc">One</li></ul>'
			. '<ul id="d1000000-0000-4000-8000-000000000002" class="bulleted-list" dir="auto"><li style="list-style-type:disc">Two</li></ul>'
		);

		$this->assertSame(
			'<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>One</li><!-- /wp:list-item --><!-- wp:list-item --><li>Two</li><!-- /wp:list-item --></ul><!-- /wp:list -->',
			( new BlockConverter() )->to_markup( $blocks )
		);
	}

	/**
	 * Reads a page body written by Notion.
	 *
	 * @param string $body The page body's markup.
	 * @return array[]
	 */
	private function blocks( string $body ): array {
		$document = HtmlTree::parse( '<html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"/></head><body><article id="' . self::PAGE . '" class="page sans"><div class="page-body">' . $body . '</div></article></body></html>' );
		$this->assertNotNull( $document );

		$reader = new HtmlBlocks(
			self::PAGE,
			static fn( string $href ): array => preg_match( '#^https?://#', $href )
				? array(
					'type'     => 'external',
					'external' => array( 'url' => $href ),
				)
				: array(
					'type' => 'file',
					'file' => array( 'url' => 'file:' . $href ),
				),
			static fn( string $id ): string => array(
				self::CHILD => 'page',
				self::TABLE => 'database',
			)[ $id ] ?? '',
			static fn( string $id, string $path ): string => self::ROW === $id && 'Team tasks/Row c1000000000040008000000000000004.html' === $path ? 'tasks-database' : ''
		);
		return $reader->blocks( $document );
	}
}
