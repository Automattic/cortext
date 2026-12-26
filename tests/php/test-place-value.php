<?php
/**
 * Tests for Cortext\FieldValues\PlaceValue.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\FieldValues\PlaceValue;
use WorDBless\BaseTestCase;

final class Test_Place_Value extends BaseTestCase {

	public function test_coords_keys_round_trip_to_their_field(): void {
		$this->assertSame( 'place-coords-12', PlaceValue::coords_key( 12 ) );
		$this->assertSame( 12, PlaceValue::field_id_for_key( 'place-coords-12' ) );
		$this->assertSame( 'place-address-12', PlaceValue::address_key( 12 ) );
		$this->assertSame( 12, PlaceValue::field_id_for_key( 'place-address-12' ) );
		$this->assertSame( 0, PlaceValue::field_id_for_key( 'field-12' ) );
		$this->assertSame( 0, PlaceValue::field_id_for_key( 'place-coords-0' ) );
		$this->assertSame( 0, PlaceValue::field_id_for_key( 'place-coords-12x' ) );
	}

	/**
	 * @dataProvider provide_coords
	 *
	 * @param mixed  $raw      Raw value.
	 * @param string $expected Stored value.
	 */
	public function test_coords_are_normalized( mixed $raw, string $expected ): void {
		$this->assertSame( $expected, PlaceValue::normalize_coords( $raw ) );
	}

	/**
	 * @return array<string, array{0: mixed, 1: string}>
	 */
	public static function provide_coords(): array {
		return array(
			'plain'           => array( '40.4168,-3.7038', '40.4168,-3.7038' ),
			'spaces'          => array( ' 40.4168 , -3.7038 ', '40.4168,-3.7038' ),
			'rounded'         => array( '40.416775123,-3.70379', '40.4167751,-3.70379' ),
			'whole numbers'   => array( '10,-0.00000001', '10,0' ),
			'edges'           => array( '-90,180', '-90,180' ),
			'latitude range'  => array( '90.1,0', '' ),
			'longitude range' => array( '0,-180.5', '' ),
			'one number'      => array( '40.4168', '' ),
			'three numbers'   => array( '1,2,3', '' ),
			'words'           => array( 'Madrid', '' ),
			'empty'           => array( '', '' ),
			'not a string'    => array( array( 40, -3 ), '' ),
		);
	}
}
