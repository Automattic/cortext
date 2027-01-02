<?php
/**
 * Which properties the front matter of some files makes, and of which type.
 *
 * A property takes a type only when every value reads as one. Anything
 * mixed is text, which holds it all.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Import\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Markdown\FileReading;
use Cortext\Markdown\FrontMatter;
use Cortext\Markdown\Properties;

final class EntryTypes {

	/**
	 * Entries read as something of the document itself, spelled just so.
	 * Its dates have more names; see `Dates`.
	 */
	public const UNDERSTOOD = array( 'title', 'icon', 'cover' );

	/** Entries that say something to Obsidian or its plugins, not about the document. */
	private const NOT_PROPERTIES = array( 'cssclasses', 'cssclass', 'kanban-plugin' );

	/** Entries with tags, whichever way they're typed. */
	private const TAGS = array( 'tags', 'tag' );

	/** Most options a property can have. */
	private const MAX_OPTIONS = 1000;

	/** Longest option. */
	private const MAX_OPTION_LENGTH = 40;

	/** Most different values text can have to become options. */
	private const MAX_CHOICES = 12;

	/**
	 * Makes a list to add files to.
	 *
	 * @param array<string,array{kinds:array<string,int>,values:array<string,int>}> $entries Kinds of value and how many
	 *                                                                                       times each value appears, by
	 *                                                                                       entry name.
	 */
	public function __construct( private array $entries = array() ) {}

	/**
	 * The entries, to save them.
	 */
	public function to_array(): array {
		return $this->entries;
	}

	/**
	 * Adds a file.
	 *
	 * @param array<string,mixed> $data Front matter entries.
	 * @return bool Whether any of them makes a property.
	 */
	public function add( array $data ): bool {
		$has_any = false;
		foreach ( self::properties_in( $data ) as $name => $value ) {
			$name = (string) $name;
			$kind = self::kind( $value );
			if ( 'other' === $kind ) {
				continue;
			}
			$has_any = true;

			$this->entries[ $name ]                 ??= array(
				'kinds'  => array(),
				'values' => array(),
			);
			$this->entries[ $name ]['kinds'][ $kind ] = ( $this->entries[ $name ]['kinds'][ $kind ] ?? 0 ) + 1;
			foreach ( in_array( $kind, array( 'text', 'list', 'number text', 'number' ), true ) ? (array) $value : array() as $one ) {
				$one    = self::text( $one );
				$values = $this->entries[ $name ]['values'];
				// One past the most there can be is enough to know there are too many.
				if ( '' !== $one && ( isset( $values[ $one ] ) || count( $values ) <= self::MAX_OPTIONS ) ) {
					$this->entries[ $name ]['values'][ $one ] = ( $values[ $one ] ?? 0 ) + 1;
				}
			}
		}
		return $has_any;
	}

	/**
	 * The properties, in the order their entries first appear.
	 *
	 * @return array<int,array{name:string,type:string,options:string[]}>
	 */
	public function properties(): array {
		$properties = array();
		foreach ( $this->entries as $name => $entry ) {
			$type    = self::type( $entry['kinds'], $entry['values'] );
			$options = array();
			if ( in_array( $type, array( 'select', 'multiselect' ), true ) ) {
				arsort( $entry['values'] );
				$options = array_map( 'strval', array_keys( $entry['values'] ) );
			}
			$properties[] = array(
				'name'    => (string) $name,
				'type'    => $type,
				'options' => $options,
			);
		}
		return $properties;
	}

	/**
	 * The entries of a file that can be properties, with tags as a list.
	 * Entries Cortext or another app keeps for itself aren't here. Most of
	 * Cortext's only mean that in a file it wrote: elsewhere, `author` may
	 * well be who wrote a book.
	 *
	 * @param array<string,mixed> $data Front matter entries.
	 * @return array<string,mixed>
	 */
	public static function properties_in( array $data ): array {
		// A date the document couldn't take is the only `created` left here.
		$taken = array( ...( isset( $data['cortext_id'] ) ? array_diff( FileReading::RESERVED, array( 'created' ) ) : self::UNDERSTOOD ), Properties::TRAITS );
		$found = array();
		foreach ( $data as $name => $value ) {
			// As the property will be called, to find it by its name.
			$name  = trim( sanitize_text_field( (string) $name ) );
			$lower = strtolower( $name );
			if ( '' === $name || null === $value || '' === $value || array() === $value || in_array( $name, $taken, true ) || in_array( $lower, self::NOT_PROPERTIES, true ) || str_starts_with( $lower, 'excalidraw' ) ) {
				continue;
			}
			if ( in_array( $lower, self::TAGS, true ) ) {
				$name  = 'tags';
				$value = array_merge( (array) ( $found['tags'] ?? array() ), self::tags( $value ) );
				if ( array() === $value ) {
					continue;
				}
			}
			$found[ $name ] = $value;
		}
		return $found;
	}

	/**
	 * Tags as a list, whether they were one or typed on a line.
	 *
	 * @param mixed $value Entry value.
	 * @return array
	 */
	private static function tags( $value ): array {
		if ( is_string( $value ) ) {
			$value = preg_split( str_contains( $value, ',' ) ? '/,/' : '/\s+/', $value );
		}
		$tags = array_map( static fn( $tag ) => is_scalar( $tag ) ? ltrim( self::text( $tag ), '#' ) : $tag, (array) $value );
		return array_values( array_unique( array_filter( $tags, static fn( $tag ): bool => '' !== $tag ), SORT_REGULAR ) );
	}

	/**
	 * A value as a property of some type takes it.
	 *
	 * @param mixed  $value Entry value.
	 * @param string $type  Type of the property.
	 * @return mixed
	 */
	public static function value( $value, string $type ) {
		if ( ! is_array( $value ) || 'other' === self::kind( $value ) ) {
			return $value;
		}
		$values = array_values( array_unique( array_filter( array_map( array( self::class, 'text' ), $value ), 'strlen' ) ) );
		return 'multiselect' === $type ? $values : implode( ', ', $values );
	}

	/**
	 * One value as text, without spaces around it.
	 *
	 * @param mixed $value Value.
	 */
	private static function text( $value ): string {
		return is_bool( $value ) ? ( $value ? 'true' : 'false' ) : trim( (string) $value );
	}

	/**
	 * The type that fits every value of an entry.
	 *
	 * @param array<string,int> $kinds  Kinds of value.
	 * @param array<string,int> $values Values, for the ones that are text.
	 */
	private static function type( array $kinds, array $values ): string {
		$has = static fn( string ...$only ): bool => array() === array_diff( array_keys( $kinds ), $only );
		return match ( true ) {
			$has( 'checkbox' )                   => 'checkbox',
			$has( 'number' ), $has( 'number', 'number text' ) && isset( $kinds['number'] ) => 'number',
			$has( 'date' )                       => 'date',
			$has( 'date', 'datetime' )           => 'datetime',
			$has( 'url' )                        => 'url',
			isset( $kinds['list'] ) && count( $values ) <= self::MAX_OPTIONS && $has( 'list', 'text', 'number', 'number text' ) => 'multiselect',
			$has( 'text' ) && self::repeats( $values ) => 'select',
			default                              => 'text',
		};
	}

	/**
	 * Whether text says one of a few things again and again, like `reading`
	 * or `finished`.
	 *
	 * @param array<string,int> $values Times each appears.
	 */
	private static function repeats( array $values ): bool {
		$total = array_sum( $values );
		foreach ( array_keys( $values ) as $value ) {
			if ( mb_strlen( (string) $value ) > self::MAX_OPTION_LENGTH || preg_match( '/\[\[|\]\(|[\r\n]/', (string) $value ) ) {
				return false;
			}
		}
		return $total >= 4 && count( $values ) <= min( self::MAX_CHOICES, $total / 2 );
	}

	/**
	 * What a value reads as. A record is `other`: no property holds one.
	 *
	 * @param mixed $value Entry value, not empty.
	 */
	private static function kind( $value ): string {
		if ( is_bool( $value ) ) {
			return 'checkbox';
		}
		if ( is_int( $value ) || is_float( $value ) ) {
			return abs( $value ) < 2 ** 53 ? 'number' : 'text';
		}
		if ( ! is_string( $value ) ) {
			return is_array( $value ) && array_is_list( $value ) && array_filter( $value, 'is_scalar' ) === $value ? 'list' : 'other';
		}
		if ( preg_match( '/^-?(?:0|[1-9]\d{0,14})(?:\.\d{1,10})?$/', $value ) ) {
			return 'number text';
		}
		if ( preg_match( '/^(\d{4})-(\d{2})-(\d{2})([T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/', $value, $date ) && checkdate( (int) $date[2], (int) $date[3], (int) $date[1] ) ) {
			return isset( $date[4] ) ? 'datetime' : 'date';
		}
		return preg_match( '/^https?:\/\/[^\s\/]\S*$/i', $value ) ? 'url' : 'text';
	}
}
