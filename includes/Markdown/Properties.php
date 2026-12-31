<?php
/**
 * A document's collections and property values as front matter entries.
 *
 * `traits` lists the collections by name (see `Names`). Each property is
 * an entry named after it, in the collections' order, with a value people
 * can read and edit: text, numbers, true or false, dates as stored, lists
 * for multi-selects, the titles of related documents, the addresses of
 * files and the logins of people. A relation to one document, or a property
 * for one person, has one value instead of a list. A property whose name is
 * taken, by a front matter entry or another property, gets its collection's
 * name in parentheses.
 *
 * A file leaves some things out: the properties of collections the current
 * user can't open, related documents they can't open or that are in the
 * trash, files and people that were deleted, and the guests of a person
 * property. Reading the file back never takes those away.
 *
 * Formulas and rollups aren't written; Cortext fills them in. Nor are
 * unticked checkboxes, which read as empty. The number of an ID property
 * is, without its prefix. A file only gives it to a row that has none.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\FieldValues\PlaceValue;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\Fields\UniqueIdField;
use Cortext\Mention\People;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\Sync\Identity;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Post;

final class Properties {

	/** Entry that lists the collections. */
	public const TRAITS = 'traits';

	/** Types whose values are other posts or people. */
	private const LINKS = array( 'relation', 'files', 'person' );

	/** Types stored as one meta row per value. */
	private const LISTS = array( 'multiselect', ...self::LINKS );

	/**
	 * Entries for a document: `traits`, then one per property with a value.
	 *
	 * @param WP_Post  $post     Document.
	 * @param string[] $reserved Entry names already taken.
	 * @return array<string,mixed>
	 */
	public function entries( WP_Post $post, array $reserved ): array {
		$collections = self::collections_of( $post );
		if ( array() === $collections ) {
			return array();
		}

		$names = array_map( static fn( WP_Post $collection ): string => Names::of( (int) $collection->ID ), $collections );
		// By name, so the file reads the same however the document joined
		// its collections.
		sort( $names );
		$entries = array( self::TRAITS => $names );
		foreach ( self::fields( $collections, $reserved ) as $name => $field ) {
			$value = self::value( (int) $post->ID, $field['id'], $field['type'] );
			if ( null !== $value ) {
				$entries[ $name ] = $value;
			}
		}
		return $entries;
	}

	/**
	 * Every entry name a document's properties take, with a value or not.
	 *
	 * @param WP_Post  $post     Document.
	 * @param string[] $reserved Entry names already taken.
	 * @return string[]
	 */
	public function names( WP_Post $post, array $reserved ): array {
		return array_map( 'strval', array( self::TRAITS, ...array_keys( self::fields( self::collections_of( $post ), $reserved ) ) ) );
	}

	/**
	 * What a file's entries change in a document: the collections it says,
	 * and the meta to save, as the documents route takes it. An entry that
	 * says what the document already has isn't in the meta, and a property
	 * without an entry is cleared.
	 *
	 * An entry that can't be read, or that names something that isn't here,
	 * changes nothing and goes in `unresolved`. When that's a collection,
	 * the ones the document is in stay too: it may be a typo for one.
	 *
	 * @param array<string,mixed> $entries     Front matter entries.
	 * @param string[]            $reserved    Entry names already taken.
	 * @param int                 $document_id The document they're for, or 0
	 *                                         for a new one.
	 * @return array{collections:int[],meta:array<string,mixed>,numbers:array<int,int>,unresolved:string[]} `numbers` has the numbers of ID properties, by field ID.
	 */
	public function resolve( array $entries, array $reserved, int $document_id = 0 ): array {
		$unresolved = array();
		$current    = $document_id > 0 ? ( new Documents() )->membership_ids( $document_id ) : array();
		$ids        = Names::collections( (array) ( $entries[ self::TRAITS ] ?? array() ), $current );
		if ( in_array( 0, $ids, true ) ) {
			$unresolved[] = self::TRAITS;
			$ids          = array_merge( $ids, $current );
		}
		$ids = array_values( array_unique( array_filter( $ids ) ) );

		$meta    = array();
		$numbers = array();
		foreach ( self::fields( array_map( 'get_post', $ids ), $reserved ) as $name => $field ) {
			$id    = $field['id'];
			$type  = $field['type'];
			$entry = $entries[ $name ] ?? null;
			$has   = $document_id > 0 ? self::value( $document_id, $id, $type ) : null;
			if ( 'number' === $type && is_string( $entry ) ) {
				$entry = self::number( $entry );
			}
			if ( $entry === $has || ( UniqueIdField::TYPE === $type && null !== $has ) ) {
				continue;
			}
			if ( UniqueIdField::TYPE === $type ) {
				if ( is_int( $entry ) && $entry > 0 ) {
					$numbers[ $id ] = $entry;
				}
				continue;
			}
			$stored = in_array( $type, self::LINKS, true ) ? self::linked( $entry, $id, $type, $document_id ) : self::stored( $entry, $id, $type );
			if ( null === $stored ) {
				$unresolved[] = (string) $name;
			} else {
				$meta += $stored;
			}
		}

		return array(
			'collections' => $ids,
			'meta'        => $meta,
			'numbers'     => $numbers,
			'unresolved'  => $unresolved,
		);
	}

	/**
	 * The collections a document is in.
	 *
	 * @param WP_Post $post Document.
	 * @return WP_Post[]
	 */
	private static function collections_of( WP_Post $post ): array {
		return ( new Documents() )->find_traits_for_document( $post );
	}

	/**
	 * The properties of some collections that go in files, by entry name.
	 *
	 * @param WP_Post[] $collections Collections.
	 * @param string[]  $reserved    Entry names already taken.
	 * @return array<string,array{id:int,type:string}>
	 */
	private static function fields( array $collections, array $reserved ): array {
		usort( $collections, static fn( WP_Post $a, WP_Post $b ): int => array( $a->post_title, $a->ID ) <=> array( $b->post_title, $b->ID ) );
		$fields = array();
		$names  = array();
		foreach ( $collections as $collection ) {
			if ( ! Names::can_read( (int) $collection->ID ) ) {
				continue;
			}
			foreach ( Document::collection_field_ids( (int) $collection->ID ) as $id ) {
				$type = (string) get_post_meta( $id, 'type', true );
				if ( isset( $fields[ $id ] ) || ! FieldTypeRegistry::exists( $type ) || ( FieldTypeRegistry::is_computed( $type ) && UniqueIdField::TYPE !== $type ) ) {
					continue;
				}
				$label         = Names::title( $id );
				$fields[ $id ] = array(
					'id'   => $id,
					'type' => $type,
				);
				// From the one that reads best to one that's always its own.
				$names[ $id ] = array( $label, $label . ' (' . Names::of( (int) $collection->ID ) . ')', $label . ' (' . ( new Identity() )->ensure_post_uuid( $id ) . ')' );
			}
		}

		$taken = array_merge( $reserved, array( self::TRAITS ) );
		$named = array();
		for ( $step = 0; $step < 3; $step++ ) {
			$left  = array_diff_key( $names, $named );
			$count = array_count_values( array_column( $left, $step ) );
			foreach ( $left as $id => $options ) {
				if ( 1 === $count[ $options[ $step ] ] && ! in_array( $options[ $step ], $taken, true ) ) {
					$named[ $id ] = $options[ $step ];
				}
			}
			$taken = array_merge( $taken, $named );
		}

		$found = array();
		foreach ( $fields as $id => $field ) {
			if ( isset( $named[ $id ] ) ) {
				$found[ $named[ $id ] ] = $field;
			}
		}
		return $found;
	}

	/**
	 * A property's value as an entry, or null when it's empty.
	 *
	 * @param int    $post_id  Document ID.
	 * @param int    $field_id Field ID.
	 * @param string $type     Field type.
	 * @return mixed
	 */
	private static function value( int $post_id, int $field_id, string $type ) {
		if ( in_array( $type, self::LINKS, true ) ) {
			$said = array_values( self::said( $post_id, $field_id, $type ) );
			// A related document without a title stays in a list: an empty
			// entry would clear the property.
			return 1 === count( $said ) && self::is_single( $field_id, $type ) && '' !== $said[0] ? $said[0] : ( array() === $said ? null : $said );
		}

		$key = Relations::meta_key( $field_id );
		if ( 'multiselect' === $type ) {
			$values = array_map( 'strval', get_post_meta( $post_id, $key, false ) );
			return array() === $values ? null : $values;
		}

		$value = get_post_meta( $post_id, $key, true );
		$text  = is_scalar( $value ) ? (string) $value : '';
		if ( PlaceValue::TYPE === $type ) {
			$details = array_filter(
				array(
					'coords'  => (string) get_post_meta( $post_id, PlaceValue::coords_key( $field_id ), true ),
					'address' => (string) get_post_meta( $post_id, PlaceValue::address_key( $field_id ), true ),
				),
				static fn( string $detail ): bool => '' !== $detail
			);
			if ( array() !== $details ) {
				return array( 'name' => $text ) + $details;
			}
		}
		if ( '' === $text ) {
			return null;
		}

		switch ( $type ) {
			case UniqueIdField::TYPE:
				return (int) $text > 0 ? (int) $text : null;

			case 'number':
				return self::number( $text );

			case 'checkbox':
				// Unticked reads the same as never ticked.
				return Relations::is_truthy( $value ) ? true : null;
		}
		return $text;
	}

	/**
	 * Text as the number it says, or as it is when it says none.
	 *
	 * @param string $text Text.
	 * @return int|float|string
	 */
	private static function number( string $text ) {
		$number = (float) $text;
		if ( (string) (int) $text === $text ) {
			return (int) $text;
		}
		if ( ! is_numeric( $text ) || ! is_finite( $number ) ) {
			return $text;
		}
		return floor( $number ) === $number && abs( $number ) < PHP_INT_MAX ? (int) $number : $number;
	}

	/**
	 * Whether a property holds one document or person at most.
	 *
	 * @param int    $field_id Field ID.
	 * @param string $type     Field type.
	 */
	private static function is_single( int $field_id, string $type ): bool {
		return 'relation' === $type ? ! Relations::relation_is_multiple( $field_id ) : ( 'person' === $type && Field::person_is_single( $field_id ) );
	}

	/**
	 * What a file calls each document, file or person a property has, by ID.
	 * The ones it leaves out aren't here.
	 *
	 * @param int    $post_id  Document ID, or 0.
	 * @param int    $field_id Field ID.
	 * @param string $type     Field type.
	 * @return array<int,string>
	 */
	private static function said( int $post_id, int $field_id, string $type ): array {
		$said = array();
		foreach ( self::linked_ids( $post_id, $field_id ) as $id ) {
			$said[ $id ] = match ( $type ) {
				'relation' => self::can_link( $id ) ? Names::title( $id ) : null,
				'files'    => 'attachment' === get_post_type( $id ) && wp_get_attachment_url( $id ) ? (string) wp_get_attachment_url( $id ) : null,
				default    => get_userdata( $id )->user_login ?? null,
			};
		}
		return array_filter( $said, 'is_string' );
	}

	/**
	 * The IDs a property has, in order.
	 *
	 * @param int $post_id  Document ID, or 0.
	 * @param int $field_id Field ID.
	 * @return int[]
	 */
	private static function linked_ids( int $post_id, int $field_id ): array {
		return $post_id > 0 ? Relations::relation_values( $post_id, $field_id ) : array();
	}

	/**
	 * Whether a related document goes in files.
	 *
	 * @param int $id Document ID.
	 */
	private static function can_link( int $id ): bool {
		return ! in_array( get_post_status( $id ), array( false, 'trash' ), true ) && Names::can_read( $id );
	}

	/**
	 * The meta for an entry of a relation, files or people, or null when
	 * something in it can't be found. What the property has and the file
	 * leaves out stays, after the rest.
	 *
	 * @param mixed  $entry       Entry value.
	 * @param int    $field_id    Field ID.
	 * @param string $type        Field type.
	 * @param int    $document_id Document ID, or 0.
	 * @return array<string,int[]>|null
	 */
	private static function linked( $entry, int $field_id, string $type, int $document_id ): ?array {
		$said = self::said( $document_id, $field_id, $type );
		$ids  = array();
		foreach ( (array) $entry as $name ) {
			$name = self::text( $name );
			if ( null === $name ) {
				return null;
			}
			// Two documents can have the same title: the ones already there go
			// first, each of them once.
			$name = trim( $name );
			$same = array_keys( array_filter( $said, static fn( string $one ): bool => trim( $one ) === $name ) );
			$id   = array_values( array_diff( $same, $ids ) )[0] ?? $same[0] ?? self::find( $name, $field_id, $type, $document_id );
			if ( $id <= 0 ) {
				return null;
			}
			$ids[] = $id;
		}

		$ids       = array_values( array_unique( $ids ) );
		$left_out  = array_values( array_diff( self::linked_ids( $document_id, $field_id ), array_keys( $said ) ) );
		$is_single = self::is_single( $field_id, $type );
		if ( $is_single && count( $ids ) > 1 ) {
			return null;
		}
		// With room for one, the one in the file takes the place of the other.
		$is_replaced = $is_single && array() !== $ids;
		return array( Relations::meta_key( $field_id ) => $is_replaced ? $ids : array_merge( $ids, $left_out ) );
	}

	/**
	 * The document, file or person an entry names, or 0. A title that more
	 * than one row has names none of them.
	 *
	 * @param string $name        Title, address or login.
	 * @param int    $field_id    Field ID.
	 * @param string $type        Field type.
	 * @param int    $document_id Document ID, or 0.
	 */
	private static function find( string $name, int $field_id, string $type, int $document_id ): int {
		if ( '' === $name ) {
			return 0;
		}
		if ( 'files' === $type ) {
			return Uploads::of_url( $name );
		}
		if ( 'person' === $type ) {
			$user = get_user_by( 'login', $name );
			// WordPress also finds logins that are only alike.
			return $user && mb_strtolower( $user->user_login ) === mb_strtolower( $name ) && People::can_open( $user, $document_id ) ? (int) $user->ID : 0;
		}

		$term = Relations::trait_term_id_for_collection( (int) get_post_meta( $field_id, 'related_collection_id', true ) );
		if ( $term <= 0 ) {
			return 0;
		}
		$ids = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'title'       => $name,
				'numberposts' => -1,
				'fields'      => 'ids',
				'tax_query'   => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
					array(
						'taxonomy' => TraitTaxonomy::TAXONOMY,
						'field'    => 'term_id',
						'terms'    => $term,
					),
				),
			)
		);
		$ids = array_values( array_filter( array_map( 'intval', $ids ), array( self::class, 'can_link' ) ) );
		return 1 === count( $ids ) ? $ids[0] : 0;
	}

	/**
	 * The meta for an entry of any other type, or null when it can't be
	 * read.
	 *
	 * @param mixed  $entry    Entry value.
	 * @param int    $field_id Field ID.
	 * @param string $type     Field type.
	 * @return array<string,mixed>|null
	 */
	private static function stored( $entry, int $field_id, string $type ): ?array {
		$key = Relations::meta_key( $field_id );
		if ( in_array( $type, self::LISTS, true ) ) {
			$values = array_map( array( self::class, 'text' ), array_values( (array) $entry ) );
			return in_array( null, $values, true ) ? null : array( $key => $values );
		}

		if ( PlaceValue::TYPE === $type ) {
			$place = is_array( $entry ) ? $entry : array( 'name' => $entry ?? '' );
			$name  = self::text( $place['name'] ?? null );
			return null === $name ? null : array(
				$key                                 => '' === $name ? null : $name,
				PlaceValue::coords_key( $field_id )  => PlaceValue::normalize_coords( $place['coords'] ?? '' ),
				PlaceValue::address_key( $field_id ) => (string) self::text( $place['address'] ?? '' ),
			);
		}

		if ( null === $entry || '' === $entry ) {
			return array( $key => null );
		}
		if ( 'number' === $type ) {
			return is_numeric( $entry ) ? array( $key => (float) $entry ) : null;
		}
		if ( 'checkbox' === $type ) {
			$is_ticked = in_array( $entry, array( 0, 1 ), true ) ? 1 === $entry : FrontMatter::flag( array( $key => $entry ), $key );
			return null === $is_ticked ? null : array( $key => $is_ticked );
		}
		$text = self::text( $entry );
		return null === $text ? null : array( $key => $text );
	}

	/**
	 * A value typed without quotes as the text it is, or null for a list.
	 *
	 * @param mixed $value Value.
	 */
	private static function text( $value ): ?string {
		if ( is_bool( $value ) ) {
			return $value ? 'true' : 'false';
		}
		// PHP writes fewer decimals than were typed.
		return is_float( $value ) ? (string) wp_json_encode( $value ) : ( is_scalar( $value ) ? (string) $value : null );
	}
}
