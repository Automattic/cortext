<?php
/**
 * Puts the desktop app's site on the computer's time zone, once.
 *
 * The app's site was installed without a time zone, so it ran on UTC while the
 * people using it typed the hours on their own clock: 10:00 in Madrid was saved
 * as 10:00 UTC. The first request with the computer's time zone sets it and
 * turns each saved time into the moment that shows the same hour there. Days
 * without a time stay as they are, and so do the moments that were right
 * already: imported times and those a default of today filled in.
 *
 * Everything happens in one database transaction inside that request, which
 * the app's loading screen covers. If it's cut short nothing has changed, and
 * the next request starts over; the option that says it's done is part of the
 * same transaction, so it never runs twice. The values it replaced stay in
 * their own table.
 *
 * The site keeps that time zone from then on, even if the computer's changes.
 * Following it would move the hours people typed, and midnights to the day
 * before.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Runtime;

defined( 'ABSPATH' ) || exit;

use Cortext\Collections\ViewConfig;
use Cortext\FieldValues\DateTimeValue;
use Cortext\FieldValues\FieldValueIndex;
use Cortext\Fields\DateValue;
use Cortext\Fields\FieldDefaults;
use Cortext\Formula\Materializer;
use Cortext\Notion\Importer;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\Taxonomy\TraitTaxonomy;
use DateTimeImmutable;
use DateTimeZone;
use RuntimeException;
use Throwable;

final class DesktopTimeZone {

	/** The time zone the site had once this was settled. */
	public const OPTION = 'cortext_desktop_time_zone';

	/** Keeps a conversion that failed from running again on every request. */
	private const FAILED_TRANSIENT = 'cortext_desktop_time_zone_failed';

	private const BATCH_SIZE = 1000;

	/** How long after creating a document its default values can be written. */
	private const SECONDS_TO_FILL_IN = 2;

	/** Columns with a date on the site's clock, and the same date in UTC. */
	private const LOCAL_DATES = array(
		array( 'posts', 'post_date', 'post_date_gmt' ),
		array( 'posts', 'post_modified', 'post_modified_gmt' ),
		array( 'comments', 'comment_date', 'comment_date_gmt' ),
	);

	public function register(): void {
		// After the migrations.
		add_action( 'init', array( $this, 'run' ), 21 );
	}

	/**
	 * The values as they were before the conversion. Text of a document has no
	 * meta ID.
	 */
	public static function backup_table(): string {
		global $wpdb;
		return $wpdb->prefix . 'cortext_time_zone_backup';
	}

	public function run(): void {
		if ( ( new Features() )->is_desktop() && defined( 'CORTEXT_DESKTOP_TIME_ZONE' ) && ! wp_installing() ) {
			$this->apply( (string) CORTEXT_DESKTOP_TIME_ZONE );
		}
	}

	/**
	 * Sets the site's time zone and converts what was saved without one.
	 *
	 * @param string $name Time zone name, such as `Europe/Madrid`.
	 * @return bool Whether the site was converted now.
	 */
	public function apply( string $name ): bool {
		if ( false !== get_option( self::OPTION ) ) {
			return false;
		}
		if ( '' !== (string) get_option( 'timezone_string' ) || 0.0 !== (float) get_option( 'gmt_offset' ) ) {
			// Someone chose it in the site's settings.
			update_option( self::OPTION, wp_timezone_string() );
			return false;
		}
		if ( ! in_array( $name, timezone_identifiers_list( DateTimeZone::ALL_WITH_BC ), true ) || get_transient( self::FAILED_TRANSIENT ) ) {
			return false;
		}

		global $wpdb;

		ignore_user_abort( true );
		// phpcs:ignore Squiz.PHP.DiscouragedFunctions.Discouraged -- Stopping halfway would mean starting over.
		set_time_limit( 0 );

		// The cache isn't part of the transaction. If PHP dies here, a cache
		// that outlives it would keep a time zone the database doesn't have.
		$settled = false;
		register_shutdown_function(
			static function () use ( &$settled ): void {
				if ( ! $settled ) {
					wp_cache_flush();
				}
			}
		);

		try {
			// Creating a table would end a transaction, so it goes first.
			self::create_backup_table();
			self::query( 'START TRANSACTION' );
			// Writing first makes a second request wait here for this one.
			$is_first = self::query(
				$wpdb->prepare(
					"INSERT IGNORE INTO {$wpdb->options} ( option_name, option_value, autoload ) VALUES ( %s, %s, 'on' )",
					self::OPTION,
					$name
				)
			);
			if ( $is_first > 0 ) {
				$this->convert( new DateTimeZone( $name ) );
				self::check_saved( 'timezone_string', $name );
			}
			self::query( 'COMMIT' );
		} catch ( Throwable $error ) {
			$wpdb->query( 'ROLLBACK' ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
			wp_cache_flush();
			$settled = true;
			set_transient( self::FAILED_TRANSIENT, 1, HOUR_IN_SECONDS );
			// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- The app keeps PHP's log.
			error_log( "Couldn't set Cortext's time zone: " . $error->getMessage() );
			return false;
		}

		wp_cache_flush();
		$settled = true;
		return $is_first > 0;
	}

	private function convert( DateTimeZone $zone ): void {
		$changed = self::convert_values( $zone );
		self::convert_filters( $zone );
		self::convert_local_dates( $zone );

		wp_cache_flush();
		update_option( 'timezone_string', $zone->getName() );

		$index = new FieldValueIndex();
		foreach ( $changed as $field_id => $document_ids ) {
			foreach ( array_chunk( $document_ids, self::BATCH_SIZE ) as $chunk ) {
				$index->index_rows_field( $chunk, $field_id );
				self::forget( $chunk );
			}
		}
		// Formulas store their results, and what they say of a time depends on
		// the site's clock.
		foreach ( TraitTaxonomy::all_trait_ids() as $collection_id ) {
			Materializer::recompute_collection( (int) $collection_id );
		}
		$index->flush_pending_sync();
	}

	/**
	 * Makes sure the database has an option. A failing disk can undo the whole
	 * transaction by itself, and WordPress doesn't always say that it couldn't
	 * save.
	 *
	 * @param string $option Option name.
	 * @param string $value  The value it should have.
	 * @throws RuntimeException When it doesn't, so the transaction is undone.
	 */
	private static function check_saved( string $option, string $value ): void {
		global $wpdb;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery -- The cache would answer with what WordPress tried to save.
		if ( $value !== $wpdb->get_var( $wpdb->prepare( "SELECT option_value FROM {$wpdb->options} WHERE option_name = %s", $option ) ) ) {
			throw new RuntimeException( "The database did not save {$option}." ); // phpcs:ignore WordPress.Security.EscapeOutput -- Goes to the log.
		}
	}

	/**
	 * Copies every saved time to the backup table and converts it.
	 *
	 * @param DateTimeZone $zone The site's new time zone.
	 * @return array<int,int[]> Documents changed, by property.
	 * @throws RuntimeException When the database fails, so the transaction is undone.
	 */
	private static function convert_values( DateTimeZone $zone ): array {
		global $wpdb;

		$keys  = self::datetime_keys();
		$today = self::keys_filled_with_today( $keys );
		// WordPress doesn't say when it couldn't read. Without a transaction,
		// what follows couldn't be undone.
		self::check_saved( self::OPTION, $zone->getName() );
		if ( array() === $keys ) {
			return array();
		}

		$table = self::backup_table();
		// phpcs:disable WordPress.DB.PreparedSQL, WordPress.DB.PreparedSQLPlaceholders -- Table names and placeholders come from this class.
		// Revisions and what's in Trash go too: either can be restored.
		self::query(
			$wpdb->prepare(
				"INSERT INTO {$table} ( meta_id, post_id, meta_key, old_value, new_value )
				SELECT meta_id, post_id, meta_key, meta_value, meta_value FROM {$wpdb->postmeta}
				WHERE meta_value <> '' AND meta_key IN ( " . implode( ', ', array_fill( 0, count( $keys ), '%s' ) ) . ' )',
				$keys
			)
		);

		$imported = self::imported_values();
		$changed  = array();
		$last     = 0;
		do {
			$rows = $wpdb->get_results( // phpcs:ignore WordPress.DB.DirectDatabaseQuery
				$wpdb->prepare(
					"SELECT b.meta_id, b.post_id, b.meta_key, b.old_value, p.post_type, p.post_parent, d.post_date_gmt AS created FROM {$table} b
					INNER JOIN {$wpdb->posts} p ON p.ID = b.post_id
					LEFT JOIN {$wpdb->posts} d ON d.ID = CASE WHEN p.post_type = 'revision' THEN p.post_parent ELSE p.ID END
					WHERE b.meta_id > %d ORDER BY b.meta_id LIMIT %d",
					$last,
					self::BATCH_SIZE
				)
			);
			if ( '' !== $wpdb->last_error ) {
				throw new RuntimeException( $wpdb->last_error ); // phpcs:ignore WordPress.Security.EscapeOutput -- Goes to the log.
			}
			$is_last = count( $rows ) < self::BATCH_SIZE;
			foreach ( $rows as $row ) {
				$last        = (int) $row->meta_id;
				$is_revision = 'revision' === $row->post_type;
				$document_id = (int) ( $is_revision ? $row->post_parent : $row->post_id );
				$is_moment   = isset( $imported[ $document_id ][ $row->meta_key ][ $row->old_value ] )
					|| ( isset( $today[ $row->meta_key ] ) && self::is_filled_in( $row->old_value, (string) $row->created ) );
				if ( $is_moment && ! self::is_midnight( $row->old_value ) ) {
					continue;
				}
				$value = self::same_hour( $row->old_value, $zone );
				if ( $value === $row->old_value ) {
					continue;
				}
				self::query( $wpdb->prepare( "UPDATE {$table} SET new_value = %s WHERE meta_id = %d", $value, $last ) );
				self::query( $wpdb->prepare( "UPDATE {$wpdb->postmeta} SET meta_value = %s WHERE meta_id = %d", $value, $last ) );
				if ( ! $is_revision ) {
					$changed[ (int) substr( $row->meta_key, strlen( 'field-' ) ) ][] = $document_id;
				}
			}
		} while ( ! $is_last );
		// phpcs:enable

		return $changed;
	}

	/**
	 * Converts the times in the filters of saved views, which are in the
	 * collection's settings or in the view's block.
	 *
	 * @param DateTimeZone $zone The site's new time zone.
	 * @throws RuntimeException When the database fails, so the transaction is undone.
	 */
	private static function convert_filters( DateTimeZone $zone ): void {
		global $wpdb;

		$table = self::backup_table();
		// The filter's control saves times just like this, and nothing else in
		// a view does.
		$times   = static fn( string $json ): string => (string) preg_replace_callback(
			'/"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z)"/',
			static fn( array $found ): string => '"' . str_replace( '+00:00', '.000Z', self::same_hour( $found[1], $zone ) ) . '"',
			$json
		);
		$sources = array(
			array(
				"SELECT meta_id, post_id, meta_key, meta_value AS value FROM {$wpdb->postmeta} WHERE meta_key = %s AND meta_value LIKE %s",
				array( ViewConfig::META_KEY, '%.000Z"%' ),
				$times,
				"UPDATE {$wpdb->postmeta} SET meta_value = %s WHERE meta_id = %d",
				'meta_id',
			),
			array(
				"SELECT 0 AS meta_id, ID AS post_id, 'post_content' AS meta_key, post_content AS value FROM {$wpdb->posts} WHERE post_content LIKE %s AND post_content LIKE %s",
				array( '%<!-- wp:cortext/data-view %', '%.000Z"%' ),
				static fn( string $content ): string => (string) preg_replace_callback(
					'/<!-- wp:cortext\/data-view .*?-->/s',
					static fn( array $block ): string => $times( $block[0] ),
					$content
				),
				"UPDATE {$wpdb->posts} SET post_content = %s WHERE ID = %d",
				'post_id',
			),
		);

		// phpcs:disable WordPress.DB.PreparedSQL, WordPress.DB.DirectDatabaseQuery -- Table names come from this class.
		foreach ( $sources as list( $select, $args, $convert, $update, $id ) ) {
			$rows = $wpdb->get_results( $wpdb->prepare( $select, $args ) );
			if ( '' !== $wpdb->last_error ) {
				throw new RuntimeException( $wpdb->last_error ); // phpcs:ignore WordPress.Security.EscapeOutput -- Goes to the log.
			}
			foreach ( $rows as $row ) {
				$value = $convert( $row->value );
				if ( '' === $value || $value === $row->value ) {
					continue;
				}
				self::query(
					$wpdb->prepare(
						"INSERT INTO {$table} ( meta_id, post_id, meta_key, old_value, new_value ) VALUES ( %d, %d, %s, %s, %s )",
						$row->meta_id,
						$row->post_id,
						$row->meta_key,
						$row->value,
						$value
					)
				);
				self::query( $wpdb->prepare( $update, $value, $row->$id ) );
			}
		}
		// phpcs:enable
	}

	/**
	 * Meta keys of the properties with a time, wherever the property is.
	 *
	 * @return string[]
	 */
	private static function datetime_keys(): array {
		$field_ids = get_posts(
			array(
				'post_type'      => Field::POST_TYPE,
				'post_status'    => array_keys( get_post_stati() ),
				'fields'         => 'ids',
				'posts_per_page' => -1,
				'meta_key'       => 'type', // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
				'meta_value'     => 'datetime', // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
			)
		);

		return array_map( array( Relations::class, 'meta_key' ), $field_ids );
	}

	/**
	 * Meta keys of the properties whose default is today. Only the default they
	 * have now is known. Without it, a time counts as typed and keeps the hour
	 * it shows.
	 *
	 * @param string[] $keys Meta keys of properties with a time.
	 * @return array<string,true>
	 */
	private static function keys_filled_with_today( array $keys ): array {
		$today = array();
		foreach ( $keys as $key ) {
			$default = FieldDefaults::normalize_for_field( (int) substr( $key, strlen( 'field-' ) ) );
			if ( 'today' === ( $default['mode'] ?? '' ) ) {
				$today[ $key ] = true;
			}
		}
		return $today;
	}

	/**
	 * Whether a time is the moment its document was created, as a default of
	 * today leaves it. That moment was right already, like an imported one.
	 *
	 * @param string $value   Stored value.
	 * @param string $created When the document was created, in UTC.
	 */
	private static function is_filled_in( string $value, string $created ): bool {
		$moment = DateTimeValue::moment( $value );
		if ( null === $moment ) {
			return false;
		}
		// Never before: the default is written after the document.
		$seconds = $moment->getTimestamp() - (int) strtotime( $created . ' UTC' );
		return $seconds >= 0 && $seconds <= self::SECONDS_TO_FILL_IN;
	}

	/**
	 * Times that came with an import and nobody has changed since. Those were
	 * right already: only the hour they showed was wrong. An imported document
	 * keeps the source's edit time until someone edits it here, and WordPress
	 * then keeps a revision of how it was, with that same time.
	 *
	 * @return array<int,array<string,array<string,true>>> By document, meta key and value.
	 * @throws RuntimeException When the database fails, so the transaction is undone.
	 */
	private static function imported_values(): array {
		global $wpdb;

		$table = self::backup_table();
		// phpcs:disable WordPress.DB.PreparedSQL, WordPress.DB.DirectDatabaseQuery -- Table names come from this class.
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT e.post_id, e.meta_value AS edited, p.post_modified_gmt, b.meta_key, b.old_value FROM {$table} b
				INNER JOIN {$wpdb->posts} p ON p.ID = b.post_id
				INNER JOIN {$wpdb->postmeta} e ON e.meta_key = %s AND e.post_id = CASE WHEN p.post_type = 'revision' THEN p.post_parent ELSE p.ID END",
				Importer::META_ROW_EDITED_TIME
			)
		);
		// phpcs:enable
		if ( '' !== $wpdb->last_error ) {
			throw new RuntimeException( $wpdb->last_error ); // phpcs:ignore WordPress.Security.EscapeOutput -- Goes to the log.
		}

		$values = array();
		foreach ( $rows as $row ) {
			if ( DateTimeValue::moment( $row->edited )?->format( 'Y-m-d H:i:s' ) === $row->post_modified_gmt ) {
				$values[ (int) $row->post_id ][ $row->meta_key ][ $row->old_value ] = true;
			}
		}
		return $values;
	}

	/**
	 * Whether a value is a day, or some days, that a property with times keeps
	 * as midnight. Imports do that, and the day has to stay the same.
	 *
	 * @param string $value Stored value.
	 */
	private static function is_midnight( string $value ): bool {
		foreach ( explode( DateValue::SEPARATOR, $value ) as $part ) {
			if ( ! str_contains( $part, 'T00:00:00' ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * The value that shows in `$zone` the hour that `$value` shows in UTC. An
	 * hour that the clocks skipped there becomes the one after it. Days, and
	 * text without an offset, which is already read on the site's clock, stay
	 * as they are.
	 *
	 * @param string       $value Stored time, or two of them joined as a range.
	 * @param DateTimeZone $zone  The site's new time zone.
	 */
	public static function same_hour( string $value, DateTimeZone $zone ): string {
		$utc   = new DateTimeZone( 'UTC' );
		$parts = array();
		foreach ( explode( DateValue::SEPARATOR, $value ) as $part ) {
			if ( preg_match( '/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/', $part ) ) {
				$shown = DateTimeValue::moment( $part )?->format( 'Y-m-d H:i:s' );
				$part  = null === $shown ? $part : ( new DateTimeImmutable( $shown, $zone ) )->setTimezone( $utc )->format( DATE_RFC3339 );
			}
			$parts[] = $part;
		}
		return implode( DateValue::SEPARATOR, $parts );
	}

	/**
	 * Works out again the dates WordPress keeps on the site's clock, from the
	 * ones it keeps in UTC. Some lists sort by them.
	 *
	 * @param DateTimeZone $zone The site's new time zone.
	 */
	private static function convert_local_dates( DateTimeZone $zone ): void {
		global $wpdb;

		// phpcs:disable WordPress.DB.PreparedSQL, WordPress.DB.DirectDatabaseQuery -- Table and column names come from this class.
		foreach ( self::LOCAL_DATES as list( $table, $local, $gmt ) ) {
			$table = $wpdb->$table;
			$range = $wpdb->get_row( "SELECT MIN( {$gmt} ) AS first, MAX( {$gmt} ) AS last FROM {$table} WHERE {$gmt} > '1000-01-01 00:00:00'" );
			if ( null === $range || null === $range->first ) {
				continue;
			}
			$end     = strtotime( $range->last . ' UTC' ) + 1;
			$periods = $zone->getTransitions( strtotime( $range->first . ' UTC' ), $end );
			foreach ( $periods as $index => $period ) {
				self::query(
					$wpdb->prepare(
						"UPDATE {$table} SET {$local} = DATE_ADD( {$gmt}, INTERVAL %d SECOND ) WHERE {$gmt} >= %s AND {$gmt} < %s",
						$period['offset'],
						gmdate( 'Y-m-d H:i:s', $period['ts'] ),
						gmdate( 'Y-m-d H:i:s', $periods[ $index + 1 ]['ts'] ?? $end )
					)
				);
			}
		}
		// phpcs:enable
	}

	/**
	 * Drops documents from this request's memory. A cache shared with other
	 * requests keeps what it holds.
	 *
	 * @param int[] $document_ids Document IDs.
	 */
	private static function forget( array $document_ids ): void {
		if ( ! wp_using_ext_object_cache() ) {
			wp_cache_delete_multiple( $document_ids, 'posts' );
			wp_cache_delete_multiple( $document_ids, 'post_meta' );
		}
	}

	private static function create_backup_table(): void {
		global $wpdb;

		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		$table = self::backup_table();
		dbDelta(
			"CREATE TABLE {$table} (
			meta_id bigint(20) unsigned NOT NULL,
			post_id bigint(20) unsigned NOT NULL,
			meta_key varchar(191) NOT NULL,
			old_value longtext NOT NULL,
			new_value longtext NOT NULL,
			PRIMARY KEY  (meta_id,post_id)
			) {$wpdb->get_charset_collate()};"
		);
	}

	/**
	 * Runs a query and returns the rows it touched.
	 *
	 * @param string $sql Prepared query.
	 * @throws RuntimeException When it fails, so the transaction is undone.
	 */
	private static function query( string $sql ): int {
		global $wpdb;

		$result = $wpdb->query( $sql ); // phpcs:ignore WordPress.DB, PluginCheck.Security.DirectDB
		if ( false === $result ) {
			throw new RuntimeException( $wpdb->last_error ); // phpcs:ignore WordPress.Security.EscapeOutput -- Goes to the log.
		}
		return (int) $result;
	}
}
