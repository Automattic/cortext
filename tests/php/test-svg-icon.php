<?php
/**
 * Tests for Cortext\PostType\SvgIcon and the `svg` document icon.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Editor\DocumentIconBlock;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\SvgIcon;
use WorDBless\BaseTestCase;

final class Test_Svg_Icon extends BaseTestCase {

	private const NOTION_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="#55534E"><path d="M7.16 1.875c-.97 0-1.535 1.066-1.535 1.94q.001.51.303.904L1.875 16.875z" fill="#55534E"></path></svg>';

	public function test_a_notion_icon_keeps_its_view_box_and_path_but_not_its_fill(): void {
		$this->assertSame(
			array(
				'type'    => 'svg',
				'viewBox' => '0 0 20 20',
				'paths'   => array(
					array( 'd' => 'M7.16 1.875c-.97 0-1.535 1.066-1.535 1.94q.001.51.303.904L1.875 16.875z' ),
				),
			),
			SvgIcon::from_markup( self::NOTION_SVG )
		);
	}

	public function test_only_the_paths_right_inside_the_svg_survive_a_malicious_one(): void {
		$markup = '<?xml version="1.0"?>'
			. '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="alert(1)" style="background:url(javascript:alert(2))">'
			. '<script>alert(3)</script>'
			. '<path d="M1 1h2v2z" fill="#000" onclick="alert(4)" style="fill:red"/>'
			. '<a href="javascript:alert(5)"><path d="M2 2h1v1z"/></a>'
			. '<g><path d="M3 3h1v1z"/></g>'
			. '<use href="javascript:alert(6)"/>'
			. '<style>path{fill:url(javascript:alert(7))}</style>'
			. '<path d="M4 4h1v1z" fill="url(javascript:alert(8))"/>'
			. '<path d="javascript:alert(9)"/>'
			. '<foreignObject><path d="M5 5h1v1z"/><img src="x" onerror="alert(10)"/></foreignObject>'
			. '<path d="M6 6h1v1z"/>'
			. '</svg>';

		$this->assertSame(
			array(
				'type'    => 'svg',
				'viewBox' => '0 0 24 24',
				'paths'   => array(
					array( 'd' => 'M1 1h2v2z' ),
					array( 'd' => 'M4 4h1v1z' ),
				),
			),
			SvgIcon::from_markup( $markup ),
			'Only the data of paths right inside the svg is kept. A foreignObject takes everything after it out of the SVG.'
		);
	}

	public function test_markup_without_a_drawing_gives_nothing(): void {
		$this->assertNull( SvgIcon::from_markup( '{"isNotionError":true}' ) );
		$this->assertNull( SvgIcon::from_markup( '<svg viewBox="0 0 20 20"><script>alert(1)</script></svg>' ) );
		$this->assertNull( SvgIcon::from_markup( '<svg><path d="M1 1h2v2z"/></svg>' ), 'An svg needs a viewBox.' );
		$this->assertNull( SvgIcon::from_markup( '<div><svg viewBox="0 0 20 20"></svg></div><svg viewBox="0 0 20 20"><path d="M1 1z"/></svg>' ), 'Only the first svg counts.' );
	}

	public function test_clean_rejects_what_the_shape_cannot_hold(): void {
		$icon = static fn( array $changes ): array => array_merge(
			array(
				'type'    => 'svg',
				'viewBox' => '0 0 20 20',
				'paths'   => array( array( 'd' => 'M1 1h2v2z' ) ),
			),
			$changes
		);

		$this->assertNotNull( SvgIcon::clean( $icon( array() ) ) );
		$this->assertNull( SvgIcon::clean( $icon( array( 'type' => 'image' ) ) ) );
		$this->assertNull( SvgIcon::clean( $icon( array( 'viewBox' => '0 0 20' ) ) ) );
		$this->assertNull( SvgIcon::clean( $icon( array( 'viewBox' => '0 0 0 20' ) ) ) );
		$this->assertNull( SvgIcon::clean( $icon( array( 'viewBox' => '0 0 20 20" onload="x' ) ) ) );
		$this->assertNull( SvgIcon::clean( $icon( array( 'paths' => array() ) ) ) );
		$this->assertNull( SvgIcon::clean( $icon( array( 'paths' => array( array( 'd' => '"/><script>' ) ) ) ) ) );
		$this->assertNull( SvgIcon::clean( $icon( array( 'paths' => array_fill( 0, 33, array( 'd' => 'M1 1z' ) ) ) ) ) );
		$this->assertSame(
			array( array( 'd' => 'M1 1h2v2z' ) ),
			SvgIcon::clean( $icon( array( 'paths' => array( array( 'd' => 'M1 1h2v2z', 'fill' => '#fff' ) ) ) ) )['paths'],
			'A fill is dropped: the color comes from the palette.'
		);
		$this->assertSame( 'blue', SvgIcon::clean( $icon( array( 'color' => 'blue' ) ) )['color'] );
		$this->assertArrayNotHasKey( 'color', SvgIcon::clean( $icon( array( 'color' => '#337ea9' ) ) ), 'Only palette names are colors.' );
		$this->assertArrayNotHasKey( 'color', SvgIcon::clean( $icon( array( 'color' => 'url(javascript:alert(1))' ) ) ) );
		$this->assertSame( '0 0 20 20', SvgIcon::clean( $icon( array( 'viewBox' => ' 0,0 20  20 ' ) ) )['viewBox'] );
	}

	public function test_the_document_icon_meta_takes_an_svg_and_nothing_extra(): void {
		$this->assertSame(
			'{"type":"svg","viewBox":"0 0 20 20","paths":[{"d":"M1 1h2v2z"}],"color":"red"}',
			DocumentIdentity::sanitize( '{"type":"svg","viewBox":"0 0 20 20","markup":"<script>","paths":[{"d":"M1 1h2v2z","fill":"#fff","onload":"x"}],"color":"red"}' )
		);
		$this->assertSame( '', DocumentIdentity::sanitize( '{"type":"svg","markup":"<svg viewBox=\"0 0 20 20\"></svg>"}' ) );
	}

	public function test_the_icon_prints_as_an_inline_svg_in_its_color(): void {
		$svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" focusable="false"><path d="M1 1h2v2z"/><path d="M3 3z"/></svg>';
		$icon = array(
			'type'    => 'svg',
			'viewBox' => '0 0 20 20',
			'paths'   => array( array( 'd' => 'M1 1h2v2z' ), array( 'd' => 'M3 3z' ) ),
		);

		$this->assertSame(
			'<span class="cortext-document-icon cortext-document-icon--svg" aria-hidden="true">' . $svg . '</span>',
			DocumentIconBlock::icon_markup( $icon ),
			'Without a color, the icon takes the color of the text.'
		);
		$this->assertSame(
			'<span class="cortext-document-icon cortext-document-icon--svg" style="color:#3b82f6" aria-hidden="true">' . $svg . '</span>',
			DocumentIconBlock::icon_markup( $icon + array( 'color' => 'blue' ) )
		);
		$this->assertSame(
			'',
			DocumentIconBlock::icon_markup(
				array(
					'type'    => 'svg',
					'viewBox' => '0 0 20 20',
					'paths'   => array( array( 'd' => '"><script>alert(1)</script>' ) ),
				)
			),
			'A stored value is checked again when printed.'
		);
	}
}
