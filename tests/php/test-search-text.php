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

	/** Not the port the site has, as after the desktop app changes it. */
	private const OWN = 'http://own.example:4000';

	public function set_up(): void {
		parent::set_up();
		add_filter( 'home_url', array( self::class, 'own_url' ) );
		add_filter( 'site_url', array( self::class, 'own_url' ) );
	}

	public function tear_down(): void {
		remove_filter( 'home_url', array( self::class, 'own_url' ) );
		remove_filter( 'site_url', array( self::class, 'own_url' ) );
		parent::tear_down();
	}

	public static function own_url(): string {
		return 'http://own.example:5000';
	}

	/**
	 * What someone reading the document sees, then the addresses and
	 * alternative texts they wrote.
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
			'nothing'                                 => array( '', '' ),
			'block names, attributes, classes'        => array(
				'<!-- wp:paragraph {"textColor":"vivid-red"} --><p class="has-vivid-red-color">Launch</p><!-- /wp:paragraph -->',
				'Launch',
			),
			'blocks end words, formats do not'        => array(
				'<ul><li>One</li><li>T<strong>w</strong>o<br>Three</li></ul>',
				'One Two Three',
			),
			'entities and spaces'                     => array( "<p>R&amp;D&nbsp;\n &lt;b&gt; caf\u{00E9}</p>", "R&D <b> caf\u{00E9}" ),
			'a link in a word, with its address once' => array(
				'<p>s<a href="https://seriouseats.com/focaccia?a=1&amp;b=2">alt</a>ed <a href="https://seriouseats.com/focaccia?a=1&amp;b=2">bread</a> <a href="mailto:ana@example.com">Ana</a></p>',
				'salted bread Ana https://seriouseats.com/focaccia?a=1&b=2 mailto:ana@example.com',
			),
			'a mention of a page outside Cortext'     => array(
				'<p><a class="cortext-link-mention" href="https://example.com/a" data-crtxt-link-icon="https://example.com/icon.ico">Page</a></p>',
				'Page https://example.com/a',
			),
			'a button'                                => array(
				'<!-- wp:button --><div class="wp-block-button"><a class="wp-block-button__link" href="https://example.com/buy">Buy</a></div><!-- /wp:button -->',
				'Buy https://example.com/buy',
			),
			'an embed'                                => array(
				'<!-- wp:embed {"url":"https://example.com/v"} --><figure class="wp-block-embed"><div class="wp-block-embed__wrapper">https://example.com/v</div></figure><!-- /wp:embed -->',
				'https://example.com/v',
			),
			'a social icon'                           => array( '<!-- wp:social-link {"url":"https://example.com/ana","service":"mastodon"} /-->', 'https://example.com/ana' ),
			'addresses of this site'                  => array(
				'<p><a href="' . self::OWN . '/atlas/">One</a> <a href="/?p=9">Two</a> <a href="#three">Three</a></p><!-- wp:cortext/bookmark {"url":"' . self::OWN . '/atlas/","title":"Four"} /-->',
				'One Two Three Four',
			),
			'an uploaded image, with its link'        => array(
				'<figure><a href="' . self::OWN . '/wp-content/uploads/beach.png"><img src="' . self::OWN . '/wp-content/uploads/beach-300.png" alt="Playa de Lisboa &amp; sol"/></a></figure>',
				'Playa de Lisboa & sol',
			),
			'an image without alternative text'       => array( '<figure><img src="https://example.com/photo.png" alt=""/><figcaption>Beach</figcaption></figure>', 'Beach' ),
			'a cover with a fixed background'         => array( '<div role="img" aria-label="Playa de Lisboa" class="has-parallax"></div>', 'Playa de Lisboa' ),
			'a file'                                  => array(
				'<!-- wp:file {"href":"https://files.example.com/a.pdf"} --><div class="wp-block-file"><a href="https://files.example.com/a.pdf">Report</a></div><!-- /wp:file --><p><a href="https://example.com/">Web</a></p>',
				'Report Web https://example.com/',
			),
			'a bookmark shows its attributes'         => array(
				'<p>A</p><!-- wp:cortext/bookmark {"url":"https://example.com/","title":"Tom \u0026 Ana","icon":"x.ico","siteName":"Hidden"} /--><p>B</p>',
				'A https://example.com/ Tom & Ana B',
			),
			'styles and scripts'                      => array( '<style>.color{}</style><script>color()</script><p>Text</p>', 'Text' ),
			'a mention keeps its saved name'          => array( '<p>With <a class="cortext-mention" data-crtxt-mention="9" href="/?p=9">Atlas</a>.</p>', 'With Atlas.' ),
		);
	}
}
