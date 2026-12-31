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
 * Reading takes more: Obsidian writes all of it again in its own style when
 * someone edits a property there, with text over several lines and records
 * as indented blocks.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

final class FrontMatter {

	private const FENCE = '---';

	/** How many lists and records can be inside one another, over several lines. What's deeper is text. */
	private const MAX_DEPTH = 32;

	/**
	 * Front matter and body as one Markdown file. No entries, no front
	 * matter, unless the body would read as having one: a separator opens a
	 * document the same way.
	 *
	 * @param array<string,mixed> $data Entries in order.
	 * @param string              $body Markdown body.
	 */
	public static function compose( array $data, string $body ): string {
		if ( array() === $data ) {
			return null === self::parts( $body ) ? $body : self::FENCE . "\n\n" . self::FENCE . "\n\n" . $body;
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
		$parts = self::parts( $existing );
		if ( null === $parts ) {
			return self::with_opening( $existing, self::compose( $data, '' ) ) . ( array() === $data ? self::compose( array(), $body ) : $body );
		}

		$owned = array_flip( array_merge( $owned, array_map( 'strval', array_keys( $data ) ) ) );
		$out   = array();
		$used  = array();
		$last  = -1;
		foreach ( self::items( $parts['lines'] ) as $item ) {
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
			return self::compose( array(), $body );
		}
		$end = self::line_end( $parts['open'] );
		return $parts['open'] . implode( $end, $lines ) . $parts['close'] . ( '' === $body || '' !== $parts['body'] ? $parts['blank'] : $end . $end ) . $body;
	}

	/**
	 * The parts of a file, or null when it has no front matter: what opens
	 * it, its lines, what closes it, the blank lines after it and the body.
	 *
	 * @param string $markdown Markdown file.
	 * @return array{open:string,lines:string,close:string,blank:string,body:string}|null
	 */
	private static function parts( string $markdown ): ?array {
		// In two steps: one pattern for it all gives up on long front matter.
		if ( ! preg_match( '/^(?:\xEF\xBB\xBF)?---[ \t]*\r?\n/', $markdown, $open )
			|| ! preg_match( '/(?:\G|\r?\n)---[ \t]*(?=\r?\n|$)/', $markdown, $close, PREG_OFFSET_CAPTURE, strlen( $open[0] ) )
		) {
			return null;
		}
		$rest = substr( $markdown, $close[0][1] + strlen( $close[0][0] ) );
		$body = ltrim( $rest, "\r\n" );
		return array(
			'open'  => $open[0],
			'lines' => substr( $markdown, strlen( $open[0] ), $close[0][1] - strlen( $open[0] ) ),
			'close' => $close[0][0],
			'blank' => substr( $rest, 0, strlen( $rest ) - strlen( $body ) ),
			'body'  => $body,
		);
	}

	/**
	 * How the lines of some text end.
	 *
	 * @param string $text Text.
	 */
	private static function line_end( string $text ): string {
		return 2 * substr_count( $text, "\r\n" ) > substr_count( $text, "\n" ) ? "\r\n" : "\n";
	}

	/**
	 * Front matter for a file that had none, with its lines ended as there
	 * and after the mark some Windows apps start a file with.
	 *
	 * @param string $markdown     Markdown file.
	 * @param string $front_matter Front matter.
	 */
	private static function with_opening( string $markdown, string $front_matter ): string {
		return ( str_starts_with( $markdown, "\xEF\xBB\xBF" ) ? "\xEF\xBB\xBF" : '' ) . str_replace( "\n", self::line_end( $markdown ), $front_matter );
	}

	/**
	 * Front matter lines in items: an entry with the lines of its list,
	 * or a comment or blank line on its own (no key).
	 *
	 * @param string $front_matter Lines between the fences.
	 * @return array<int,array{key:?string,lines:string[]}>
	 */
	private static function items( string $front_matter ): array {
		$items  = array();
		$blanks = array();
		foreach ( preg_split( '/\r\n|\r|\n/', $front_matter ) as $line ) {
			$last = array() !== $items && null !== $items[ count( $items ) - 1 ]['key'] ? count( $items ) - 1 : -1;
			if ( $last >= 0 && '' === trim( $line ) ) {
				// Part of the entry only when more of it follows.
				$blanks[] = $line;
				continue;
			}
			if ( $last >= 0 && preg_match( '/^(\s+\S|-\s)/', $line ) ) {
				array_push( $items[ $last ]['lines'], ...$blanks, ...array( $line ) );
				$blanks = array();
				continue;
			}
			array_push( $items, ...array_map( array( self::class, 'aside' ), $blanks ) );
			$blanks  = array();
			$entry   = '' === trim( $line ) || str_starts_with( ltrim( $line ), '#' ) ? null : self::entry( $line );
			$items[] = array( 'key' => null === $entry ? null : $entry[0] ) + self::aside( $line );
		}
		array_push( $items, ...array_map( array( self::class, 'aside' ), $blanks ) );
		return $items;
	}

	/**
	 * A line that isn't part of an entry.
	 *
	 * @param string $line Line.
	 * @return array{key:null,lines:string[]}
	 */
	private static function aside( string $line ): array {
		return array(
			'key'   => null,
			'lines' => array( $line ),
		);
	}

	/**
	 * Whether an entry's lines, as written, hold a value. `1.10` holds the
	 * number 1.1.
	 *
	 * @param string[] $lines Entry lines.
	 * @param string   $key   Entry name.
	 * @param mixed    $value Value.
	 */
	private static function same_value( array $lines, string $key, $value ): bool {
		list( $data ) = self::split( self::FENCE . "\n" . implode( "\n", $lines ) . "\n" . self::FENCE . "\n" );
		if ( ! array_key_exists( $key, $data ) ) {
			return false;
		}
		$is_number = ( is_int( $value ) || is_float( $value ) ) && is_string( $data[ $key ] ) && is_numeric( $data[ $key ] );
		return $is_number ? (float) $data[ $key ] === (float) $value : self::json( $data[ $key ] ) === self::json( $value );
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
		$parts = self::parts( $markdown );
		return null === $parts
			? array( array(), (string) preg_replace( '/^\xEF\xBB\xBF/', '', $markdown ) )
			: array( self::read_entries( $parts['lines'] ), $parts['body'] );
	}

	/**
	 * Entries by name.
	 *
	 * @param string $text  Lines.
	 * @param int    $depth How many lists and records they're in.
	 * @return array<string,mixed>
	 */
	private static function read_entries( string $text, int $depth = 0 ): array {
		$data = array();
		foreach ( self::items( $text ) as $item ) {
			if ( null !== $item['key'] ) {
				$data[ $item['key'] ] = self::read_lines( self::entry( $item['lines'][0] )[2], array_slice( $item['lines'], 1 ), $depth );
			}
		}
		return $data;
	}

	/**
	 * A value that can go on in the lines below: a list, a record, or text.
	 *
	 * @param string   $text  What's next to the name, or to a list's dash.
	 * @param string[] $lines Lines below.
	 * @param int      $depth How many lists and records they're in.
	 * @return mixed
	 */
	private static function read_lines( string $text, array $lines, int $depth ) {
		if ( array() === $lines ) {
			return self::read_value( $text );
		}
		if ( preg_match( '/^([|>])[-+0-9]*(?:\s+#.*)?$/', $text, $block ) ) {
			$written = implode( "\n", self::outdent( $lines ) );
			// `>` breaks long lines: only a blank one is a new line.
			return '|' === $block[1] ? $written : (string) preg_replace_callback( '/(?<=\S)\n(\n*)(?=\S)/', static fn( array $breaks ): string => '' === $breaks[1] ? ' ' : $breaks[1], $written );
		}
		if ( '' !== $text && ! str_starts_with( $text, '#' ) ) {
			$is_quoted = str_starts_with( $text, '"' );
			$pieces    = array( $text );
			foreach ( $lines as $line ) {
				$line = trim( $line );
				$last = $pieces[ count( $pieces ) - 1 ];
				if ( $is_quoted && 1 === ( strlen( $last ) - strlen( rtrim( $last, '\\' ) ) ) % 2 ) {
					$pieces[ count( $pieces ) - 1 ] = substr( $last, 0, -1 );
					$pieces[]                       = $line;
				} elseif ( '' === $line ) {
					$pieces[] = $is_quoted ? '\n' : "\n";
				} else {
					$pieces[] = preg_match( '/(?:\n|\\\\n)$/', $last ) ? $line : ' ' . $line;
				}
			}
			$text = implode( '', $pieces );
			return self::read_value( $text );
		}

		$lines = self::outdent( $lines );
		if ( $depth >= self::MAX_DEPTH ) {
			return implode( "\n", $lines );
		}
		// Blank lines and comments between entries, not the ones in a text.
		$says = array_values( array_filter( $lines, static fn( string $line ): bool => (bool) preg_match( '/^[^\s#]/', $line ) ) );
		if ( array() === $says ) {
			return null;
		}
		if ( ! preg_match( '/^-(\s|$)/', $says[0] ) && array() === array_filter( $says, static fn( string $line ): bool => null === self::entry( $line ) ) ) {
			return self::read_entries( implode( "\n", $lines ), $depth + 1 );
		}
		$list = array();
		foreach ( $lines as $line ) {
			$last = count( $list ) - 1;
			if ( preg_match( '/^-(\s|$)/', $line ) ) {
				$list[] = array( ' ' . substr( $line, 1 ) );
			} elseif ( preg_match( '/^(\s|$)/', $line ) && $last >= 0 && is_array( $list[ $last ] ) ) {
				$list[ $last ][] = $line;
			} elseif ( '' !== trim( $line ) && ! str_starts_with( $line, '#' ) ) {
				// A line that looks meant for the list but isn't an item stays
				// in it as text, so a typo doesn't end the list unnoticed.
				$list[] = trim( $line );
			}
		}
		return array_map(
			static function ( $item ) use ( $depth ) {
				if ( ! is_array( $item ) ) {
					return $item;
				}
				$text = trim( $item[0] );
				// `- value: x` is a record; `- Dune: Part Two` is a title.
				if ( preg_match( '/^[a-z_]+:(?:\s|$)/', $text ) ) {
					return self::read_entries( implode( "\n", self::outdent( $item ) ), $depth + 1 );
				}
				while ( '' === trim( (string) end( $item ) ) && array() !== $item ) {
					array_pop( $item );
				}
				return self::read_lines( $text, array_slice( $item, 1 ), $depth + 1 );
			},
			$list
		);
	}

	/**
	 * Lines without the indentation they share.
	 *
	 * @param string[] $lines Lines.
	 * @return string[]
	 */
	private static function outdent( array $lines ): array {
		$indents = array_map( static fn( string $line ): int => strspn( $line, " \t" ), array_filter( $lines, static fn( string $line ): bool => '' !== trim( $line ) ) );
		$shared  = array() === $indents ? 0 : min( $indents );
		return array_map( static fn( string $line ): string => substr( $line, $shared ), $lines );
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
		if ( '' === $text || trim( $text ) !== $text || preg_match( '/[\x00-\x08\x0A-\x1F]|:\s|:$|\s#/', $text ) ) {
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
	 * An entry that's either true or false, or null when it says neither.
	 * It takes `yes` and `no` too, which people type by hand.
	 *
	 * @param array<string,mixed> $data Front matter entries.
	 * @param string              $key  Entry name.
	 */
	public static function flag( array $data, string $key ): ?bool {
		$value = $data[ $key ] ?? null;
		if ( is_string( $value ) ) {
			$value = array(
				'yes' => true,
				'on'  => true,
				'no'  => false,
				'off' => false,
			)[ strtolower( $value ) ] ?? null;
		}
		return is_bool( $value ) ? $value : null;
	}

	/**
	 * A `key: value` line read back, or null when it isn't one.
	 *
	 * @param string $line Line.
	 * @return array{0:string,1:mixed,2:string}|null Name, value and its text.
	 */
	private static function entry( string $line ): ?array {
		if ( str_starts_with( $line, '"' ) ) {
			if ( ! preg_match( '/^("(?:[^"\\\\]++|\\\\.)*+")\s*:(?:\s+(.*))?$/', $line, $match ) ) {
				return null;
			}
			$key = json_decode( $match[1] );
		} else {
			if ( ! preg_match( '/^([^:]+?)\s*:(?:\s+(.*))?$/', $line, $match ) ) {
				return null;
			}
			$key = $match[1];
		}

		$text = trim( $match[2] ?? '' );
		return array( (string) $key, self::read_value( $text ), $text );
	}

	/**
	 * A value read back: JSON when it parses as JSON, and the few words
	 * YAML has for the rest, otherwise text. `yes`, `no`, `on` and `off` are
	 * text, as in YAML 1.2: Obsidian takes their quotes off. So is a number
	 * that would come back another way, like `1.10`.
	 *
	 * @param string $text Value text.
	 * @return mixed
	 */
	private static function read_value( string $text ) {
		if ( '' === $text || '~' === $text || 'null' === strtolower( $text ) ) {
			return null;
		}
		if ( in_array( strtolower( $text ), array( 'true', 'false' ), true ) ) {
			return 'true' === strtolower( $text );
		}
		if ( preg_match( '/^[\[{"\d-]/', $text ) ) {
			$value = json_decode( self::quote_numbers( $text ), true );
			if ( JSON_ERROR_NONE === json_last_error() ) {
				return $value;
			}
		}
		if ( preg_match( '/^\[(.*)\]$/s', $text, $match ) ) {
			// A list typed by hand, like `[Books, 'Notes, 2026']`.
			if ( '' === trim( $match[1] ) ) {
				return array();
			}
			preg_match_all( '/\G(?:^|,)\s*("(?:[^"\\\\]++|\\\\.)*+"(?=\s*(?:,|\z))|\'(?:[^\']++|\'\')*+\'(?=\s*(?:,|\z))|[^,]*+)\s*/s', $match[1], $items );
			return array_map( static fn( string $item ) => self::read_value( trim( $item ) ), $items[1] );
		}
		if ( preg_match( "/^'(.*)'$/s", $text, $match ) ) {
			return str_replace( "''", "'", $match[1] );
		}
		return $text;
	}

	/**
	 * JSON with quotes around the numbers PHP would write another way.
	 *
	 * @param string $json JSON.
	 */
	private static function quote_numbers( string $json ): string {
		return (string) preg_replace_callback(
			'/"(?:[^"\\\\]++|\\\\.)*+"(*SKIP)(*FAIL)|-?\d[\d.eE+-]*+/s',
			static fn( array $number ): string => self::json( json_decode( $number[0] ) ) === $number[0] ? $number[0] : '"' . $number[0] . '"',
			$json
		);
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
