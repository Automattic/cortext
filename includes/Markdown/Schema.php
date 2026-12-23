<?php
/**
 * A collection's properties as a front matter list, one record each.
 *
 * Each record has the property's `id` (its field's UUID), `name` and
 * `type`, and only the settings
 * people choose: options, formats, default, description, ID prefix, the
 * formula, and for relations and rollups the names of what they point at
 * (`collection` and `reverse`, or `relation` and `target`) instead of IDs.
 * What Cortext works out from those (a formula's parsed form, a rollup's
 * target type, a relation's reverse field ID) isn't written.
 *
 * `resolve()` reads the records back into the settings the fields route
 * takes, with names turned into IDs, ready to create or update fields.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Markdown;

defined( 'ABSPATH' ) || exit;

use Cortext\Fields\FieldDefaults;
use Cortext\Fields\OptionGroups;
use Cortext\Fields\UniqueIdField;
use Cortext\PostType\Document;
use Cortext\Relations;
use Cortext\Sync\Identity;
use WP_Post;

final class Schema {

	/** Front matter entry that holds the list. */
	public const KEY = 'properties';

	/**
	 * Plain settings, by record key and meta key. JSON settings are
	 * decoded so they read as YAML.
	 */
	private const SETTINGS = array(
		'description'   => 'description',
		'default'       => FieldDefaults::META_KEY,
		'options'       => 'options',
		'status_groups' => OptionGroups::META_KEY,
		'number_format' => 'number_format',
		'date_format'   => 'date_format',
		'formula'       => 'expression',
		'id_prefix'     => UniqueIdField::PREFIX_META,
		'aggregator'    => 'rollup_aggregator',
	);

	/**
	 * Records for a collection's properties, in order. Empty for a document
	 * that isn't a collection.
	 *
	 * @param WP_Post $collection Collection.
	 * @return array<int,array<string,mixed>>
	 */
	public function records( WP_Post $collection ): array {
		if ( ! Document::is_collection( (int) $collection->ID ) ) {
			return array();
		}

		$records = array();
		foreach ( Document::collection_field_ids( (int) $collection->ID ) as $field_id ) {
			$type   = (string) get_post_meta( $field_id, 'type', true );
			$record = array(
				'name' => Names::title( $field_id ),
				'type' => $type,
			);
			$uuid   = ( new Identity() )->ensure_post_uuid( $field_id );
			if ( null !== $uuid ) {
				// Lets a property renamed in the file keep its values.
				$record['id'] = $uuid;
			}

			if ( 'relation' === $type ) {
				$reverse              = (int) get_post_meta( $field_id, 'relation_reverse_field_id', true );
				$related              = (int) get_post_meta( $field_id, 'related_collection_id', true );
				$record['collection'] = Names::of( $related );
				$record['multiple']   = Relations::relation_is_multiple( $field_id );
				if ( $reverse > 0 ) {
					$record['reverse'] = Names::of( $reverse, $related );
				}
			}

			if ( 'rollup' === $type ) {
				$relation           = (int) get_post_meta( $field_id, 'rollup_relation_field_id', true );
				$record['relation'] = Names::title( $relation );
				$target             = (int) get_post_meta( $field_id, 'rollup_target_field_id', true );
				if ( $target > 0 ) {
					$record['target'] = Names::of( $target, (int) get_post_meta( $relation, 'related_collection_id', true ) );
				}
			}

			foreach ( self::SETTINGS as $name => $meta_key ) {
				$value = get_post_meta( $field_id, $meta_key, true );
				if ( '' === $value || null === $value ) {
					continue;
				}
				$decoded         = is_string( $value ) ? json_decode( $value, true ) : null;
				$record[ $name ] = is_array( $decoded ) ? $decoded : $value;
			}

			$records[] = $record;
		}
		return $records;
	}

	/**
	 * The lines of a file's `properties` that read as a property.
	 *
	 * @param array<string,mixed> $data Front matter entries.
	 * @return array<int,array<string,mixed>>
	 */
	public static function read( array $data ): array {
		return array_values( array_filter( (array) ( $data[ self::KEY ] ?? array() ), static fn( $record ): bool => is_array( $record ) && isset( $record['name'], $record['type'] ) ) );
	}

	/**
	 * The fields route settings for each record, by property name, with the
	 * ID of the collection's field with the record's `id`, or else its name,
	 * or 0. Names
	 * that can't be found resolve to 0.
	 *
	 * @param WP_Post                        $collection Collection.
	 * @param array<int,array<string,mixed>> $records    Records.
	 * @return array<string,array{id:int,uuid:string,settings:array<string,mixed>}>
	 */
	public function resolve( WP_Post $collection, array $records ): array {
		$existing = array();
		$by_uuid  = array();
		foreach ( Document::collection_field_ids( (int) $collection->ID ) as $field_id ) {
			$existing[ Names::title( $field_id ) ]                                    = $field_id;
			$by_uuid[ (string) get_post_meta( $field_id, Identity::META_KEY, true ) ] = $field_id;
		}
		unset( $by_uuid[''] );

		$resolved = array();
		foreach ( $records as $record ) {
			if ( ! is_array( $record ) || ! isset( $record['name'], $record['type'] ) ) {
				continue;
			}
			$name     = (string) $record['name'];
			$settings = array(
				'title' => $name,
				'type'  => (string) $record['type'],
			);

			if ( 'relation' === $record['type'] ) {
				$related                           = Names::collection( (string) ( $record['collection'] ?? '' ) );
				$settings['related_collection_id'] = $related;
				$settings['relation_multiple']     = Relations::is_truthy( $record['multiple'] ?? true );
				$settings['reverse_title']         = (string) ( $record['reverse'] ?? '' );
			}

			if ( 'rollup' === $record['type'] ) {
				$relation                             = $existing[ (string) ( $record['relation'] ?? '' ) ] ?? 0;
				$settings['rollup_relation_field_id'] = $relation;
				if ( isset( $record['target'] ) ) {
					// A count has no target.
					$settings['rollup_target_field_id'] = Names::field( (int) get_post_meta( $relation, 'related_collection_id', true ), (string) $record['target'] );
				}
			}

			foreach ( self::SETTINGS as $key => $meta_key ) {
				if ( array_key_exists( $key, $record ) ) {
					$settings[ $meta_key ] = $record[ $key ];
				}
			}

			$uuid              = Identity::sanitize_uuid( $record['id'] ?? '' );
			$resolved[ $name ] = array(
				'id'       => $by_uuid[ $uuid ] ?? $existing[ $name ] ?? 0,
				'uuid'     => $uuid,
				'settings' => $settings,
			);
		}
		return $resolved;
	}
}
