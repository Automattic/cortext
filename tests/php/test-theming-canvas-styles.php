<?php
/**
 * Tests for Cortext\Theming\CanvasStyles.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Theming\CanvasStyles;
use WorDBless\BaseTestCase;

final class Test_Theming_Canvas_Styles extends BaseTestCase {

	public function test_theme_origin_keeps_settings_and_takes_cortext_styles(): void {
		$data = CanvasStyles::theme_origin(
			new \WP_Theme_JSON_Data(
				array(
					'version'  => 3,
					'settings' => array( 'layout' => array( 'contentSize' => '640px' ) ),
					'styles'   => array( 'color' => array( 'background' => '#123456' ) ),
				),
				'theme'
			)
		)->get_data();

		$this->assertSame( '640px', $data['settings']['layout']['contentSize'] );
		$this->assertSame( 'var(--cortext-canvas-surface)', $data['styles']['color']['background'] );
	}

	public function test_theme_origin_keeps_the_themes_root_padding(): void {
		$padding = array(
			'left'  => 'var(--wp--preset--spacing--50)',
			'right' => 'var(--wp--preset--spacing--50)',
		);
		$data    = CanvasStyles::theme_origin(
			new \WP_Theme_JSON_Data(
				array(
					'version' => 3,
					'styles'  => array(
						'color'   => array( 'background' => '#123456' ),
						'spacing' => array( 'padding' => $padding ),
					),
				),
				'theme'
			)
		)->get_data();

		$this->assertSame( $padding, $data['styles']['spacing']['padding'] );
		$this->assertSame( 'var(--cortext-block-gap)', $data['styles']['spacing']['blockGap'] );
	}

	public function test_user_origin_drops_styles_and_keeps_settings(): void {
		$data = CanvasStyles::user_origin(
			new \WP_Theme_JSON_Data(
				array(
					'version'  => 3,
					'settings' => array( 'color' => array( 'custom' => false ) ),
					'styles'   => array( 'color' => array( 'text' => '#654321' ) ),
				),
				'custom'
			)
		)->get_data();

		$this->assertFalse( $data['settings']['color']['custom'] );
		$this->assertArrayNotHasKey( 'styles', $data );
	}

	public function test_apply_styles_the_global_stylesheet_with_tokens(): void {
		$css = CanvasStyles::apply( static fn () => wp_get_global_stylesheet( array( 'styles' ) ) );

		$this->assertStringContainsString( 'var(--cortext-canvas-surface)', $css );
	}

	public function test_apply_leaves_no_filters_behind(): void {
		CanvasStyles::apply( static fn () => null );

		$this->assertFalse( has_filter( 'wp_theme_json_data_theme', array( CanvasStyles::class, 'theme_origin' ) ) );
		$this->assertFalse( has_filter( 'wp_theme_json_data_user', array( CanvasStyles::class, 'user_origin' ) ) );
		$this->assertStringNotContainsString(
			'var(--cortext-canvas-surface)',
			wp_get_global_stylesheet( array( 'styles' ) )
		);
	}
}
