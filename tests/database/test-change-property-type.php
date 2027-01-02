<?php
/**
 * Changes a property's type in a real database, then filters and sorts by it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\Documents;
use Cortext\FieldValues\FieldValueIndex;
use PHPUnit\Framework\TestCase;

final class Test_Change_Property_Type extends TestCase {

	use DatabaseDocuments;

	protected function setUp(): void {
		wp_set_current_user( 1 );
	}

	/**
	 * Values, a type to change to, and a filter that only the new type has.
	 */
	public static function changes(): array {
		$weights = array( '5', '20', '45', '12 kg', '1,5', '' );
		return array(
			'number'   => array(
				'text',
				$weights,
				'number',
				array(
					'operator' => 'lessThan',
					'value'    => 30,
				),
				array( '5', '20' ),
			),
			'date'     => array(
				'text',
				array( '2026-01-05', '2026-12-05', 'soon' ),
				'date',
				array(
					'operator' => 'after',
					'value'    => '2026-06-01',
				),
				array( '2026-12-05' ),
			),
			'checkbox' => array( 'text', array( '1', 'red' ), 'checkbox', array( 'operator' => 'isChecked' ), array( '1' ) ),
			'text'     => array(
				'number',
				array( '5', '20', '45' ),
				'text',
				array(
					'operator' => 'contains',
					'value'    => '5',
				),
				array( '5', '45' ),
			),
		);
	}

	/**
	 * Uses the property's new type right after changing it.
	 *
	 * @dataProvider changes
	 *
	 * @param string   $from   Type the property has.
	 * @param string[] $values One document each, titled with its value.
	 * @param string   $to     Type it changes to.
	 * @param array    $filter Operator and value.
	 * @param string[] $found  Titles the filter finds, in the property's order.
	 */
	public function test_filters_and_sorts_use_the_new_type_right_away( string $from, array $values, string $to, array $filter, array $found ): void {
		$collection_id = self::create_collection( 'Parcels' );
		$property      = self::create_property( $collection_id, 'Weight', $from );
		foreach ( $values as $value ) {
			self::create_row( $collection_id, $value, array( $property => $value ) );
		}
		self::create_row( $collection_id, 'In the trash', array( $property => '7' ), 'trash' );
		self::create_row( $collection_id, 'Archived', array( $property => '8' ), Documents::STATUS_ARCHIVED );
		$index = new FieldValueIndex();
		$index->flush_pending_sync();
		$index->rebuild_collections( array( $collection_id ), true );

		$changed = self::request( 'POST', "/cortext/v1/fields/{$property}/convert", array( 'type' => $to ) );

		$this->assertSame( 200, $changed->get_status(), (string) wp_json_encode( $changed->get_data() ) );
		$this->assertTrue( $index->can_read() );
		$rows = self::request(
			'GET',
			'/cortext/v1/rows',
			array(
				'trait'    => $collection_id,
				'context'  => 'edit',
				'per_page' => 50,
				'filters'  => array( array( 'field' => "field-{$property}" ) + $filter ),
				'sort'     => array(
					'field'     => "field-{$property}",
					'direction' => 'asc',
				),
			)
		);
		$this->assertSame( 200, $rows->get_status(), (string) wp_json_encode( $rows->get_data() ) );
		$titles = array_map( static fn( array $row ): string => $row['title']['raw'], $rows->get_data()['rows'] );
		if ( 'text' === $to ) {
			sort( $titles, SORT_NUMERIC );
		}
		$this->assertSame( $found, $titles );
		$verified = $index->verify_collection( $collection_id );
		$this->assertTrue( $verified['passed'], (string) wp_json_encode( $verified ) );
	}
}
