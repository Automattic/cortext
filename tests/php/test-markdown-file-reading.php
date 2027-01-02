<?php
/**
 * Tests for turning a Markdown file into a document's content: what counts
 * as readable, links to other files, and what's cleaned.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Markdown\FileLinks;
use Cortext\Markdown\FileReading;
use Cortext\Markdown\MarkdownToBlocks;
use WorDBless\BaseTestCase;

final class Test_Markdown_File_Reading extends BaseTestCase {

	private int $plan;

	private int $photo;

	private int $paper;

	public function set_up(): void {
		parent::set_up();
		( new \Cortext\PostType\Document() )->register_post_type();
		$this->plan  = (int) wp_insert_post(
			array(
				'post_type'   => 'crtxt_document',
				'post_status' => 'private',
				'post_title'  => 'Plan & budget',
			)
		);
		$this->photo = $this->attachment( 'photo.png', 'image/png' );
		$this->paper = $this->attachment( 'paper.pdf', 'application/pdf' );
	}

	public function test_tells_text_from_anything_else(): void {
		foreach ( array( '', "# Hi\n", '---', 'café' ) as $good ) {
			$this->assertTrue( FileReading::is_text( $good ), $good );
		}
		foreach ( array( "a\0b", "caf\xE9" ) as $bad ) {
			$this->assertFalse( FileReading::is_text( $bad ), $bad );
		}
	}

	/**
	 * Links as typed, with what they become.
	 *
	 * @return array<string,array{string,string}>
	 */
	public static function links(): array {
		$mention = '<a class="cortext-mention" data-crtxt-mention="PLAN" href="URL">Plan &amp; budget</a>';
		return array(
			'wiki link'           => array( 'See [[Plan]].', "See $mention." ),
			'wiki link to a part' => array( 'See [[Plan#Costs]].', "See $mention." ),
			'wiki link with text' => array( 'See [[Plan|the *plan*]].', 'See <a href="URL">the *plan*</a>.' ),
			'shown document'      => array( '![[Plan]]', $mention ),
			'name that ends in !' => array( 'See [[Done!]].', "See $mention." ),
			'text that ends in !' => array( '[[Plan|Wow!]]', '<a href="URL">Wow!</a>' ),
			'shown, ends in !'    => array( '![[Done!]]', $mention ),
			'path'                => array( '[the plan](Plan.md)', '<a href="URL">the plan</a>' ),
			'path with spaces'    => array( '[the plan](<My Plan.md#costs>)', '<a href="URL">the plan</a>' ),
			'encoded path'        => array( '[the plan](My%20Plan.md)', '<a href="URL">the plan</a>' ),
			'path with its title' => array( '[Plan & budget](Plan.md)', $mention ),
			'image of a document' => array( 'a ![the plan](Plan.md)', 'a <a href="URL">the plan</a>' ),
			'raw link'            => array( 'a <a href="Plan.md">the plan</a>', 'a <a href="URL">the plan</a>' ),
			'file'                => array( '[[paper.pdf]]', '<a href="PAPER">paper.pdf</a>' ),
			'shown file'          => array( 'a ![](paper.pdf)', 'a <a href="PAPER">paper.pdf</a>' ),
			'missing'             => array( 'See [[Nope]] and ![[Nope]].', 'See [[Nope]] and ![[Nope]].' ),
			'missing path'        => array( '[no](Nope.md)', '<a href="Nope.md">no</a>' ),
			'a link in brackets'  => array( '[[Plan]](https://example.com)', '<a href="https://example.com">[Plan]</a>' ),
			'code'                => array( '`[[Plan]]`', '<code>[[Plan]]</code>' ),
			'elsewhere'           => array( '[out](https://example.com/Plan.md)', '<a href="https://example.com/Plan.md">out</a>' ),
			'guessed address'     => array( '[x](https://cortext.invalid/link/1)', '<a href="https://cortext.invalid/link/1">x</a>' ),
		);
	}

	/**
	 * Links to files become links to what came in from them.
	 *
	 * @dataProvider links
	 *
	 * @param string $markdown Text as typed.
	 * @param string $expected What the paragraph holds.
	 */
	public function test_links_find_their_documents( string $markdown, string $expected ): void {
		$expected = strtr(
			$expected,
			array(
				'PLAN'  => (string) $this->plan,
				'URL'   => esc_url( (string) get_permalink( $this->plan ) ),
				'PAPER' => (string) wp_get_attachment_url( $this->paper ),
			)
		);
		$this->assertStringContainsString( "<p>$expected</p>", $this->reader()->convert( $markdown ) );
	}

	public function test_links_in_tables_and_code_blocks(): void {
		$blocks = $this->reader()->convert( "| A |\n| - |\n| [[Plan\\|it]] |\n\n```\n[[Plan]] ![](photo.png)\n```" );

		$this->assertStringContainsString( '<td><a href="' . esc_url( (string) get_permalink( $this->plan ) ) . '">it</a></td>', $blocks );
		$this->assertStringContainsString( '<code>&#91;&#91;Plan]] !&#91;](photo.png)</code>', $blocks );
	}

	public function test_images_become_the_uploads_they_came_in_as(): void {
		$url = (string) wp_get_attachment_url( $this->photo );
		foreach ( array( '![A cat](photo.png)', '![[photo.png|A cat]]', '<img src="photo.png" alt="A cat">' ) as $markdown ) {
			$block = parse_blocks( $this->reader()->convert( $markdown ) )[0];
			$this->assertSame( 'core/image', $block['blockName'], $markdown );
			$this->assertSame( $this->photo, $block['attrs']['id'], $markdown );
			$this->assertStringContainsString( 'src="' . $url . '"', $block['innerHTML'] );
			$this->assertStringContainsString( 'alt="A cat"', $block['innerHTML'] );
			$this->assertStringNotContainsString( '"photo.png', serialize_block( $block ) );
		}
		$this->assertStringContainsString( '"width":"300px"', $this->reader()->convert( '![[photo.png|300]]' ) );
	}

	/**
	 * Bodies with what's left of them for a document called "My trip".
	 *
	 * @return array<string,array{string,string}>
	 */
	public static function headings(): array {
		return array(
			'the title'           => array( "# My trip\n\nText", 'Text' ),
			'after blank lines'   => array( "\n \n# My trip #\nText", 'Text' ),
			'underlined'          => array( "My trip\n===\n\nText", 'Text' ),
			'alone'               => array( '# My trip', '' ),
			'other case'          => array( "# My Trip\n\nText", 'My Trip|Text' ),
			'more than the title' => array( "# My trip to Rome\n\nText", 'My trip to Rome|Text' ),
			'smaller'             => array( "## My trip\n\nText", 'My trip|Text' ),
			'not first'           => array( "Text\n\n# My trip", 'Text|My trip' ),
			'text, not a heading' => array( "My trip\n\nText", 'My trip|Text' ),
		);
	}

	/**
	 * Only an import asks for it.
	 *
	 * @dataProvider headings
	 *
	 * @param string $body     Markdown.
	 * @param string $expected Text of the blocks left.
	 */
	public function test_a_first_heading_with_the_title_goes_only_when_asked( string $body, string $expected ): void {
		$texts = static fn( string $content ): string => implode( '|', array_filter( array_map( static fn( array $block ): string => trim( wp_strip_all_tags( $block['innerHTML'] ) ), parse_blocks( $content ) ) ) );

		$this->assertSame( $expected, $texts( FileReading::content( $body, new MarkdownToBlocks(), false, false, 'My trip' ) ) );
		$this->assertStringContainsString( 'My trip', ucfirst( str_replace( 'My Trip', 'My trip', $texts( FileReading::content( $body, new MarkdownToBlocks() ) ) ) ) );
	}

	public function test_scripts_are_cleaned_even_for_someone_who_can_post_them(): void {
		$user = wp_insert_user(
			array(
				'user_login' => 'reads-files',
				'user_pass'  => 'x',
				'role'       => 'administrator',
			)
		);
		wp_set_current_user( (int) $user );
		$body = "Hi <script>alert(1)</script><img src=x onerror=alert(2)>\n\n<div onclick=\"alert(3)\">Box</div>\n\n<iframe src=\"https://example.com\"></iframe>\n\n[x](javascript:alert(4))\n\n```block\n<!-- wp:html --><script>alert(5)</script><a href=\"javascript:alert(6)\" onmouseover=\"alert(7)\">y</a><!-- /wp:html -->\n```";

		$content = FileReading::with_clean_html(
			function () use ( $body ): string {
				$this->assertFalse( current_user_can( 'unfiltered_html' ) );
				return FileReading::content( $body, new MarkdownToBlocks() );
			}
		);

		// How the image was typed is kept as text, encoded.
		$html = implode( '', array_map( static fn( array $block ): string => $block['innerHTML'], parse_blocks( $content ) ) );
		$this->assertDoesNotMatchRegularExpression( '/<script|<iframe|\son\w+\s*=|javascript:/i', $html );
		$this->assertDoesNotMatchRegularExpression( '/<(?:script|iframe)|javascript:/i', $content );
		$this->assertStringContainsString( 'Hi', $content );
		$this->assertStringContainsString( 'Box', $content );
	}

	public function test_an_address_can_be_from_the_top_of_the_folder(): void {
		$reader = new MarkdownToBlocks( new FileLinks( fn( string $name ): ?int => '/Plan.md' === $name ? $this->plan : null ) );

		$text = FileReading::content( '[a](/Plan.md) [b](/about) [c](//example.com/Plan.md)', $reader );

		$this->assertStringContainsString( (string) get_permalink( $this->plan ), $text );
		$this->assertStringContainsString( 'href="/about"', $text );
		$this->assertStringContainsString( 'href="//example.com/Plan.md"', $text );
	}

	/**
	 * A reader that knows a plan, a photo and a paper.
	 */
	private function reader(): MarkdownToBlocks {
		$files = array(
			'Plan'       => $this->plan,
			'Plan.md'    => $this->plan,
			'Done!'      => $this->plan,
			'My Plan.md' => $this->plan,
			'photo.png'  => $this->photo,
			'paper.pdf'  => $this->paper,
		);
		return new MarkdownToBlocks( new FileLinks( static fn( string $name ): ?int => $files[ $name ] ?? null ) );
	}

	/**
	 * Adds an attachment with no file behind it.
	 *
	 * @param string $file File name.
	 * @param string $type MIME type.
	 */
	private function attachment( string $file, string $type ): int {
		$id = (int) wp_insert_attachment( array( 'post_mime_type' => $type, 'post_title' => $file ), $file ); // phpcs:ignore WordPress.Arrays.ArrayDeclarationSpacing.AssociativeArrayFound
		update_post_meta( $id, '_wp_attached_file', $file );
		return $id;
	}
}
