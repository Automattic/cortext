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

	public function test_default_callout_shows_the_bulb_and_its_content(): void {
		$html = do_blocks( $this->callout( array() ) );

		$this->assertStringContainsString( '<div class="wp-block-cortext-callout">', $html );
		$this->assertStringContainsString( 'cortext-document-icon--emoji', $html );
		$this->assertStringContainsString( '💡', $html );
		$this->assertStringContainsString( '<div class="wp-block-cortext-callout__content">', $html );
		$this->assertStringContainsString( '>Inside</p>', $html );
	}

	public function test_wp_icon_emits_a_hydration_marker_and_loads_the_runtime(): void {
		$html = do_blocks(
			$this->callout(
				array(
					'icon' => array(
						'type' => 'wp',
						'name' => 'info',
					),
				)
			)
		);

		$this->assertStringContainsString( 'cortext-document-icon--wp" data-icon="info"', $html );
		$this->assertTrue( wp_script_is( 'cortext-frontend', 'enqueued' ) );
	}

	public function test_core_color_classes_reach_the_box(): void {
		$tinted = do_blocks( $this->callout( array( 'backgroundColor' => 'blue-tint' ) ) );
		$text   = do_blocks( $this->callout( array( 'textColor' => 'red' ) ) );

		$this->assertStringContainsString( 'has-blue-tint-background-color', $tinted );
		$this->assertStringContainsString( 'has-background', $tinted );
		$this->assertStringContainsString( 'has-red-color', $text );
	}

	public function test_palette_pairs_each_text_color_with_a_tint(): void {
		$data    = ( new Callout() )->add_palette( new \WP_Theme_JSON_Data( array( 'version' => 3 ), 'default' ) );
		$palette = $data->get_data()['settings']['blocks'][ Callout::BLOCK_NAME ]['color']['palette']['default'];
		$slugs   = wp_list_pluck( $palette, 'slug' );

		$this->assertCount( 18, $palette );
		$this->assertContains( 'gray', $slugs );
		$this->assertContains( 'gray-tint', $slugs );
		$this->assertContains( 'red-tint', $slugs );
	}

	public function test_palette_text_colors_follow_the_theme(): void {
		$data    = ( new Callout() )->add_palette( new \WP_Theme_JSON_Data( array( 'version' => 3 ), 'default' ) );
		$palette = $data->get_data()['settings']['blocks'][ Callout::BLOCK_NAME ]['color']['palette']['default'];
		$colors  = array_column( $palette, 'color', 'slug' );

		$this->assertSame( 'var(--cortext-option-red-fg)', $colors['red'] );
	}

	public function test_no_icon_drops_the_icon_column(): void {
		$html = do_blocks( $this->callout( array( 'icon' => null ) ) );

		$this->assertStringNotContainsString( 'wp-block-cortext-callout__icon', $html );
		$this->assertStringContainsString( '>Inside</p>', $html );
	}

	public function test_invalid_icons_are_dropped(): void {
		$html = do_blocks(
			$this->callout(
				array(
					'icon' => array(
						'type' => 'wp',
						'name' => '<script>',
					),
				)
			)
		);

		$this->assertStringNotContainsString( 'wp-block-cortext-callout__icon', $html );
	}

	public function test_svg_icons_render_inline_and_bad_ones_are_dropped(): void {
		$html = do_blocks(
			$this->callout(
				array(
					'icon' => array(
						'type'    => 'svg',
						'viewBox' => '0 0 20 20',
						'paths'   => array( array( 'd' => 'M1 1h2v2z' ) ),
						'color'   => 'blue',
					),
				)
			)
		);
		$bad  = do_blocks(
			$this->callout(
				array(
					'icon' => array(
						'type'    => 'svg',
						'viewBox' => '0 0 20 20',
						'paths'   => array( array( 'd' => '"/><script>alert(1)</script>' ) ),
					),
				)
			)
		);

		$this->assertStringContainsString( '<span class="cortext-document-icon cortext-document-icon--svg" style="color:#3b82f6" aria-hidden="true">', $html );
		$this->assertStringContainsString( '<path d="M1 1h2v2z"/>', $html );
		$this->assertStringNotContainsString( 'wp-block-cortext-callout__icon', $bad );
		$this->assertStringNotContainsString( '<script', $bad );
	}

	public function test_image_icons_render_from_the_media_library(): void {
		$attachment_id = wp_insert_attachment(
			array(
				'post_title'     => 'icon',
				'post_mime_type' => 'image/png',
			),
			'icon.png'
		);
		$html          = do_blocks(
			$this->callout(
				array(
					'icon' => array(
						'type' => 'image',
						'id'   => $attachment_id,
					),
				)
			)
		);
		$missing       = do_blocks(
			$this->callout(
				array(
					'icon' => array(
						'type' => 'image',
						'id'   => $attachment_id + 1000,
					),
				)
			)
		);

		$this->assertStringContainsString( 'cortext-document-icon--image', $html );
		$this->assertStringNotContainsString( 'wp-block-cortext-callout__icon', $missing );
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
