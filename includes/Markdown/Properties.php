<?php
/**
 * A document's collections and property values as front matter entries.
 *
 * `traits` lists the collections by title. Each property is an entry
 * named after it, in the collections' order, with a value people can read
 * and edit: text, numbers, true or false, dates as stored, lists for
 * multi-selects, links to the related documents' files for relations
 * (their titles without a folder; one value when the relation holds one
 * document), and links for files. A property whose name is taken, by a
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
use Cortext\FieldValues\PlaceValue;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\Fields\UniqueIdField;
use Cortext\PostType\Document;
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

	/** A value that can't be read, so its meta stays as it is. */
	private const UNRESOLVED = "\0unresolved";

	/** Types stored as one meta row per value. */
	private const LISTS = array( 'multiselect', 'files', 'relation' );

	/**
	 * Entries for a document: `traits`, then one per property with a
	 * value.
	 *
	 * @param WP_Post  $post     Document.
	 * @param string[] $reserved Entry names already taken.
	 * @param bool     $by_id    Give collections, relations and files by
	 *                           ID, which doesn't change when those do.
	 * @return array<string,mixed>
	 */
	public function entries( WP_Post $post, array $reserved, bool $by_id = false ): array {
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
				default    => $this->value( (int) $post->ID, $field['id'], $field['type'] ),
			};
			if ( null !== $value ) {
				$entries[ $name ] = $value;
			}
		}
		return $entries;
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
	 * @return array{collections:int[],meta:array<string,mixed>,numbers:array<int,int>} `numbers` has ID numbers by field ID.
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
			$stored = 'relation' === $field['type'] ? $this->targets( (string) $name, (array) $value, $field['id'], $document_id ) : $this->stored( $value, $field );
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
	 * @param int                 $collection_id Collection ID, or 0.
	 * @param array<string,mixed> $values        Values, by `field-<id>`.
	 * @param string[]            $reserved      Names taken by the rest.
	 * @return array<string,mixed>
	 */
	public function template_entries( int $collection_id, array $values, array $reserved ): array {
		$entries = array();
		foreach ( $this->template_fields( $collection_id, $reserved ) as $name => $field ) {
			$value = $values[ Relations::meta_key( $field['id'] ) ] ?? null;
			if ( 'relation' === $field['type'] ) {
				$value = array_map( fn( int $id ): string => $this->links?->link( $id ) ?? Names::title( $id ), array_filter( array_map( 'intval', (array) $value ), array( self::class, 'is_shown' ) ) );
				$value = Relations::relation_is_multiple( $field['id'] ) ? array_values( $value ) : ( array_values( $value )[0] ?? null );
			} elseif ( 'files' === $field['type'] ) {
				$value = $this->file_links( (array) $value );
			} elseif ( 'checkbox' === $field['type'] && null !== $value ) {
				$value = Relations::is_truthy( $value );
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
	 * @param int                 $collection_id Collection ID, or 0.
	 * @param array<string,mixed> $entries       Front matter entries.
	 * @param string[]            $reserved      Names taken by the rest.
	 * @param array<string,mixed> $current       Values it has.
	 * @return array<string,mixed> Values, by `field-<id>`.
	 */
	public function template_values( int $collection_id, array $entries, array $reserved, array $current ): array {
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
			} elseif ( null !== $value && ( 'files' === $field['type'] || ( is_array( $value ) && ! array_is_list( $value ) ) ) ) {
				$value = 'files' === $field['type'] ? $this->stored( $value, $field ) : self::UNRESOLVED;
			} elseif ( null !== $value && 'checkbox' === $field['type'] ) {
				$value = Relations::is_truthy( $value ) ? 1 : 0;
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
	 * Entries with the files as they're typed in the file, while that still
	 * finds the same ones.
	 *
	 * @param WP_Post             $post     Document.
	 * @param string[]            $reserved Entry names already taken.
	 * @param array<string,mixed> $entries  Entries.
	 * @param array<string,mixed> $existing Entries of the file.
	 * @return array<string,mixed>
	 */
	public function with_typed_files( WP_Post $post, array $reserved, array $entries, array $existing ): array {
		$collections = ( new Documents() )->find_traits_for_document( $post );
		$here        = $this->links?->here();
		foreach ( null === $here ? array() : $this->fields( $collections, array_merge( $reserved, array( self::TRAITS ) ) ) as $name => $field ) {
			$typed = 'files' === $field['type'] && isset( $entries[ $name ] ) ? array_filter( (array) ( $existing[ $name ] ?? array() ), 'is_string' ) : array();
			if ( array() !== $typed && array_map( array( $here, 'attachment_in' ), array_values( $typed ) ) === array_map( 'intval', get_post_meta( $post->ID, Relations::meta_key( $field['id'] ), false ) ) ) {
				$entries[ $name ] = $existing[ $name ];
			}
		}
		return $entries;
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
