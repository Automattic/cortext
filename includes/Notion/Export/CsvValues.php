<?php
/**
 * Reads the values in the CSV file Notion exports for a database.
 *
 * The file has every row, with each value written the way Notion shows it:
 * dates in words (`February 1, 2027 2:00 PM (GMT+1)`), numbers with their
 * currency (`$24,000.00`), checkboxes as `Yes` or `No`, lists joined by
 * commas, and links to other pages as `Title (path/Title <id>.html)`. This
 * turns them back into values, and tells what kind of property a column
 * is from its values when nothing else says.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Notion\Export;

defined( 'ABSPATH' ) || exit;

use Cortext\Notion\BlockConverter;

final class CsvValues {

	/**
	 * How Notion writes a date, with or without a time.
	 */
	private const DATE_FORMATS = array( 'F j, Y', 'M j, Y', 'Y/m/d', 'm/d/Y', 'd/m/Y', 'Y-m-d' );
	private const TIME_FORMATS = array( 'g:i A', 'H:i' );

	/**
	 * Currency signs Notion writes before or after a number, by the number
	 * format they stand for. Longer signs come first, so `R$` isn't read
	 * as `$`.
	 */
	private const CURRENCIES = array(
		'R$' => 'real',
		'$'  => 'dollar',
		'€'  => 'euro',
		'£'  => 'pound',
		'¥'  => 'yen',
		'₹'  => 'rupee',
		'₩'  => 'won',
	);

	/**
	 * Every line of a CSV file, the first one being the column names.
	 *
	 * @param string $path CSV file.
	 * @return string[][]
	 */
	public static function read( string $path ): array {
		$handle = fopen( $path, 'rb' ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fopen
		if ( false === $handle ) {
			return array();
		}
		$lines = array();
		while ( true ) {
			$line = fgetcsv( $handle, null, ',', '"', '' );
			if ( false === $line ) {
				break;
			}
			if ( array( null ) !== $line ) {
				$lines[] = array_map( 'strval', $line );
			}
		}
		fclose( $handle ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose
		if ( isset( $lines[0][0] ) ) {
			// Notion starts the file with a byte order mark.
			$lines[0][0] = (string) preg_replace( '/^\xEF\xBB\xBF/', '', $lines[0][0] );
		}
		return $lines;
	}

	/**
	 * A date or a range of dates, as Notion's API gives them: ISO dates,
	 * with the time and its offset from UTC when Notion wrote them.
	 *
	 * @param string $text Date as Notion writes it.
	 * @return array{start:string,end:string|null}|null
	 */
	public static function date( string $text ): ?array {
		$parts = array_map( 'trim', explode( '→', $text ) );
		$start = self::instant( $parts[0] );
		if ( null === $start ) {
			return null;
		}
		return array(
			'start' => $start,
			'end'   => isset( $parts[1] ) ? self::instant( $parts[1] ) : null,
		);
	}

	/**
	 * A number, without its currency, thousands separators or percent
	 * sign. A percentage is a fraction, as Notion keeps it.
	 *
	 * @param string $text Number as Notion writes it.
	 */
	public static function number( string $text ): ?float {
		$text    = trim( $text );
		$percent = str_ends_with( $text, '%' );
		$clean   = str_replace( array( ',', ' ', '%' ), '', self::without_currency( $text ) );
		if ( '' === $clean || ! is_numeric( $clean ) ) {
			return null;
		}
		return $percent ? (float) $clean / 100 : (float) $clean;
	}

	/**
	 * The number format a column's values are written in, as Notion's API
	 * names it.
	 *
	 * @param string[] $values The column's values.
	 */
	public static function number_format( array $values ): string {
		foreach ( $values as $value ) {
			$value = trim( $value );
			if ( '' === $value ) {
				continue;
			}
			if ( str_ends_with( $value, '%' ) ) {
				return 'percent';
			}
			foreach ( self::CURRENCIES as $sign => $format ) {
				if ( str_contains( $value, $sign ) ) {
					return $format;
				}
			}
			return 'number';
		}
		return 'number';
	}

	/**
	 * Splits a list: multi-select options, people or files. Known options
	 * are matched first, since an option's name can hold a comma.
	 *
	 * @param string   $text  List as Notion writes it.
	 * @param string[] $known Option names the property has.
	 * @return string[]
	 */
	public static function items( string $text, array $known = array() ): array {
		$text  = trim( $text );
		$items = array();
		usort( $known, static fn( string $a, string $b ): int => strlen( $b ) - strlen( $a ) );
		while ( '' !== $text ) {
			foreach ( $known as $name ) {
				if ( '' !== $name && str_starts_with( $text, $name ) && preg_match( '/^,|^$/', substr( $text, strlen( $name ) ) ) ) {
					$items[] = $name;
					$text    = ltrim( substr( $text, strlen( $name ) ), ', ' );
					continue 2;
				}
			}
			$comma   = strpos( $text, ',' );
			$items[] = trim( false === $comma ? $text : substr( $text, 0, $comma ) );
			$text    = false === $comma ? '' : ltrim( substr( $text, $comma + 1 ) );
		}
		return array_values( array_filter( $items, static fn( string $item ): bool => '' !== $item ) );
	}

	/**
	 * The pages a relation links to: each written as its title, then the
	 * path of its file in brackets.
	 *
	 * @param string $text Relation as Notion writes it.
	 * @return array<int,array{title:string,path:string,id:string}>
	 */
	public static function links( string $text ): array {
		// Paths have their spaces encoded, which tells them from a title's
		// own brackets.
		preg_match_all( '/(?:^|,\s*)(.*?)\s*\((\S*?([0-9a-f]{32})\.(?:html|md|csv))\)/i', $text, $matches, PREG_SET_ORDER );
		$links = array();
		foreach ( $matches as $match ) {
			$links[] = array(
				'title' => $match[1],
				'path'  => rawurldecode( $match[2] ),
				'id'    => (string) BlockConverter::normalize_id( $match[3] ),
			);
		}
		return $links;
	}

	/**
	 * What kind of property a column most likely is, from its values, as
	 * Notion's API names it. Text when nothing fits every value.
	 *
	 * @param string[] $values The column's values.
	 */
	public static function infer_type( array $values ): string {
		$values = array_values( array_filter( array_map( 'trim', $values ), static fn( string $value ): bool => '' !== $value ) );
		if ( array() === $values ) {
			return 'rich_text';
		}
		$checks = array(
			'checkbox' => static fn( string $value ): bool => in_array( $value, array( 'Yes', 'No' ), true ),
			'number'   => static fn( string $value ): bool => null !== self::number( $value ),
			'date'     => static fn( string $value ): bool => null !== self::date( $value ),
			'url'      => static fn( string $value ): bool => (bool) preg_match( '#^https?://\S+$#i', $value ),
			'email'    => static fn( string $value ): bool => false !== is_email( $value ),
			'relation' => static fn( string $value ): bool => array() !== self::links( $value ),
			'files'    => static fn( string $value ): bool => array() === array_filter( self::items( $value ), static fn( string $item ): bool => ! preg_match( '#^(https?://\S+|[^:]*/[^/]+)\.[a-z0-9]{2,5}$#i', $item ) ),
		);
		foreach ( $checks as $type => $check ) {
			if ( count( array_filter( $values, $check ) ) === count( $values ) ) {
				return $type;
			}
		}
		return 'rich_text';
	}

	/**
	 * A date with or without a time, as ISO.
	 *
	 * @param string $text One date as Notion writes it.
	 */
	private static function instant( string $text ): ?string {
		$offset = '';
		if ( preg_match( '/\s*\(GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?\)\s*$/', $text, $matches ) ) {
			$offset = isset( $matches[1] ) && '' !== $matches[1]
				? sprintf( '%s%02d:%02d', $matches[1], (int) $matches[2], (int) ( $matches[3] ?? 0 ) )
				: '+00:00';
			$text   = substr( $text, 0, -strlen( $matches[0] ) );
		}
		$text = trim( $text );

		foreach ( self::DATE_FORMATS as $date_format ) {
			foreach ( self::TIME_FORMATS as $time_format ) {
				$parsed = \DateTimeImmutable::createFromFormat( '!' . $date_format . ' ' . $time_format, $text );
				if ( false !== $parsed && $parsed->format( $date_format . ' ' . $time_format ) === $text ) {
					return $parsed->format( 'Y-m-d\TH:i:s' ) . $offset;
				}
			}
			$parsed = \DateTimeImmutable::createFromFormat( '!' . $date_format, $text );
			if ( false !== $parsed && $parsed->format( $date_format ) === $text ) {
				return $parsed->format( 'Y-m-d' );
			}
		}
		return null;
	}

	private static function without_currency( string $text ): string {
		return str_replace( array_keys( self::CURRENCIES ), '', $text );
	}
}
