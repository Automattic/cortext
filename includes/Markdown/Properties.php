<?php
/**
 * A document's collections and property values as front matter entries.
 *
 * `traits` lists the collections by title. Each property is an entry
 * named after it, in the collections' order, with a value people can read
 * and edit: text, numbers, true or false, dates as stored, lists for
 * multi-selects, links to the related documents' files for relations
 * (their titles without a folder; one value when the relation holds one
 * document), and
 * file URLs for files. A property whose name is taken, by a front matter
 * entry or another collection's property, gets the collection's title in
 * parentheses. Of a collection the folder's owner can't open, only a UUID
 * goes in `traits`, as in the app, and none of its properties.
 *
 * Calculated properties (formulas, rollups, IDs) aren't written; Cortext
 * fills them in. Nor are unticked checkboxes, which read as empty.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\FieldValues\PlaceValue;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\PostType\Document;
use Cortext\Relations;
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
	 * @param bool     $by_id    Give collections and relations as document
	 *                           IDs, which don't change when those do.
	 * @return array<string,mixed>
	 */
	public function entries( WP_Post $post, array $reserved, bool $by_id = false ): array {
		$collections = ( new Documents() )->find_traits_for_document( $post );
		if ( array() === $collections ) {
			return array();
		}
		// By title, so the file reads the same however the document joined
		// its collections.
		usort( $collections, static fn( WP_Post $a, WP_Post $b ): int => strcmp( $a->post_title, $b->post_title ) );

		$entries = array( self::TRAITS => self::trait_names( $collections ) );
		if ( $by_id ) {
			$entries[ self::TRAITS ] = wp_list_pluck( $collections, 'ID' );
			sort( $entries[ self::TRAITS ] );
		}
		foreach ( $this->fields( $collections, array_merge( $reserved, array( self::TRAITS ) ) ) as $name => $field ) {
			$value = $by_id && 'relation' === $field['type']
				? Relations::relation_values( (int) $post->ID, $field['id'] )
				: $this->value( (int) $post->ID, $field['id'], $field['type'] );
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
		$hidden = array_map( static fn( WP_Post $collection ): string => Names::of( (int) $collection->ID ), array_diff_key( $collections, $shown ) );
		sort( $hidden );
		return array_merge( array_values( wp_list_pluck( $shown, 'post_title' ) ), $hidden );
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
		$shown = $this->names( $post, $reserved );
		$names = array();
		foreach ( $this->fields( $collections, array_merge( $reserved, array( self::TRAITS ) ), true ) as $name => $field ) {
			if ( isset( $existing[ $name ] ) && ! in_array( (string) $name, $shown, true ) && ( 'relation' === $field['type'] || $this->value( (int) $post->ID, $field['id'], $field['type'] ) === $existing[ $name ] ) ) {
				$names[] = (string) $name;
			}
		}
		return $names;
	}

	/**
	 * Every entry name a document's properties take, with a value or not.
	 *
	 * @param WP_Post  $post     Document.
	 * @param string[] $reserved Entry names already taken.
	 * @return string[]
	 */
	public function names( WP_Post $post, array $reserved ): array {
		$collections = ( new Documents() )->find_traits_for_document( $post );
		return array_map( 'strval', array_keys( $this->fields( $collections, array_merge( $reserved, array( self::TRAITS ) ) ) ) );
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
	 * @return array{collections:int[],meta:array<string,mixed>}
	 */
	public function resolve( array $entries, array $reserved, int $document_id = 0 ): array {
		$collections = array();
		foreach ( (array) ( $entries[ self::TRAITS ] ?? array() ) as $title ) {
			$collection_id = Names::collection( (string) $title );
			$collection    = $collection_id > 0 ? get_post( $collection_id ) : null;
			if ( $collection instanceof WP_Post ) {
				$collections[ $collection->ID ] = $collection;
			} else {
				$this->unresolved[ self::TRAITS ] = self::TRAITS;
			}
		}
		if ( isset( $this->unresolved[ self::TRAITS ] ) ) {
			$current = $document_id > 0 ? ( new Documents() )->membership_ids( $document_id ) : array();
			foreach ( array_filter( array_map( 'get_post', $current ) ) as $collection ) {
				$collections[ $collection->ID ] = $collection;
			}
		}

		$meta = array();
		foreach ( $this->fields( array_values( $collections ), array_merge( $reserved, array( self::TRAITS ) ) ) as $name => $field ) {
			$value  = $entries[ $name ] ?? null;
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
		);
	}

	/**
	 * The settable properties of the collections by entry name, in order.
	 *
	 * @param WP_Post[] $collections Collections.
	 * @param string[]  $reserved    Entry names already taken.
	 * @param bool      $all         Also those of collections the folder's
	 *                               owner can't open.
	 * @return array<string,array{id:int,type:string,collection:int}>
	 */
	private function fields( array $collections, array $reserved, bool $all = false ): array {
		$fields = array();
		$counts = array();
		foreach ( $collections as $collection ) {
			if ( ! $all && ! Folder::can_read( (int) $collection->ID ) ) {
				continue;
			}
			foreach ( Document::collection_field_ids( (int) $collection->ID ) as $field_id ) {
				$type = (string) get_post_meta( $field_id, 'type', true );
				if ( FieldTypeRegistry::is_computed( $type ) ) {
					continue;
				}
				$label            = Names::title( $field_id );
				$counts[ $label ] = ( $counts[ $label ] ?? 0 ) + 1;
				$fields[]         = array(
					'id'         => $field_id,
					'type'       => $type,
					'label'      => $label,
					'collection' => $collection,
				);
			}
		}

		$named = array();
		foreach ( $fields as $field ) {
			$name = $field['label'];
			if ( $counts[ $name ] > 1 || in_array( $name, $reserved, true ) ) {
				$name .= ' (' . $field['collection']->post_title . ')';
			}
			$named[ $name ] = array(
				'id'         => $field['id'],
				'type'       => $field['type'],
				'collection' => (int) $field['collection']->ID,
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
			$urls = array_values( array_filter( array_map( static fn( $id ): string => (string) wp_get_attachment_url( (int) $id ), get_post_meta( $post_id, $key, false ) ) ) );
			return array() === $urls ? null : $urls;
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
	 * The documents of a relation that go in the file: not the ones the
	 * folder's owner can't open, nor the ones in the trash, which have no
	 * file to link to. Those keep their link without the file saying so.
	 *
	 * @param int $post_id  Document ID.
	 * @param int $field_id Field ID.
	 * @return int[]
	 */
	public static function shown_targets( int $post_id, int $field_id ): array {
		return array_values( array_filter( Relations::relation_values( $post_id, $field_id ), static fn( int $id ): bool => 'trash' !== get_post_status( $id ) && Folder::can_read( $id ) ) );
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
				$files = array_map( static fn( $url ): int => is_string( $url ) ? attachment_url_to_postid( $url ) : 0, (array) $value );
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
