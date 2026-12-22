<?php
/**
 * Reads and writes the front matter at the top of a Markdown file.
 *
 * Only a small part of YAML is used: one `key: value` line per entry,
 * and a list of records as one `- {...}` line per record under its key.
 * Plain text is written as is, so it reads naturally; anything else
 * (numbers, booleans, lists, objects, and text that would read as one of
 * them) is written as JSON, which YAML also reads. A key that isn't plain
 * words is quoted.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

final class FrontMatter {

	private const FENCE = '---';

	/**
	 * Front matter and body as one Markdown file. No entries, no front
	 * matter.
	 *
	 * @param array<string,mixed> $data Entries in order.
	 * @param string              $body Markdown body.
	 */
	public static function compose( array $data, string $body ): string {
		if ( array() === $data ) {
			return $body;
		}

		$lines = array( self::FENCE );
		foreach ( $data as $key => $value ) {
			array_push( $lines, ...self::lines_for( (string) $key, $value ) );
		}
		$lines[] = self::FENCE;

		return implode( "\n", $lines ) . "\n\n" . $body;
	}

	/**
	 * The file Cortext would write, laid over the file as it is: entries
	 * Cortext doesn't own (like another app's `tags`), comments and blank
	 * lines stay where they are, byte for byte; an owned entry whose value
	 * didn't change keeps its line as written; a changed one gets new lines
	 * in its place; an owned entry Cortext no longer has goes; new ones
	 * follow the last entry Cortext owns (`id` goes first). The body is
	 * Cortext's.
	 *
	 * @param string              $existing File as it is.
	 * @param array<string,mixed> $data     Entries Cortext writes, in order.
	 * @param string[]            $owned    Entry names Cortext owns,
	 *                                      whether it writes them or not.
	 * @param string              $body     Markdown body.
	 */
	public static function merge( string $existing, array $data, array $owned, string $body ): string {
		if ( ! preg_match( '/^---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)/s', (string) preg_replace( '/^\x{FEFF}/u', '', $existing ), $match ) ) {
			return self::compose( $data, $body );
		}

		$owned = array_flip( array_merge( $owned, array_map( 'strval', array_keys( $data ) ) ) );
		$out   = array();
		$used  = array();
		$last  = -1;
		foreach ( self::items( $match[1] ) as $item ) {
			$key = $item['key'];
			if ( null === $key || ! isset( $owned[ $key ] ) ) {
				$out[] = $item['lines'];
				continue;
			}
			if ( ! array_key_exists( $key, $data ) || isset( $used[ $key ] ) ) {
				continue;
			}
			$used[ $key ] = true;
			$out[]        = self::same_value( $item['lines'], $key, $data[ $key ] ) ? $item['lines'] : self::lines_for( $key, $data[ $key ] );
			$last         = count( $out ) - 1;
		}

		$new = array();
		foreach ( $data as $key => $value ) {
			$key = (string) $key;
			if ( isset( $used[ $key ] ) ) {
				continue;
			}
			if ( 'id' === $key ) {
				array_unshift( $out, self::lines_for( $key, $value ) );
				++$last;
				continue;
			}
			array_push( $new, ...self::lines_for( $key, $value ) );
		}
		if ( array() !== $new ) {
			array_splice( $out, $last + 1, 0, array( $new ) );
		}

		$lines = array() === $out ? array() : array_merge( ...$out );
		if ( array() === $lines ) {
			return $body;
		}
		return self::FENCE . "\n" . implode( "\n", $lines ) . "\n" . self::FENCE . "\n\n" . $body;
	}

	/**
	 * Front matter lines in items: an entry with the lines of its list,
	 * or a comment or blank line on its own (no key).
	 *
	 * @param string $front_matter Lines between the fences.
	 * @return array<int,array{key:?string,lines:string[]}>
	 */
	private static function items( string $front_matter ): array {
		$items = array();
		foreach ( preg_split( '/\r\n|\r|\n/', $front_matter ) as $line ) {
			$is_continuation = array() !== $items && null !== $items[ count( $items ) - 1 ]['key'] && preg_match( '/^(\s+\S|-\s)/', $line );
			if ( $is_continuation ) {
				$items[ count( $items ) - 1 ]['lines'][] = $line;
				continue;
			}
			$entry   = '' === trim( $line ) || str_starts_with( ltrim( $line ), '#' ) ? null : self::entry( $line );
			$items[] = array(
				'key'   => null === $entry ? null : $entry[0],
				'lines' => array( $line ),
			);
		}
		return $items;
	}

	/**
	 * Whether an entry's lines, as written, hold a value.
	 *
	 * @param string[] $lines Entry lines.
	 * @param string   $key   Entry name.
	 * @param mixed    $value Value.
	 */
	private static function same_value( array $lines, string $key, $value ): bool {
		list( $data ) = self::split( self::FENCE . "\n" . implode( "\n", $lines ) . "\n" . self::FENCE . "\n" );
		return array_key_exists( $key, $data ) && self::json( $data[ $key ] ) === self::json( $value );
	}

	/**
	 * The lines for one entry: `key: value`, or one line per record for a
	 * list of records.
	 *
	 * @param string $key   Entry name.
	 * @param mixed  $value Value.
	 * @return string[]
	 */
	private static function lines_for( string $key, $value ): array {
		if ( ! self::is_record_list( $value ) ) {
			return array( self::key( $key ) . ': ' . self::value( $value ) );
		}
		$lines = array( self::key( $key ) . ':' );
		foreach ( $value as $item ) {
			$lines[] = '  - ' . self::json( $item );
		}
		return $lines;
	}


	/**
	 * The entries and the body of a Markdown file. A file without front
	 * matter is all body.
	 *
	 * @param string $markdown Markdown file.
	 * @return array{0:array<string,mixed>,1:string}
	 */
	public static function split( string $markdown ): array {
		$markdown = (string) preg_replace( '/^\x{FEFF}/u', '', $markdown );
		if ( ! preg_match( '/^---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)/s', $markdown, $match ) ) {
			return array( array(), $markdown );
		}

		$data = array();
		$list = null;
		foreach ( preg_split( '/\r\n|\r|\n/', $match[1] ) as $line ) {
			if ( '' === trim( $line ) || str_starts_with( ltrim( $line ), '#' ) ) {
				continue;
			}
			// An item of the list the last key opened.
			if ( null !== $list && preg_match( '/^\s*-\s+(.*)$/', $line, $item ) ) {
				$data[ $list ]   = (array) $data[ $list ];
				$data[ $list ][] = self::read_value( trim( $item[1] ) );
				continue;
			}
			// A line that looks meant for the list but isn't an item stays in
			// it as text, so a typo doesn't end the list unnoticed.
			if ( null !== $list && preg_match( '/^(\s+|-)/', $line ) ) {
				$data[ $list ]   = (array) $data[ $list ];
				$data[ $list ][] = trim( $line );
				continue;
			}
			$entry = self::entry( $line );
			$list  = null;
			if ( null !== $entry ) {
				$data[ $entry[0] ] = $entry[1];
				$list              = null === $entry[1] ? $entry[0] : null;
			}
		}

		return array( $data, ltrim( substr( $markdown, strlen( $match[0] ) ), "\r\n" ) );
	}

	/**
	 * A file with an entry set first in its front matter, and every other
	 * byte as it was. A file without front matter gets one.
	 *
	 * @param string $markdown Markdown file.
	 * @param string $key      Entry name.
	 * @param mixed  $value    Entry value.
	 */
	public static function with_entry( string $markdown, string $key, $value ): string {
		$line = self::key( $key ) . ': ' . self::value( $value );
		if ( ! preg_match( '/^(---[ \t]*\r?\n)(.*?)(\r?\n---[ \t]*(?:\r?\n|$))/s', $markdown, $match ) ) {
			return self::FENCE . "\n" . $line . "\n" . self::FENCE . "\n\n" . $markdown;
		}
		$lines = preg_split( '/\r\n|\r|\n/', $match[2] );
		$lines = array_values(
			array_filter(
				$lines,
				static function ( string $existing ) use ( $key ): bool {
					$entry = self::entry( $existing );
					return null === $entry || $entry[0] !== $key;
				}
			)
		);
		array_unshift( $lines, $line );
		return $match[1] . implode( "\n", $lines ) . $match[3] . substr( $markdown, strlen( $match[0] ) );
	}

	/**
	 * A key, quoted only when YAML would read it as something else: when it
	 * doesn't start with a letter or number, holds a colon or a comment
	 * (`Track #`), ends in a space or is a YAML word like `true`.
	 *
	 * @param string $key Key.
	 */
	private static function key( string $key ): string {
		$plain = preg_match( '/^[\p{L}\p{N}][^:\r\n]*$/u', $key )
			&& rtrim( $key ) === $key
			&& ! str_contains( $key, ' #' )
			&& ! preg_match( '/^(?:true|false|yes|no|on|off|null)$/i', $key );
		return $plain ? $key : self::json( $key );
	}

	/**
	 * A value: plain text as is, everything else as JSON.
	 *
	 * @param mixed $value Value.
	 */
	private static function value( $value ): string {
		if ( is_string( $value ) && self::is_plain( $value ) ) {
			return $value;
		}
		return self::json( $value );
	}

	/**
	 * Whether a value is a non-empty list of records.
	 *
	 * @param mixed $value Value.
	 */
	private static function is_record_list( $value ): bool {
		return is_array( $value ) && array() !== $value && array_is_list( $value )
			&& array() === array_filter( $value, static fn( $item ): bool => ! is_array( $item ) || array_is_list( $item ) );
	}

	/**
	 * Whether text reads back as the same text when written unquoted.
	 *
	 * @param string $text Text.
	 */
	private static function is_plain( string $text ): bool {
		if ( '' === $text || trim( $text ) !== $text || preg_match( '/[\r\n]|: | #/', $text ) ) {
			return false;
		}
		if ( preg_match( '/^[\[{"\'&*!|>%@`#,?:-]/', $text ) ) {
			return false;
		}
		// Words YAML reads as something other than text.
		if ( preg_match( '/^(?:true|false|yes|no|on|off|null|~)$/i', $text ) ) {
			return false;
		}
		return ! is_numeric( $text );
	}

	/**
	 * A `key: value` line read back, or null when it isn't one.
	 *
	 * @param string $line Line.
	 * @return array{0:string,1:mixed}|null
	 */
	private static function entry( string $line ): ?array {
		if ( str_starts_with( $line, '"' ) ) {
			if ( ! preg_match( '/^("(?:[^"\\\\]|\\\\.)*")\s*:(?:\s+(.*))?$/', $line, $match ) ) {
				return null;
			}
			$key = json_decode( $match[1] );
		} else {
			if ( ! preg_match( '/^([^:]+?)\s*:(?:\s+(.*))?$/', $line, $match ) ) {
				return null;
			}
			$key = $match[1];
		}

		return array( (string) $key, self::read_value( trim( $match[2] ?? '' ) ) );
	}

	/**
	 * A value read back: JSON when it parses as JSON, and the few YAML
	 * words people type by hand, otherwise text.
	 *
	 * @param string $text Value text.
	 * @return mixed
	 */
	private static function read_value( string $text ) {
		if ( '' === $text || '~' === $text || 'null' === strtolower( $text ) ) {
			return null;
		}
		$lower = strtolower( $text );
		if ( in_array( $lower, array( 'true', 'yes', 'on' ), true ) ) {
			return true;
		}
		if ( in_array( $lower, array( 'false', 'no', 'off' ), true ) ) {
			return false;
		}
		if ( preg_match( '/^[\[{"\d-]/', $text ) ) {
			$value = json_decode( $text, true );
			if ( JSON_ERROR_NONE === json_last_error() ) {
				return $value;
			}
		}
		if ( preg_match( '/^\[(.*)\]$/s', $text, $match ) ) {
			// A list typed by hand, like `[Books, Notes]`.
			$items = '' === trim( $match[1] ) ? array() : array_map( 'trim', explode( ',', $match[1] ) );
			return array_map( array( self::class, 'read_value' ), $items );
		}
		if ( preg_match( "/^'(.*)'$/", $text, $match ) ) {
			return str_replace( "''", "'", $match[1] );
		}
		return $text;
	}

	/**
	 * JSON for a value, readable as YAML.
	 *
	 * @param mixed $value Value.
	 */
	private static function json( $value ): string {
		return (string) wp_json_encode( $value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES );
	}
}
