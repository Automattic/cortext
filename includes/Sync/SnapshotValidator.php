<?php
/**
 * Validation for snapshot payloads accepted from sync peers.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sync;

defined( 'ABSPATH' ) || exit;

use WP_Error;

final class SnapshotValidator {

	/**
	 * Validates a complete snapshot while allowing unknown forward-compatible
	 * keys. Known keys are checked whenever present.
	 *
	 * @param array<string,mixed> $payload Snapshot payload.
	 * @return bool|WP_Error
	 */
	public static function validate( array $payload ): bool|WP_Error {
		if ( ! isset( $payload['schema_version'] ) || ! is_int( $payload['schema_version'] ) || Codec::SCHEMA_VERSION !== $payload['schema_version'] ) {
			return self::invalid( 'schema_version' );
		}
		if ( ! self::is_uuid( $payload['instance_uuid'] ?? null ) ) {
			return self::invalid( 'instance_uuid' );
		}
		if ( ! is_string( $payload['exported_at'] ?? null ) || '' === $payload['exported_at'] ) {
			return self::invalid( 'exported_at' );
		}

		$entities = $payload['entities'] ?? null;
		if ( ! is_array( $entities ) ) {
			return self::invalid( 'entities' );
		}

		foreach ( array( 'fields', 'documents' ) as $required_group ) {
			if ( ! array_key_exists( $required_group, $entities ) ) {
				return self::invalid( 'entities.' . $required_group );
			}
		}

		$groups     = array(
			'fields'    => 'field',
			'documents' => 'document',
			'media'     => 'media',
		);
		$seen_uuids = array();
		foreach ( $groups as $group => $type ) {
			if ( ! array_key_exists( $group, $entities ) ) {
				continue;
			}
			$result = self::validate_entity_list( $entities[ $group ], $group, $type, $seen_uuids );
			if ( $result instanceof WP_Error ) {
				return $result;
			}
		}

		if ( array_key_exists( 'tombstones', $payload ) ) {
			$result = self::validate_lifecycle_entries( $payload['tombstones'], 'tombstones', 'deleted_at', false );
			if ( $result instanceof WP_Error ) {
				return $result;
			}
		}
		if ( array_key_exists( 'resurrections', $payload ) ) {
			$result = self::validate_lifecycle_entries( $payload['resurrections'], 'resurrections', 'restored_at', true );
			if ( $result instanceof WP_Error ) {
				return $result;
			}
		}

		return true;
	}

	/**
	 * Validates one media entity sent on its own.
	 *
	 * @param mixed $entity Media entity.
	 * @return bool|WP_Error
	 */
	public static function validate_media_entity( $entity ): bool|WP_Error {
		$seen_uuids = array();
		return self::validate_entity_list( array( $entity ), 'media', 'media', $seen_uuids );
	}

	/**
	 * Validates Gutenberg's persisted CRDT wrapper.
	 *
	 * @param string $doc Persisted CRDT document JSON.
	 */
	public static function is_valid_crdt( string $doc ): bool {
		$decoded = json_decode( $doc, true );
		if ( ! is_array( $decoded ) || ! is_string( $decoded['document'] ?? null ) || '' === $decoded['document'] ) {
			return false;
		}
		if ( isset( $decoded['updateId'] ) && ! is_int( $decoded['updateId'] ) ) {
			return false;
		}

		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- Validating Yjs update bytes transported as base64.
		$bytes = base64_decode( $decoded['document'], true );
		return false !== $bytes && '' !== $bytes;
	}

	/**
	 * Validates a group of entities.
	 *
	 * @param mixed              $value Entity list.
	 * @param string             $group Entity group name.
	 * @param string             $type  Required entity type.
	 * @param array<string,true> $seen_uuids UUIDs already used by any entity group.
	 * @return bool|WP_Error
	 */
	private static function validate_entity_list( $value, string $group, string $type, array &$seen_uuids ): bool|WP_Error {
		if ( ! is_array( $value ) || ! array_is_list( $value ) ) {
			return self::invalid( 'entities.' . $group );
		}

		foreach ( $value as $index => $entity ) {
			$path = 'entities.' . $group . '.' . $index;
			if ( ! is_array( $entity ) || ! is_string( $entity['type'] ?? null ) || $entity['type'] !== $type || ! self::is_uuid( $entity['uuid'] ?? null ) ) {
				return self::invalid( $path );
			}

			$uuid = Identity::sanitize_uuid( $entity['uuid'] );
			if ( isset( $seen_uuids[ $uuid ] ) ) {
				return self::invalid( $path . '.uuid' );
			}
			$seen_uuids[ $uuid ] = true;

			$result = self::validate_common_entity( $entity, $path );
			if ( $result instanceof WP_Error ) {
				return $result;
			}

			if ( 'field' === $type ) {
				$result = self::validate_field( $entity, $path );
			} elseif ( 'document' === $type ) {
				$result = self::validate_document( $entity, $path );
			} else {
				$result = self::validate_media( $entity, $path );
			}
			if ( $result instanceof WP_Error ) {
				return $result;
			}
		}

		return true;
	}

	/**
	 * Validates fields shared by all entity types.
	 *
	 * @param array<string,mixed> $entity Entity payload.
	 * @param string              $path   Entity path.
	 * @return bool|WP_Error
	 */
	private static function validate_common_entity( array $entity, string $path ): bool|WP_Error {
		foreach ( array( 'title', 'status', 'base_rev', 'rev' ) as $key ) {
			if ( array_key_exists( $key, $entity ) && ! is_string( $entity[ $key ] ) ) {
				return self::invalid( $path . '.' . $key );
			}
		}
		if ( array_key_exists( 'menu_order', $entity ) && ! is_int( $entity['menu_order'] ) ) {
			return self::invalid( $path . '.menu_order' );
		}

		return true;
	}

	/**
	 * Validates a field entity.
	 *
	 * @param array<string,mixed> $entity Field payload.
	 * @param string              $path   Entity path.
	 * @return bool|WP_Error
	 */
	private static function validate_field( array $entity, string $path ): bool|WP_Error {
		if ( array_key_exists( 'meta', $entity ) && ! is_array( $entity['meta'] ) ) {
			return self::invalid( $path . '.meta' );
		}

		$reference_keys = array(
			'related_collection_id',
			'rollup_target_related_collection_id',
			'relation_reverse_field_id',
			'rollup_relation_field_id',
			'rollup_target_field_id',
		);

		$meta = is_array( $entity['meta'] ?? null ) ? $entity['meta'] : array();
		foreach ( $reference_keys as $key ) {
			if ( array_key_exists( $key, $meta ) && ! self::is_uuid( $meta[ $key ] ) ) {
				return self::invalid( $path . '.meta.' . $key );
			}
		}

		return true;
	}

	/**
	 * Validates a document entity.
	 *
	 * @param array<string,mixed> $entity Document payload.
	 * @param string              $path   Entity path.
	 * @return bool|WP_Error
	 */
	private static function validate_document( array $entity, string $path ): bool|WP_Error {
		foreach ( array( 'content', 'excerpt', 'crdt', 'conflict_source_rev', 'modified_gmt' ) as $key ) {
			if ( array_key_exists( $key, $entity ) && ! is_string( $entity[ $key ] ) ) {
				return self::invalid( $path . '.' . $key );
			}
		}
		foreach ( array( 'parent_uuid', 'cover_uuid', 'conflict_for_uuid' ) as $key ) {
			if ( array_key_exists( $key, $entity ) && ! self::is_optional_uuid( $entity[ $key ] ) ) {
				return self::invalid( $path . '.' . $key );
			}
		}
		if ( array_key_exists( 'defines_trait', $entity ) && ! is_bool( $entity['defines_trait'] ) ) {
			return self::invalid( $path . '.defines_trait' );
		}
		if ( array_key_exists( 'crdt_merge_available', $entity ) && ! is_bool( $entity['crdt_merge_available'] ) ) {
			return self::invalid( $path . '.crdt_merge_available' );
		}
		if ( array_key_exists( 'meta', $entity ) && ! is_array( $entity['meta'] ) ) {
			return self::invalid( $path . '.meta' );
		}

		foreach ( array( 'collection_field_uuids', 'collection_uuids' ) as $key ) {
			if ( ! array_key_exists( $key, $entity ) ) {
				continue;
			}
			if ( ! is_array( $entity[ $key ] ) || ! array_is_list( $entity[ $key ] ) ) {
				return self::invalid( $path . '.' . $key );
			}
			foreach ( $entity[ $key ] as $uuid ) {
				if ( ! self::is_uuid( $uuid ) ) {
					return self::invalid( $path . '.' . $key );
				}
			}
		}

		if ( array_key_exists( 'collection_orders', $entity ) ) {
			if ( ! is_array( $entity['collection_orders'] ) ) {
				return self::invalid( $path . '.collection_orders' );
			}
			foreach ( $entity['collection_orders'] as $uuid => $order ) {
				if ( ! self::is_uuid( $uuid ) || ! is_int( $order ) ) {
					return self::invalid( $path . '.collection_orders' );
				}
			}
		}

		if ( array_key_exists( 'field_values', $entity ) ) {
			if ( ! is_array( $entity['field_values'] ) ) {
				return self::invalid( $path . '.field_values' );
			}
			foreach ( $entity['field_values'] as $uuid => $values ) {
				if ( ! self::is_uuid( $uuid ) || ! is_array( $values ) || ! array_is_list( $values ) ) {
					return self::invalid( $path . '.field_values' );
				}
				foreach ( $values as $value ) {
					if ( is_array( $value ) || is_object( $value ) || is_resource( $value ) ) {
						return self::invalid( $path . '.field_values.' . $uuid );
					}
				}
			}
		}

		if ( ! empty( $entity['crdt'] ) && ! self::is_valid_crdt( $entity['crdt'] ) ) {
			return self::invalid( $path . '.crdt' );
		}

		return true;
	}

	/**
	 * Validates a media entity.
	 *
	 * @param array<string,mixed> $entity Media payload.
	 * @param string              $path   Entity path.
	 * @return bool|WP_Error
	 */
	private static function validate_media( array $entity, string $path ): bool|WP_Error {
		foreach ( array( 'filename', 'mime_type', 'title', 'alt', 'caption', 'description', 'data', 'sha256' ) as $key ) {
			if ( array_key_exists( $key, $entity ) && ! is_string( $entity[ $key ] ) ) {
				return self::invalid( $path . '.' . $key );
			}
		}
		if ( array_key_exists( 'oversized', $entity ) && ! is_bool( $entity['oversized'] ) ) {
			return self::invalid( $path . '.oversized' );
		}
		// `data` is decoded once, on import, where it must also match `sha256`.
		return true;
	}

	/**
	 * Validates tombstone or resurrection entries.
	 *
	 * @param mixed  $value       Lifecycle entry list.
	 * @param string $group       Top-level group name.
	 * @param string $timestamp   Timestamp key.
	 * @param bool   $need_version Whether version is required.
	 * @return bool|WP_Error
	 */
	private static function validate_lifecycle_entries( $value, string $group, string $timestamp, bool $need_version ): bool|WP_Error {
		if ( ! is_array( $value ) || ! array_is_list( $value ) ) {
			return self::invalid( $group );
		}
		foreach ( $value as $index => $entry ) {
			$path = $group . '.' . $index;
			if ( ! is_array( $entry ) || ! self::is_uuid( $entry['uuid'] ?? null ) || ! is_string( $entry[ $timestamp ] ?? null ) || '' === $entry[ $timestamp ] ) {
				return self::invalid( $path );
			}
			if ( $need_version && ! array_key_exists( 'version', $entry ) ) {
				return self::invalid( $path . '.version' );
			}
			if ( array_key_exists( 'version', $entry ) && ( ! is_int( $entry['version'] ) || $entry['version'] < 1 ) ) {
				return self::invalid( $path . '.version' );
			}
		}

		return true;
	}

	/**
	 * Whether a value is a protocol UUID.
	 *
	 * @param mixed $value Candidate value.
	 */
	private static function is_uuid( $value ): bool {
		return is_string( $value ) && '' !== Identity::sanitize_uuid( $value );
	}

	/**
	 * Whether a value is an empty reference or a protocol UUID.
	 *
	 * @param mixed $value Candidate value.
	 */
	private static function is_optional_uuid( $value ): bool {
		return '' === $value || self::is_uuid( $value );
	}

	private static function invalid( string $path ): WP_Error {
		return new WP_Error(
			'cortext_sync_invalid_snapshot',
			sprintf(
				/* translators: %s: invalid snapshot property path */
				__( 'Invalid sync snapshot payload at %s.', 'cortext' ),
				$path
			),
			array(
				'status' => 400,
				'path'   => $path,
			)
		);
	}
}
