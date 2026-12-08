<?php
/**
 * Synced collection source: a CSV file published on the web, like a Google
 * Sheet published as CSV.
 *
 * Each line of the file is a row. One column gives the row its title and
 * another tells rows apart: a line without a value there, or repeating one
 * an earlier line has, is left out. Every other column is a property, keyed
 * by its header, so a header changed in the file makes a new property and
 * the old one keeps its values. Each property's type comes from the values
 * its column has when the property is made (see `column_type`).
 *
 * A sync reads the whole file once and keeps it in a transient for the run,
 * so each page writes the next lines without downloading it again. The
 * listing always has everything, so lines taken out of the file leave the
 * collection.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sources;

defined( 'ABSPATH' ) || exit;

use DateTimeImmutable;
use Cortext\Sync\RetryLater;
use WP_Error;

final class CsvFile implements Source {

	public const TYPE = 'csv';

	/** Largest file a collection syncs, in bytes. */
	public const MAX_BYTES = 5 * MB_IN_BYTES;

	/** Most lines a file can have, besides its header. */
	public const MAX_ROWS = 10000;

	/** Rows per page. */
	private const PER_PAGE = 200;

	/** Seconds a sync waits after a rate limit that didn't say how long. */
	private const RATE_LIMIT_SECONDS = 60;

	/** Prefix of the transient holding a run's rows. */
	private const TRANSIENT_PREFIX = 'cortext_csv_';

	/**
	 * Files read by this instance, by address, so the schema and the first
	 * page of a sync share one download.
	 *
	 * @var array<string,array{header:string[],records:array[]}|WP_Error>
	 */
	private array $tables = array();

	/**
	 * Rows of runs read by this instance, by transient key.
	 *
	 * @var array<string,array[]>
	 */
	private array $runs = array();

	/**
	 * Whether the file couldn't be read when the schema was made.
	 *
	 * @var bool
	 */
	private bool $schema_failed = false;

	/**
	 * Adds the source to the ones synced collections can sync from.
	 *
	 * @param array<string,Source> $sources Sources by type.
	 */
	public static function register( $sources ): array {
		$sources                 = is_array( $sources ) ? $sources : array();
		$sources[ self::TYPE ] ??= new self();
		return $sources;
	}

	public function name(): string {
		return __( 'Google Sheet or CSV', 'cortext' );
	}

	public function check( array $config, int $user_id ): array|WP_Error {
		$url = trim( (string) ( $config['url'] ?? '' ) );
		if ( ! self::is_https( $url ) ) {
			return self::not_https();
		}
		$table = $this->table( $url );
		if ( $table instanceof WP_Error ) {
			return $table;
		}

		$columns = self::columns_of( $table );
		$title   = (string) ( $config['title_column'] ?? '' );
		$id      = (string) ( $config['id_column'] ?? '' );
		$title   = '' === $title ? $columns[0] : $title;
		$id      = '' === $id ? $columns[0] : $id;
		foreach ( array( $title, $id ) as $column ) {
			if ( ! in_array( $column, $columns, true ) ) {
				return self::missing_column( $column );
			}
		}
		return array(
			'url'          => $url,
			'title_column' => $title,
			'id_column'    => $id,
		);
	}

	public function can_sync( array $config, int $user_id ): bool {
		return true;
	}

	public function label( array $config ): string {
		$url = (string) ( $config['url'] ?? '' );
		if ( self::is_google_sheet( $url ) ) {
			return __( 'Google Sheet', 'cortext' );
		}
		$name = rawurldecode( wp_basename( (string) wp_parse_url( $url, PHP_URL_PATH ) ) );
		return '' === $name ? (string) wp_parse_url( $url, PHP_URL_HOST ) : $name;
	}

	public function url( array $config ): string {
		return (string) ( $config['url'] ?? '' );
	}

	public function row_url( array $config, string $id ): string {
		return '';
	}

	public function stale_after(): int {
		return 5 * MINUTE_IN_SECONDS;
	}

	public function schema( array $config ): array {
		$table = $this->table( (string) ( $config['url'] ?? '' ) );
		if ( $table instanceof WP_Error ) {
			$this->schema_failed = true;
			return array();
		}

		$schema = array();
		foreach ( self::property_columns( $table['header'], $config ) as $index => $name ) {
			$schema[] = array(
				'key'  => $name,
				'name' => $name,
				'type' => self::column_type( array_column( $table['records'], $index ) ),
			);
		}
		return $schema;
	}

	public function fetch( array $config, int $user_id, array $cursor ): array|WP_Error {
		$key    = (string) ( $cursor['key'] ?? '' );
		$offset = (int) ( $cursor['offset'] ?? 0 );
		$rows   = '' === $key ? false : ( $this->runs[ $key ] ?? get_transient( self::TRANSIENT_PREFIX . $key ) );

		// A run starts by reading the file, and starts over when the rows it
		// kept are gone, so it still lists everything.
		if ( ! is_array( $rows ) ) {
			$rows = $this->read_rows( $config );
			if ( $rows instanceof WP_Error ) {
				return $rows;
			}
			$key    = str_replace( '-', '', wp_generate_uuid4() );
			$offset = 0;
			set_transient( self::TRANSIENT_PREFIX . $key, $rows, HOUR_IN_SECONDS );
		}
		$this->runs[ $key ] = $rows;

		$next = $offset + self::PER_PAGE;
		if ( $next >= count( $rows ) ) {
			delete_transient( self::TRANSIENT_PREFIX . $key );
			unset( $this->runs[ $key ] );
		}
		return array(
			'rows'     => array_slice( $rows, $offset, self::PER_PAGE ),
			'cursor'   => $next >= count( $rows ) ? null : array_merge(
				$cursor,
				array(
					'key'    => $key,
					'offset' => $next,
				)
			),
			'complete' => true,
		);
	}

	/**
	 * The header row of the file at an address.
	 *
	 * @param string $url Address of the file.
	 * @return string[]|WP_Error
	 */
	public function columns( string $url ): array|WP_Error {
		if ( ! self::is_https( $url ) ) {
			return self::not_https();
		}
		$table = $this->table( $url );
		return $table instanceof WP_Error ? $table : self::columns_of( $table );
	}

	/**
	 * The type a property takes from its column's values: number when
	 * every value is a number, checkbox when every one is TRUE or FALSE,
	 * date when every one is a `Y-m-d` date, URL when every one is a web
	 * address, and text otherwise. Empty values don't count, and a column
	 * with none is text.
	 *
	 * @param array $values The column's values.
	 */
	public static function column_type( array $values ): string {
		$values = array_filter( array_map( static fn( $value ): string => trim( (string) $value ), $values ), 'strlen' );
		if ( array() === $values ) {
			return 'text';
		}
		$checks = array(
			// A leading zero or plus sign is part of something like a postal
			// code or a phone number, which a number would lose.
			'number'   => static fn( string $value ): bool => is_numeric( $value ) && ! preg_match( '/^[+]|^-?0\d/', $value ),
			'checkbox' => static fn( string $value ): bool => in_array( strtolower( $value ), array( 'true', 'false' ), true ),
			'date'     => static function ( string $value ): bool {
				$date = DateTimeImmutable::createFromFormat( '!Y-m-d', $value );
				return false !== $date && $date->format( 'Y-m-d' ) === $value;
			},
			'url'      => static fn( string $value ): bool => 1 === preg_match( '#^https?://#i', $value ),
		);
		foreach ( $checks as $type => $check ) {
			if ( array() === array_filter( $values, static fn( string $value ): bool => ! $check( $value ) ) ) {
				return $type;
			}
		}
		return 'text';
	}

	/**
	 * Every row of the file, in order: the first line with each id, and
	 * none without one.
	 *
	 * @param array $config Collection settings.
	 * @return array[]|WP_Error
	 */
	private function read_rows( array $config ): array|WP_Error {
		$table = $this->table( (string) ( $config['url'] ?? '' ) );
		if ( $table instanceof WP_Error ) {
			// The properties weren't made from this file, so the run ends
			// and the next sync starts over instead of waiting to go on.
			return $this->schema_failed
				? new WP_Error( $table->get_error_code(), $table->get_error_message(), array( 'status' => $table->get_error_data()['status'] ?? 400 ) )
				: $table;
		}

		$header  = $table['header'];
		$columns = array();
		foreach ( array( 'title_column', 'id_column' ) as $setting ) {
			$columns[ $setting ] = array_search( (string) ( $config[ $setting ] ?? '' ), $header, true );
			if ( false === $columns[ $setting ] ) {
				return self::missing_column( (string) ( $config[ $setting ] ?? '' ) );
			}
		}
		$title = $columns['title_column'];
		$id    = $columns['id_column'];

		$properties = self::property_columns( $header, $config );
		$rows       = array();
		foreach ( $table['records'] as $record ) {
			$row_id = trim( (string) $record[ $id ] );
			if ( '' === $row_id || isset( $rows[ $row_id ] ) ) {
				continue;
			}
			$values = array();
			foreach ( $properties as $index => $name ) {
				$value           = trim( (string) $record[ $index ] );
				$values[ $name ] = '' === $value ? null : $value;
			}
			$rows[ $row_id ] = array(
				'id'          => $row_id,
				'title'       => trim( (string) $record[ $title ] ),
				'values'      => $values,
				'edited_time' => '',
			);
		}
		return array_values( $rows );
	}

	/**
	 * The columns that are properties, by index: all but the title one,
	 * and the first of any with the same header.
	 *
	 * @param string[] $header The file's header row.
	 * @param array    $config Collection settings.
	 * @return array<int,string>
	 */
	private static function property_columns( array $header, array $config ): array {
		return array_diff( array_unique( array_filter( $header, 'strlen' ) ), array( (string) ( $config['title_column'] ?? '' ) ) );
	}

	/**
	 * The named columns of a file, in order.
	 *
	 * @param array{header:string[]} $table The file.
	 * @return string[]
	 */
	private static function columns_of( array $table ): array {
		return array_values( array_unique( array_filter( $table['header'], 'strlen' ) ) );
	}

	/**
	 * The file at an address, read once per instance.
	 *
	 * @param string $url Address of the file.
	 * @return array{header:string[],records:array[]}|WP_Error
	 */
	private function table( string $url ): array|WP_Error {
		if ( ! isset( $this->tables[ $url ] ) ) {
			$body                 = self::download( $url );
			$this->tables[ $url ] = $body instanceof WP_Error ? $body : self::parse( $body );
		}
		return $this->tables[ $url ];
	}

	/**
	 * Downloads a file, refusing anything that isn't one, like a sign-in
	 * page.
	 *
	 * @param string $url Address of the file.
	 */
	private static function download( string $url ): string|WP_Error {
		$response = wp_safe_remote_get(
			self::csv_address( $url ),
			array(
				'timeout'             => 15,
				// One byte over, to tell a file that's too big.
				'limit_response_size' => self::MAX_BYTES + 1,
			)
		);
		if ( is_wp_error( $response ) ) {
			return RetryLater::unavailable( 'cortext_csv_unreachable', __( 'Couldn\'t reach that file. Trying again in a moment.', 'cortext' ) );
		}

		$status = (int) wp_remote_retrieve_response_code( $response );
		if ( 429 === $status ) {
			$seconds = RetryLater::seconds( $response );
			return RetryLater::rate_limited( 'cortext_csv_rate_limited', __( 'Couldn\'t read that file yet: its server asked to slow down. Trying again in a moment.', 'cortext' ), $seconds > 0 ? $seconds : self::RATE_LIMIT_SECONDS );
		}
		if ( $status >= 500 ) {
			return RetryLater::unavailable( 'cortext_csv_unavailable', __( 'Couldn\'t read that file yet: its server is having trouble. Trying again in a moment.', 'cortext' ) );
		}

		$type = strtolower( (string) wp_remote_retrieve_header( $response, 'content-type' ) );
		if ( $status < 200 || $status >= 300 || str_contains( $type, 'text/html' ) ) {
			if ( self::is_google_sheet( $url ) ) {
				return new WP_Error( 'cortext_csv_not_published', __( 'Couldn\'t read that sheet without signing in. In Google Sheets, use File > Share > Publish to web, pick CSV, and paste the link it gives you.', 'cortext' ), array( 'status' => 400 ) );
			}
			return new WP_Error( 'cortext_csv_not_a_file', __( 'Couldn\'t find a CSV file at that address. Check that it opens the file itself, without signing in.', 'cortext' ), array( 'status' => 400 ) );
		}

		$body = (string) wp_remote_retrieve_body( $response );
		if ( strlen( $body ) > self::MAX_BYTES ) {
			return new WP_Error(
				'cortext_csv_too_big',
				sprintf(
					/* translators: %d: largest file size, in megabytes. */
					__( 'Couldn\'t sync that file: it\'s over %d MB. Trim it down or split it up.', 'cortext' ),
					self::MAX_BYTES / MB_IN_BYTES
				),
				array( 'status' => 400 )
			);
		}
		return $body;
	}

	/**
	 * A file's header row and the lines under it, each with a value for
	 * every column. Quoted values can hold commas and line breaks.
	 *
	 * @param string $body The file.
	 * @return array{header:string[],records:array[]}|WP_Error
	 */
	private static function parse( string $body ): array|WP_Error {
		// Spreadsheets often start UTF-8 files with a byte order mark.
		if ( str_starts_with( $body, "\xEF\xBB\xBF" ) ) {
			$body = substr( $body, 3 );
		}
		// phpcs:disable WordPress.WP.AlternativeFunctions.file_system_operations_fopen, WordPress.WP.AlternativeFunctions.file_system_operations_fwrite, WordPress.WP.AlternativeFunctions.file_system_operations_fclose -- An in-memory stream for fgetcsv, not a file.
		$stream = fopen( 'php://temp', 'r+' );
		fwrite( $stream, $body );
		rewind( $stream );

		$header  = null;
		$records = array();
		$error   = null;
		while ( false !== ( $line = fgetcsv( $stream, null, ',', '"', '' ) ) ) { // phpcs:ignore Generic.CodeAnalysis.AssignmentInCondition.FoundInWhileCondition
			if ( array( null ) === $line ) {
				continue;
			}
			if ( null === $header ) {
				$header = array_map( static fn( $cell ): string => trim( (string) $cell ), $line );
				continue;
			}
			if ( count( $records ) >= self::MAX_ROWS ) {
				$error = new WP_Error(
					'cortext_csv_too_long',
					sprintf(
						/* translators: %d: most lines a file can have. */
						__( 'Couldn\'t sync that file: it has more than %d lines. Trim it down or split it up.', 'cortext' ),
						self::MAX_ROWS
					),
					array( 'status' => 400 )
				);
				break;
			}
			$records[] = array_pad( array_map( 'strval', $line ), count( $header ), '' );
		}
		fclose( $stream );
		// phpcs:enable

		if ( null !== $error ) {
			return $error;
		}
		if ( null === $header || array() === array_filter( $header, 'strlen' ) ) {
			return new WP_Error( 'cortext_csv_empty', __( 'Couldn\'t find any columns in that file. The first line should name them.', 'cortext' ), array( 'status' => 400 ) );
		}
		return array(
			'header'  => $header,
			'records' => $records,
		);
	}

	/**
	 * Where to download a file from. A Google Sheets link to the sheet
	 * itself asks for the sheet as CSV, which works when the sheet is
	 * shared with anyone who has the link.
	 *
	 * @param string $url Address of the file.
	 */
	private static function csv_address( string $url ): string {
		if ( ! preg_match( '#^https://docs\.google\.com/spreadsheets/d/([A-Za-z0-9_-]+)(?:/|$|\?|\#)#i', $url, $match ) || 'e' === $match[1] ) {
			return $url;
		}
		$export = "https://docs.google.com/spreadsheets/d/{$match[1]}/export?format=csv";
		return preg_match( '#[?&\#]gid=(\d+)#', $url, $gid ) ? $export . '&gid=' . $gid[1] : $export;
	}

	/**
	 * Whether an address is a Google Sheets one.
	 *
	 * @param string $url Address.
	 */
	private static function is_google_sheet( string $url ): bool {
		return 1 === preg_match( '#^https://docs\.google\.com/spreadsheets/#i', $url );
	}

	/**
	 * Whether an address is an `https://` one.
	 *
	 * @param string $url Address.
	 */
	private static function is_https( string $url ): bool {
		return 'https' === strtolower( (string) wp_parse_url( $url, PHP_URL_SCHEME ) ) && '' !== (string) wp_parse_url( $url, PHP_URL_HOST );
	}

	private static function not_https(): WP_Error {
		return new WP_Error( 'cortext_csv_address', __( 'Couldn\'t use that address. Paste one that starts with https://.', 'cortext' ), array( 'status' => 400 ) );
	}

	/**
	 * The error for a column the file doesn't have.
	 *
	 * @param string $column Column header.
	 */
	private static function missing_column( string $column ): WP_Error {
		return new WP_Error(
			'cortext_csv_column',
			sprintf(
				/* translators: %s: column header. */
				__( 'Couldn\'t find the column “%s” in that file. Maybe it was renamed?', 'cortext' ),
				$column
			),
			array( 'status' => 400 )
		);
	}
}
