<?php
/**
 * Tests the text search reads from a document. The table and the search over
 * it need SQL: see `tests/database/test-search-text.php`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents\SearchText;
use WorDBless\BaseTestCase;

final class Test_Search_Text extends BaseTestCase {

	/**
	 * Only what someone reading the document sees is text.
	 *
	 * @dataProvider contents
	 *
	 * @param string $content Block markup.
	 * @param string $text    Its text.
	 */
	public function test_text_is_what_the_document_says( string $content, string $text ): void {
		$this->assertSame( $text, SearchText::from_content( $content ) );
	}

	/**
	 * Search then reads the markup of that document.
	 */
	public function test_broken_utf8_has_no_text(): void {
		$this->assertNull( SearchText::from_content( "<p>Good \xC3( text</p>" ) );
	}

	/**
	 * Markup with its text.
	 *
	 * @return array<string,array{0:string,1:string}>
	 */
	public static function contents(): array {
		return array(
			'nothing'                          => array( '', '' ),
			'block names, attributes, classes' => array(
				'<!-- wp:paragraph {"textColor":"vivid-red"} --><p class="has-vivid-red-color">Launch</p><!-- /wp:paragraph -->',
				'Launch',
			),
			'blocks end words, formats do not' => array(
				'<ul><li>One</li><li>T<strong>w</strong>o<br>Three</li></ul>',
				'One Two Three',
			),
			'entities and spaces'              => array( "<p>R&amp;D&nbsp;\n &lt;b&gt; caf\u{00E9}</p>", "R&D <b> caf\u{00E9}" ),
			'link and image addresses'         => array(
				'<p><a href="https://example.com/secret">Read</a></p><figure><img src="/photo.png" alt=""/><figcaption>Beach</figcaption></figure>',
				'Read Beach',
			),
			'a bookmark shows its attributes'  => array(
				'<p>A</p><!-- wp:cortext/bookmark {"url":"https://example.com/","title":"Tom \u0026 Ana","icon":"x.ico","siteName":"Hidden"} /--><p>B</p>',
				'A https://example.com/ Tom & Ana B',
			),
			'styles and scripts'               => array( '<style>.color{}</style><script>color()</script><p>Text</p>', 'Text' ),
			'a mention keeps its saved name'   => array( '<p>With <a class="cortext-mention" data-crtxt-mention="9" href="/?p=9">Atlas</a>.</p>', 'With Atlas.' ),
		);
	}
}
