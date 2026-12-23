<?php
/**
 * A document's collections and property values as front matter entries.
 *
 * `traits` lists the collections by title. Each property is an entry
 * named after it, in the collections' order, with a value people can read
 * and edit: text, numbers, true or false, dates as stored, lists for
 * multi-selects, links to the related documents' files for relations
 * (their titles without a folder; one value when the relation holds one
 * document), links for files, and logins for people (see `Logins`; one
 * value when the property is for one person). A property whose name is taken, by a
 * front matter entry or another collection's property, gets the
 * collection's name in parentheses (see `Names`). Of a collection the
 * folder's owner can't open, only a UUID goes in `traits`, as in the app,
 * and none of its properties.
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
use Cortext\FieldValues\PersonGuests;
use Cortext\FieldValues\PlaceValue;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\Fields\UniqueIdField;
use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\Sync\Identity;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Post;

final class Properties {

	/**
	 * Links to the folder's files, when there's a folder: relations are
	 * written as links to their rows' files, and read back from them.
	 *
	 * @param Links|null $links Links between the folder's files.
	 */
	public function __construct( private ?Links $links = null ) {}

	/** Entry that lists the collections. */
	public const TRAITS = 'traits';

	/**
	 * Entries `resolve()` left alone because a value couldn't be read or
	 * found, by name.
	 *
	 * @var array<string,string>
	 */
	public array $unresolved = array();

	/**
	 * What the entries just read have in person properties that's nobody
	 * the document can have, by `field-<id>` (see `Logins::LEFT`).
	 *
	 * @var array<string,string[]>
	 */
	public array $people = array();

	/** A value that can't be read, so its meta stays as it is. */
	private const UNRESOLVED = "\0unresolved";

	/** Types stored as one meta row per value. */
	private const LISTS = array( 'multiselect', 'files', 'relation' );

	/** Types that can have the address of a file in what people write. */
	private const WRITTEN = array( 'text', 'url' );

	/**
	 * Entries for a document: `traits`, then one per property with a
	 * value.
	 *
	 * @param WP_Post  $post       Document.
	 * @param string[] $reserved   Entry names already taken.
	 * @param bool     $by_id      Give collections, relations, files and people by
	 *                             ID, which doesn't change when those do.
	 * @param bool     $only_first Of people by ID, only the first, as before
	 *                             all of them were in files.
	 * @return array<string,mixed>
	 */
	public function entries( WP_Post $post, array $reserved, bool $by_id = false, bool $only_first = false ): array {
		$collections = ( new Documents() )->find_traits_for_document( $post );
		if ( array() === $collections ) {
			return array();
		}
		// By title, so the file reads the same however the document joined
		// its collections.
		usort( $collections, static fn( WP_Post $a, WP_Post $b ): int => array( $a->post_title, Names::with_uuid( $a->ID ) ) <=> array( $b->post_title, Names::with_uuid( $b->ID ) ) );

		$entries = array( self::TRAITS => self::trait_names( $collections ) );
		if ( $by_id ) {
			$entries[ self::TRAITS ] = wp_list_pluck( $collections, 'ID' );
			sort( $entries[ self::TRAITS ] );
		}
		foreach ( $this->fields( $collections, array_merge( $reserved, array( self::TRAITS ) ) ) as $name => $field ) {
			$value = match ( $by_id ? $field['type'] : '' ) {
				'relation' => Relations::relation_values( (int) $post->ID, $field['id'] ),
				'files'    => array_map( 'intval', get_post_meta( $post->ID, Relations::meta_key( $field['id'] ), false ) ),
				'text',
				'url'      => (string) get_post_meta( $post->ID, Relations::meta_key( $field['id'] ), true ),
				'person'   => self::people_by_id( self::ids( get_post_meta( $post->ID, Relations::meta_key( $field['id'] ), false ) ), $only_first ),
				default    => $this->value( (int) $post->ID, $field['id'], $field['type'] ),
			};
			if ( null !== $value && '' !== $value ) {
				$entries[ $name ] = $value;
			}
		}
		return $entries;
	}

	/**
	 * People by ID. One goes alone, as it always did.
	 *
	 * @param int[] $ids        User IDs.
	 * @param bool  $only_first Only the first.
	 * @return string|string[]|null
	 */
	private static function people_by_id( array $ids, bool $only_first ) {
		$ids = array_map( 'strval', $ids );
		return $only_first || count( $ids ) < 2 ? $ids[0] ?? null : $ids;
	}

	/**
	 * Collections by name. The ones without a title to show go last, so
	 * their place says nothing about it either.
	 *
	 * @param WP_Post[] $collections Collections.
	 * @return string[]
	 */
	private static function trait_names( array $collections ): array {
		$shown  = array_filter( $collections, static fn( WP_Post $collection ): bool => Folder::can_read( (int) $collection->ID ) );
		$name   = static fn( WP_Post $collection ): string => Names::of( (int) $collection->ID );
		$hidden = array_map( $name, array_diff_key( $collections, $shown ) );
		sort( $hidden );
		return array_merge( array_values( array_map( $name, $shown ) ), $hidden );
	}

	/**
	 * The entries a file still has from collections its owner could open
	 * before. Only those with the document's own value: any other line is
	 * theirs.
	 *
	 * @param WP_Post             $post     Document.
	 * @param string[]            $reserved Entry names already taken.
	 * @param array<string,mixed> $existing The file's entries.
	 * @return string[]
	 */
	public function hidden( WP_Post $post, array $reserved, array $existing ): array {
		$collections = ( new Documents() )->find_traits_for_document( $post );
		if ( array() === array_filter( $collections, static fn( WP_Post $collection ): bool => ! Folder::can_read( (int) $collection->ID ) ) ) {
			return array();
		}
		$shown  = $this->names( $post, $reserved );
		$names  = array();
		$fields = $this->fields( $collections, array_merge( $reserved, array( self::TRAITS ) ), true );
		foreach ( $fields as $name => $field ) {
			$name = self::entry_of( (string) $name, $fields, $existing );
			if ( isset( $existing[ $name ] ) && ! in_array( (string) $name, $shown, true ) && ( 'relation' === $field['type'] || $this->value( (int) $post->ID, $field['id'], $field['type'] ) === $existing[ $name ] ) ) {
				$names[] = (string) $name;
			}
		}
		return $names;
	}

	/**
	 * Every entry name a document's properties take, with a value or not,
	 * and the ones they had when their collection's title was, or wasn't,
	 * another's too.
	 *
	 * @param WP_Post             $post     Document.
	 * @param string[]            $reserved Entry names already taken.
	 * @param array<string,mixed> $existing The file's entries.
	 * @return string[]
	 */
	public function names( WP_Post $post, array $reserved, array $existing = array() ): array {
		$collections = ( new Documents() )->find_traits_for_document( $post );
		return self::all_names( $this->fields( $collections, array_merge( $reserved, array( self::TRAITS ) ) ), $existing );
	}

	/**
	 * The entries named after their collection too, with a name that stays
	 * when the collection's doesn't, to tell what a document holds from how
	 * it's said.
	 *
	 * @param WP_Post  $post     Document.
	 * @param string[] $reserved Entry names already taken.
	 * @return array<string,string> By entry name.
	 */
	public function steady_names( WP_Post $post, array $reserved ): array {
		$fields = $this->fields( ( new Documents() )->find_traits_for_document( $post ), array_merge( $reserved, array( self::TRAITS ) ) );
		$shared = array_filter( $fields, static fn( array $field ): bool => array() !== $field['also'] );
		return array_map( static fn( array $field ): string => (string) ( new Identity() )->ensure_post_uuid( $field['id'] ), $shared );
	}

	/**
	 * The collections an entry list names, and the meta to save for its
	 * properties, by `field-<id>` key. Every settable property of those
	 * collections is in the meta, so a property removed from the file is
	 * cleared. Values that can't be read are left out. When a name finds no
	 * collection, the ones the document is in count too: it may be a typo
	 * for one of them.
	 *
	 * @param array<string,mixed> $entries     Front matter entries.
	 * @param string[]            $reserved    Entry names already taken.
	 * @param int                 $document_id The document they're for, or 0.
	 * @return array{collections:int[],meta:array<string,mixed>,numbers:array<int,int>,people:array<string,string[]>} `numbers` has ID numbers by field ID, and `people` is `$people`.
	 */
	public function resolve( array $entries, array $reserved, int $document_id = 0 ): array {
		$collections = array();
		$current     = $document_id > 0 ? ( new Documents() )->membership_ids( $document_id ) : array();
		foreach ( Names::collections( (array) ( $entries[ self::TRAITS ] ?? array() ), $current ) as $collection_id ) {
			$collection = $collection_id > 0 ? get_post( $collection_id ) : null;
			if ( $collection instanceof WP_Post ) {
				$collections[ $collection->ID ] = $collection;
			} else {
				$this->unresolved[ self::TRAITS ] = self::TRAITS;
			}
		}
		if ( isset( $this->unresolved[ self::TRAITS ] ) ) {
			foreach ( array_filter( array_map( 'get_post', $current ) ) as $collection ) {
				$collections[ $collection->ID ] = $collection;
			}
		}

		$meta    = array();
		$numbers = array();
		$left    = Logins::left( $document_id );
		$fields  = $this->fields( array_values( $collections ), array_merge( $reserved, array( self::TRAITS ) ) );
		foreach ( $fields as $name => $field ) {
			$name = self::entry_of( (string) $name, $fields, $entries );
			if ( null === $name ) {
				continue;
			}
			$value = $entries[ $name ] ?? null;
			if ( UniqueIdField::TYPE === $field['type'] ) {
				if ( is_int( $value ) && $value > 0 ) {
					$numbers[ $field['id'] ] = $value;
				}
				continue;
			}
			$key    = Relations::meta_key( $field['id'] );
			$stored = match ( $field['type'] ) {
				'relation' => $this->targets( (string) $name, (array) $value, $field['id'], $document_id ),
				'person'   => $this->stored_people( $value, $field, $document_id, $document_id > 0 ? self::ids( get_post_meta( $document_id, $key, false ) ) : array(), $left[ $key ] ?? array() ),
				'text',
				'url'      => $this->stored_text( $value, $field, $document_id > 0 ? (string) get_post_meta( $document_id, $key, true ) : '' ),
				default    => $this->stored( $value, $field ),
			};
			if ( self::UNRESOLVED === $stored ) {
				$this->unresolved[ $name ] = $name;
				continue;
			}
			$meta[ 'field-' . $field['id'] ] = $stored;
			if ( PlaceValue::TYPE === $field['type'] ) {
				$meta[ PlaceValue::coords_key( $field['id'] ) ] = is_array( $value ) ? PlaceValue::normalize_coords( $value['coords'] ?? '' ) : '';
			}
		}

		return array(
			'collections' => array_keys( $collections ),
			'meta'        => $meta,
			'numbers'     => $numbers,
			'people'      => $this->people,
		);
	}

	/**
	 * Names of the values a collection's templates can have.
	 *
	 * @param int      $collection_id Collection ID, or 0.
	 * @param string[] $reserved      Names taken by the rest of the front matter.
	 * @return string[]
	 */
	public function template_names( int $collection_id, array $reserved ): array {
		return self::all_names( $this->template_fields( $collection_id, $reserved ) );
	}

	/**
	 * The properties a collection's templates can give a value to.
	 *
	 * @param int      $collection_id Collection ID, or 0.
	 * @param string[] $reserved      Names taken by the rest of the front matter.
	 * @return array<string,array{id:int,type:string,collection:int}> By name.
	 */
	private function template_fields( int $collection_id, array $reserved ): array {
		$collection = $collection_id > 0 ? get_post( $collection_id ) : null;
		$fields     = $collection instanceof WP_Post ? $this->fields( array( $collection ), $reserved ) : array();
		return array_filter( $fields, static fn( array $field ): bool => ! FieldTypeRegistry::is_computed( $field['type'] ) );
	}

	/**
	 * A template's values as front matter entries. They're as in a row's
	 * file, but a template can also say that a checkbox isn't ticked.
	 *
	 * @param int                    $collection_id Collection ID, or 0.
	 * @param array<string,mixed>    $values        Values, by `field-<id>`.
	 * @param string[]               $reserved      Names taken by the rest.
	 * @param array<string,string[]> $left       See `Logins::LEFT`.
	 * @return array<string,mixed>
	 */
	public function template_entries( int $collection_id, array $values, array $reserved, array $left ): array {
		$entries = array();
		foreach ( $this->template_fields( $collection_id, $reserved ) as $name => $field ) {
			$value = $values[ Relations::meta_key( $field['id'] ) ] ?? null;
			if ( 'relation' === $field['type'] ) {
				$value = array_map( fn( int $id ): string => $this->links?->link( $id ) ?? Names::title( $id ), array_filter( array_map( 'intval', (array) $value ), array( self::class, 'is_shown' ) ) );
				$value = Relations::relation_is_multiple( $field['id'] ) ? array_values( $value ) : ( array_values( $value )[0] ?? null );
			} elseif ( 'files' === $field['type'] ) {
				$value = $this->file_links( (array) $value );
			} elseif ( 'person' === $field['type'] ) {
				$value = self::people_entry( self::ids( (array) $value ), $left[ Relations::meta_key( $field['id'] ) ] ?? array(), $field['id'] );
			} elseif ( 'checkbox' === $field['type'] && null !== $value ) {
				$value = Relations::is_truthy( $value );
			} elseif ( is_string( $value ) && in_array( $field['type'], self::WRITTEN, true ) ) {
				$value = $this->links?->text_out( $value ) ?? $value;
			}
			if ( null !== $value && '' !== $value && array() !== $value ) {
				$entries[ $name ] = $value;
			}
		}
		return $entries;
	}

	/**
	 * A template's values from its front matter. One without an entry stays
	 * as it was, and an empty entry clears it. Links to what the file leaves
	 * out, because it's in the trash or the folder's owner can't open it,
	 * stay too.
	 *
	 * @param int                    $collection_id Collection ID, or 0.
	 * @param array<string,mixed>    $entries       Front matter entries.
	 * @param string[]               $reserved      Names taken by the rest.
	 * @param array<string,mixed>    $current       Values it has.
	 * @param array<string,string[]> $left       See `Logins::LEFT`.
	 * @return array<string,mixed> Values, by `field-<id>`.
	 */
	public function template_values( int $collection_id, array $entries, array $reserved, array $current, array $left = array() ): array {
		$values = array();
		$fields = $this->template_fields( $collection_id, $reserved );
		foreach ( $fields as $name => $field ) {
			$name = (string) self::entry_of( (string) $name, $fields, $entries );
			$key  = Relations::meta_key( $field['id'] );
			if ( ! array_key_exists( $name, $entries ) ) {
				if ( isset( $current[ $key ] ) ) {
					$values[ $key ] = $current[ $key ];
				}
				continue;
			}
			$value = $entries[ $name ];
			if ( 'relation' === $field['type'] ) {
				$left_out = array_values( array_filter( array_map( 'intval', (array) ( $current[ $key ] ?? array() ) ), static fn( int $id ): bool => $id > 0 && null !== get_post( $id ) && ! self::is_shown( $id ) ) );
				$found    = $this->targets( (string) $name, (array) $value, $field['id'], 0 );
				$value    = self::UNRESOLVED === $found ? $found : array_values( array_unique( array_merge( $found, $left_out ) ) );
				$value    = array() === $value ? null : $value;
			} elseif ( 'person' === $field['type'] ) {
				$value = $this->stored_people( $value, $field, 0, self::ids( (array) ( $current[ $key ] ?? array() ) ), $left[ $key ] ?? array() );
				$value = array() === $value ? null : $value;
			} elseif ( null !== $value && ( 'files' === $field['type'] || ( is_array( $value ) && ! array_is_list( $value ) ) ) ) {
				$value = 'files' === $field['type'] ? $this->stored( $value, $field ) : self::UNRESOLVED;
			} elseif ( null !== $value && 'checkbox' === $field['type'] ) {
				$value = Relations::is_truthy( $value ) ? 1 : 0;
			} elseif ( is_string( $value ) && in_array( $field['type'], self::WRITTEN, true ) ) {
				$value = $this->stored_text( $value, $field, is_string( $current[ $key ] ?? null ) ? $current[ $key ] : '' );
			}
			if ( self::UNRESOLVED === $value ) {
				$this->unresolved[ $name ] = (string) $name;
				$value                     = $current[ $key ] ?? null;
			} elseif ( isset( $this->unresolved[ $name ] ) ) {
				// Some were found, and what wasn't may be one it has.
				$value = array_values( array_unique( array_merge( (array) $value, (array) ( $current[ $key ] ?? array() ) ) ) );
			}
			if ( null !== $value ) {
				$values[ $key ] = $value;
			}
		}
		return $values;
	}

	/**
	 * Whether a related document goes in files.
	 *
	 * @param int $id Document ID.
	 */
	private static function is_shown( int $id ): bool {
		return $id > 0 && ! in_array( get_post_status( $id ), array( false, 'trash' ), true ) && Folder::can_read( $id );
	}

	/**
	 * A document's ID numbers, by entry name.
	 *
	 * @param WP_Post  $post     Document.
	 * @param string[] $reserved Names taken by the rest of the front matter.
	 * @return array<string,int>
	 */
	public function numbers( WP_Post $post, array $reserved ): array {
		$fields  = $this->fields( ( new Documents() )->find_traits_for_document( $post ), array_merge( $reserved, array( self::TRAITS ) ) );
		$numbers = array();
		foreach ( $fields as $name => $field ) {
			$number = UniqueIdField::TYPE === $field['type'] ? $this->value( (int) $post->ID, $field['id'], $field['type'] ) : null;
			if ( null !== $number ) {
				$numbers[ $name ] = $number;
			}
		}
		return $numbers;
	}

	/**
	 * The entry a property has in a file: its name, or the one it had before
	 * its collection's title was, or stopped being, another's too. Null when
	 * that could be more than one property's, so none of them is changed.
	 *
	 * @param string                                                      $name    Entry name.
	 * @param array<string,array{also:string[],label:string,uuid:string}> $fields  Properties, by entry name.
	 * @param array<string,mixed>                                         $entries The file's entries.
	 */
	private static function entry_of( string $name, array $fields, array $entries ): ?string {
		if ( array_key_exists( $name, $entries ) ) {
			return $name;
		}
		$found = self::former_name( $fields[ $name ], $entries );
		if ( null !== $found ) {
			return $found;
		}
		foreach ( $fields[ $name ]['also'] as $also ) {
			if ( array_key_exists( $also, $entries ) && ! isset( $fields[ $also ] ) ) {
				return 1 === count( array_filter( $fields, static fn( array $field ): bool => in_array( $also, $field['also'], true ) ) ) ? $also : null;
			}
		}
		return $name;
	}

	/**
	 * The entry of a property that has its collection's UUID, whatever title
	 * the collection had, or null.
	 *
	 * @param array{also:string[],label:string,uuid:string} $field   Property.
	 * @param array<string,mixed>                           $entries The file's entries.
	 */
	private static function former_name( array $field, array $entries ): ?string {
		foreach ( array() === $field['also'] ? array() : array_keys( $entries ) as $name ) {
			if ( str_starts_with( (string) $name, $field['label'] . ' (' ) && str_ends_with( (string) $name, ' (' . $field['uuid'] . '))' ) ) {
				return (string) $name;
			}
		}
		return null;
	}

	/**
	 * The entry names of some properties, and the ones they had before.
	 *
	 * @param array<string,array{also:string[]}> $fields   Properties, by entry name.
	 * @param array<string,mixed>                $existing A file's entries.
	 * @return string[]
	 */
	private static function all_names( array $fields, array $existing = array() ): array {
		$former = array_filter( array_map( static fn( array $field ): ?string => self::former_name( $field, $existing ), array_values( $fields ) ) );
		return array_values( array_unique( array_merge( array_map( 'strval', array_keys( $fields ) ), $former, ...array_values( array_column( $fields, 'also' ) ) ) ) );
	}

	/**
	 * What tells a property from another of the same name: its collection's
	 * name in parentheses. The first is the one files get.
	 *
	 * @param array{label:string,collection:WP_Post} $field Property.
	 * @return string[]
	 */
	private static function full_names( array $field ): array {
		$id    = (int) $field['collection']->ID;
		$title = Names::title( $id );
		$names = array_unique( array( Folder::can_read( $id ) ? Names::of( $id ) : $title, $title, Names::with_uuid( $id ) ) );
		return array_map( static fn( string $name ): string => $field['label'] . ' (' . $name . ')', array_values( $names ) );
	}

	/**
	 * The settable properties of the collections by entry name, in order.
	 * `also` has the names one could have in a file from before (see
	 * `entry_of()`).
	 *
	 * @param WP_Post[] $collections Collections.
	 * @param string[]  $reserved    Entry names already taken.
	 * @param bool      $all         Also those of collections the folder's
	 *                               owner can't open.
	 * @return array<string,array{id:int,type:string,collection:int,also:string[],label:string,uuid:string}>
	 */
	private function fields( array $collections, array $reserved, bool $all = false ): array {
		$fields  = array();
		$counts  = array();
		$numbers = array();
		foreach ( $collections as $collection ) {
			if ( ! $all && ! Folder::can_read( (int) $collection->ID ) ) {
				continue;
			}
			foreach ( Document::collection_field_ids( (int) $collection->ID ) as $field_id ) {
				$type = (string) get_post_meta( $field_id, 'type', true );
				if ( FieldTypeRegistry::is_computed( $type ) && UniqueIdField::TYPE !== $type ) {
					continue;
				}
				$label = Names::title( $field_id );
				$field = array(
					'id'         => $field_id,
					'type'       => $type,
					'label'      => $label,
					'collection' => $collection,
				);
				if ( UniqueIdField::TYPE === $type ) {
					$numbers[] = $field;
					continue;
				}
				$counts[ $label ] = ( $counts[ $label ] ?? 0 ) + 1;
				$fields[]         = $field;
			}
		}

		$named = array();
		foreach ( $fields as $field ) {
			$names          = $counts[ $field['label'] ] > 1 || in_array( $field['label'], $reserved, true ) ? self::full_names( $field ) : array( $field['label'] );
			$name           = array_shift( $names );
			$named[ $name ] = array(
				'id'         => $field['id'],
				'type'       => $field['type'],
				'collection' => (int) $field['collection']->ID,
				'also'       => $names,
				'label'      => $field['label'],
				'uuid'       => array() === $names ? '' : (string) ( new Identity() )->ensure_post_uuid( (int) $field['collection']->ID ),
			);
		}
		// ID numbers go last, and never take another property's name: a file
		// from before they were written would lose that one's value.
		$labels = array_count_values( array_column( $numbers, 'label' ) );
		foreach ( $numbers as $field ) {
			$names  = $labels[ $field['label'] ] > 1 || isset( $counts[ $field['label'] ] ) || in_array( $field['label'], $reserved, true ) ? self::full_names( $field ) : array( $field['label'] );
			$name   = array_shift( $names );
			$named += array(
				$name => array(
					'id'         => $field['id'],
					'type'       => $field['type'],
					'collection' => (int) $field['collection']->ID,
					'also'       => $names,
					'label'      => $field['label'],
					'uuid'       => array() === $names ? '' : (string) ( new Identity() )->ensure_post_uuid( (int) $field['collection']->ID ),
				),
			);
		}
		return $named;
	}

	/**
	 * A property's value as an entry, or null when it's empty.
	 *
	 * @param int    $post_id  Document ID.
	 * @param int    $field_id Field ID.
	 * @param string $type     Field type.
	 * @return mixed
	 */
	private function value( int $post_id, int $field_id, string $type ) {
		$key = Relations::meta_key( $field_id );

		if ( 'relation' === $type ) {
			$targets = self::shown_targets( $post_id, $field_id );
			// A link to the row's file, or its title without a folder.
			$values = array_map( fn( int $id ): string => $this->links?->link( $id ) ?? Names::title( $id ), $targets );
			if ( array() === $values ) {
				return null;
			}
			// A relation to one document reads as one value.
			return Relations::relation_is_multiple( $field_id ) ? $values : $values[0];
		}

		if ( 'files' === $type ) {
			$files = $this->file_links( get_post_meta( $post_id, $key, false ) );
			return array() === $files ? null : $files;
		}

		if ( 'person' === $type ) {
			return self::people_entry( self::ids( get_post_meta( $post_id, $key, false ) ), Logins::left( $post_id )[ $key ] ?? array(), $field_id );
		}

		if ( in_array( $type, self::LISTS, true ) ) {
			$values = array_values( array_map( 'strval', get_post_meta( $post_id, $key, false ) ) );
			return array() === $values ? null : $values;
		}

		if ( ! metadata_exists( 'post', $post_id, $key ) ) {
			return null;
		}
		$value = get_post_meta( $post_id, $key, true );

		switch ( $type ) {
			case UniqueIdField::TYPE:
				return (int) $value > 0 ? (int) $value : null;

			case 'number':
				$number = (float) $value;
				return floor( $number ) === $number && abs( $number ) < PHP_INT_MAX ? (int) $number : $number;

			case 'checkbox':
				// Unticked reads the same as never ticked.
				return Relations::is_truthy( $value ) ? true : null;

			case PlaceValue::TYPE:
				$coords = (string) get_post_meta( $post_id, PlaceValue::coords_key( $field_id ), true );
				return '' === $coords ? (string) $value : array(
					'name'   => (string) $value,
					'coords' => $coords,
				);
		}

		if ( in_array( $type, self::WRITTEN, true ) ) {
			$value = $this->links?->text_out( (string) $value ) ?? $value;
		}

		return '' === (string) $value ? null : (string) $value;
	}

	/**
	 * Links to the files of a property. One that isn't in the folder goes by
	 * its address.
	 *
	 * @param array $ids Attachment IDs.
	 * @return string[]
	 */
	private function file_links( array $ids ): array {
		return array_values( array_filter( array_map( fn( $id ): string => $this->links?->attachment_link( (int) $id ) ?? (string) wp_get_attachment_url( (int) $id ), $ids ) ) );
	}

	/**
	 * The file an entry names, or 0.
	 *
	 * @param string $entry Entry.
	 */
	private function find_file( string $entry ): int {
		return null === $this->links ? FolderFiles::of_url( $entry ) : $this->links->attachment_in( $entry );
	}

	/**
	 * Entries with files and people as they're typed in the file, while
	 * that still finds the same ones.
	 *
	 * @param WP_Post             $post     Document.
	 * @param string[]            $reserved Entry names already taken.
	 * @param array<string,mixed> $entries  Entries.
	 * @param array<string,mixed> $existing Entries of the file.
	 * @return array<string,mixed>
	 */
	public function with_typed( WP_Post $post, array $reserved, array $entries, array $existing ): array {
		$collections = ( new Documents() )->find_traits_for_document( $post );
		$here        = $this->links?->here();
		$left        = Logins::left( $post->ID );
		foreach ( $this->fields( $collections, array_merge( $reserved, array( self::TRAITS ) ) ) as $name => $field ) {
			if ( ! isset( $entries[ $name ], $existing[ $name ] ) ) {
				continue;
			}
			$key = Relations::meta_key( $field['id'] );
			if ( 'person' === $field['type'] ) {
				$is_same = $this->says_people( $existing[ $name ], $field['id'], (int) $post->ID, self::ids( get_post_meta( $post->ID, $key, false ) ), $left[ $key ] ?? array() );
			} elseif ( 'files' === $field['type'] && null !== $here ) {
				$typed   = array_filter( (array) $existing[ $name ], 'is_string' );
				$is_same = array() !== $typed && array_map( array( $here, 'attachment_in' ), array_values( $typed ) ) === array_map( 'intval', get_post_meta( $post->ID, $key, false ) );
			} else {
				$is_same = in_array( $field['type'], self::WRITTEN, true ) && $this->says_text( $existing[ $name ], $field, (string) get_post_meta( $post->ID, $key, true ) );
			}
			if ( $is_same ) {
				$entries[ $name ] = $existing[ $name ];
			}
		}
		return $entries;
	}

	/**
	 * What people wrote, with the addresses here of the files its links lead
	 * to. A text that looks like one of those links stays as it is.
	 *
	 * @param mixed                                    $value   Entry value.
	 * @param array{id:int,type:string,collection:int} $field   Field.
	 * @param string                                   $current What the property has.
	 * @return mixed
	 */
	private function stored_text( $value, array $field, string $current ) {
		$text = $this->stored( $value, $field );
		if ( ! is_string( $text ) || self::UNRESOLVED === $text || null === $this->links || ! str_contains( $text, '](' ) || $this->links->text_out( $current ) === $text ) {
			return is_string( $text ) && '' !== $current && $this->links?->text_out( $current ) === $text ? $current : $text;
		}
		$link = 'url' === $field['type'] ? Links::parse_link( $text ) : null;
		return ( null === $link || '' === $link['href'] ? null : $this->links->address_in( $link['href'] ) ) ?? $this->links->text_in( $text );
	}

	/**
	 * Whether a text in a file still says what the property has, with
	 * nothing in it to change.
	 *
	 * @param mixed                                    $value   Entry value.
	 * @param array{id:int,type:string,collection:int} $field   Field.
	 * @param string                                   $current What the property has.
	 */
	private function says_text( $value, array $field, string $current ): bool {
		return is_string( $value ) && null !== $this->links && $this->links->text_out( $value ) === $value && FolderFiles::upload( $current ) !== '' && $this->stored_text( $value, $field, $current ) === $current;
	}

	/**
	 * The same, for the people in a template.
	 *
	 * @param int                    $collection_id Collection ID, or 0.
	 * @param string[]               $reserved      Names taken by the rest.
	 * @param array<string,mixed>    $entries       Entries.
	 * @param array<string,mixed>    $existing      Entries of the file.
	 * @param array<string,mixed>    $values        Values it has.
	 * @param array<string,string[]> $left          See `Logins::LEFT`.
	 * @return array<string,mixed>
	 */
	public function with_typed_people( int $collection_id, array $reserved, array $entries, array $existing, array $values, array $left ): array {
		foreach ( $this->template_fields( $collection_id, $reserved ) as $name => $field ) {
			$key = Relations::meta_key( $field['id'] );
			if ( 'person' === $field['type'] && isset( $entries[ $name ], $existing[ $name ] ) && $this->says_people( $existing[ $name ], $field['id'], 0, self::ids( (array) ( $values[ $key ] ?? array() ) ), $left[ $key ] ?? array() ) ) {
				$entries[ $name ] = $existing[ $name ];
			}
		}
		return $entries;
	}

	/**
	 * User IDs in stored values.
	 *
	 * @param array $values Values.
	 * @return int[]
	 */
	private static function ids( array $values ): array {
		return array_values( array_filter( array_map( 'intval', $values ) ) );
	}

	/**
	 * People as an entry: who's there by login, then what the file had that
	 * was nobody's. Null when there's none.
	 *
	 * @param int[]    $ids      User IDs.
	 * @param string[] $left     See `Logins::LEFT`.
	 * @param int      $field_id Field ID.
	 * @return string|string[]|null
	 */
	private static function people_entry( array $ids, array $left, int $field_id ) {
		$logins = array_values( array_filter( array_map( array( Logins::class, 'of' ), $ids ), 'is_string' ) );
		$all    = array_merge( $logins, array_values( array_map( 'strval', $left ) ) );
		if ( array() === $all ) {
			return null;
		}
		return 1 === count( $all ) && Field::person_is_single( $field_id ) ? $all[0] : $all;
	}

	/**
	 * Who an entry names: the people the property can have, and the rest as
	 * typed. Null when it doesn't read as people.
	 *
	 * @param mixed    $value       Entry value.
	 * @param int      $field_id    Field ID.
	 * @param int      $document_id Document ID, or 0 for a template.
	 * @param int[]    $current     People it has.
	 * @param string[] $left        What its file had that was nobody's.
	 * @return array{ids:int[],left:string[]}|null
	 */
	private function people_in( $value, int $field_id, int $document_id, array $current, array $left ): ?array {
		$entries = array_filter( (array) $value, static fn( $entry ): bool => null !== $entry && '' !== $entry );
		if ( ! array_is_list( (array) $value ) || array() !== array_filter( $entries, static fn( $entry ): bool => ! is_string( $entry ) && ! is_int( $entry ) && ! is_float( $entry ) ) ) {
			return null;
		}
		$entries = array_map( 'strval', array_values( $entries ) );
		$found   = array();
		foreach ( $entries as $index => $entry ) {
			$id = ctype_digit( $entry ) && in_array( $entry, $left, true ) ? 0 : Logins::find( $entry, $current );
			if ( $id > 0 && ( in_array( $id, $current, true ) || Logins::can_be_on( $id, $document_id ) ) ) {
				$found[ $index ] = $id;
			}
		}
		if ( Field::person_is_single( $field_id ) ) {
			// One person fits, guests included. Whoever's there goes first.
			$there  = array_intersect( $found, $current );
			$guests = $document_id > 0 ? count( PersonGuests::read( $document_id, $field_id ) ) : 0;
			$fits   = array() === $there && 0 === $guests ? array_slice( $found, 0, 1, true ) : $there;
			$found  = count( array_unique( $found ) ) + $guests > 1 ? $fits : $found;
		}
		return array(
			'ids'  => array_values( array_unique( $found ) ),
			'left' => array_values( array_diff_key( $entries, $found ) ),
		);
	}

	/**
	 * Whether an entry names just the people a property has, each by the
	 * login they have now.
	 *
	 * @param mixed    $value       Entry value.
	 * @param int      $field_id    Field ID.
	 * @param int      $document_id Document ID, or 0 for a template.
	 * @param int[]    $ids         People it has.
	 * @param string[] $left        What its file had that was nobody's.
	 */
	private function says_people( $value, int $field_id, int $document_id, array $ids, array $left ): bool {
		$shown = array_values( array_filter( $ids, static fn( int $id ): bool => null !== Logins::of( $id ) ) );
		$found = $this->people_in( $value, $field_id, $document_id, $ids, $left );
		return null !== $found && $found['ids'] === $shown && $found['left'] === $left && ! self::is_old_entry( $value, $ids, $left );
	}

	/**
	 * Whether an entry names someone in a way it no longer should.
	 *
	 * @param mixed    $value Entry value.
	 * @param int[]    $ids   People the property has.
	 * @param string[] $left  What its file had that was nobody's.
	 */
	private static function is_old_entry( $value, array $ids, array $left ): bool {
		return array() !== array_filter( (array) $value, static fn( $entry ): bool => is_scalar( $entry ) && ! in_array( (string) $entry, $left, true ) && Logins::is_old( (string) $entry, $ids ) );
	}

	/**
	 * Whether a file names people in a way it no longer should.
	 *
	 * @param WP_Post             $post     Document.
	 * @param string[]            $reserved Entry names already taken.
	 * @param array<string,mixed> $existing The file's entries.
	 */
	public function has_old_people( WP_Post $post, array $reserved, array $existing ): bool {
		$left = Logins::left( $post->ID );
		foreach ( $this->fields( ( new Documents() )->find_traits_for_document( $post ), array_merge( $reserved, array( self::TRAITS ) ) ) as $name => $field ) {
			$key = Relations::meta_key( $field['id'] );
			if ( 'person' === $field['type'] && isset( $existing[ $name ] ) && self::is_old_entry( $existing[ $name ], self::ids( get_post_meta( $post->ID, $key, false ) ), $left[ $key ] ?? array() ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * The people for a property from its entry, along with those it has that
	 * no file can name: they were deleted before they were in one. What's
	 * nobody's goes in `$people`.
	 *
	 * @param mixed                                    $value       Entry value.
	 * @param array{id:int,type:string,collection:int} $field       Field.
	 * @param int                                      $document_id Document ID, or 0 for a template.
	 * @param int[]                                    $current     People it has.
	 * @param string[]                                 $left        What its file had that was nobody's.
	 * @return int[]|string
	 */
	private function stored_people( $value, array $field, int $document_id, array $current, array $left ) {
		$found = $this->people_in( $value, $field['id'], $document_id, $current, $left );
		if ( null === $found ) {
			return self::UNRESOLVED;
		}
		$this->people[ Relations::meta_key( $field['id'] ) ] = $found['left'];
		return array_values( array_unique( array_merge( $found['ids'], array_filter( $current, static fn( int $id ): bool => null === Logins::of( $id ) ) ) ) );
	}

	/**
	 * The documents of a relation that go in the file: not the ones the
	 * folder's owner can't open, nor the ones in the trash, which have no
	 * file to link to. Those keep their link without the file saying so.
	 *
	 * @param int $post_id  Document ID.
	 * @param int $field_id Field ID.
	 * @return int[]
	 */
	public static function shown_targets( int $post_id, int $field_id ): array {
		return array_values( array_filter( Relations::relation_values( $post_id, $field_id ), array( self::class, 'is_shown' ) ) );
	}

	/**
	 * An entry's value as the documents route saves it for a field.
	 *
	 * @param mixed                                    $value Entry value.
	 * @param array{id:int,type:string,collection:int} $field Field.
	 * @return mixed
	 */
	private function stored( $value, array $field ) {
		if ( null === $value ) {
			return in_array( $field['type'], self::LISTS, true ) ? array() : null;
		}

		switch ( $field['type'] ) {
			case 'files':
				$files = array_map( fn( $entry ): int => is_string( $entry ) ? $this->find_file( $entry ) : 0, (array) $value );
				return in_array( 0, $files, true ) ? self::UNRESOLVED : array_values( $files );

			case 'multiselect':
				return array_values( array_map( 'strval', (array) $value ) );

			case 'number':
				return is_numeric( $value ) ? (float) $value : self::UNRESOLVED;

			case 'checkbox':
				return Relations::is_truthy( $value );

			case PlaceValue::TYPE:
				return is_array( $value ) ? (string) ( $value['name'] ?? '' ) : (string) $value;
		}

		return is_scalar( $value ) ? (string) $value : self::UNRESOLVED;
	}

	/**
	 * The documents a relation's entries name. One that can't be found takes
	 * nothing away: the others are linked, and so is what the relation
	 * already had, which may be it under another name.
	 *
	 * @param string $name        Entry name.
	 * @param array  $entries     Links, wiki links or titles.
	 * @param int    $field_id    Field ID.
	 * @param int    $document_id The document they're for, or 0.
	 * @return int[]|string
	 */
	private function targets( string $name, array $entries, int $field_id, int $document_id ) {
		$related = (int) get_post_meta( $field_id, 'related_collection_id', true );
		$found   = array_filter( array_map( fn( $entry ): int => is_scalar( $entry ) ? $this->find_target( (string) $entry, $related ) : 0, $entries ) );
		if ( count( $found ) === count( $entries ) ) {
			return array_values( $found );
		}
		if ( array() === $found || ! Relations::relation_is_multiple( $field_id ) ) {
			return self::UNRESOLVED;
		}
		$this->unresolved[ $name ] = $name;
		return array_values( array_unique( array_merge( $found, $document_id > 0 ? self::shown_targets( $document_id, $field_id ) : array() ) ) );
	}

	/**
	 * The row a relation entry names in a collection: the document of the
	 * file it links to, or else the only row with its title. 0 when neither
	 * finds one.
	 *
	 * @param string $entry         A link, a wiki link or a title.
	 * @param int    $collection_id Collection ID.
	 */
	private function find_target( string $entry, int $collection_id ): int {
		$link = Links::parse_link( $entry );
		if ( null !== $link && '' !== $link['href'] && null !== $this->links ) {
			$id = $this->links->document( $link['href'] );
			if ( $id > 0 && Relations::document_belongs_to_collection( $id, $collection_id ) ) {
				return $id;
			}
		}
		return $this->find_row( null === $link ? $entry : $link['text'], $collection_id );
	}

	/**
	 * The ID of the only document with a title in a collection, or 0 when
	 * there's none or more than one.
	 *
	 * @param string $title         Document title.
	 * @param int    $collection_id Collection ID.
	 */
	private function find_row( string $title, int $collection_id ): int {
		$ids = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'title'       => $title,
				'numberposts' => 2,
				'fields'      => 'ids',
				'tax_query'   => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
					array(
						'taxonomy' => TraitTaxonomy::TAXONOMY,
						'field'    => 'term_id',
						'terms'    => Relations::trait_term_id_for_collection( $collection_id ),
					),
				),
			)
		);
		return 1 === count( $ids ) ? (int) $ids[0] : 0;
	}
}
