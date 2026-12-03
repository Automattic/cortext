<?php
/**
 * Tests for the cortext/bookmark block registration and render.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Block\Bookmark;
use WP_Block_Type_Registry;
use WorDBless\BaseTestCase;

final class Test_Bookmark_Block extends BaseTestCase {

	public function set_up(): void {
		parent::set_up();
		$this->unregister_block();
		( new Bookmark() )->register_block();
	}

	public function tear_down(): void {
		$this->unregister_block();
		parent::tear_down();
	}

	public function test_registers_with_a_render_callback(): void {
		$block = WP_Block_Type_Registry::get_instance()->get_registered( Bookmark::BLOCK_NAME );

		$this->assertNotFalse( $block );
		$this->assertIsCallable( $block->render_callback );
	}

	public function test_renders_nothing_without_a_url(): void {
		$this->assertSame( '', $this->render( array() ) );
	}

	public function test_renders_the_stored_details(): void {
		$html = $this->render(
			array(
				'url'         => 'https://example.com/post',
				'title'       => 'A post',
				'description' => 'About things',
				'image'       => 'https://example.com/og.png',
				'icon'        => 'https://example.com/favicon.ico',
				'siteName'    => 'example.com',
			)
		);

		$this->assertStringContainsString( 'class="wp-block-cortext-bookmark', $html );
		$this->assertStringContainsString( 'href="https://example.com/post"', $html );
		$this->assertStringContainsString( '<span class="cortext-bookmark__title">A post</span>', $html );
		$this->assertStringContainsString( '<span class="cortext-bookmark__description">About things</span>', $html );
		$this->assertStringContainsString( 'src="https://example.com/og.png"', $html );
		$this->assertStringContainsString( 'class="cortext-bookmark__icon" src="https://example.com/favicon.ico"', $html );
		$this->assertStringContainsString( 'referrerpolicy="no-referrer"', $html );
		$this->assertStringContainsString( '<span class="cortext-bookmark__url">https://example.com/post</span>', $html );
	}

	public function test_falls_back_to_the_url_without_details(): void {
		$html = $this->render( array( 'url' => 'https://example.com/post' ) );

		$this->assertStringContainsString( '<span class="cortext-bookmark__title">https://example.com/post</span>', $html );
		$this->assertStringNotContainsString( 'cortext-bookmark__description', $html );
		$this->assertStringNotContainsString( '<img', $html );
	}

	public function test_escapes_stored_details(): void {
		$html = $this->render(
			array(
				'url'         => 'javascript:alert(1)',
				'title'       => '<script>alert(1)</script>',
				'description' => '"><img src=x onerror=alert(1)>',
				'image'       => 'javascript:alert(1)',
			)
		);

		$this->assertSame( '', $html, 'A URL esc_url rejects renders no card.' );

		$html = $this->render(
			array(
				'url'         => 'https://example.com',
				'title'       => '<script>alert(1)</script>',
				'description' => '"><img src=x onerror=alert(1)>',
				'image'       => 'javascript:alert(1)',
			)
		);

		$this->assertStringNotContainsString( '<script>', $html );
		$this->assertStringNotContainsString( '<img src=x', $html );
		$this->assertStringNotContainsString( 'javascript:', $html );
	}

	private function render( array $attributes ): string {
		return render_block(
			array(
				'blockName'    => Bookmark::BLOCK_NAME,
				'attrs'        => $attributes,
				'innerBlocks'  => array(),
				'innerHTML'    => '',
				'innerContent' => array(),
			)
		);
	}

	private function unregister_block(): void {
		$registry = WP_Block_Type_Registry::get_instance();
		if ( $registry->is_registered( Bookmark::BLOCK_NAME ) ) {
			$registry->unregister( Bookmark::BLOCK_NAME );
		}
	}
}
