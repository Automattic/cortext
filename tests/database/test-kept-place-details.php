<?php
/**
 * Changes a place property to text and back in a real database.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\FieldValues\PlaceValue;
use PHPUnit\Framework\TestCase;

final class Test_Kept_Place_Details extends TestCase {

	use DatabaseDocuments;

	public function test_details_come_back_unless_the_text_changed(): void {
		wp_set_current_user( 1 );
		$collection_id = self::create_collection( 'Restaurants' );
		$where         = self::create_property( $collection_id, 'Where', PlaceValue::TYPE );
		$details       = array(
			PlaceValue::coords_key( $where )  => '40.4165,-3.70256',
			PlaceValue::address_key( $where ) => 'Calle Mayor 1',
		);
		$rows          = array();
		foreach ( array( 'same', 'edited', 'cleared' ) as $name ) {
			$rows[ $name ] = self::create_row( $collection_id, $name, array( $where => 'Casa Lola' ) );
			foreach ( $details as $key => $value ) {
				update_post_meta( $rows[ $name ], $key, $value );
			}
		}

		$this->assertSame( 200, self::request( 'POST', "/cortext/v1/fields/{$where}/convert", array( 'type' => 'text' ) )->get_status() );
		// A version copies the text to a post of its own.
		$revision_id = (int) _wp_put_post_revision( $rows['same'] );
		update_metadata( 'post', $revision_id, "field-{$where}", 'Casa Pepe' );
		update_post_meta( $rows['edited'], "field-{$where}", 'Casa Pepe' );
		delete_post_meta( $rows['cleared'], "field-{$where}" );
		$this->assertSame( 200, self::request( 'POST', "/cortext/v1/fields/{$where}/convert", array( 'type' => PlaceValue::TYPE ) )->get_status() );

		foreach ( $details as $key => $value ) {
			$this->assertSame( $value, get_post_meta( $rows['same'], $key, true ) );
			$this->assertSame( '', get_post_meta( $rows['edited'], $key, true ) );
			$this->assertSame( '', get_post_meta( $rows['cleared'], $key, true ) );
		}
	}
}
