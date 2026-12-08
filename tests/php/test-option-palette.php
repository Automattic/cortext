<?php
/**
 * Tests for Cortext\OptionPalette.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\OptionPalette;
use WorDBless\BaseTestCase;

final class Test_Option_Palette extends BaseTestCase {

	/**
	 * Colors land on the nearest option color.
	 *
	 * @dataProvider colors
	 *
	 * @param string $hex   Color.
	 * @param string $color Option color.
	 */
	public function test_colors_map_to_the_nearest_palette_name( string $hex, string $color ): void {
		$this->assertSame( $color, OptionPalette::nearest( $hex ) );
	}

	public static function colors(): array {
		return array(
			'bug red'        => array( 'd73a4a', 'red' ),
			'enhancement'    => array( 'a2eeef', 'blue' ),
			'documentation'  => array( '0075ca', 'blue' ),
			'good first'     => array( '7057ff', 'purple' ),
			'help wanted'    => array( '008672', 'green' ),
			'wontfix white'  => array( 'ffffff', 'default' ),
			'duplicate gray' => array( 'cfd3d7', 'gray' ),
			'yellow'         => array( 'fbca04', 'yellow' ),
			'orange'         => array( 'e99695', 'red' ),
			'brown'          => array( '5f3a10', 'brown' ),
			'with a hash'    => array( '#f2994a', 'orange' ),
			'not a color'    => array( 'nope', 'default' ),
		);
	}
}
