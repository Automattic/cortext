<?php
/**
 * Tests for Cortext field-value indexing.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents;
use Cortext\FieldValues\FieldValueIndex;
use Cortext\FieldValues\FieldValueStore;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Post;

final class Test_Field_Value_Index extends BaseTestCase {

	use InMemoryTermStore;

	private ?\Closure $query_capture = null;

	/**
	 * Filters added by a test, removed in tear_down.
	 *
	 * @var array<int, array{0: string, 1: \Closure}>
	 */
	private array $test_filters = array();

	public function set_up(): void {
		parent::set_up();
		FieldValueIndex::flush_runtime_caches();
		// Run as a front-end request; an admin screen set by another test
		// would make is_admin() true.
		unset( $GLOBALS['current_screen'] );
		$this->install_in_memory_term_store();
	}

	public function tear_down(): void {
		FieldValueIndex::resume_sync();
		FieldValueIndex::flush_runtime_caches();
		delete_option( 'cortext_field_values_index_enabled' );
		delete_option( 'cortext_field_values_index_state' );
		delete_option( 'cortext_field_values_auto_rebuild_lock' );
		wp_clear_scheduled_hook( 'cortext_field_values_auto_rebuild' );
		remove_all_filters( 'cortext_field_values_index_enabled' );
		remove_all_filters( 'wordbless_wpdb_delete' );
		remove_all_filters( 'wordbless_wpdb_replace' );
		if ( $this->query_capture ) {
			remove_filter( 'wordbless_wpdb_query_results', $this->query_capture );
		}
		foreach ( $this->test_filters as [ $hook, $callback ] ) {
			remove_filter( $hook, $callback, 10 );
		}
		$this->test_filters = array();
		delete_option( 'cortext_field_values_index_status' );
		delete_option( 'cortext_field_values_schema_version' );
		delete_option( 'cortext_field_values_disabled_since' );
		$this->uninstall_in_memory_term_store();
		parent::tear_down();
	}

	public function test_normalizes_scalar_values_for_index_columns(): void {
		$index = new FieldValueIndex();

		$number = $index->normalized_value_rows( 10, 'number', '42.50' );
		$date   = $index->normalized_value_rows( 11, 'date', '2026-05-23' );
		$text   = $index->normalized_value_rows( 12, 'text', str_repeat( 'a', 220 ) );

		$this->assertSame( 42.5, $number[0]['value_number'] );
		$this->assertSame( '42.50', $number[0]['value_text'] );
		$this->assertSame( '2026-05-23 00:00:00', $date[0]['value_date'] );
		$this->assertSame( 191, strlen( $text[0]['value_text'] ) );
		$this->assertSame( 220, $text[0]['value_text_length'] );
	}

	public function test_truncates_multibyte_text_to_whole_characters(): void {
		$index = new FieldValueIndex();

		$rows = $index->normalized_value_rows( 12, 'text', str_repeat( 'ñ', 200 ) );

		$this->assertTrue( mb_check_encoding( $rows[0]['value_text'], 'UTF-8' ) );
		$this->assertSame( 191, mb_strlen( $rows[0]['value_text'], 'UTF-8' ) );
		$this->assertSame( 400, $rows[0]['value_text_length'] );
	}

	/**
	 * @dataProvider provide_numbers_rounded_by_the_decimal_column
	 */
	public function test_verification_matches_numbers_at_the_column_scale( float $computed, string $stored ): void {
		$index  = new FieldValueIndex();
		$method = new \ReflectionMethod( $index, 'signature' );
		$method->setAccessible( true );
		$row = array(
			'row_id'        => 1,
			'collection_id' => 2,
			'field_id'      => 3,
			'value_seq'     => 0,
			'value_text'    => (string) $computed,
			'value_date'    => null,
			'post_status'   => 'private',
		);

		$this->assertSame(
			$method->invoke( $index, array( 'value_number' => $computed ) + $row ),
			$method->invoke( $index, array( 'value_number' => $stored ) + $row )
		);
	}

	public static function provide_numbers_rounded_by_the_decimal_column(): array {
		return array(
			'more than six decimals'        => array( 0.1234567, '0.123457' ),
			'tiny negative rounds to zero' => array( -0.0000001, '0.000000' ),
			'whole number'                  => array( 42.0, '42.000000' ),
		);
	}

	public function test_indexes_datetimes_as_utc_moments(): void {
		update_option( 'timezone_string', 'Europe/Madrid' );
		$index = new FieldValueIndex();

		$site_time = $index->normalized_value_rows( 10, 'datetime', '2026-06-02T11:00:00' );
		$moment    = $index->normalized_value_rows( 11, 'datetime', '2026-06-02T09:00:00+00:00' );
		delete_option( 'timezone_string' );

		$this->assertSame( '2026-06-02 09:00:00', $site_time[0]['value_date'] );
		$this->assertSame( '2026-06-02 09:00:00', $moment[0]['value_date'] );
	}

	public function test_date_ranges_index_their_start_and_end(): void {
		$index = new FieldValueIndex();

		$single   = $index->normalized_value_rows( 11, 'date', '2026-05-23' );
		$range    = $index->normalized_value_rows( 11, 'date', '2026-05-23/2026-06-02' );
		$datetime = $index->normalized_value_rows( 12, 'datetime', '2026-05-23T10:00:00+00:00/2026-05-23T18:30:00+00:00' );

		$this->assertSame( '2026-05-23 00:00:00', $single[0]['value_date_end'] );
		$this->assertSame( '2026-05-23 00:00:00', $range[0]['value_date'] );
		$this->assertSame( '2026-06-02 00:00:00', $range[0]['value_date_end'] );
		$this->assertSame( '2026-05-23/2026-06-02', $range[0]['value_text'] );
		$this->assertSame( '2026-05-23 10:00:00', $datetime[0]['value_date'] );
		$this->assertSame( '2026-05-23 18:30:00', $datetime[0]['value_date_end'] );
	}

	public function test_formula_values_are_indexed_by_result_type(): void {
		$index = new FieldValueIndex();

		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'private',
				'post_title'  => 'Total',
				'meta_input'  => array(
					'type'                => 'formula',
					'formula_result_type' => 'number',
				),
			)
		);
		$row_id   = (int) wp_insert_post(
			array(
				'post_type'   => 'post',
				'post_status' => 'private',
				'post_title'  => 'Invoice A',
				'meta_input'  => array(
					Relations::meta_key( $field_id ) => '42.5',
				),
			)
		);

		$method = new \ReflectionMethod( $index, 'index_rows_for_row_field' );
		$method->setAccessible( true );
		$rows = $method->invoke( $index, $row_id, $field_id, 123 );

		$this->assertCount( 1, $rows );
		$this->assertSame( 123, $rows[0]['collection_id'] );
		$this->assertSame( $field_id, $rows[0]['field_id'] );
		$this->assertSame( '42.5', $rows[0]['value_text'] );
		$this->assertSame( 42.5, $rows[0]['value_number'] );
		$this->assertNull( $rows[0]['value_date'] );
	}

	public function test_normalizes_multivalue_rows_with_stable_sequence(): void {
		$index = new FieldValueIndex();

		$rows = $index->normalized_value_rows( 10, 'multiselect', array( 'alpha', '', 'beta' ) );

		$this->assertCount( 2, $rows );
		$this->assertSame( 0, $rows[0]['value_seq'] );
		$this->assertSame( 'alpha', $rows[0]['value_text'] );
		$this->assertSame( 1, $rows[1]['value_seq'] );
		$this->assertSame( 'beta', $rows[1]['value_text'] );
	}

	public function test_field_value_store_writes_files_in_order_without_duplicates(): void {
		$row_id   = 124;
		$field_id = 457;
		$key      = Relations::meta_key( $field_id );
		$store    = new FieldValueStore();

		$store->write_value( $row_id, $field_id, 'files', array( 9, '7', 9, 0 ) );
		$this->assertSame( array( 9, 7 ), array_map( 'intval', get_post_meta( $row_id, $key, false ) ) );

		$store->write_value( $row_id, $field_id, 'files', array( 7, 9 ) );
		$this->assertSame( array( 7, 9 ), array_map( 'intval', get_post_meta( $row_id, $key, false ) ) );
	}

	public function test_field_value_store_keeps_postmeta_as_source_of_truth(): void {
		$row_id   = 123;
		$field_id = 456;
		$key      = Relations::meta_key( $field_id );
		$store    = new FieldValueStore();

		$store->write_value( $row_id, $field_id, 'multiselect', array( 'alpha', 'beta' ) );
		$this->assertSame( array( 'alpha', 'beta' ), get_post_meta( $row_id, $key, false ) );

		$store->write_value( $row_id, $field_id, 'number', '12.75' );
		$this->assertSame( 12.75, get_post_meta( $row_id, $key, true ) );
	}

	public function test_pending_meta_sync_coalesces_repeated_row_field_changes(): void {
		$index      = new FieldValueIndex();
		$reflection = new \ReflectionClass( FieldValueIndex::class );

		update_option(
			'cortext_field_values_index_state',
			array(
				'status' => FieldValueIndex::STATUS_READY,
				'schema' => FieldValueIndex::SCHEMA_VERSION,
			)
		);

		$table_cache = $reflection->getProperty( 'table_exists_cache' );
		$table_cache->setAccessible( true );
		$table_cache->setValue( null, array( $index->table_name() => true ) );

		$index->sync_meta_change( 1, 101, Relations::meta_key( 202 ), '1' );
		$index->sync_meta_change( 2, 101, Relations::meta_key( 202 ), '2' );

		$pending_property = $reflection->getProperty( 'pending_row_fields' );
		$pending_property->setAccessible( true );
		$pending = $pending_property->getValue();

		$this->assertCount( 1, $pending );
		$this->assertSame(
			array(
				'row_id'   => 101,
				'field_id' => 202,
			),
			$pending['101:202']
		);
	}

	public function test_registers_status_sync_for_every_post_status_transition(): void {
		$index = new FieldValueIndex();

		$index->register();

		$this->assertSame( 20, has_action( 'transition_post_status', array( $index, 'sync_row_status' ) ) );
		$this->assertFalse( has_action( 'wp_trash_post', array( $index, 'sync_row_status' ) ) );
		$this->assertFalse( has_action( 'untrashed_post', array( $index, 'sync_row_status' ) ) );
		remove_action( 'transition_post_status', array( $index, 'sync_row_status' ), 20 );
	}

	public function test_status_transition_updates_indexed_row_status(): void {
		$index      = new FieldValueIndex();
		$reflection = new \ReflectionClass( FieldValueIndex::class );

		update_option(
			'cortext_field_values_index_state',
			array(
				'status' => FieldValueIndex::STATUS_READY,
				'schema' => FieldValueIndex::SCHEMA_VERSION,
			)
		);

		$table_cache = $reflection->getProperty( 'table_exists_cache' );
		$table_cache->setAccessible( true );
		$table_cache->setValue( null, array( $index->table_name() => true ) );

		$collection_cache = $reflection->getProperty( 'collection_id_by_row_cache' );
		$collection_cache->setAccessible( true );
		$collection_cache->setValue( null, array( 101 => 202 ) );

		$updates = array();
		$capture = static function ( $result, $table, $data, $where ) use ( &$updates, $index ) {
			if ( $index->table_name() === $table ) {
				$updates[] = array(
					'data'  => $data,
					'where' => $where,
				);
				return 1;
			}
			return $result;
		};
		add_filter( 'wordbless_wpdb_update', $capture, 10, 4 );

		$index->register();
		do_action(
			'transition_post_status',
			Documents::STATUS_ARCHIVED,
			'private',
			new WP_Post(
				(object) array(
					'ID'          => 101,
					'post_type'   => Document::POST_TYPE,
					'post_status' => Documents::STATUS_ARCHIVED,
				)
			)
		);
		remove_action( 'transition_post_status', array( $index, 'sync_row_status' ), 20 );
		remove_filter( 'wordbless_wpdb_update', $capture, 10 );

		$this->assertSame(
			array(
				array(
					'data'  => array( 'post_status' => Documents::STATUS_ARCHIVED ),
					'where' => array( 'row_id' => 101 ),
				),
			),
			$updates
		);
	}

	public function test_ready_index_with_old_schema_cannot_read(): void {
		$index      = new FieldValueIndex();
		$reflection = new \ReflectionClass( FieldValueIndex::class );

		update_option(
			'cortext_field_values_index_state',
			array(
				'status' => FieldValueIndex::STATUS_READY,
				'schema' => 1,
			)
		);

		$table_cache = $reflection->getProperty( 'table_exists_cache' );
		$table_cache->setAccessible( true );
		$table_cache->setValue( null, array( $index->table_name() => true ) );

		$this->assertFalse( $index->can_read() );
	}

	public function test_schema_upgrade_marks_previously_ready_index_stale(): void {
		$index  = new FieldValueIndex();
		$method = new \ReflectionMethod( $index, 'set_post_install_status' );
		$method->setAccessible( true );

		$method->invoke( $index, 2, FieldValueIndex::STATUS_READY );

		$this->assertSame( FieldValueIndex::STATUS_STALE, $index->status()['status'] );
	}

	public function test_same_schema_install_preserves_ready_index(): void {
		$index  = new FieldValueIndex();
		$method = new \ReflectionMethod( $index, 'set_post_install_status' );
		$method->setAccessible( true );

		$method->invoke( $index, FieldValueIndex::SCHEMA_VERSION, FieldValueIndex::STATUS_READY );

		$this->assertSame( FieldValueIndex::STATUS_READY, $index->status()['status'] );
	}

	public function test_index_can_be_disabled_with_option_and_filter(): void {
		$index = new FieldValueIndex();

		$this->assertTrue( $index->is_enabled() );

		update_option( 'cortext_field_values_index_enabled', '0', false );
		$this->assertFalse( $index->is_enabled() );
		$this->assertSame( FieldValueIndex::STATUS_DISABLED, $index->status()['status'] );

		update_option( 'cortext_field_values_index_enabled', '1', false );
		add_filter( 'cortext_field_values_index_enabled', '__return_false' );
		$this->assertFalse( $index->is_enabled() );
	}

	public function test_disabled_index_records_that_reenabling_needs_rebuild(): void {
		$index = new FieldValueIndex();

		update_option( 'cortext_field_values_index_enabled', '0', false );
		$index->maybe_auto_provision();

		$this->assertGreaterThan( 0, $index->status()['disabledSince'] );
		$this->assertSame( FieldValueIndex::STATUS_DISABLED, $index->status()['status'] );
	}

	public function test_ready_index_skips_the_table_check_on_normal_requests(): void {
		$index = new FieldValueIndex();
		$this->set_index_state( FieldValueIndex::STATUS_READY );

		$queries = $this->capture_queries();
		$index->maybe_auto_provision();

		$this->assertTrue( $index->can_read() );
		$this->assertSame( array(), $queries->getArrayCopy() );
		$this->assertFalse( wp_next_scheduled( 'cortext_field_values_auto_rebuild' ) );
	}

	public function test_legacy_state_options_are_copied_into_the_state_option(): void {
		update_option( 'cortext_field_values_index_status', FieldValueIndex::STATUS_READY, false );
		update_option( 'cortext_field_values_schema_version', 4, false );
		update_option( 'cortext_field_values_disabled_since', 123, false );

		$status = ( new FieldValueIndex() )->status();

		$this->assertSame( FieldValueIndex::STATUS_READY, $status['status'] );
		$this->assertSame( 4, $status['schemaVersion'] );
		$this->assertSame( 123, $status['disabledSince'] );
		$this->assertSame( FieldValueIndex::STATUS_READY, get_option( 'cortext_field_values_index_state' )['status'] );
		// A concurrent first request must still find every old value.
		$this->assertSame( FieldValueIndex::STATUS_READY, get_option( 'cortext_field_values_index_status' ) );
	}

	public function test_failed_write_to_a_missing_table_lets_the_next_request_reinstall(): void {
		$index = new FieldValueIndex();
		$this->set_index_state( FieldValueIndex::STATUS_READY );
		add_filter( 'wordbless_wpdb_replace', static fn() => false );

		$queries = $this->capture_queries();
		$index->index_known_value( 101, 202, 'text', 'Hello', 303, 'private' );

		$status = $index->status();
		$this->assertSame( FieldValueIndex::STATUS_UNAVAILABLE, $status['status'] );
		$this->assertSame( 0, $status['schemaVersion'] );
		$this->assertSame( 0, $status['installAttemptedVersion'] );
		$table_checks = array_filter(
			$queries->getArrayCopy(),
			static fn( string $query ): bool => str_starts_with( $query, 'SHOW TABLES' )
		);
		$this->assertCount( 1, $table_checks );
	}

	public function test_auto_rebuild_returns_early_when_the_index_is_ready(): void {
		$index = new FieldValueIndex();
		$this->set_index_state( FieldValueIndex::STATUS_READY );
		$this->trust_table_exists( $index );

		$index->run_auto_rebuild();

		$this->assertFalse( get_option( 'cortext_field_values_auto_rebuild_lock' ) );
		$this->assertSame( FieldValueIndex::STATUS_READY, $index->status()['status'] );
	}

	public function test_no_rebuild_is_scheduled_while_one_holds_the_lock(): void {
		$index = new FieldValueIndex();
		$this->set_index_state( FieldValueIndex::STATUS_SYNCING );
		$this->trust_table_exists( $index );
		update_option( 'cortext_field_values_auto_rebuild_lock', time(), false );

		$index->maybe_auto_provision();

		$this->assertFalse( wp_next_scheduled( 'cortext_field_values_auto_rebuild' ) );
	}

	public function test_failing_auto_rebuild_backs_off_then_stops_at_the_cap(): void {
		$index = new FieldValueIndex();
		$this->set_index_state( FieldValueIndex::STATUS_STALE );
		$this->fake_index_table();
		$this->fake_collections( array( $this->create_collection( false ) ) );

		$delays = array();
		for ( $attempt = 1; $attempt <= 3; $attempt++ ) {
			$index->run_auto_rebuild();

			$next = wp_next_scheduled( 'cortext_field_values_auto_rebuild' );
			if ( false !== $next ) {
				$delays[] = $next - time();
			}
			wp_clear_scheduled_hook( 'cortext_field_values_auto_rebuild' );
		}

		$this->assertCount( 2, $delays );
		$this->assertEqualsWithDelta( 5 * MINUTE_IN_SECONDS, $delays[0], 2 );
		$this->assertEqualsWithDelta( 20 * MINUTE_IN_SECONDS, $delays[1], 2 );
		$this->assertSame( 3, $index->status()['autoRebuildFailures'] );

		// At the cap, neither a request nor a leftover event starts another run.
		$index->maybe_auto_provision();
		$this->assertFalse( wp_next_scheduled( 'cortext_field_values_auto_rebuild' ) );
		$index->run_auto_rebuild();
		$status = $index->status();
		$this->assertSame( 3, $status['autoRebuildFailures'] );
		$this->assertSame( FieldValueIndex::STATUS_STALE, $status['status'] );
		$this->assertSame( 'Collection mirror term is not registered.', $status['error'] );
	}

	public function test_failed_verification_counts_as_a_failure(): void {
		$index         = new FieldValueIndex();
		$collection_id = $this->create_collection( true );
		$this->set_index_state( FieldValueIndex::STATUS_STALE );
		$this->fake_index_table(
			array(
				array(
					'row_id'        => 999,
					'collection_id' => $collection_id,
					'field_id'      => 1,
					'value_seq'     => 0,
					'post_status'   => 'private',
				),
			)
		);
		$this->fake_collections( array( $collection_id ) );

		$index->run_auto_rebuild();

		$status = $index->status();
		$this->assertSame( FieldValueIndex::STATUS_STALE, $status['status'] );
		$this->assertStringContainsString( (string) $collection_id, $status['error'] );
		$this->assertSame( 1, $status['autoRebuildFailures'] );
		$this->assertEqualsWithDelta( time() + 5 * MINUTE_IN_SECONDS, wp_next_scheduled( 'cortext_field_values_auto_rebuild' ), 2 );
		$this->assertFalse( get_option( 'cortext_field_values_auto_rebuild_lock' ) );
	}

	public function test_thrown_exception_counts_as_a_failure(): void {
		$index = new FieldValueIndex();
		$this->set_index_state( FieldValueIndex::STATUS_STALE );
		$this->fake_index_table();
		$this->fake_collections( array( $this->create_collection( false ) ) );

		$index->run_auto_rebuild();

		$status = $index->status();
		$this->assertSame( FieldValueIndex::STATUS_STALE, $status['status'] );
		$this->assertSame( 'Collection mirror term is not registered.', $status['error'] );
		$this->assertSame( 1, $status['autoRebuildFailures'] );
		$this->assertNotFalse( wp_next_scheduled( 'cortext_field_values_auto_rebuild' ) );
		$this->assertFalse( get_option( 'cortext_field_values_auto_rebuild_lock' ) );
	}

	public function test_rebuild_killed_mid_run_is_retried_after_its_lock_expires(): void {
		$index = new FieldValueIndex();
		// What a run killed by a time limit leaves: its attempt counted, the
		// status still syncing and the lock never released.
		$this->set_index_state( FieldValueIndex::STATUS_SYNCING, array( 'failures' => 1 ) );
		update_option( 'cortext_field_values_auto_rebuild_lock', time() - 16 * MINUTE_IN_SECONDS, false );
		$this->fake_index_table();
		$this->fake_collections( array() );

		$index->maybe_auto_provision();
		$this->assertEqualsWithDelta( time() + 5 * MINUTE_IN_SECONDS, wp_next_scheduled( 'cortext_field_values_auto_rebuild' ), 2 );

		$failures_when_work_starts = null;
		$this->add_test_filter(
			'pre_update_option_cortext_field_values_index_state',
			static function ( $value ) use ( &$failures_when_work_starts ) {
				if ( null === $failures_when_work_starts && FieldValueIndex::STATUS_INSTALLING === ( $value['status'] ?? '' ) ) {
					$failures_when_work_starts = $value['failures'];
				}
				return $value;
			}
		);

		$index->run_auto_rebuild();

		// The attempt is counted before any work, so a run killed again
		// still moves toward the cap.
		$this->assertSame( 2, $failures_when_work_starts );
		$status = $index->status();
		$this->assertSame( FieldValueIndex::STATUS_READY, $status['status'] );
		$this->assertSame( 0, $status['autoRebuildFailures'] );
	}

	public function test_complete_rebuild_reports_ready_once_after_the_last_collection(): void {
		$index          = new FieldValueIndex();
		$collection_ids = array( $this->create_collection( true ), $this->create_collection( true ) );
		$this->set_index_state( FieldValueIndex::STATUS_STALE );
		$this->fake_index_table();
		$this->fake_collections( array() );
		$statuses = $this->capture_statuses();

		$index->rebuild_collections( $collection_ids, true );

		$this->assertSame(
			array( FieldValueIndex::STATUS_INSTALLING, FieldValueIndex::STATUS_STALE, FieldValueIndex::STATUS_SYNCING, FieldValueIndex::STATUS_READY ),
			$statuses->getArrayCopy()
		);
	}

	public function test_partial_rebuild_keeps_the_status_it_found(): void {
		$index = new FieldValueIndex();
		$this->set_index_state( FieldValueIndex::STATUS_STALE );
		$this->fake_index_table();
		$this->fake_collections( array() );

		$index->rebuild_collections( array( $this->create_collection( true ) ), false );

		$this->assertSame( FieldValueIndex::STATUS_STALE, $index->status()['status'] );
	}

	public function test_rebuild_that_throws_leaves_the_index_stale(): void {
		$index = new FieldValueIndex();
		$this->set_index_state( FieldValueIndex::STATUS_READY );
		$this->fake_index_table();
		$this->fake_collections( array() );

		try {
			$index->rebuild_collections( array( $this->create_collection( false ) ), true );
			$this->fail( 'The rebuild should throw.' );
		} catch ( \RuntimeException $exception ) {
			$this->assertSame( 'Collection mirror term is not registered.', $exception->getMessage() );
		}

		$this->assertSame( FieldValueIndex::STATUS_STALE, $index->status()['status'] );
	}

	public function test_install_over_a_missing_table_comes_back_stale(): void {
		$index = new FieldValueIndex();
		$this->set_index_state( FieldValueIndex::STATUS_READY );
		$this->fake_index_table( array(), false );

		$this->assertTrue( $index->install() );
		$this->assertSame( FieldValueIndex::STATUS_STALE, $index->status()['status'] );
	}

	public function test_plugin_update_resets_the_failure_count(): void {
		$index = new FieldValueIndex();
		$this->set_index_state(
			FieldValueIndex::STATUS_STALE,
			array(
				'failures' => 3,
				'version'  => 'older',
			)
		);
		$this->fake_index_table();

		$index->maybe_auto_provision();

		$this->assertSame( 0, $index->status()['autoRebuildFailures'] );
		$this->assertNotFalse( wp_next_scheduled( 'cortext_field_values_auto_rebuild' ) );
	}

	public function test_empty_enabled_option_disables_the_index(): void {
		// update_option( ..., false ) is read back from the database as ''.
		update_option( 'cortext_field_values_index_enabled', '', false );

		$this->assertFalse( ( new FieldValueIndex() )->is_enabled() );
	}

	public function test_shared_field_is_indexed_for_every_collection_membership(): void {
		[ $index, $row_id, $field_id, $collection_ids ] = $this->shared_field_fixture( 'text' );

		$written = array();
		add_filter(
			'wordbless_wpdb_replace',
			static function ( $result, string $table, array $data ) use ( &$written, $index ) {
				if ( $index->table_name() === $table ) {
					$written[] = $data;
					return 1;
				}
				return $result;
			},
			10,
			3
		);

		$count = $index->index_known_value( $row_id, $field_id, 'text', 'shared' );

		$this->assertSame( 2, $count );
		$written_collection_ids = array_map( static fn( array $row ): int => (int) $row['collection_id'], $written );
		sort( $written_collection_ids );
		sort( $collection_ids );
		$this->assertSame( $collection_ids, $written_collection_ids );
	}

	public function test_shared_field_deletes_are_scoped_to_each_collection(): void {
		[ $index, $row_id, $field_id, $collection_ids ] = $this->shared_field_fixture( 'multiselect' );

		$deleted = array();
		add_filter(
			'wordbless_wpdb_delete',
			static function ( $result, string $table, array $where ) use ( &$deleted, $index ) {
				if ( $index->table_name() === $table ) {
					$deleted[] = $where;
					return 1;
				}
				return $result;
			},
			10,
			3
		);

		$index->index_known_value( $row_id, $field_id, 'multiselect', array() );

		$this->assertCount( 2, $deleted );
		$deleted_collection_ids = array_map( static fn( array $where ): int => (int) $where['collection_id'], $deleted );
		sort( $deleted_collection_ids );
		sort( $collection_ids );
		$this->assertSame( $collection_ids, $deleted_collection_ids );
		foreach ( $deleted as $where ) {
			$this->assertSame( $row_id, (int) $where['row_id'] );
			$this->assertSame( $field_id, (int) $where['field_id'] );
		}
	}

	public function test_reindexing_many_rows_writes_one_delete_and_one_replace(): void {
		[ $index, $row_id, $field_id, $collection_ids ] = $this->shared_field_fixture( 'multiselect' );
		$row_ids = array( $row_id );
		for ( $i = 0; $i < 2; $i++ ) {
			$other_id = (int) wp_insert_post(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => 'private',
					'post_title'  => "Shared row {$i}",
				)
			);
			wp_set_object_terms( $other_id, wp_get_object_terms( $row_id, TraitTaxonomy::TAXONOMY, array( 'fields' => 'ids' ) ), TraitTaxonomy::TAXONOMY, false );
			$row_ids[] = $other_id;
		}
		foreach ( $row_ids as $id ) {
			add_post_meta( $id, 'field-' . $field_id, 'red' );
			add_post_meta( $id, 'field-' . $field_id, 'blue' );
		}

		$queries = array();
		$log     = static function ( $results, string $query ) use ( &$queries, $index ) {
			if ( str_contains( $query, $index->table_name() ) ) {
				$queries[] = $query;
			}
			return $results;
		};
		add_filter( 'wordbless_wpdb_query_results', $log, 10, 2 );
		$written = $index->index_rows_field( $row_ids, $field_id );
		remove_filter( 'wordbless_wpdb_query_results', $log, 10 );

		// Three rows, two values each, in both collections.
		$this->assertSame( 12, $written );
		$this->assertCount( 2, $queries );
		$this->assertStringStartsWith( 'DELETE FROM', $queries[0] );
		foreach ( $collection_ids as $collection_id ) {
			$this->assertStringContainsString(
				sprintf( '(collection_id = %d AND row_id IN (%s))', $collection_id, implode( ',', $row_ids ) ),
				$queries[0]
			);
		}
		$this->assertStringStartsWith( 'REPLACE INTO', $queries[1] );
		$this->assertStringContainsString(
			sprintf( "(%d, %d, %d, 1, 'blue', 4, NULL, NULL, NULL, 'private')", $row_ids[2], $collection_ids[1], $field_id ),
			$queries[1]
		);
	}

	/**
	 * Builds a row whose same field definition is present in two schemas and
	 * makes the sidecar writable in WorDBless.
	 *
	 * @param string $field_type Field type for the shared definition.
	 * @return array{0:FieldValueIndex,1:int,2:int,3:int[]}
	 */
	private function shared_field_fixture( string $field_type ): array {
		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		$taxonomy = new TraitTaxonomy();
		$taxonomy->register_taxonomy();

		$field_id       = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Shared field',
				'meta_input'  => array( 'type' => $field_type ),
			)
		);
		$collection_ids = array();
		foreach ( array( 'A', 'B' ) as $suffix ) {
			$collection_id = (int) wp_insert_post(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => 'private',
					'post_title'  => "Collection {$suffix}",
				)
			);
			add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
			$taxonomy->ensure_mirror_term( $collection_id );
			$collection_ids[] = $collection_id;
		}

		$row_id   = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Shared row',
			)
		);
		$term_ids = array_map(
			static fn( int $collection_id ): int => TraitTaxonomy::term_id_for_trait( $collection_id ),
			$collection_ids
		);
		wp_set_object_terms( $row_id, $term_ids, TraitTaxonomy::TAXONOMY, false );

		$index      = new FieldValueIndex();
		$reflection = new \ReflectionClass( FieldValueIndex::class );
		update_option(
			'cortext_field_values_index_state',
			array(
				'status' => FieldValueIndex::STATUS_READY,
				'schema' => FieldValueIndex::SCHEMA_VERSION,
			)
		);
		$table_cache = $reflection->getProperty( 'table_exists_cache' );
		$table_cache->setAccessible( true );
		$table_cache->setValue( null, array( $index->table_name() => true ) );

		return array( $index, $row_id, $field_id, $collection_ids );
	}

	private function set_index_state( string $status, array $extra = array() ): void {
		update_option(
			'cortext_field_values_index_state',
			array_merge(
				array(
					'status'          => $status,
					'schema'          => FieldValueIndex::SCHEMA_VERSION,
					'install_attempt' => FieldValueIndex::SCHEMA_VERSION,
					'version'         => CORTEXT_VERSION,
				),
				$extra
			)
		);
	}

	private function add_test_filter( string $hook, \Closure $callback, int $accepted_args = 1 ): void {
		add_filter( $hook, $callback, 10, $accepted_args );
		$this->test_filters[] = array( $hook, $callback );
	}

	/**
	 * Answers the schema queries as if the index table existed (or, with
	 * $exists false, until a CREATE TABLE runs), and the verification read
	 * with $indexed_rows.
	 *
	 * @param array $indexed_rows Rows the index table holds.
	 * @param bool  $exists       Whether the table exists from the start.
	 */
	private function fake_index_table( array $indexed_rows = array(), bool $exists = true ): void {
		global $wpdb;
		$table = $wpdb->prefix . 'cortext_field_values';
		$this->add_test_filter(
			'wordbless_wpdb_query_results',
			static function ( $results, string $query ) use ( $table, $indexed_rows, &$exists ) {
				if ( str_starts_with( $query, 'CREATE TABLE ' . $table ) ) {
					$exists = true;
				}
				if ( str_starts_with( $query, 'SHOW TABLES LIKE' ) ) {
					return $exists ? array( (object) array( 'name' => $table ) ) : array();
				}
				if ( str_contains( $query, "SHOW INDEX FROM {$table} WHERE Key_name = 'PRIMARY'" ) ) {
					return array_map(
						static fn( string $column, int $seq ): object => (object) array(
							'Column_name'  => $column,
							'Seq_in_index' => $seq,
						),
						array( 'row_id', 'collection_id', 'field_id', 'value_seq' ),
						array( 1, 2, 3, 4 )
					);
				}
				if ( str_contains( $query, "SELECT COUNT(*) FROM {$table}" ) ) {
					return array( (object) array( 'count' => count( $indexed_rows ) ) );
				}
				if ( str_contains( $query, "FROM {$table}" ) && str_contains( $query, 'WHERE collection_id =' ) ) {
					return array_map( static fn( array $row ): object => (object) $row, $indexed_rows );
				}
				return $results;
			},
			2
		);
	}

	/**
	 * Makes the collection lookup return $collection_ids and every row
	 * lookup come back empty.
	 *
	 * @param int[] $collection_ids Collection ids.
	 */
	private function fake_collections( array $collection_ids ): void {
		$this->add_test_filter(
			'posts_pre_query',
			static function ( $posts, \WP_Query $query ) use ( $collection_ids ) {
				return 'cortext_fields' === ( $query->get( 'meta_query' )[0]['key'] ?? '' ) ? $collection_ids : array();
			},
			2
		);
	}

	private function create_collection( bool $with_trait ): int {
		( new Document() )->register_post_type();
		$taxonomy = new TraitTaxonomy();
		$taxonomy->register_taxonomy();

		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Collection',
			)
		);
		if ( $with_trait ) {
			$taxonomy->ensure_mirror_term( $collection_id );
		}
		return $collection_id;
	}

	/**
	 * Records each status the index state moves to.
	 */
	private function capture_statuses(): \ArrayObject {
		$statuses = new \ArrayObject();
		$this->add_test_filter(
			'pre_update_option_cortext_field_values_index_state',
			static function ( $value, $old_value ) use ( $statuses ) {
				if ( ( $value['status'] ?? '' ) !== ( $old_value['status'] ?? '' ) ) {
					$statuses[] = $value['status'];
				}
				return $value;
			},
			2
		);
		return $statuses;
	}

	private function trust_table_exists( FieldValueIndex $index ): void {
		$table_cache = ( new \ReflectionClass( FieldValueIndex::class ) )->getProperty( 'table_exists_cache' );
		$table_cache->setAccessible( true );
		$table_cache->setValue( null, array( $index->table_name() => true ) );
	}

	/**
	 * Records every SQL query sent from now on, except option reads and writes,
	 * which WorDBless serves from memory.
	 */
	private function capture_queries(): \ArrayObject {
		global $wpdb;
		$queries             = new \ArrayObject();
		$this->query_capture = static function ( $results, string $query ) use ( $queries, $wpdb ) {
			if ( ! str_contains( $query, $wpdb->options ) ) {
				$queries[] = $query;
			}
			return $results;
		};
		add_filter( 'wordbless_wpdb_query_results', $this->query_capture, 10, 2 );
		return $queries;
	}
}
