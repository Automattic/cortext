<?php
/**
 * Derived field-value index for collection rows.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\FieldValues;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Fields\DateValue;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Taxonomy\TraitTaxonomy;
use Cortext\Relations;
use RuntimeException;
use WP_Post;
use WP_Query;

final class FieldValueIndex {

	public const STATUS_UNAVAILABLE = 'unavailable';
	public const STATUS_INSTALLING  = 'installing';
	public const STATUS_SYNCING     = 'syncing';
	public const STATUS_READY       = 'ready';
	public const STATUS_STALE       = 'stale';
	public const STATUS_DISABLED    = 'disabled';

	/** Version of the table and its contents. Raising it rebuilds the index once. */
	public const SCHEMA_VERSION = 5;

	private const ENABLED_OPTION    = 'cortext_field_values_index_enabled';
	private const AUTO_REBUILD_HOOK = 'cortext_field_values_auto_rebuild';
	private const AUTO_REBUILD_LOCK = 'cortext_field_values_auto_rebuild_lock';
	public const TEXT_INDEX_LENGTH  = 191;
	private const PAGE_SIZE         = 500;

	/**
	 * Autoloaded index state, so the check on every request costs no query.
	 */
	private const STATE_OPTION = 'cortext_field_values_index_state';

	/**
	 * Options the state lived in before it was one autoloaded option, keyed by
	 * the state key each one maps to.
	 */
	private const LEGACY_STATE_OPTIONS = array(
		'status'          => 'cortext_field_values_index_status',
		'error'           => 'cortext_field_values_index_error',
		'schema'          => 'cortext_field_values_schema_version',
		'disabled_since'  => 'cortext_field_values_disabled_since',
		'install_attempt' => 'cortext_field_values_install_attempted_version',
	);

	/**
	 * Automatic rebuilds that may fail in a row before they stop. The error
	 * stays in the state until a rebuild succeeds or the schema changes.
	 */
	private const MAX_AUTO_REBUILD_FAILURES = 3;

	private const AUTO_REBUILD_LOCK_TTL = 15 * MINUTE_IN_SECONDS;

	/**
	 * Index table columns with their `$wpdb` formats, in write order.
	 */
	private const COLUMN_FORMATS = array(
		'row_id'            => '%d',
		'collection_id'     => '%d',
		'field_id'          => '%d',
		'value_seq'         => '%d',
		'value_text'        => '%s',
		'value_text_length' => '%d',
		'value_number'      => '%f',
		'value_date'        => '%s',
		'value_date_end'    => '%s',
		'post_status'       => '%s',
	);

	private static int $sync_suspensions             = 0;
	private static array $table_exists_cache         = array();
	private static array $pending_row_fields         = array();
	private static array $collection_id_by_row_cache = array();

	public function register(): void {
		add_action( 'added_post_meta', array( $this, 'sync_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $this, 'sync_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $this, 'sync_meta_change' ), 10, 4 );
		add_action( 'transition_post_status', array( $this, 'sync_row_status' ), 20, 3 );
		add_action( 'before_delete_post', array( $this, 'cleanup_deleted_post' ), 20, 2 );
		// Invalidate the row->collection cache when a document's trait
		// membership changes, so the next meta sync resolves the new trait.
		add_action( 'set_object_terms', array( $this, 'invalidate_collection_cache_for_row' ), 10, 4 );
		add_action( 'init', array( $this, 'maybe_auto_provision' ), 30 );
		add_action( 'shutdown', array( $this, 'flush_pending_sync' ), 1 );
		add_action( self::AUTO_REBUILD_HOOK, array( $this, 'run_auto_rebuild' ) );
	}

	public static function suspend_sync(): void {
		++self::$sync_suspensions;
	}

	public static function resume_sync(): void {
		self::$sync_suspensions = max( 0, self::$sync_suspensions - 1 );
	}

	public static function sync_is_suspended(): bool {
		return self::$sync_suspensions > 0;
	}

	public static function flush_runtime_caches(): void {
		self::$table_exists_cache         = array();
		self::$pending_row_fields         = array();
		self::$collection_id_by_row_cache = array();
	}

	/**
	 * Invalidates the cached row->collection mapping when a document's
	 * `crtxt_trait` term assignment changes. Hooked on
	 * `set_object_terms` so subsequent meta syncs resolve the new trait.
	 *
	 * @param int    $object_id Document post id whose terms changed.
	 * @param mixed  $terms     New terms (unused).
	 * @param mixed  $tt_ids    New term_taxonomy ids (unused).
	 * @param string $taxonomy  Taxonomy that was set.
	 */
	public function invalidate_collection_cache_for_row( int $object_id, $terms, $tt_ids, string $taxonomy ): void {
		unset( $terms, $tt_ids );
		if ( TraitTaxonomy::TAXONOMY !== $taxonomy ) {
			return;
		}
		unset( self::$collection_id_by_row_cache[ $object_id ] );
	}

	public function table_name(): string {
		global $wpdb;
		return $wpdb->prefix . 'cortext_field_values';
	}

	public function status(): array {
		$enabled = $this->is_enabled();
		$state   = $this->state();
		return array(
			'enabled'                 => $enabled,
			'status'                  => $enabled ? $state['status'] : self::STATUS_DISABLED,
			'error'                   => $state['error'],
			'schemaVersion'           => $state['schema'],
			'disabledSince'           => $state['disabled_since'],
			'installAttemptedVersion' => $state['install_attempt'],
			'autoRebuildFailures'     => $state['failures'],
			'table'                   => $this->table_name(),
			'tableExists'             => $this->table_exists(),
			'autoRebuildScheduled'    => false !== wp_next_scheduled( self::AUTO_REBUILD_HOOK ),
		);
	}

	public function install(): bool {
		if ( ! $this->is_enabled() ) {
			return false;
		}

		$state = $this->state();
		// A missing table holds no data, whatever the state says, so the
		// install has to come back stale and rebuild.
		$previous_schema = $this->table_exists( true ) ? $state['schema'] : 0;
		$this->update_state(
			array(
				'install_attempt' => self::SCHEMA_VERSION,
				'status'          => self::STATUS_INSTALLING,
				'error'           => '',
			)
		);

		$created = $this->create_table();
		if ( ! $created || ! $this->table_exists() ) {
			// Dropping the schema version keeps every later request from
			// retrying until the schema changes or someone installs by hand.
			$this->update_state(
				array(
					'status' => self::STATUS_UNAVAILABLE,
					'error'  => __( 'Cortext could not create the field-value index table.', 'cortext' ),
					'schema' => 0,
				)
			);
			return false;
		}

		$this->update_state( array( 'schema' => self::SCHEMA_VERSION ) );
		$this->set_post_install_status( $previous_schema, $state['status'] );
		return true;
	}

	/**
	 * Restores READY after a no-op same-version install, but always invalidates
	 * data when the schema version changed. A v2→v3 key migration makes room for
	 * duplicate shared-field rows; only the scheduled rebuild can populate them.
	 *
	 * @param int    $previous_schema_version Schema version before installation.
	 * @param string $previous_status         Index status before installation.
	 */
	private function set_post_install_status( int $previous_schema_version, string $previous_status ): void {
		if ( self::SCHEMA_VERSION !== $previous_schema_version ) {
			// A new schema gets a fresh set of automatic rebuild attempts.
			$this->update_state( array( 'failures' => 0 ) );
		}

		if ( self::SCHEMA_VERSION !== $previous_schema_version || self::STATUS_READY !== $previous_status ) {
			$this->set_status( self::STATUS_STALE );
			return;
		}

		$this->set_status( self::STATUS_READY );
	}

	public function activate(): void {
		if ( ! $this->is_enabled() ) {
			$this->record_disabled_state();
			return;
		}

		if ( $this->install() ) {
			$this->schedule_auto_rebuild();
		}
	}

	public function maybe_auto_provision(): void {
		if ( wp_installing() ) {
			return;
		}

		if ( ! $this->is_enabled() ) {
			$this->record_disabled_state();
			return;
		}

		// A plugin update gets a fresh set of automatic rebuild attempts, so a
		// site without WP-CLI can recover once a fix ships.
		if ( CORTEXT_VERSION !== $this->state()['version'] ) {
			$this->update_state(
				array(
					'version'  => CORTEXT_VERSION,
					'failures' => 0,
				)
			);
		}

		if ( $this->schema_is_current() && $this->table_exists() ) {
			if ( $this->state()['disabled_since'] > 0 ) {
				$this->update_state(
					array(
						'status'         => self::STATUS_STALE,
						'error'          => __( 'The field-value index was re-enabled and needs a rebuild.', 'cortext' ),
						'disabled_since' => 0,
						'failures'       => 0,
					)
				);
				$this->schedule_auto_rebuild();
			} elseif ( ! $this->can_read() && ! $this->auto_rebuild_is_running() ) {
				$this->schedule_auto_rebuild();
			}
			return;
		}

		$already_tried_current_schema = self::SCHEMA_VERSION === $this->state()['install_attempt'];
		if ( $already_tried_current_schema && ! $this->schema_is_current() ) {
			return;
		}

		if ( $this->install() ) {
			$this->schedule_auto_rebuild();
		}
	}

	public function run_auto_rebuild(): void {
		if (
			! $this->is_enabled()
			|| $this->can_read()
			|| $this->state()['failures'] >= self::MAX_AUTO_REBUILD_FAILURES
		) {
			return;
		}

		if ( ! $this->claim_auto_rebuild_lock() ) {
			$this->schedule_auto_rebuild( 5 * MINUTE_IN_SECONDS );
			return;
		}

		// Count the attempt before any work. A run killed by a time or memory
		// limit never reaches the catch or finally below, and must still count
		// toward the cap. A successful run resets the count.
		$this->update_state( array( 'failures' => $this->state()['failures'] + 1 ) );

		try {
			if ( ! $this->install() ) {
				$this->schedule_auto_rebuild();
				return;
			}

			$collection_ids = $this->collection_ids();
			$this->set_status( self::STATUS_SYNCING );
			foreach ( $collection_ids as $collection_id ) {
				$this->rebuild_collection_rows( $collection_id );
			}

			$failed = array();
			foreach ( $collection_ids as $collection_id ) {
				$result = $this->verify_collection( $collection_id );
				if ( empty( $result['passed'] ) ) {
					$failed[] = $collection_id;
				}
			}

			if ( count( $failed ) > 0 ) {
				$this->mark_stale(
					sprintf(
						/* translators: %s: comma-separated collection IDs */
						__( 'Field-value index verification failed for collections: %s.', 'cortext' ),
						implode( ', ', $failed )
					)
				);
				$this->schedule_auto_rebuild();
				return;
			}

			$this->mark_ready();
		} catch ( \Throwable $exception ) {
			$this->mark_stale( $exception->getMessage() );
			$this->schedule_auto_rebuild();
		} finally {
			delete_option( self::AUTO_REBUILD_LOCK );
		}
	}

	public function can_read(): bool {
		$state = $this->state();
		return $this->is_enabled()
			&& self::STATUS_READY === $state['status']
			&& self::SCHEMA_VERSION === $state['schema']
			&& $this->table_exists();
	}

	public function can_write(): bool {
		$state = $this->state();
		return $this->is_enabled()
			&& self::STATUS_UNAVAILABLE !== $state['status']
			&& self::SCHEMA_VERSION === $state['schema']
			&& $this->table_exists();
	}

	public function is_enabled(): bool {
		$value = get_option( self::ENABLED_OPTION, true );
		if ( is_bool( $value ) ) {
			$enabled = $value;
		} elseif ( is_numeric( $value ) ) {
			$enabled = 0 !== (int) $value;
		} else {
			$enabled = ! in_array(
				strtolower( trim( (string) $value ) ),
				// update_option( ..., false ) stores an empty string.
				array( '', '0', 'false', 'no', 'off', 'disabled' ),
				true
			);
		}

		/**
		 * Controls whether the derived field-value index can install, rebuild,
		 * sync, or answer reads.
		 *
		 * Returning false leaves postmeta as the only active store for field values.
		 *
		 * @param bool $enabled Whether the index is enabled.
		 */
		return (bool) apply_filters( 'cortext_field_values_index_enabled', $enabled );
	}

	public function mark_stale( string $reason = '' ): void {
		$this->set_status( self::STATUS_STALE, $reason );
	}

	public function rebuild_collection( int $collection_id ): array {
		return $this->rebuild_collections( array( $collection_id ), false )[ $collection_id ];
	}

	/**
	 * Rebuilds several collections.
	 *
	 * A complete rebuild reports the index ready once, after the last
	 * collection, so reads never see a half-built index as ready. A partial
	 * rebuild leaves the status it found, since other collections may still be
	 * stale.
	 *
	 * @param int[] $collection_ids Collection post ids.
	 * @param bool  $complete       Whether the ids cover every collection.
	 * @return array<int, array> Rebuild result per collection id.
	 * @throws \Throwable When a collection cannot be rebuilt; the index is left stale.
	 */
	public function rebuild_collections( array $collection_ids, bool $complete ): array {
		if ( ! $this->install() ) {
			return array_fill_keys(
				$collection_ids,
				array(
					'indexedRows' => 0,
					'valueRows'   => 0,
					'status'      => $this->is_enabled() ? self::STATUS_UNAVAILABLE : self::STATUS_DISABLED,
				)
			);
		}

		$found = $this->state();
		$this->set_status( self::STATUS_SYNCING );
		$results = array();
		try {
			foreach ( $collection_ids as $collection_id ) {
				$results[ $collection_id ] = $this->rebuild_collection_rows( $collection_id );
			}
		} catch ( \Throwable $exception ) {
			$this->mark_stale( $exception->getMessage() );
			throw $exception;
		}

		if ( $complete ) {
			$this->mark_ready();
		} else {
			$this->set_status( $found['status'], $found['error'] );
		}

		return $results;
	}

	private function rebuild_collection_rows( int $collection_id ): array {
		$term_id = Relations::trait_term_id_for_collection( $collection_id );
		if ( $term_id < 1 ) {
			throw new RuntimeException( esc_html__( 'Collection mirror term is not registered.', 'cortext' ) );
		}

		$field_ids = array_values( array_filter( array_map( 'intval', get_post_meta( $collection_id, 'cortext_fields', false ) ) ) );
		$this->delete_collection( $collection_id );

		$value_rows   = 0;
		$indexed_rows = 0;
		$page         = 1;

		do {
			$query = new WP_Query(
				array(
					'post_type'      => Document::POST_TYPE,
					'post_status'    => array( 'draft', 'private', 'publish', 'trash', Documents::STATUS_ARCHIVED ),
					'fields'         => 'ids',
					'posts_per_page' => self::PAGE_SIZE,
					'paged'          => $page,
					'orderby'        => 'ID',
					'order'          => 'ASC',
					'tax_query'      => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
						array(
							'taxonomy' => TraitTaxonomy::TAXONOMY,
							'field'    => 'term_id',
							'terms'    => array( $term_id ),
						),
					),
				)
			);

			$row_ids = array_map( 'intval', $query->posts );
			_prime_post_caches( $row_ids, false, true );

			$rows = array();
			foreach ( $row_ids as $row_id ) {
				++$indexed_rows;
				foreach ( $field_ids as $field_id ) {
					array_push( $rows, ...$this->index_rows_for_row_field( $row_id, $field_id, $collection_id ) );
				}
			}
			$value_rows += $this->replace_rows( $rows );

			$this->forget_loaded_documents();
			++$page;
		} while ( $page <= (int) $query->max_num_pages );

		return array(
			'indexedRows' => $indexed_rows,
			'valueRows'   => $value_rows,
			'status'      => self::STATUS_READY,
		);
	}

	public function verify_collection( int $collection_id ): array {
		if ( ! $this->is_enabled() || ! $this->table_exists() ) {
			return array(
				'collectionId' => $collection_id,
				'expectedRows' => 0,
				'actualRows'   => 0,
				'missing'      => 0,
				'extra'        => 0,
				'passed'       => false,
			);
		}

		$term_id = Relations::trait_term_id_for_collection( $collection_id );
		if ( $term_id < 1 ) {
			throw new RuntimeException( esc_html__( 'Collection mirror term is not registered.', 'cortext' ) );
		}

		$field_ids = array_values( array_filter( array_map( 'intval', get_post_meta( $collection_id, 'cortext_fields', false ) ) ) );
		$expected  = 0;
		$actual    = 0;
		$missing   = 0;
		$extra     = 0;
		$page      = 1;

		do {
			$query = new WP_Query(
				array(
					'post_type'      => Document::POST_TYPE,
					'post_status'    => array( 'draft', 'private', 'publish', 'trash', Documents::STATUS_ARCHIVED ),
					'fields'         => 'ids',
					'posts_per_page' => self::PAGE_SIZE,
					'paged'          => $page,
					'orderby'        => 'ID',
					'order'          => 'ASC',
					'tax_query'      => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
						array(
							'taxonomy' => TraitTaxonomy::TAXONOMY,
							'field'    => 'term_id',
							'terms'    => array( $term_id ),
						),
					),
				)
			);

			$row_ids = array_map( 'intval', $query->posts );
			_prime_post_caches( $row_ids, false, true );
			$page_expected = array();
			foreach ( $row_ids as $row_id ) {
				foreach ( $field_ids as $field_id ) {
					foreach ( $this->index_rows_for_row_field( $row_id, $field_id, $collection_id ) as $row ) {
						$page_expected[ $this->signature( $row ) ] = true;
					}
				}
			}
			$page_actual = array();
			foreach ( $this->indexed_rows( $collection_id, $row_ids ) as $row ) {
				$page_actual[ $this->signature( $row ) ] = true;
			}

			$expected += count( $page_expected );
			$actual   += count( $page_actual );
			$missing  += count( array_diff_key( $page_expected, $page_actual ) );
			$extra    += count( array_diff_key( $page_actual, $page_expected ) );

			$this->forget_loaded_documents();
			++$page;
		} while ( $page <= (int) $query->max_num_pages );

		// The pages only cover documents in the collection, so any other entry
		// belongs to a document that left it.
		$total  = $this->count_indexed_rows( $collection_id );
		$extra += max( 0, $total - $actual );

		return array(
			'collectionId' => $collection_id,
			'expectedRows' => $expected,
			'actualRows'   => $total,
			'missing'      => $missing,
			'extra'        => $extra,
			'passed'       => 0 === $missing && 0 === $extra,
		);
	}

	public function index_row_field( int $row_id, int $field_id, ?int $collection_id = null ): int {
		if ( ! $this->can_write() ) {
			return 0;
		}

		$collection_ids = null === $collection_id
			? $this->owning_collections_for_field( $row_id, $field_id )
			: array( $collection_id );

		$indexed = 0;
		foreach ( $collection_ids as $owner_id ) {
			$owner_id = (int) $owner_id;
			if ( $owner_id < 1 ) {
				continue;
			}

			$rows     = $this->index_rows_for_row_field( $row_id, $field_id, $owner_id );
			$indexed += $this->write_index_rows(
				$row_id,
				$field_id,
				$owner_id,
				$rows,
				$this->field_can_have_multiple_values( $field_id )
			);
		}

		return $indexed;
	}

	/**
	 * Re-indexes one field on many rows. Each (row, collection) pair the field
	 * belongs to is cleared and written again from postmeta, so the index
	 * holds exactly what `verify_collection` expects, including for
	 * single-value fields that still carry rows past `value_seq` 0. Rows,
	 * their meta and their collections load in three queries, and the index
	 * is rewritten with one DELETE plus one multi-row REPLACE per page,
	 * however many rows there are. REPLACE keeps two overlapping reindexes
	 * from failing on the primary key.
	 *
	 * @param int[] $row_ids  Row document ids.
	 * @param int   $field_id Field to re-index.
	 * @return int Index rows written.
	 */
	public function index_rows_field( array $row_ids, int $field_id ): int {
		$row_ids = array_values( array_unique( array_map( 'intval', $row_ids ) ) );
		if ( count( $row_ids ) === 0 || ! $this->can_write() ) {
			return 0;
		}

		_prime_post_caches( $row_ids, false, true );
		$scopes = array();
		$rows   = array();
		foreach ( $this->owning_collections_for_rows_field( $row_ids, $field_id ) as $row_id => $collection_ids ) {
			foreach ( $collection_ids as $collection_id ) {
				$scopes[ $collection_id ][] = $row_id;
				array_push( $rows, ...$this->index_rows_for_row_field( $row_id, $field_id, $collection_id ) );
			}
		}
		if ( count( $scopes ) === 0 ) {
			return 0;
		}

		global $wpdb;

		$table   = $this->table_name();
		$clauses = array();
		foreach ( $scopes as $collection_id => $scope_row_ids ) {
			$clauses[] = sprintf( '(collection_id = %d AND row_id IN (%s))', $collection_id, implode( ',', $scope_row_ids ) );
		}
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Integer ids only; the table name comes from this plugin.
		$deleted = $wpdb->query(
			$wpdb->prepare( "DELETE FROM {$table} WHERE field_id = %d AND (", $field_id ) . implode( ' OR ', $clauses ) . ')'
		);
		// phpcs:enable
		if ( false === $deleted ) {
			$this->mark_stale( __( 'Cortext could not write to the field-value index.', 'cortext' ) );
			return 0;
		}

		return $this->replace_rows( $rows );
	}

	/**
	 * Re-indexes one field on every document that has a value for it. The type
	 * decides which columns a value fills, so changing it leaves every row of
	 * the field out of date.
	 *
	 * @param int $field_id Field to re-index.
	 */
	public function reindex_field( int $field_id ): void {
		if ( ! $this->can_write() ) {
			return;
		}

		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery -- One column by meta key; the values change while this runs.
		$row_ids = array_map( 'intval', $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT post_id FROM {$wpdb->postmeta} WHERE meta_key = %s", Relations::meta_key( $field_id ) ) ) );
		// A persistent cache is shared with other requests, so it keeps what
		// it holds.
		$drop = ! wp_using_ext_object_cache();
		foreach ( array_chunk( $row_ids, self::PAGE_SIZE ) as $page ) {
			$this->index_rows_field( $page, $field_id );
			if ( $drop ) {
				wp_cache_delete_multiple( $page, 'posts' );
				wp_cache_delete_multiple( $page, 'post_meta' );
			}
		}
	}

	/**
	 * Writes index rows with one multi-row REPLACE per page. Stops at the first
	 * page that fails and records the error.
	 *
	 * @param array<int,array<string,mixed>> $rows Index rows keyed by column.
	 * @return int Index rows written.
	 */
	private function replace_rows( array $rows ): int {
		global $wpdb;

		$table   = $this->table_name();
		$columns = implode( ', ', array_keys( self::COLUMN_FORMATS ) );
		$written = 0;
		foreach ( array_chunk( $rows, self::PAGE_SIZE ) as $page ) {
			$values = implode( ', ', array_map( array( $this, 'insert_values' ), $page ) );
			// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Each value is prepared in `insert_values`.
			$inserted = $wpdb->query( "REPLACE INTO {$table} ({$columns}) VALUES {$values}" );
			// phpcs:enable
			if ( false === $inserted ) {
				$this->record_write_error( __( 'Cortext could not write to the field-value index.', 'cortext' ) );
				return $written;
			}
			$written += count( $page );
		}

		return $written;
	}

	/**
	 * Drops the documents a page loaded, so a pass over a large collection
	 * doesn't hold them all in memory, and the next pass reads values edited in
	 * the meantime. Only this request's copy goes; a persistent cache keeps its
	 * own.
	 */
	private function forget_loaded_documents(): void {
		if ( wp_cache_supports( 'flush_runtime' ) ) {
			wp_cache_flush_runtime();
		}
	}

	/**
	 * One prepared `(...)` tuple for a multi-row INSERT. Null stays SQL NULL,
	 * as `$wpdb->insert` writes it.
	 *
	 * @param array<string,mixed> $row Index row keyed by column.
	 */
	private function insert_values( array $row ): string {
		global $wpdb;

		$values = array();
		foreach ( self::COLUMN_FORMATS as $column => $format ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.PreparedSQLPlaceholders -- The format comes from COLUMN_FORMATS.
			$values[] = null === $row[ $column ] ? 'NULL' : $wpdb->prepare( $format, $row[ $column ] );
		}
		return '(' . implode( ', ', $values ) . ')';
	}

	public function index_known_value( int $row_id, int $field_id, string $field_type, mixed $value, ?int $collection_id = null, ?string $post_status = null ): int {
		if ( ! $this->can_write() || '' === $field_type || 'rollup' === $field_type ) {
			return 0;
		}

		$post_status    = $post_status ?? (string) get_post_status( $row_id );
		$collection_ids = null === $collection_id
			? $this->owning_collections_for_field( $row_id, $field_id )
			: array( $collection_id );

		$indexed = 0;
		foreach ( $collection_ids as $owner_id ) {
			$owner_id = (int) $owner_id;
			if ( $owner_id < 1 ) {
				continue;
			}

			$rows = array();
			foreach ( $this->normalized_value_rows( $field_id, $field_type, $value, $post_status ) as $row ) {
				$rows[] = array(
					'row_id'            => $row_id,
					'collection_id'     => $owner_id,
					'field_id'          => $row['field_id'],
					'value_seq'         => $row['value_seq'],
					'value_text'        => $row['value_text'],
					'value_text_length' => $row['value_text_length'],
					'value_number'      => $row['value_number'],
					'value_date'        => $row['value_date'],
					'value_date_end'    => $row['value_date_end'],
					'post_status'       => $row['post_status'],
				);
			}

			$indexed += $this->write_index_rows(
				$row_id,
				$field_id,
				$owner_id,
				$rows,
				$this->known_type_can_have_multiple_values( $field_id, $field_type )
			);
		}

		return $indexed;
	}

	private function write_index_rows(
		int $row_id,
		int $field_id,
		int $collection_id,
		array $rows,
		bool $can_have_multiple_values
	): int {
		global $wpdb;

		if ( ! $can_have_multiple_values ) {
			if ( count( $rows ) === 0 ) {
				// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Updates the derived index for one row field.
				$wpdb->delete(
					$this->table_name(),
					array(
						'row_id'        => $row_id,
						'collection_id' => $collection_id,
						'field_id'      => $field_id,
					),
					array( '%d', '%d', '%d' )
				);
				return 0;
			}

			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Updates the derived index for one single-value row field.
			$result = $wpdb->replace(
				$this->table_name(),
				$rows[0],
				array_values( self::COLUMN_FORMATS )
			);
			if ( false === $result ) {
				$this->record_write_error( __( 'Cortext could not write to the field-value index.', 'cortext' ) );
				return 0;
			}
			return 1;
		}

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Updates the derived index for one row field.
		$wpdb->delete(
			$this->table_name(),
			array(
				'row_id'        => $row_id,
				'collection_id' => $collection_id,
				'field_id'      => $field_id,
			),
			array( '%d', '%d', '%d' )
		);

		$inserted = 0;
		foreach ( $rows as $row ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- Updates the derived index for one row field.
			$result = $wpdb->insert(
				$this->table_name(),
				$row,
				array_values( self::COLUMN_FORMATS )
			);
			if ( false === $result ) {
				$this->record_write_error( __( 'Cortext could not write to the field-value index.', 'cortext' ) );
				return $inserted;
			}
			++$inserted;
		}

		return $inserted;
	}

	public function sync_meta_change( mixed $meta_id, int $object_id, string $meta_key, mixed $meta_value = null ): void {
		unset( $meta_id, $meta_value );

		if ( self::sync_is_suspended() || ! $this->is_field_meta_key( $meta_key ) || ! $this->can_write() ) {
			return;
		}

		$field_id = $this->field_id_from_meta_key( $meta_key );
		if ( $field_id < 1 ) {
			return;
		}

		$this->queue_row_field( $object_id, $field_id );
	}

	public function flush_pending_sync(): int {
		if ( self::sync_is_suspended() || count( self::$pending_row_fields ) === 0 || ! $this->can_write() ) {
			return 0;
		}

		$pending                  = self::$pending_row_fields;
		self::$pending_row_fields = array();

		$indexed = 0;
		foreach ( $pending as $entry ) {
			$indexed += $this->index_row_field(
				(int) $entry['row_id'],
				(int) $entry['field_id'],
				isset( $entry['collection_id'] ) ? (int) $entry['collection_id'] : null
			);
		}

		return $indexed;
	}

	private function queue_row_field( int $row_id, int $field_id, ?int $collection_id = null ): void {
		self::$pending_row_fields[ "{$row_id}:{$field_id}" ] = array_filter(
			array(
				'row_id'        => $row_id,
				'field_id'      => $field_id,
				'collection_id' => $collection_id,
			),
			static fn( mixed $value ): bool => null !== $value
		);
	}

	public function sync_row_status( string $new_status, string $old_status, WP_Post $post ): void {
		if (
			$new_status === $old_status
			|| Document::POST_TYPE !== $post->post_type
			|| ! $this->can_write()
			|| $this->collection_id_for_row( (int) $post->ID ) < 1
		) {
			return;
		}

		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Keeps row status in the derived index current.
		$result = $wpdb->update(
			$this->table_name(),
			array( 'post_status' => $new_status ),
			array( 'row_id' => (int) $post->ID ),
			array( '%s' ),
			array( '%d' )
		);
		if ( false === $result ) {
			$this->record_write_error( __( 'Cortext could not update field-value index status.', 'cortext' ) );
		}
	}

	public function cleanup_deleted_post( int $post_id, ?WP_Post $post = null ): void {
		if ( ! $this->is_enabled() || ! $this->table_exists() ) {
			return;
		}

		$post_type = $post instanceof WP_Post ? $post->post_type : get_post_type( $post_id );
		if ( Field::POST_TYPE === $post_type ) {
			$this->delete_field( $post_id );
			return;
		}

		if ( Document::POST_TYPE === $post_type && Document::is_collection( (int) $post_id ) ) {
			$this->delete_collection( $post_id );
			return;
		}

		if ( Document::POST_TYPE === $post_type && $this->is_indexed_document( $post_id ) ) {
			$this->delete_row( $post_id );
		}
	}

	/**
	 * Whether a `crtxt_document` post has trait membership and therefore is
	 * indexed in the field-value table. Pages do not.
	 *
	 * @param int $document_id Document post id.
	 */
	private function is_indexed_document( int $document_id ): bool {
		$terms = wp_get_object_terms(
			$document_id,
			TraitTaxonomy::TAXONOMY,
			array( 'fields' => 'ids' )
		);
		return is_array( $terms ) && count( $terms ) > 0;
	}

	public function query_two_field_filter_ids(
		int $collection_id,
		int $number_field_id,
		float $minimum,
		int $select_field_id,
		string $select_value,
		int $limit
	): array {
		$this->flush_pending_sync();

		global $wpdb;

		$table = $this->table_name();
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Benchmark reads hit the derived index directly; the table name comes from this plugin.
		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT n.row_id
				FROM {$table} AS n
				INNER JOIN {$table} AS s ON s.row_id = n.row_id
				WHERE n.collection_id = %d
				AND n.field_id = %d
				AND n.value_number > %f
				AND n.post_status IN ('draft', 'private', 'publish')
				AND s.collection_id = %d
				AND s.field_id = %d
				AND s.value_text = %s
				AND s.post_status IN ('draft', 'private', 'publish')
				ORDER BY n.row_id ASC
				LIMIT %d",
				$collection_id,
				$number_field_id,
				$minimum,
				$collection_id,
				$select_field_id,
				$select_value,
				$limit
			)
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber

		return array_map( 'intval', $ids );
	}

	public function query_date_sort_ids( int $collection_id, int $date_field_id, int $limit ): array {
		$this->flush_pending_sync();

		global $wpdb;

		$table = $this->table_name();
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Benchmark reads hit the derived index directly; the table name comes from this plugin.
		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT row_id
				FROM {$table}
				WHERE collection_id = %d
				AND field_id = %d
				AND value_date IS NOT NULL
				AND post_status IN ('draft', 'private', 'publish')
				ORDER BY value_date ASC, row_id ASC
				LIMIT %d",
				$collection_id,
				$date_field_id,
				$limit
			)
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber

		return array_map( 'intval', $ids );
	}

	public function query_relation_contains_ids( int $collection_id, int $relation_field_id, int $target_row_id, int $limit ): array {
		$this->flush_pending_sync();

		global $wpdb;

		$table = $this->table_name();
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Benchmark reads hit the derived index directly; the table name comes from this plugin.
		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT row_id
				FROM {$table}
				WHERE collection_id = %d
				AND field_id = %d
				AND value_text = %s
				AND post_status IN ('draft', 'private', 'publish')
				ORDER BY row_id ASC
				LIMIT %d",
				$collection_id,
				$relation_field_id,
				(string) $target_row_id,
				$limit
			)
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		return array_map( 'intval', $ids );
	}

	public function query_date_sort_filtered_ids(
		int $collection_id,
		int $date_field_id,
		int $number_field_id,
		float $minimum,
		int $select_field_id,
		string $select_value,
		int $limit
	): array {
		$this->flush_pending_sync();

		global $wpdb;

		$table = $this->table_name();
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Benchmark reads hit the derived index directly; the table name comes from this plugin.
		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT d.row_id
				FROM {$table} AS d
				INNER JOIN {$table} AS n ON n.collection_id = d.collection_id AND n.row_id = d.row_id
				INNER JOIN {$table} AS s ON s.collection_id = d.collection_id AND s.row_id = d.row_id
				WHERE d.collection_id = %d
				AND d.field_id = %d
				AND d.value_date IS NOT NULL
				AND d.post_status IN ('draft', 'private', 'publish')
				AND n.field_id = %d
				AND n.value_number > %f
				AND n.post_status IN ('draft', 'private', 'publish')
				AND s.field_id = %d
				AND s.value_text = %s
				AND s.post_status IN ('draft', 'private', 'publish')
				ORDER BY d.value_date ASC, d.row_id ASC
				LIMIT %d",
				$collection_id,
				$date_field_id,
				$number_field_id,
				$minimum,
				$select_field_id,
				$select_value,
				$limit
			)
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		return array_map( 'intval', $ids );
	}

	public function query_text_search_ids( int $collection_id, array $field_ids, string $term, int $limit ): array {
		$this->flush_pending_sync();

		$field_ids = array_values( array_filter( array_map( 'intval', $field_ids ) ) );
		if ( count( $field_ids ) === 0 ) {
			return array();
		}

		global $wpdb;

		$table        = $this->table_name();
		$placeholders = implode( ', ', array_fill( 0, count( $field_ids ), '%d' ) );
		$like         = '%' . $wpdb->esc_like( $term ) . '%';
		$args         = array_merge( array( $collection_id ), $field_ids, array( $like, $limit ) );

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Benchmark reads hit the derived index directly; the table name comes from this plugin.
		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT DISTINCT row_id
				FROM {$table}
				WHERE collection_id = %d
				AND field_id IN ({$placeholders})
				AND value_text LIKE %s
				AND post_status IN ('draft', 'private', 'publish')
				ORDER BY row_id ASC
				LIMIT %d",
				...$args
			)
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber

		return array_map( 'intval', $ids );
	}

	public function query_text_search_filtered_ids(
		int $collection_id,
		array $field_ids,
		string $term,
		int $number_field_id,
		float $minimum,
		int $select_field_id,
		string $select_value,
		int $limit
	): array {
		$this->flush_pending_sync();

		$field_ids = array_values( array_filter( array_map( 'intval', $field_ids ) ) );
		if ( count( $field_ids ) === 0 ) {
			return array();
		}

		global $wpdb;

		$table        = $this->table_name();
		$placeholders = implode( ', ', array_fill( 0, count( $field_ids ), '%d' ) );
		$like         = '%' . $wpdb->esc_like( $term ) . '%';
		$args         = array_merge( array( $collection_id ), $field_ids, array( $like, $number_field_id, $minimum, $select_field_id, $select_value, $limit ) );

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Benchmark reads hit the derived index directly; the table name comes from this plugin.
		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT DISTINCT t.row_id
				FROM {$table} AS t
				INNER JOIN {$table} AS n ON n.collection_id = t.collection_id AND n.row_id = t.row_id
				INNER JOIN {$table} AS s ON s.collection_id = t.collection_id AND s.row_id = t.row_id
				WHERE t.collection_id = %d
				AND t.field_id IN ({$placeholders})
				AND t.value_text LIKE %s
				AND t.post_status IN ('draft', 'private', 'publish')
				AND n.field_id = %d
				AND n.value_number > %f
				AND n.post_status IN ('draft', 'private', 'publish')
				AND s.field_id = %d
				AND s.value_text = %s
				AND s.post_status IN ('draft', 'private', 'publish')
				ORDER BY t.row_id ASC
				LIMIT %d",
				...$args
			)
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber

		return array_map( 'intval', $ids );
	}

	public function aggregate_number( int $collection_id, int $field_id, string $operation ): float|int {
		$this->flush_pending_sync();

		global $wpdb;

		$function = 'count' === $operation ? 'COUNT(value_number)' : 'COALESCE(SUM(value_number), 0)';
		$table    = $this->table_name();
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Benchmark reads hit the derived index directly; table and aggregate SQL come from fixed plugin code.
		$value = $wpdb->get_var(
			$wpdb->prepare(
				"SELECT {$function}
				FROM {$table}
				WHERE collection_id = %d
				AND field_id = %d
				AND value_number IS NOT NULL
				AND post_status IN ('draft', 'private', 'publish')",
				$collection_id,
				$field_id
			)
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared

		return 'count' === $operation ? (int) $value : (float) $value;
	}

	public function count_text_value( int $collection_id, int $field_id, string $value ): int {
		$this->flush_pending_sync();

		global $wpdb;

		$table = $this->table_name();
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Benchmark reads hit the derived index directly; the table name comes from this plugin.
		return (int) $wpdb->get_var(
			$wpdb->prepare(
				"SELECT COUNT(*)
				FROM {$table}
				WHERE collection_id = %d
				AND field_id = %d
				AND value_text = %s
				AND post_status IN ('draft', 'private', 'publish')",
				$collection_id,
				$field_id,
				$value
			)
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	}

	public function normalized_value_rows( int $field_id, string $field_type, mixed $stored, string $post_status = 'private' ): array {
		$values = is_array( $stored ) ? array_values( $stored ) : array( $stored );
		$rows   = array();
		$seq    = 0;

		foreach ( $values as $value ) {
			if ( null === $value || '' === $value ) {
				continue;
			}

			$text   = is_scalar( $value ) ? (string) $value : wp_json_encode( $value );
			$text   = is_string( $text ) ? $text : '';
			$number = is_numeric( $value ) ? (float) $value : null;
			$date   = null;
			$end    = null;

			if ( 'checkbox' === $field_type ) {
				$number = Relations::is_truthy( $value ) ? 1.0 : 0.0;
				$text   = Relations::is_truthy( $value ) ? '1' : '0';
			} elseif ( in_array( $field_type, array( 'date', 'datetime' ), true ) ) {
				$parts = DateValue::parse( $value, $field_type );
				$date  = null === $parts ? null : $this->normalized_date_for_index( $parts['start'], $field_type );
				$end   = null === $parts ? null : $this->normalized_date_for_index( $parts['end'] ?? $parts['start'], $field_type );
			}

			if ( 'number' !== $field_type ) {
				$number = 'checkbox' === $field_type ? $number : null;
			}

			$rows[] = array(
				'field_id'          => $field_id,
				'value_seq'         => $seq,
				'value_text'        => mb_substr( $text, 0, self::TEXT_INDEX_LENGTH, 'UTF-8' ),
				'value_text_length' => strlen( $text ),
				'value_number'      => $number,
				'value_date'        => $date,
				'value_date_end'    => $end,
				'post_status'       => $post_status,
			);
			++$seq;
		}

		return $rows;
	}

	private function create_table(): bool {
		global $wpdb;

		$table           = $this->table_name();
		$charset_collate = $wpdb->get_charset_collate();

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		// Move an existing v2 table off its old primary key before dbDelta sees
		// the new definition; otherwise dbDelta may try to add a second PRIMARY
		// key instead of replacing the one whose columns changed.
		if ( $this->table_exists( true ) && ! $this->ensure_current_primary_key() ) {
			return false;
		}

		$sql = "CREATE TABLE {$table} (
			row_id bigint(20) unsigned NOT NULL,
			collection_id bigint(20) unsigned NOT NULL,
			field_id bigint(20) unsigned NOT NULL,
			value_seq smallint(5) unsigned NOT NULL DEFAULT 0,
			value_text varchar(191) DEFAULT NULL,
			value_text_length int(10) unsigned DEFAULT NULL,
			value_number decimal(20,6) DEFAULT NULL,
			value_date datetime DEFAULT NULL,
			value_date_end datetime DEFAULT NULL,
			post_status varchar(20) NOT NULL DEFAULT 'publish',
			PRIMARY KEY  (row_id, collection_id, field_id, value_seq),
			KEY collection_field_text_len (collection_id, field_id, value_text, value_text_length, row_id),
			KEY collection_field_number (collection_id, field_id, value_number, row_id),
			KEY collection_field_date_range (collection_id, field_id, value_date, row_id, value_date_end),
			KEY collection_row (collection_id, row_id)
		) {$charset_collate};";

		dbDelta( $sql );
		if ( ! $this->table_exists( true ) ) {
			return false;
		}

		return $this->ensure_current_primary_key() && $this->drop_retired_indexes();
	}

	/**
	 * Upgrades the v2 primary key so the same row/field pair can carry one
	 * derived value per collection membership. `dbDelta()` adds indexes but does
	 * not reliably replace an existing primary key, so perform the narrow ALTER
	 * explicitly when the live key still omits `collection_id`.
	 */
	private function ensure_current_primary_key(): bool {
		global $wpdb;

		$table = $this->table_name();
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- The derived table name comes from this plugin's trusted prefix.
		$primary = $wpdb->get_results( "SHOW INDEX FROM {$table} WHERE Key_name = 'PRIMARY'", ARRAY_A );
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter
		if ( ! is_array( $primary ) || count( $primary ) === 0 ) {
			return false;
		}

		usort(
			$primary,
			static fn( array $left, array $right ): int => (int) ( $left['Seq_in_index'] ?? 0 ) <=> (int) ( $right['Seq_in_index'] ?? 0 )
		);
		$columns = array_map(
			static fn( array $entry ): string => (string) ( $entry['Column_name'] ?? '' ),
			$primary
		);
		if ( array( 'row_id', 'collection_id', 'field_id', 'value_seq' ) === $columns ) {
			return true;
		}

		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery, PluginCheck.Security.DirectDB.UnescapedDBParameter -- The derived table name comes from this plugin's trusted prefix.
		$result = $wpdb->query(
			"ALTER TABLE {$table}
			 DROP PRIMARY KEY,
			 ADD PRIMARY KEY (row_id, collection_id, field_id, value_seq)"
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery, PluginCheck.Security.DirectDB.UnescapedDBParameter

		return false !== $result;
	}

	/**
	 * Drops indexes that a newer key replaced. dbDelta adds missing keys by
	 * name but never removes old ones.
	 */
	private function drop_retired_indexes(): bool {
		global $wpdb;

		$table = $this->table_name();
		foreach ( array( 'collection_field_date' ) as $index ) {
			// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- The derived table name comes from this plugin's trusted prefix.
			$exists = $wpdb->get_results( $wpdb->prepare( "SHOW INDEX FROM {$table} WHERE Key_name = %s", $index ), ARRAY_A );
			if ( is_array( $exists ) && count( $exists ) > 0 && false === $wpdb->query( "ALTER TABLE {$table} DROP INDEX {$index}" ) ) {
				return false;
			}
			// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter
		}

		return true;
	}

	private function table_exists( bool $refresh = false ): bool {
		global $wpdb;

		$table = $this->table_name();
		if ( ! $refresh && array_key_exists( $table, self::$table_exists_cache ) ) {
			return self::$table_exists_cache[ $table ];
		}

		if ( ! $refresh && ! $this->checks_table_on_this_request() && $this->state_vouches_for_table() ) {
			self::$table_exists_cache[ $table ] = true;
			return true;
		}

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Schema health check.
		self::$table_exists_cache[ $table ] = $table === (string) $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) );
		return self::$table_exists_cache[ $table ];
	}

	/**
	 * Admin screens, cron and WP-CLI confirm the table really exists. Other
	 * requests (front end, REST, admin-ajax) trust the stored state, which
	 * a failed write corrects.
	 */
	private function checks_table_on_this_request(): bool {
		return ( is_admin() && ! wp_doing_ajax() )
			|| wp_doing_cron()
			|| ( defined( 'WP_CLI' ) && WP_CLI );
	}

	/**
	 * The schema version is only stored once the table exists, and a failed
	 * install or a write to a missing table marks the index unavailable.
	 */
	private function state_vouches_for_table(): bool {
		$state = $this->state();
		return self::SCHEMA_VERSION === $state['schema'] && self::STATUS_UNAVAILABLE !== $state['status'];
	}

	private function schema_is_current(): bool {
		return self::SCHEMA_VERSION === $this->state()['schema'];
	}

	/**
	 * Reads the index state.
	 *
	 * @return array{status: string, error: string, schema: int, disabled_since: int, install_attempt: int, failures: int, version: string}
	 */
	private function state(): array {
		$state = get_option( self::STATE_OPTION );
		if ( ! is_array( $state ) ) {
			$state = $this->migrate_legacy_state();
		}

		return array(
			'status'          => (string) ( $state['status'] ?? self::STATUS_UNAVAILABLE ),
			'error'           => (string) ( $state['error'] ?? '' ),
			'schema'          => (int) ( $state['schema'] ?? 0 ),
			'disabled_since'  => (int) ( $state['disabled_since'] ?? 0 ),
			'install_attempt' => (int) ( $state['install_attempt'] ?? 0 ),
			'failures'        => (int) ( $state['failures'] ?? 0 ),
			'version'         => (string) ( $state['version'] ?? '' ),
		);
	}

	private function update_state( array $changes ): void {
		update_option( self::STATE_OPTION, array_merge( $this->state(), $changes ), true );
	}

	/**
	 * Copies the state out of the separate, non-autoloaded options it used to
	 * live in. Runs once per site.
	 *
	 * The old options stay in place. add_option() overwrites a row another
	 * request just added, so a request that deleted them could not be sure it
	 * won, and a concurrent first request reading them halfway through a
	 * delete would store a half-filled state. Left alone, every concurrent
	 * copy is complete and the same.
	 */
	private function migrate_legacy_state(): array {
		$state = array();
		foreach ( self::LEGACY_STATE_OPTIONS as $key => $option ) {
			$value = get_option( $option, null );
			if ( null !== $value ) {
				$state[ $key ] = $value;
			}
		}

		// Store the enabled flag autoloaded too, so reading it costs no query.
		// add_option() never overwrites a value a site already set.
		add_option( self::ENABLED_OPTION, '1', '', true );

		update_option( self::STATE_OPTION, $state, true );
		return $state;
	}

	private function set_status( string $status, string $error = '' ): void {
		$this->update_state(
			array(
				'status' => $status,
				'error'  => $error,
			)
		);
	}

	private function mark_ready(): void {
		$this->update_state(
			array(
				'status'         => self::STATUS_READY,
				'error'          => '',
				'disabled_since' => 0,
				'failures'       => 0,
			)
		);
	}

	/**
	 * Marks the index stale after a failed write and checks whether the table
	 * is gone. A missing table makes the next request reinstall it once.
	 *
	 * @param string $message Error to record.
	 */
	private function record_write_error( string $message ): void {
		$already_stale = self::STATUS_STALE === $this->state()['status'];
		$this->mark_stale( $message );
		if ( $already_stale || $this->table_exists( true ) ) {
			return;
		}

		$this->update_state(
			array(
				'status'          => self::STATUS_UNAVAILABLE,
				'schema'          => 0,
				'install_attempt' => 0,
			)
		);
	}

	private function record_disabled_state(): void {
		if ( $this->state()['disabled_since'] > 0 ) {
			return;
		}

		$this->update_state( array( 'disabled_since' => time() ) );
	}

	/**
	 * Schedules an automatic rebuild. After a failure the wait grows (5 then
	 * 20 minutes), and after MAX_AUTO_REBUILD_FAILURES failures in a row it
	 * stops, leaving the last error in the state.
	 *
	 * @param int|null $delay Seconds to wait. Defaults to the backoff delay.
	 */
	private function schedule_auto_rebuild( ?int $delay = null ): void {
		if ( false !== wp_next_scheduled( self::AUTO_REBUILD_HOOK ) ) {
			return;
		}

		$failures = $this->state()['failures'];
		if ( $failures >= self::MAX_AUTO_REBUILD_FAILURES ) {
			return;
		}

		$delay ??= 0 === $failures ? 10 : 5 * MINUTE_IN_SECONDS * ( 4 ** ( $failures - 1 ) );
		wp_schedule_single_event( time() + $delay, self::AUTO_REBUILD_HOOK );
	}

	/**
	 * Whether a rebuild holds the lock. The lock is only read while the state
	 * says a rebuild is underway, so ready and stale requests skip the query.
	 */
	private function auto_rebuild_is_running(): bool {
		if ( ! in_array( $this->state()['status'], array( self::STATUS_INSTALLING, self::STATUS_SYNCING ), true ) ) {
			return false;
		}

		return (int) get_option( self::AUTO_REBUILD_LOCK, 0 ) > time() - self::AUTO_REBUILD_LOCK_TTL;
	}

	private function claim_auto_rebuild_lock(): bool {
		$locked_at = (int) get_option( self::AUTO_REBUILD_LOCK, 0 );
		if ( $locked_at > time() - self::AUTO_REBUILD_LOCK_TTL ) {
			return false;
		}

		update_option( self::AUTO_REBUILD_LOCK, time(), false );
		return true;
	}

	private function collection_ids(): array {
		return array_map(
			'intval',
			get_posts(
				array(
					'post_type'      => Document::POST_TYPE,
					'post_status'    => array( 'draft', 'private', 'publish', Documents::STATUS_ARCHIVED ),
					'fields'         => 'ids',
					'posts_per_page' => -1,
					'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
						array(
							'key'     => 'cortext_fields',
							'compare' => 'EXISTS',
						),
					),
				)
			)
		);
	}

	private function delete_collection( int $collection_id ): void {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Rebuild clears the derived index for one collection.
		$wpdb->delete(
			$this->table_name(),
			array( 'collection_id' => $collection_id ),
			array( '%d' )
		);
	}

	private function delete_row( int $row_id ): void {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Deletes derived index rows for a deleted row.
		$wpdb->delete(
			$this->table_name(),
			array( 'row_id' => $row_id ),
			array( '%d' )
		);
	}

	/**
	 * Drops the derived index rows for a single (row, collection) pair. Called
	 * when a row leaves a collection (trait removed): its field values must
	 * stop surfacing in that collection's filtered and sorted reads while staying
	 * indexed under the collections it still belongs to.
	 *
	 * @param int $row_id        Row document id.
	 * @param int $collection_id Collection the row left.
	 */
	public function delete_row_for_collection( int $row_id, int $collection_id ): void {
		if ( ! $this->can_write() ) {
			return;
		}

		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Clears the derived index for one row in one collection.
		$wpdb->delete(
			$this->table_name(),
			array(
				'row_id'        => $row_id,
				'collection_id' => $collection_id,
			),
			array( '%d', '%d' )
		);
	}

	/**
	 * Drops a field's rows from the index, in every status.
	 *
	 * @param int $field_id Field post id.
	 */
	public function delete_field( int $field_id ): void {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- Deletes a field's derived index rows.
		$wpdb->delete(
			$this->table_name(),
			array( 'field_id' => $field_id ),
			array( '%d' )
		);
	}

	private function index_rows_for_row_field( int $row_id, int $field_id, int $collection_id ): array {
		$raw_field_type = (string) get_post_meta( $field_id, 'type', true );
		if ( '' === $raw_field_type || 'rollup' === $raw_field_type ) {
			return array();
		}

		$field_type  = FieldTypeRegistry::effective_type_for_field( $field_id, $raw_field_type );
		$key         = Relations::meta_key( $field_id );
		$is_multiple = $this->known_type_can_have_multiple_values( $field_id, $raw_field_type );
		$stored      = get_post_meta( $row_id, $key, ! $is_multiple );
		$post_status = (string) get_post_status( $row_id );
		$rows        = array();

		foreach ( $this->normalized_value_rows( $field_id, $field_type, $stored, $post_status ) as $row ) {
			$rows[] = array(
				'row_id'            => $row_id,
				'collection_id'     => $collection_id,
				'field_id'          => $row['field_id'],
				'value_seq'         => $row['value_seq'],
				'value_text'        => $row['value_text'],
				'value_text_length' => $row['value_text_length'],
				'value_number'      => $row['value_number'],
				'value_date'        => $row['value_date'],
				'value_date_end'    => $row['value_date_end'],
				'post_status'       => $row['post_status'],
			);
		}

		return $rows;
	}

	private function field_can_have_multiple_values( int $field_id ): bool {
		$field_type = (string) get_post_meta( $field_id, 'type', true );
		return $this->known_type_can_have_multiple_values( $field_id, $field_type );
	}

	private function known_type_can_have_multiple_values( int $field_id, string $field_type ): bool {
		return in_array( $field_type, array( 'multiselect', 'files', 'person' ), true )
			|| ( 'relation' === $field_type && Relations::relation_is_multiple( $field_id ) );
	}

	/**
	 * Index entries some documents have in a collection.
	 *
	 * @param int   $collection_id Collection post id.
	 * @param int[] $row_ids       Row document ids.
	 */
	private function indexed_rows( int $collection_id, array $row_ids ): array {
		if ( count( $row_ids ) === 0 ) {
			return array();
		}

		global $wpdb;

		$table = $this->table_name();
		$ids   = implode( ',', $row_ids );
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Verification compares the derived index with postmeta; integer ids only, and the table name comes from this plugin.
		return $wpdb->get_results(
			$wpdb->prepare(
				"SELECT row_id, collection_id, field_id, value_seq, value_text, value_number, value_date, value_date_end, post_status
				FROM {$table}
				WHERE collection_id = %d AND row_id IN ({$ids})",
				$collection_id
			),
			ARRAY_A
		);
		// phpcs:enable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
	}

	private function count_indexed_rows( int $collection_id ): int {
		global $wpdb;

		$table = $this->table_name();
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.DirectDatabaseQuery, PluginCheck.Security.DirectDB.UnescapedDBParameter -- Counts the derived index; the table name comes from this plugin.
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$table} WHERE collection_id = %d", $collection_id ) );
	}

	private function signature( array $row ): string {
		return implode(
			'|',
			array(
				(int) $row['row_id'],
				(int) $row['collection_id'],
				(int) $row['field_id'],
				(int) $row['value_seq'],
				(string) ( $row['value_text'] ?? '' ),
				null === ( $row['value_number'] ?? null ) ? '' : $this->number_signature( (float) $row['value_number'] ),
				(string) ( $row['value_date'] ?? '' ),
				(string) ( $row['value_date_end'] ?? '' ),
				(string) ( $row['post_status'] ?? '' ),
			)
		);
	}

	/**
	 * Formats a number the way the decimal(20,6) column stores it.
	 *
	 * `%.6F` matches the rounding `$wpdb` applies to `%f` on write. The column
	 * has no negative zero, so tiny negatives that round to zero compare as 0.
	 *
	 * @param float $number Number from postmeta or from the index table.
	 */
	private function number_signature( float $number ): string {
		$formatted = sprintf( '%.6F', $number );
		return '-0.000000' === $formatted ? '0.000000' : $formatted;
	}

	private function collection_id_for_row( int $row_id ): int {
		if ( array_key_exists( $row_id, self::$collection_id_by_row_cache ) ) {
			return self::$collection_id_by_row_cache[ $row_id ];
		}

		$collection_id = $this->resolve_collection_id_for_row( $row_id );

		self::$collection_id_by_row_cache[ $row_id ] = $collection_id;
		return $collection_id;
	}

	private function resolve_collection_id_for_row( int $row_id ): int {
		$post = get_post( $row_id );
		if ( ! $post instanceof WP_Post || Document::POST_TYPE !== $post->post_type ) {
			return 0;
		}

		$terms = wp_get_object_terms(
			$row_id,
			TraitTaxonomy::TAXONOMY,
			array( 'fields' => 'all' )
		);
		if ( ! is_array( $terms ) || count( $terms ) === 0 ) {
			return 0;
		}

		return TraitTaxonomy::trait_id_from_slug( (string) $terms[0]->slug );
	}

	/**
	 * Resolves every collection a row field is indexed under. A row can belong to
	 * several collections, and the same field definition can appear
	 * in more than one of their schemas, so each matching membership gets its own
	 * sidecar row. A field no current schema owns is not indexable; this also
	 * prevents retained meta from a removed membership being resurrected under
	 * an unrelated collection by a later meta hook.
	 *
	 * @param int $row_id   Row document id.
	 * @param int $field_id Field id whose value is being indexed.
	 * @return int[]
	 */
	private function owning_collections_for_field( int $row_id, int $field_id ): array {
		return $this->owning_collections_for_rows_field( array( $row_id ), $field_id )[ $row_id ] ?? array();
	}

	/**
	 * `owning_collections_for_field` for many rows, with one term query.
	 *
	 * @param int[] $row_ids  Row document ids.
	 * @param int   $field_id Field id whose value is being indexed.
	 * @return array<int,int[]> Collection ids keyed by row id. Rows with none are left out.
	 */
	private function owning_collections_for_rows_field( array $row_ids, int $field_id ): array {
		$row_ids = array_values(
			array_filter(
				$row_ids,
				static function ( int $row_id ): bool {
					$post = get_post( $row_id );
					return $post instanceof WP_Post && Document::POST_TYPE === $post->post_type;
				}
			)
		);
		if ( count( $row_ids ) === 0 ) {
			return array();
		}

		$terms = wp_get_object_terms(
			$row_ids,
			TraitTaxonomy::TAXONOMY,
			array( 'fields' => 'all_with_object_id' )
		);
		if ( ! is_array( $terms ) ) {
			return array();
		}

		$owners = array();
		foreach ( $terms as $term ) {
			$collection_id = TraitTaxonomy::trait_id_from_slug( (string) $term->slug );
			if ( $collection_id < 1 ) {
				continue;
			}
			$field_ids = array_map( 'intval', Document::collection_field_ids( $collection_id ) );
			if ( in_array( $field_id, $field_ids, true ) ) {
				$owners[ (int) $term->object_id ][ $collection_id ] = $collection_id;
			}
		}

		return array_map( 'array_values', $owners );
	}

	private function is_field_meta_key( string $meta_key ): bool {
		return 1 === preg_match( '/^field-\d+$/', $meta_key );
	}

	private function field_id_from_meta_key( string $meta_key ): int {
		return $this->is_field_meta_key( $meta_key ) ? (int) substr( $meta_key, 6 ) : 0;
	}

	private function normalized_date_for_index( mixed $value, string $field_type ): ?string {
		$text = trim( (string) $value );
		if ( '' === $text ) {
			return null;
		}

		if ( 'datetime' === $field_type ) {
			return DateTimeValue::moment( $text )?->format( 'Y-m-d H:i:s' );
		}

		$timestamp = strtotime( $text );
		return false === $timestamp ? null : gmdate( 'Y-m-d 00:00:00', $timestamp );
	}
}
