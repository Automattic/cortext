<?php
/**
 * A document's collections and property values as front matter entries.
 *
 * `traits` lists the collections by title. Each property is an entry
 * named after it, in the collections' order, with a value people can read
 * and edit: text, numbers, true or false, dates as stored, lists for
 * multi-selects, the titles of the related documents for relations (one
 * title when the relation holds one document), and
 * file URLs for files. A property whose name is taken, by a front matter
 * entry or another collection's property, gets the collection's title in
 * parentheses.
 *
 * Calculated properties (formulas, rollups, IDs) aren't written; Cortext
 * fills them in.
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

	/** Entry that lists the collections. */
	public const TRAITS = 'traits';

	/** Types stored as one meta row per value. */
	private const LISTS = array( 'multiselect', 'files', 'relation' );

	/**
	 * Entries for a document: `traits`, then one per property with a
	 * value.
	 *
	 * @param WP_Post  $post     Document.
	 * @param string[] $reserved Entry names already taken.
	 * @return array<string,mixed>
	 */
	public function entries( WP_Post $post, array $reserved ): array {
		$collections = ( new Documents() )->find_traits_for_document( $post );
		if ( array() === $collections ) {
			return array();
		}

		$entries = array( self::TRAITS => array_map( static fn( WP_Post $collection ): string => $collection->post_title, $collections ) );
		foreach ( $this->fields( $collections, array_merge( $reserved, array( self::TRAITS ) ) ) as $name => $field ) {
			$value = $this->value( (int) $post->ID, $field['id'], $field['type'] );
			if ( null !== $value ) {
				$entries[ $name ] = $value;
			}
		}
		return $entries;
	}

	/**
	 * The collections an entry list names, and the meta to save for its
	 * properties, by `field-<id>` key. Every settable property of those
	 * collections is in the meta, so a property removed from the file is
	 * cleared. Relations to documents that can't be found are left out,
	 * and so are values that can't be read.
	 *
	 * @param array<string,mixed> $entries  Front matter entries.
	 * @param string[]            $reserved Entry names already taken.
	 * @return array{collections:int[],meta:array<string,mixed>}
	 */
	public function resolve( array $entries, array $reserved ): array {
		$collections = array();
		foreach ( (array) ( $entries[ self::TRAITS ] ?? array() ) as $title ) {
			$collection = $this->find_collection( (string) $title );
			if ( null !== $collection ) {
				$collections[ $collection->ID ] = $collection;
			}
		}

		$meta = array();
		foreach ( $this->fields( array_values( $collections ), array_merge( $reserved, array( self::TRAITS ) ) ) as $name => $field ) {
			$value                           = $entries[ $name ] ?? null;
			$meta[ 'field-' . $field['id'] ] = $this->stored( $value, $field );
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
	 * @return array<string,array{id:int,type:string,collection:int}>
	 */
	private function fields( array $collections, array $reserved ): array {
		$fields = array();
		$counts = array();
		foreach ( $collections as $collection ) {
			foreach ( Document::collection_field_ids( (int) $collection->ID ) as $field_id ) {
				$type = (string) get_post_meta( $field_id, 'type', true );
				if ( FieldTypeRegistry::is_computed( $type ) ) {
					continue;
				}
				$label            = $this->title( $field_id );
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
			$titles = array_map( array( $this, 'title' ), Relations::relation_values( $post_id, $field_id ) );
			if ( array() === $titles ) {
				return null;
			}
			// A relation to one document reads as its title.
			return Relations::relation_is_multiple( $field_id ) ? $titles : $titles[0];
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
				return Relations::is_truthy( $value );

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
			case 'relation':
				$related = (int) get_post_meta( $field['id'], 'related_collection_id', true );
				return array_values( array_filter( array_map( fn( $title ): int => $this->find_row( (string) $title, $related ), (array) $value ) ) );

			case 'files':
				return array_values( array_filter( array_map( static fn( $url ): int => attachment_url_to_postid( (string) $url ), (array) $value ) ) );

			case 'multiselect':
				return array_values( array_map( 'strval', (array) $value ) );

			case 'number':
				return is_numeric( $value ) ? (float) $value : null;

			case 'checkbox':
				return Relations::is_truthy( $value );

			case PlaceValue::TYPE:
				return is_array( $value ) ? (string) ( $value['name'] ?? '' ) : (string) $value;
		}

		return is_scalar( $value ) ? (string) $value : null;
	}

	/**
	 * A post's title as stored, without the "Private:" WordPress shows.
	 *
	 * @param int $post_id Post ID.
	 */
	private function title( int $post_id ): string {
		return (string) get_post_field( 'post_title', $post_id, 'raw' );
	}

	/**
	 * The collection with a title, or null.
	 *
	 * @param string $title Collection title.
	 */
	private function find_collection( string $title ): ?WP_Post {
		foreach ( get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'title'       => $title,
				'numberposts' => -1,
			)
		) as $candidate ) {
			if ( Document::is_collection( (int) $candidate->ID ) ) {
				return $candidate;
			}
		}
		return null;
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
