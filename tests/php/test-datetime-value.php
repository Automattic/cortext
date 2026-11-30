<?php
/**
 * Tests for Cortext\FieldValues\DateTimeValue.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\FieldValues\DateTimeValue;
use WorDBless\BaseTestCase;

final class Test_DateTime_Value extends BaseTestCase {

	/**
	 * Normalizes each kind of datetime text.
	 *
	 * @dataProvider values
	 *
	 * @param string      $input    Stored or submitted text.
	 * @param string|null $expected Normalized value.
	 */
	public function test_normalize( string $input, ?string $expected ): void {
		$this->assertSame( $expected, DateTimeValue::normalize( $input ) );
	}

	public static function values(): array {
		return array(
			'wall-clock time keeps its time'    => array( '2026-06-02T10:00:00', '2026-06-02T10:00:00' ),
			'wall-clock time without seconds'   => array( '2026-06-02T10:00', '2026-06-02T10:00:00' ),
			'date only is midnight'             => array( '2026-06-02', '2026-06-02T00:00:00' ),
			'UTC moment stays in UTC'           => array( '2026-06-02T10:00:00Z', '2026-06-02T10:00:00+00:00' ),
			'moment with an offset becomes UTC' => array( '2026-06-02T10:00:00+02:00', '2026-06-02T08:00:00+00:00' ),
			'compact offset becomes UTC'        => array( '2026-06-02T10:00:00-0300', '2026-06-02T13:00:00+00:00' ),
			'empty text'                        => array( '  ', null ),
			'text that is not a date'           => array( 'soon', null ),
		);
	}
}
