<?php
/**
 * Tests for the cortext/callout block render.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Block\Callout;
use WP_Block_Type_Registry;
use WorDBless\BaseTestCase;

final class Test_Callout_Block extends BaseTestCase {

	public function set_up(): void {
		parent::set_up();

		$this->unregister_block();
		( new Callout() )->register_block();
		wp_dequeue_script( 'cortext-frontend' );
		wp_deregister_script( 'cortext-frontend' );
	}

	public function tear_down(): void {
		$this->unregister_block();

		parent::tear_down();
	}

	public function test_registers_with_a_render_callback(): void {
		$block = WP_Block_Type_Registry::get_instance()->get_registered( Callout::BLOCK_NAME );

		$this->assertNotFalse( $block );
		$this->assertIsCallable( $block->render_callback );
	}

	public function test_default_callout_is_gray_with_the_bulb(): void {
		$html = do_blocks( $this->callout( array() ) );

		$this->assertStringContainsString( '<div class="has-callout-color-gray wp-block-cortext-callout">', $html );
		$this->assertStringContainsString( 'cortext-document-icon--emoji', $html );
		$this->assertStringContainsString( '💡', $html );
		$this->assertStringContainsString( '<div class="wp-block-cortext-callout__content">', $html );
		$this->assertStringContainsString( '>Inside</p>', $html );
	}

	public function test_wp_icon_emits_a_hydration_marker_and_loads_the_runtime(): void {
		$html = do_blocks(
			$this->callout(
				array(
					'icon'  => array(
						'type' => 'wp',
						'name' => 'info',
					),
					'color' => 'blue',
				)
			)
		);

		$this->assertStringContainsString( 'has-callout-color-blue', $html );
		$this->assertStringContainsString( 'cortext-document-icon--wp" data-icon="info"', $html );
		$this->assertTrue( wp_script_is( 'cortext-frontend', 'enqueued' ) );
	}

	public function test_unknown_color_falls_back_to_gray(): void {
		$html = do_blocks( $this->callout( array( 'color' => 'chartreuse" onclick="x' ) ) );

		$this->assertStringContainsString( 'has-callout-color-gray', $html );
		$this->assertStringNotContainsString( 'chartreuse', $html );
	}

	public function test_no_icon_drops_the_icon_column(): void {
		$html = do_blocks( $this->callout( array( 'icon' => null ) ) );

		$this->assertStringNotContainsString( 'wp-block-cortext-callout__icon', $html );
		$this->assertStringContainsString( '>Inside</p>', $html );
	}

	public function test_invalid_or_image_icons_are_dropped(): void {
		$invalid = do_blocks(
			$this->callout(
				array(
					'icon' => array(
						'type' => 'wp',
						'name' => '<script>',
					),
				)
			)
		);
		$image   = do_blocks(
			$this->callout(
				array(
					'icon' => array(
						'type' => 'image',
						'id'   => 12,
					),
				)
			)
		);

		$this->assertStringNotContainsString( 'wp-block-cortext-callout__icon', $invalid );
		$this->assertStringNotContainsString( 'wp-block-cortext-callout__icon', $image );
	}

	private function callout( array $attributes ): string {
		$json = array() === $attributes ? '' : ' ' . wp_json_encode( $attributes, JSON_UNESCAPED_UNICODE );
		return "<!-- wp:cortext/callout{$json} -->\n<!-- wp:paragraph -->\n<p>Inside</p>\n<!-- /wp:paragraph -->\n<!-- /wp:cortext/callout -->";
	}

	private function unregister_block(): void {
		$registry = WP_Block_Type_Registry::get_instance();
		if ( $registry->is_registered( Callout::BLOCK_NAME ) ) {
			$registry->unregister( Callout::BLOCK_NAME );
		}
	}
}
