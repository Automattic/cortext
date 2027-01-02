<?php
/**
 * Updates a site whose index still has the entries an older version left when
 * a property changed type, in a real database.
 *
 * @package Cortext
 */

declare( strict_types=1 );

// phpcs:disable WordPress.DB.DirectDatabaseQuery -- Puts the tables in the state an older version or another request would leave.

namespace Cortext\Tests\Database;

use Cortext\FieldValues\FieldValueIndex;
use PHPUnit\Framework\TestCase;

final class Test_Rebuild_Field_Index extends TestCase {

	use DatabaseDocuments;

	private const HOOK = 'cortext_field_values_auto_rebuild';

	private int $collection_id;
	private int $property;

	/**
	 * Documents by the day they arrive.
	 *
	 * @var array<string,int>
	 */
	private array $documents = array();

	protected function setUp(): void {
		global $wpdb;

		wp_set_current_user( 1 );
		$this->collection_id = self::create_collection( 'Parcels' );
		$this->property      = self::create_property( $this->collection_id, 'Arrives', 'date' );
		foreach ( array( '2026-01-05', '2026-06-20', '2026-12-05' ) as $day ) {
			$this->documents[ $day ] = self::create_row( $this->collection_id, $day, array( $this->property => $day ) );
		}
		$index = new FieldValueIndex();
		$index->flush_pending_sync();

		// Before, changing Text to Date left the entries without their date.
		$wpdb->update(
			$index->table_name(),
			array(
				'value_date'     => null,
				'value_date_end' => null,
			),
			array( 'field_id' => $this->property )
		);
		$state = get_option( 'cortext_field_values_index_state' );
		update_option(
			'cortext_field_values_index_state',
			array(
				'status'          => FieldValueIndex::STATUS_READY,
				'schema'          => 4,
				'install_attempt' => 4,
			) + $state
		);
		wp_clear_scheduled_hook( self::HOOK );
		delete_option( 'cortext_field_values_auto_rebuild_lock' );
	}

	protected function tearDown(): void {
		wp_clear_scheduled_hook( self::HOOK );
	}

	/**
	 * Titles of the documents that arrive after May, latest first.
	 *
	 * @return string[]
	 */
	private function arriving_after_may(): array {
		$rows = self::request(
			'GET',
			'/cortext/v1/rows',
			array(
				'trait'    => $this->collection_id,
				'context'  => 'edit',
				'per_page' => 50,
				'filters'  => array(
					array(
						'field'    => "field-{$this->property}",
						'operator' => 'after',
						'value'    => '2026-05-31',
					),
				),
				'sort'     => array(
					'field'     => "field-{$this->property}",
					'direction' => 'desc',
				),
			)
		);
		$this->assertSame( 200, $rows->get_status(), (string) wp_json_encode( $rows->get_data() ) );
		return array_map( static fn( array $row ): string => $row['title']['raw'], $rows->get_data()['rows'] );
	}

	public function test_update_repairs_old_entries_once_and_filters_stay_right_meanwhile(): void {
		$index = new FieldValueIndex();

		$index->maybe_auto_provision();

		$this->assertNotFalse( wp_next_scheduled( self::HOOK ) );
		$this->assertFalse( $index->can_read() );
		$this->assertSame( array( '2026-12-05', '2026-06-20' ), $this->arriving_after_may() );

		wp_clear_scheduled_hook( self::HOOK );
		$index->run_auto_rebuild();

		$this->assertTrue( $index->can_read(), $index->status()['error'] );
		$this->assertSame( array( '2026-12-05', '2026-06-20' ), $this->arriving_after_may() );
		$this->assertTrue( $index->verify_collection( $this->collection_id )['passed'] );

		$index->maybe_auto_provision();
		$this->assertFalse( wp_next_scheduled( self::HOOK ) );
	}

	public function test_editing_a_document_during_the_rebuild_does_not_fail_it(): void {
		$index  = new FieldValueIndex();
		$row_id = $this->documents['2026-01-05'];
		$index->maybe_auto_provision();

		// Another request saves between writing the collection and checking it,
		// so this one's cache doesn't hear about it.
		$passes = 0;
		$edit   = function ( \WP_Query $query ) use ( &$passes, $index, $row_id ): void {
			global $wpdb;
			$term_id = (int) ( $query->get( 'tax_query' )[0]['terms'][0] ?? 0 );
			if ( \Cortext\Relations::trait_term_id_for_collection( $this->collection_id ) !== $term_id || 2 !== ++$passes ) {
				return;
			}
			$wpdb->query( $wpdb->prepare( "UPDATE {$wpdb->postmeta} SET meta_value = '2026-07-01' WHERE post_id = %d AND meta_key = %s", $row_id, "field-{$this->property}" ) );
			$wpdb->query( $wpdb->prepare( "UPDATE %i SET value_text = '2026-07-01', value_date = '2026-07-01 00:00:00', value_date_end = '2026-07-01 00:00:00' WHERE row_id = %d AND field_id = %d", $index->table_name(), $row_id, $this->property ) );
		};
		add_action( 'pre_get_posts', $edit );
		$index->run_auto_rebuild();
		remove_action( 'pre_get_posts', $edit );

		$this->assertSame( 2, $passes );
		$this->assertTrue( $index->can_read(), $index->status()['error'] );
		$this->assertSame( array( '2026-12-05', '2026-01-05', '2026-06-20' ), $this->arriving_after_may() );
	}

	public function test_check_finds_entries_of_a_document_that_left_the_collection(): void {
		global $wpdb;
		$index = new FieldValueIndex();
		$index->install();
		$index->rebuild_collections( array( $this->collection_id ), true );
		$wpdb->delete( $wpdb->term_relationships, array( 'object_id' => $this->documents['2026-01-05'] ) );

		$result = $index->verify_collection( $this->collection_id );

		$this->assertFalse( $result['passed'] );
		$this->assertSame( 0, $result['missing'] );
		$this->assertSame( 1, $result['extra'] );
	}
}
