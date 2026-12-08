<?php
/**
 * Brings a synced collection up to date with its source.
 *
 * A sync runs in ticks, each a request the browser makes until the sync is
 * done, so no request runs longer than `TICK_SECONDS` plus one page. The
 * first tick starts a run: it makes the run the collection's current one,
 * and creates the properties the source fills in that the collection
 * doesn't have yet. Each tick then writes pages of rows, creating new ones
 * and updating the ones whose title, values or body changed. Once the source
 * has no more pages, and when its listing went through everything it has,
 * the rows the run didn't see leave the collection (see
 * `RunLedger::retire_missing_rows`). Where a run is between ticks is kept in
 * an option, so a closed tab leaves it to the next sync to pick up.
 *
 * Properties added in Cortext have no source key, so a sync never touches
 * them, and neither does it touch rows added in Cortext.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sync;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Editor\DocumentPropertiesBlock;
use Cortext\FieldValues\FieldValueStore;
use Cortext\FieldValues\TextValue;
use Cortext\Fields\DateValue;
use Cortext\Formula\Materializer as FormulaMaterializer;
use Cortext\Import\Lock;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\Sources\Sources;
use WP_Error;

final class SyncRunner {

	/** Seconds a tick goes on fetching pages for. */
	public const TICK_SECONDS = 8;

	/** Seconds a tick holds the collection's lock at most. */
	private const LOCK_SECONDS = 60;

	/** Types a source can fill a property with. */
	public const TYPES = array( 'text', 'number', 'select', 'multiselect', 'date', 'datetime', 'url', 'checkbox' );

	private RunLedger $ledger;

	public function __construct() {
		$this->ledger = new RunLedger( Sources::META_ROW_ID );
	}

	/**
	 * Runs one tick of the collection's sync, starting one when none is
	 * under way.
	 *
	 * @param int  $collection_id Collection document ID.
	 * @param bool $full          Whether a sync this starts lists everything
	 *                            the source has, not only what changed.
	 * @return array{done:bool,synced_at:string,counts:array<string,int>}|WP_Error
	 */
	public function tick( int $collection_id, bool $full = false ): array|WP_Error {
		$synced = Sources::of( $collection_id );
		if ( null === $synced ) {
			return new WP_Error( 'cortext_not_synced', __( 'Couldn\'t sync this collection: it doesn\'t get its documents from a source.', 'cortext' ), array( 'status' => 400 ) );
		}
		if ( ! $synced['source']->can_sync( $synced['config'], $synced['user_id'] ) ) {
			return new WP_Error( 'cortext_source_disconnected', __( 'Couldn\'t sync this collection: the connection it syncs with is gone. Whoever created it can connect again.', 'cortext' ), array( 'status' => 409 ) );
		}

		$lock = self::lock_option( $collection_id );
		if ( ! Lock::take( $lock, self::LOCK_SECONDS ) ) {
			return new WP_Error(
				'cortext_sync_busy',
				__( 'Couldn\'t sync this collection while another sync of it runs.', 'cortext' ),
				array(
					'status'      => 429,
					'retry_after' => 2,
				)
			);
		}
		try {
			return $this->run_tick( $collection_id, $synced, $full );
		} finally {
			Lock::release( $lock );
		}
	}

	/**
	 * Whether a sync of the collection is under way.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	public static function is_running( int $collection_id ): bool {
		return is_array( get_option( self::job_option( $collection_id ) ) );
	}

	/**
	 * Writes rows a source sent on its own, outside a sync, like a post
	 * that was just saved. A row in Trash comes back first, since the
	 * source has it again. The rows count as seen by the collection's
	 * current run, so a sync under way doesn't take them out.
	 *
	 * @param int                   $collection_id Collection document ID.
	 * @param array[]               $rows          Rows from the source.
	 * @param array<string,array[]> $options       Options they bring, by key.
	 */
	public function apply_rows( int $collection_id, array $rows, array $options = array() ): void {
		$fields = self::source_fields( $collection_id );
		$ids    = array_map( static fn( array $row ): string => (string) $row['id'], $rows );
		foreach ( $this->ledger->rows_by_source_id( $collection_id, $ids ) as $row_id ) {
			if ( 'trash' === get_post_status( $row_id ) ) {
				wp_untrash_post( $row_id );
			}
		}
		$this->add_options( $options, $fields );
		$this->write_rows(
			$collection_id,
			$rows,
			array(
				'run_id' => (string) get_post_meta( $collection_id, RunLedger::META_CURRENT_RUN, true ),
				'fields' => $fields,
			)
		);
	}

	/**
	 * Takes out the row of something the source no longer has, outside a
	 * sync, like a post that was deleted (see `RunLedger::retire_row`).
	 *
	 * @param int    $collection_id Collection document ID.
	 * @param string $source_id     Its id in the source.
	 */
	public function retire_source_row( int $collection_id, string $source_id ): void {
		$row_id = $this->ledger->rows_by_source_id( $collection_id, array( $source_id ) )[ $source_id ] ?? 0;
		if ( $row_id > 0 && Documents::is_live_status( (string) get_post_status( $row_id ) ) ) {
			$this->ledger->retire_row( $row_id, $collection_id );
		}
	}

	/**
	 * Runs one tick, with the collection's lock taken.
	 *
	 * @param int   $collection_id Collection document ID.
	 * @param array $synced        The collection's source, from `Sources::of`.
	 * @param bool  $full          Whether a new run lists everything.
	 * @return array|WP_Error
	 */
	private function run_tick( int $collection_id, array $synced, bool $full ): array|WP_Error {
		$job = get_option( self::job_option( $collection_id ) );
		// A sync of everything asked for while a sync of what changed was
		// left halfway starts over, or it would end without listing all.
		if ( is_array( $job ) && $full && empty( $job['full'] ) ) {
			$job = null;
		}
		// While the source asked to wait, ticks wait too instead of asking
		// it again.
		if ( is_array( $job ) && ( $job['not_before'] ?? 0 ) > time() ) {
			return new WP_Error(
				'cortext_sync_waiting',
				__( 'Couldn\'t sync yet: the source asked to wait. The sync goes on in a moment.', 'cortext' ),
				array(
					'status'      => 429,
					'retry_after' => $job['not_before'] - time(),
				)
			);
		}
		if ( ! is_array( $job ) ) {
			$job = $this->start( $collection_id, $synced, $full );
			if ( $job instanceof WP_Error ) {
				return $this->failed( $collection_id, $job );
			}
		}

		$source = $synced['source'];
		/**
		 * Filters how many seconds a sync tick goes on fetching pages for.
		 *
		 * @param int $seconds Seconds.
		 */
		$deadline = microtime( true ) + (int) apply_filters( 'cortext_sync_tick_seconds', self::TICK_SECONDS );
		do {
			$page = $source->fetch( $synced['config'], $synced['user_id'], (array) $job['cursor'] );
			if ( $page instanceof WP_Error ) {
				// Rate limits and server trouble are worth another try.
				if ( isset( $page->get_error_data()['retry_after'] ) ) {
					$job['not_before'] = time() + (int) $page->get_error_data()['retry_after'];
					update_option( self::job_option( $collection_id ), $job, false );
					return $page;
				}
				delete_option( self::job_option( $collection_id ) );
				return $this->failed( $collection_id, $page );
			}

			$this->add_options( (array) ( $page['options'] ?? array() ), $job['fields'] );
			$written = $this->write_rows( $collection_id, (array) ( $page['rows'] ?? array() ), $job );
			foreach ( $written as $count => $number ) {
				$job['counts'][ $count ] += $number;
			}
			$job['complete'] = ! empty( $page['complete'] );
			$job['cursor']   = $page['cursor'] ?? null;
		} while ( null !== $job['cursor'] && microtime( true ) < $deadline );

		if ( null !== $job['cursor'] ) {
			update_option( self::job_option( $collection_id ), $job, false );
			return array(
				'done'      => false,
				'synced_at' => (string) get_post_meta( $collection_id, Sources::META_SYNCED_AT, true ),
				'counts'    => $job['counts'],
			);
		}

		return $this->finish( $collection_id, $job );
	}

	/**
	 * Starts a run: makes it the collection's current one and creates the
	 * properties the source fills in that the collection doesn't have.
	 *
	 * @param int   $collection_id Collection document ID.
	 * @param array $synced        The collection's source.
	 * @param bool  $full          Whether to list everything.
	 * @return array|WP_Error The run's state.
	 */
	private function start( int $collection_id, array $synced, bool $full ): array|WP_Error {
		$schema = $synced['source']->schema( $synced['config'] );
		$fields = $this->ensure_fields( $collection_id, $schema );
		if ( $fields instanceof WP_Error ) {
			return $fields;
		}
		// A property the source no longer has, like a column renamed in a
		// file, keeps the values it had.
		$fields = array_intersect_key( $fields, array_flip( array_map( 'strval', array_column( $schema, 'key' ) ) ) );

		$run_id    = wp_generate_uuid4();
		$synced_at = (string) get_post_meta( $collection_id, Sources::META_SYNCED_AT, true );
		$this->ledger->begin_run( $collection_id, $run_id );
		$cursor = array(
			'since' => $full ? '' : $synced_at,
			'full'  => $full || '' === $synced_at,
		);

		return array(
			'run_id'     => $run_id,
			'started_at' => gmdate( 'c' ),
			'fields'     => $fields,
			'cursor'     => $cursor,
			'full'       => $cursor['full'],
			'complete'   => false,
			'counts'     => array(
				'created' => 0,
				'updated' => 0,
				'trashed' => 0,
				'left'    => 0,
			),
		);
	}

	/**
	 * Ends a run whose source has no more pages: takes out the rows it
	 * didn't see when it listed everything, and records when it started, so
	 * the next sync asks for what changed since.
	 *
	 * @param int   $collection_id Collection document ID.
	 * @param array $job           The run's state.
	 * @return array
	 */
	private function finish( int $collection_id, array $job ): array {
		if ( $job['complete'] ) {
			$retired                   = $this->ledger->retire_missing_rows( $collection_id, $job['run_id'] );
			$job['counts']['trashed'] += $retired['trashed'];
			$job['counts']['left']    += $retired['left'];
		}
		update_post_meta( $collection_id, Sources::META_SYNCED_AT, $job['started_at'] );
		delete_post_meta( $collection_id, Sources::META_ERROR );
		delete_option( self::job_option( $collection_id ) );

		return array(
			'done'      => true,
			'synced_at' => $job['started_at'],
			'counts'    => $job['counts'],
		);
	}

	/**
	 * Records why a sync failed, for the collection to show, and passes the
	 * error on.
	 *
	 * @param int      $collection_id Collection document ID.
	 * @param WP_Error $error         What went wrong.
	 */
	private function failed( int $collection_id, WP_Error $error ): WP_Error {
		update_post_meta( $collection_id, Sources::META_ERROR, wp_slash( $error->get_error_message() ) );
		return $error;
	}

	/**
	 * Creates the fields for the source's properties the collection doesn't
	 * have, after its other fields, and returns every source field by key.
	 * A field keeps the name it has in Cortext. Select options the source
	 * lists are added to the field.
	 *
	 * @param int     $collection_id Collection document ID.
	 * @param array[] $schema        The source's properties.
	 * @return array<string,array{id:int,type:string}>|WP_Error
	 */
	public function ensure_fields( int $collection_id, array $schema ): array|WP_Error {
		$fields = self::source_fields( $collection_id );
		$added  = array();
		foreach ( $schema as $property ) {
			$key  = (string) ( $property['key'] ?? '' );
			$type = (string) ( $property['type'] ?? '' );
			if ( '' === $key || ! in_array( $type, self::TYPES, true ) ) {
				continue;
			}
			if ( isset( $fields[ $key ] ) ) {
				$this->add_options( array( $key => (array) ( $property['options'] ?? array() ) ), $fields );
				continue;
			}
			$payload = array(
				'title'  => (string) ( $property['name'] ?? $key ),
				'status' => 'private',
				'type'   => $type,
				'meta'   => array( Sources::META_FIELD_KEY => $key ),
			);
			if ( in_array( $type, array( 'select', 'multiselect' ), true ) ) {
				$payload['options'] = self::options( (array) ( $property['options'] ?? array() ) );
			}
			$field_id = Field::save( $payload );
			if ( $field_id instanceof WP_Error ) {
				return $field_id;
			}
			$fields[ $key ] = array(
				'id'   => (int) $field_id,
				'type' => $type,
			);
			$added[]        = (int) $field_id;
		}

		if ( array() !== $added ) {
			$saved = ( new Documents() )->save(
				array(
					'id'     => $collection_id,
					'fields' => array_merge( Document::collection_field_ids( $collection_id ), $added ),
				)
			);
			if ( $saved instanceof WP_Error ) {
				return $saved;
			}
		}
		return $fields;
	}

	/**
	 * The collection's fields that show a source property, by key.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array<string,array{id:int,type:string}>
	 */
	public static function source_fields( int $collection_id ): array {
		$fields = array();
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			$key = (string) get_post_meta( $field_id, Sources::META_FIELD_KEY, true );
			if ( '' !== $key ) {
				$fields[ $key ] = array(
					'id'   => (int) $field_id,
					'type' => (string) get_post_meta( $field_id, 'type', true ),
				);
			}
		}
		return $fields;
	}

	/**
	 * Adds the options a page of rows brought to their select fields.
	 *
	 * @param array<string,array[]>                   $options Options by property key.
	 * @param array<string,array{id:int,type:string}> $fields  Source fields by key.
	 */
	private function add_options( array $options, array $fields ): void {
		foreach ( $options as $key => $listed ) {
			if ( ! isset( $fields[ $key ] ) || ! in_array( $fields[ $key ]['type'], array( 'select', 'multiselect' ), true ) ) {
				continue;
			}
			$field_id = $fields[ $key ]['id'];
			$current  = json_decode( (string) get_post_meta( $field_id, 'options', true ), true );
			$current  = is_array( $current ) ? $current : array();
			$merged   = $current;
			foreach ( self::options( (array) $listed ) as $option ) {
				$index = array_search( $option['value'], array_column( $merged, 'value' ), true );
				if ( false === $index ) {
					$merged[] = $option;
				} else {
					$merged[ $index ]['color'] = $option['color'];
				}
			}
			if ( $merged !== $current ) {
				Field::save(
					array(
						'id'      => $field_id,
						'options' => $merged,
					)
				);
			}
		}
	}

	/**
	 * Options as fields store them.
	 *
	 * @param array[] $options `{ value, label?, color? }` entries.
	 * @return array[]
	 */
	private static function options( array $options ): array {
		$out = array();
		foreach ( $options as $option ) {
			$value = TextValue::normalize( is_array( $option ) ? ( $option['value'] ?? '' ) : $option );
			if ( '' === $value ) {
				continue;
			}
			$out[] = array(
				'value' => $value,
				'label' => (string) ( is_array( $option ) ? ( $option['label'] ?? $value ) : $value ),
				'color' => (string) ( is_array( $option ) ? ( $option['color'] ?? 'default' ) : 'default' ),
			);
		}
		return $out;
	}

	/**
	 * Creates or updates a page of rows. Rows in Trash, archived or locked
	 * are left as they are; a row that left the collection joins back.
	 *
	 * @param int     $collection_id Collection document ID.
	 * @param array[] $rows          Rows from the source.
	 * @param array   $job           The run's state.
	 * @return array{created:int,updated:int}
	 */
	private function write_rows( int $collection_id, array $rows, array $job ): array {
		$counts = array(
			'created' => 0,
			'updated' => 0,
		);
		$ids    = array_values( array_filter( array_map( static fn( $row ) => (string) ( $row['id'] ?? '' ), $rows ), 'strlen' ) );
		if ( array() === $ids ) {
			return $counts;
		}

		$documents    = new Documents();
		$existing     = $this->ledger->rows_by_source_id( $collection_id, $ids );
		$returning    = $this->ledger->rows_that_left( $collection_id, array_diff( $ids, array_keys( $existing ) ) );
		$existing    += $returning;
		$fields       = $job['fields'];
		$has_formulas = $this->has_formulas( $collection_id );
		$store        = new FieldValueStore();

		foreach ( $rows as $row ) {
			$source_id = (string) ( $row['id'] ?? '' );
			if ( '' === $source_id ) {
				continue;
			}
			$title  = trim( (string) ( $row['title'] ?? '' ) );
			$values = $this->stored_values( $fields, (array) ( $row['values'] ?? array() ) );
			$row_id = $existing[ $source_id ] ?? 0;

			if ( 0 === $row_id ) {
				$row_id = $documents->save(
					array(
						'title'   => wp_slash( $title ),
						'status'  => 'private',
						'trait'   => $collection_id,
						'content' => wp_slash( (string) ( $row['content'] ?? '' ) ),
						'meta'    => array(
							Sources::META_ROW_ID         => $source_id,
							RunLedger::META_EDITED_TIME  => (string) ( $row['edited_time'] ?? '' ),
							RunLedger::META_CONTENT_HASH => isset( $row['content'] ) ? md5( (string) $row['content'] ) : '',
						),
					)
				);
				if ( $row_id instanceof WP_Error || $row_id < 1 ) {
					continue;
				}
				foreach ( $values as $key => $value ) {
					$store->write_value( (int) $row_id, $fields[ $key ]['id'], $fields[ $key ]['type'], $value, $collection_id, 'private' );
				}
				if ( $has_formulas ) {
					FormulaMaterializer::recompute_row( $collection_id, (int) $row_id );
				}
				$this->ledger->mark_seen( (int) $row_id, $job['run_id'], $collection_id );
				++$counts['created'];
				continue;
			}

			$row_id = (int) $row_id;
			// Stamped even when left as it is, so it isn't taken for a row
			// the source deleted.
			$this->ledger->mark_seen( $row_id, $job['run_id'], $collection_id );
			if ( ! Documents::is_live_status( (string) get_post_status( $row_id ) ) || DocumentFreeze::is_frozen( $row_id ) ) {
				continue;
			}

			$changed = isset( $returning[ $source_id ] )
				&& is_array( $documents->change_memberships( $row_id, array_merge( $documents->membership_ids( $row_id ), array( $collection_id ) ) ) );
			if ( $this->update_row( $row_id, $title, $row, $values, $fields, $collection_id ) ) {
				$changed = true;
			}
			if ( $changed ) {
				if ( $has_formulas ) {
					FormulaMaterializer::recompute_row( $collection_id, $row_id );
				}
				++$counts['updated'];
			}
		}
		return $counts;
	}

	/**
	 * Writes what changed on a row: its title, body and source values.
	 *
	 * @param int                                     $row_id        Row document ID.
	 * @param string                                  $title         Title in the source.
	 * @param array                                   $row           Row from the source.
	 * @param array<string,mixed>                     $values        Values, as stored.
	 * @param array<string,array{id:int,type:string}> $fields        Source fields by key.
	 * @param int                                     $collection_id Collection document ID.
	 * @return bool Whether anything changed.
	 */
	private function update_row( int $row_id, string $title, array $row, array $values, array $fields, int $collection_id ): bool {
		$changed = false;
		$payload = array( 'id' => $row_id );
		if ( get_post_field( 'post_title', $row_id ) !== self::stored_title( $title, $row_id ) ) {
			$payload['title'] = wp_slash( $title );
		}
		if ( isset( $row['content'] ) ) {
			$hash = md5( (string) $row['content'] );
			if ( (string) get_post_meta( $row_id, RunLedger::META_CONTENT_HASH, true ) !== $hash ) {
				$content            = (string) get_post_field( 'post_content', $row_id );
				$payload['content'] = wp_slash( DocumentIdentity::with_properties_block( DocumentPropertiesBlock::header_blocks( $content ) . (string) $row['content'] ) );
				update_post_meta( $row_id, RunLedger::META_CONTENT_HASH, $hash );
			}
		}
		update_post_meta( $row_id, RunLedger::META_EDITED_TIME, (string) ( $row['edited_time'] ?? '' ) );
		if ( count( $payload ) > 1 ) {
			$saved   = ( new Documents() )->save( $payload );
			$changed = ! ( $saved instanceof WP_Error );
		}

		$store  = new FieldValueStore();
		$status = (string) get_post_status( $row_id );
		foreach ( $fields as $key => $field ) {
			$value = $values[ $key ] ?? null;
			if ( self::same_value( $row_id, $field['id'], $field['type'], $value ) ) {
				continue;
			}
			$store->write_value( $row_id, $field['id'], $field['type'], $value, $collection_id, $status );
			$changed = true;
		}
		return $changed;
	}

	/**
	 * A title as saving would store it. Without `unfiltered_html`, saving
	 * strips markup from it, and comparing with the source's title as it
	 * is would write it again on every sync.
	 *
	 * @param string $title  Title in the source.
	 * @param int    $row_id Row document ID.
	 */
	private static function stored_title( string $title, int $row_id ): string {
		return wp_unslash( (string) sanitize_post_field( 'post_title', wp_slash( $title ), $row_id, 'db' ) );
	}

	/**
	 * A row's values from the source, by key, as saving stores them, for
	 * the fields the collection has.
	 *
	 * @param array<string,array{id:int,type:string}> $fields Source fields by key.
	 * @param array<string,mixed>                     $values Values by key.
	 * @return array<string,mixed>
	 */
	private function stored_values( array $fields, array $values ): array {
		$out = array();
		foreach ( $values as $key => $value ) {
			if ( ! isset( $fields[ $key ] ) || null === $value ) {
				continue;
			}
			$type = $fields[ $key ]['type'];
			if ( 'multiselect' === $type ) {
				$out[ $key ] = array_values( array_filter( array_map( array( TextValue::class, 'normalize' ), is_array( $value ) ? $value : array( $value ) ), 'strlen' ) );
				continue;
			}
			if ( 'checkbox' === $type ) {
				// Takes text like "TRUE" or "false" too.
				$out[ $key ] = filter_var( $value, FILTER_VALIDATE_BOOLEAN );
				continue;
			}
			$out[ $key ] = $value;
		}
		return $out;
	}

	/**
	 * Whether a row already holds this value, compared the way saving
	 * stores it.
	 *
	 * @param int    $row_id   Row document ID.
	 * @param int    $field_id Field ID.
	 * @param string $type     Field type.
	 * @param mixed  $value    Value from the source, or null for none.
	 */
	private static function same_value( int $row_id, int $field_id, string $type, mixed $value ): bool {
		$key    = Relations::meta_key( $field_id );
		$stored = get_post_meta( $row_id, $key, false );
		if ( 'multiselect' === $type ) {
			return array_map( 'strval', $stored ) === array_map( 'strval', (array) $value );
		}
		if ( null === $value || '' === $value || array() === $value ) {
			return array() === $stored;
		}
		if ( 1 !== count( $stored ) ) {
			return false;
		}
		$expected = match ( $type ) {
			'number'           => is_numeric( $value ) ? (string) (float) $value : (string) $value,
			'checkbox'         => $value ? '1' : '',
			'date', 'datetime' => (string) DateValue::normalize( $value, $type ),
			default            => TextValue::normalize( $value ),
		};
		return (string) $stored[0] === $expected;
	}

	/**
	 * Whether the collection has formulas, which Cortext calculates from a
	 * row's values.
	 *
	 * @param int $collection_id Collection document ID.
	 */
	private function has_formulas( int $collection_id ): bool {
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			if ( 'formula' === get_post_meta( $field_id, 'type', true ) ) {
				return true;
			}
		}
		return false;
	}

	private static function job_option( int $collection_id ): string {
		return 'cortext_sync_job_' . $collection_id;
	}

	private static function lock_option( int $collection_id ): string {
		return 'cortext_sync_lock_' . $collection_id;
	}
}
