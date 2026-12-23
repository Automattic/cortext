<?php
/**
 * Tests for reading the blocks Notion puts on the clipboard. The records
 * follow copies of Notion's own templates.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Notion\BlockConverter;
use Cortext\Notion\ClipboardBlocks;
use WorDBless\BaseTestCase;

final class Test_Notion_Clipboard_Blocks extends BaseTestCase {

	public function test_to_dos_keep_whether_they_are_ticked(): void {
		$markup = $this->paste(
			array( 'a', 'b' ),
			array(
				$this->record( 'a', 'to_do', array( 'title' => array( array( 'Company laptop' ) ) ) ),
				$this->record(
					'b',
					'to_do',
					array(
						'title'   => array( array( 'ID badge' ) ),
						'checked' => array( array( 'Yes' ) ),
					)
				),
			)
		);

		$this->assertStringContainsString( '<!-- wp:list {"toDo":true} -->', $markup );
		$this->assertStringContainsString( '<!-- wp:list-item {"checked":false} --><li>Company laptop</li>', $markup );
		$this->assertStringContainsString( '<!-- wp:list-item {"checked":true} --><li>ID badge</li>', $markup );
	}

	public function test_a_callout_keeps_its_emoji_color_and_nested_blocks(): void {
		$markup = $this->paste(
			array( 'c' ),
			array(
				$this->record(
					'c',
					'callout',
					array( 'title' => array( array( 'Notion Tip:', array( array( 'b' ) ) ), array( ' choose a template.' ) ) ),
					array(
						'page_icon'   => '💡',
						'block_color' => 'blue_background',
					),
					array( 'n' )
				),
				$this->record( 'n', 'text', array( 'title' => array( array( 'More inside.' ) ) ) ),
			)
		);

		$this->assertStringContainsString( '<!-- wp:cortext/callout {"icon":{"type":"emoji","value":"💡"},"backgroundColor":"blue-tint"} -->', $markup );
		$this->assertStringContainsString( '<p><strong>Notion Tip:</strong> choose a template.</p>', $markup );
		$this->assertStringContainsString( '<p>More inside.</p>', $markup );
	}

	public function test_a_callout_without_a_color_has_none(): void {
		$markup = $this->paste( array( 'c' ), array( $this->record( 'c', 'callout', array( 'title' => array( array( 'Hi' ) ) ) ) ) );

		$this->assertStringContainsString( 'wp:cortext/callout', $markup );
		$this->assertStringNotContainsString( 'backgroundColor', $markup );
	}

	public function test_a_callout_names_notions_own_icon(): void {
		$read = ClipboardBlocks::read(
			$this->clipboard(
				array( 'c' ),
				array( $this->record( 'c', 'callout', array(), array( 'page_icon' => '/icons/question-mark_lightgray.svg' ) ) )
			)
		);

		$this->assertSame(
			array(
				'type' => 'icon',
				'icon' => array(
					'name'  => 'question-mark',
					'color' => 'lightgray',
				),
			),
			$read[0]['callout']['icon']
		);
	}

	public function test_toggles_and_toggle_headings_become_details(): void {
		$markup = $this->paste(
			array( 't', 'h' ),
			array(
				$this->record( 't', 'toggle', array( 'title' => array( array( 'Who is this for?', array( array( 'b' ) ) ) ) ), array(), array( 'a' ) ),
				$this->record( 'a', 'text', array( 'title' => array( array( 'Anyone.' ) ) ) ),
				$this->record( 'h', 'sub_header', array( 'title' => array( array( 'Section' ) ) ), array( 'toggleable' => true ) ),
			)
		);

		$this->assertSame( 2, substr_count( $markup, '<!-- wp:details' ) );
		$this->assertStringContainsString( '<summary><strong>Who is this for?</strong></summary>', $markup );
		$this->assertStringContainsString( '<p>Anyone.</p>', $markup );
		$this->assertStringContainsString( '<summary>Section</summary>', $markup );
	}

	public function test_headings_quotes_and_dividers(): void {
		$markup = $this->paste(
			array( 'h', 'q', 'd' ),
			array(
				$this->record( 'h', 'header', array( 'title' => array( array( 'Basics' ) ) ) ),
				$this->record( 'q', 'quote', array( 'title' => array( array( 'Thanks!', array( array( 'i' ) ) ) ) ) ),
				$this->record( 'd', 'divider' ),
			)
		);

		$this->assertStringContainsString( '<h2 class="wp-block-heading">Basics</h2>', $markup );
		$this->assertStringContainsString( '<blockquote class="wp-block-quote"><!-- wp:paragraph --><p><em>Thanks!</em></p>', $markup );
		$this->assertStringContainsString( '<!-- wp:separator -->', $markup );
	}

	public function test_links_colors_and_inline_math_carry_over(): void {
		$read = ClipboardBlocks::read(
			$this->clipboard(
				array( 'p' ),
				array(
					$this->record(
						'p',
						'text',
						array(
							'title' => array(
								array( 'Gusto', array( array( 'a', 'https://gusto.com' ) ) ),
								array( ' red', array( array( 'h', 'red' ) ) ),
								array( '⁍', array( array( 'e', 'E = mc^2' ) ) ),
							),
						)
					),
				)
			)
		);

		$text = $read[0]['paragraph']['rich_text'];
		$this->assertSame( 'https://gusto.com', $text[0]['href'] );
		$this->assertSame( 'red', $text[1]['annotations']['color'] );
		$this->assertSame( 'equation', $text[2]['type'] );
		$this->assertSame( 'E = mc^2', $text[2]['equation']['expression'] );
	}

	public function test_mentions_keep_what_the_copy_has_of_them(): void {
		$markup = $this->paste(
			array( 'p' ),
			array(
				$this->record(
					'p',
					'text',
					array(
						'title' => array(
							array( 'See ' ),
							array( '‣', array( array( 'p', 'c1000000-0000-4000-8000-000000000009', 'space' ) ) ),
							array( ' on ' ),
							array(
								'‣',
								array(
									array(
										'd',
										array(
											'type'       => 'date',
											'start_date' => '2026-12-01',
										),
									),
								),
							),
							array( ', ' ),
							array(
								'‣',
								array(
									array(
										'lm',
										array(
											'href'  => 'https://wordpress.org',
											'title' => 'WordPress',
										),
									),
								),
							),
							array( ' with ' ),
							array( '‣', array( array( 'u', 'user-id' ) ) ),
							array( 'Ada' ),
						),
					)
				),
			)
		);

		$this->assertStringContainsString( '<a href="https://www.notion.so/c1000000000040008000000000000009">Notion page</a>', $markup );
		$this->assertStringContainsString( ' on 2026-12-01, ', $markup );
		$this->assertStringContainsString( '<a href="https://wordpress.org">WordPress</a>', $markup );
		$this->assertStringContainsString( ' with Ada', $markup );
		$this->assertStringNotContainsString( '‣', $markup );
	}

	public function test_a_copied_page_is_a_link_without_its_content(): void {
		$read = ClipboardBlocks::read(
			$this->clipboard(
				array( 'g' ),
				array(
					$this->record( 'g', 'page', array( 'title' => array( array( 'Handbook' ) ) ), array(), array( 'x' ) ),
					$this->record( 'x', 'text', array( 'title' => array( array( 'The whole handbook' ) ) ) ),
				)
			)
		);

		$this->assertSame( 'child_page', $read[0]['type'] );
		$this->assertSame( 'Handbook', $read[0]['child_page']['title'] );
		$this->assertSame( array(), $read[0]['children'] );
	}

	public function test_reads_records_wrapped_with_the_readers_role(): void {
		$json = (string) wp_json_encode(
			array(
				'blocks' => array(
					array(
						'blockId'      => 'p',
						'blockSubtree' => array(
							'__version__' => 3,
							'block'       => array(
								'p' => array(
									'value' => array(
										'role'  => 'reader',
										'value' => $this->record( 'p', 'text', array( 'title' => array( array( 'Wrapped' ) ) ) ),
									),
								),
							),
						),
					),
				),
			)
		);

		$read = ClipboardBlocks::read( $json );

		$this->assertSame( 'Wrapped', $read[0]['paragraph']['rich_text'][0]['plain_text'] );
	}

	public function test_columns_keep_their_widths(): void {
		$read = ClipboardBlocks::read(
			$this->clipboard(
				array( 'l' ),
				array(
					$this->record( 'l', 'column_list', array(), array(), array( 'c1', 'c2' ) ),
					$this->record( 'c1', 'column', array(), array( 'column_ratio' => 0.25 ), array( 'p' ) ),
					$this->record( 'c2', 'column', array(), array( 'column_ratio' => 0.75 ) ),
					$this->record( 'p', 'text', array( 'title' => array( array( 'Left' ) ) ) ),
				)
			)
		);

		$columns = $read[0]['children'];
		$this->assertSame( 'column_list', $read[0]['type'] );
		$this->assertSame( 0.25, $columns[0]['column']['width_ratio'] );
		$this->assertSame( 'Left', $columns[0]['children'][0]['paragraph']['rich_text'][0]['plain_text'] );
	}

	public function test_a_code_block_keeps_its_caption(): void {
		$read = ClipboardBlocks::read(
			$this->clipboard(
				array( 'c' ),
				array(
					$this->record(
						'c',
						'code',
						array(
							'title'   => array( array( 'npm ci' ) ),
							'caption' => array( array( 'Install first' ) ),
						)
					),
				)
			)
		);

		$this->assertSame( 'Install first', $read[0]['code']['caption'][0]['plain_text'] );
	}

	public function test_table_cells_follow_the_column_order(): void {
		$read = ClipboardBlocks::read(
			$this->clipboard(
				array( 't' ),
				array(
					$this->record(
						't',
						'table',
						array(),
						array(
							'table_block_column_order'  => array( 'y', 'x' ),
							'table_block_column_header' => true,
						),
						array( 'r' )
					),
					$this->record(
						'r',
						'table_row',
						array(
							'x' => array( array( 'second' ) ),
							'y' => array( array( 'first' ) ),
						)
					),
				)
			)
		);

		$table = $read[0];
		$this->assertTrue( $table['table']['has_column_header'] );
		$cells = $table['children'][0]['table_row']['cells'];
		$this->assertSame( 'first', $cells[0][0]['plain_text'] );
		$this->assertSame( 'second', $cells[1][0]['plain_text'] );
	}

	public function test_an_uploaded_image_is_served_through_notions_image_address(): void {
		$read = ClipboardBlocks::read(
			$this->clipboard(
				array( 'i' ),
				array( $this->record( 'i', 'image', array( 'source' => array( array( 'attachment:388b3af3:1.png' ) ) ) ) )
			)
		);

		$this->assertSame(
			array(
				'type' => 'file',
				'file' => array(
					'url'  => 'https://www.notion.so/image/attachment%3A388b3af3%3A1.png?table=block&id=i&cache=v2',
					'name' => '1.png',
				),
			),
			array_intersect_key( $read[0]['image'], array_flip( array( 'type', 'file' ) ) )
		);
	}

	public function test_an_older_upload_in_notions_storage_is_served_through_notions_image_address(): void {
		$source = 'https://s3-us-west-2.amazonaws.com/secure.notion-static.com/f1/Avatar.png';
		$read   = ClipboardBlocks::read(
			$this->clipboard(
				array( 'i' ),
				array( $this->record( 'i', 'image', array( 'source' => array( array( $source ) ) ) ) )
			)
		);

		$this->assertSame( 'file', $read[0]['image']['type'] );
		$this->assertSame(
			array(
				'url'  => 'https://www.notion.so/image/' . rawurlencode( $source ) . '?table=block&id=i&cache=v2',
				'name' => 'Avatar.png',
			),
			$read[0]['image']['file']
		);
	}

	public function test_other_uploads_are_served_through_notions_file_address(): void {
		$read = ClipboardBlocks::read(
			$this->clipboard(
				array( 'f' ),
				array( $this->record( 'f', 'pdf', array( 'source' => array( array( 'attachment:9a:Handbook.pdf' ) ) ) ) )
			)
		);

		$this->assertSame(
			'https://www.notion.so/signed/attachment%3A9a%3AHandbook.pdf?table=block&id=f&cache=v2',
			$read[0]['pdf']['file']['url']
		);
	}

	public function test_records_listing_each_other_as_content_dont_loop(): void {
		$read = ClipboardBlocks::read(
			$this->clipboard(
				array( 'a' ),
				array(
					$this->record( 'a', 'toggle', array( 'title' => array( array( 'A' ) ) ), array(), array( 'b' ) ),
					$this->record( 'b', 'toggle', array( 'title' => array( array( 'B' ) ) ), array(), array( 'a' ) ),
				)
			)
		);

		$this->assertSame( 'b', $read[0]['children'][0]['id'] );
		$this->assertSame( array(), $read[0]['children'][0]['children'] );
	}

	public function test_a_linked_image_keeps_its_address(): void {
		$markup = $this->paste(
			array( 'i' ),
			array( $this->record( 'i', 'image', array( 'source' => array( array( 'https://images.test/a.png' ) ) ) ) )
		);

		$this->assertStringContainsString( '<img src="https://images.test/a.png" alt=""/>', $markup );
	}

	public function test_deleted_records_are_left_out(): void {
		$deleted          = $this->record( 'x', 'text', array( 'title' => array( array( 'Gone' ) ) ) );
		$deleted['alive'] = false;

		$markup = $this->paste(
			array( 'p' ),
			array(
				$this->record( 'p', 'text', array( 'title' => array( array( 'Kept' ) ) ), array(), array( 'x' ) ),
				$deleted,
			)
		);

		$this->assertStringContainsString( 'Kept', $markup );
		$this->assertStringNotContainsString( 'Gone', $markup );
	}

	public function test_a_copy_missing_blocks_is_turned_away(): void {
		$json             = json_decode( $this->clipboard( array( 'p' ), array( $this->record( 'p', 'text', array( 'title' => array( array( 'Kept' ) ) ) ) ) ), true );
		$json['blocks'][] = array( 'blockId' => 'links' );

		$this->assertNull( ClipboardBlocks::read( (string) wp_json_encode( $json ) ) );
	}

	public function test_a_copy_missing_a_nested_block_is_turned_away(): void {
		$json = $this->clipboard(
			array( 'l' ),
			array(
				$this->record( 'l', 'column_list', array(), array(), array( 'c' ) ),
				$this->record( 'c', 'column', array(), array(), array( 'p', 'database' ) ),
				$this->record( 'p', 'text', array( 'title' => array( array( 'Kept' ) ) ) ),
			)
		);

		$this->assertNull( ClipboardBlocks::read( $json ) );
	}

	public function test_a_copy_missing_a_table_row_is_turned_away(): void {
		$json = $this->clipboard(
			array( 't' ),
			array( $this->record( 't', 'table', array(), array( 'table_block_column_order' => array( 'x' ) ), array( 'row' ) ) )
		);

		$this->assertNull( ClipboardBlocks::read( $json ) );
	}

	public function test_anything_but_notions_records_is_turned_away(): void {
		$this->assertNull( ClipboardBlocks::read( 'not json' ) );
		$this->assertNull( ClipboardBlocks::read( '{"foo":1}' ) );
		$this->assertNull(
			ClipboardBlocks::read(
				(string) wp_json_encode(
					array(
						'blocks' => array(
							array(
								'blockId'      => 'p',
								'blockSubtree' => array(
									'__version__' => 4,
									'block'       => array(),
								),
							),
						),
					)
				)
			)
		);
	}

	/**
	 * The markup a paste of these records converts to.
	 *
	 * @param string[] $top     Ids of the copied blocks.
	 * @param array[]  $records Every record, nested ones included.
	 */
	private function paste( array $top, array $records ): string {
		$read = ClipboardBlocks::read( $this->clipboard( $top, $records ) );
		$this->assertNotNull( $read );
		return ( new BlockConverter() )->to_markup( $read );
	}

	/**
	 * What Notion puts on the clipboard for these blocks. Each copied
	 * block carries every record, which is more than Notion sends but
	 * reads the same.
	 *
	 * @param string[] $top     Ids of the copied blocks.
	 * @param array[]  $records Every record.
	 */
	private function clipboard( array $top, array $records ): string {
		$map = array();
		foreach ( $records as $record ) {
			$map[ $record['id'] ] = array( 'value' => $record );
		}
		return (string) wp_json_encode(
			array(
				'blocks' => array_map(
					static fn( string $id ): array => array(
						'blockId'      => $id,
						'blockSubtree' => array(
							'__version__' => 3,
							'block'       => $map,
						),
					),
					$top
				),
				'action' => 'copy',
			)
		);
	}

	/**
	 * A Notion record.
	 *
	 * @param string   $id         Record id.
	 * @param string   $type       Notion record type.
	 * @param array    $properties Record properties.
	 * @param array    $format     Record format.
	 * @param string[] $content    Child record ids.
	 */
	private function record( string $id, string $type, array $properties = array(), array $format = array(), array $content = array() ): array {
		return array(
			'id'         => $id,
			'version'    => 3,
			'type'       => $type,
			'properties' => $properties,
			'format'     => $format,
			'content'    => $content,
			'alive'      => true,
		);
	}
}
