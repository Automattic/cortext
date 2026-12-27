<?php
/**
 * Type-aware field default helpers.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Fields;

defined( 'ABSPATH' ) || exit;

use Cortext\FieldValues\DateTimeValue;
use Cortext\FieldValues\FieldValueStore;
use Cortext\FieldValues\TextValue;
use Cortext\PostType\Document;
use Cortext\Relations;

final class FieldDefaults {

	public const META_KEY = 'default_value';

	private const SUPPORTED_TYPES = array(
		'text',
		'url',
		'email',
		'phone',
		'number',
		'date',
		'datetime',
		'checkbox',
		'select',
		'multiselect',
	);

	/**
	 * Sanitizes the raw REST/meta payload into the canonical JSON envelope.
	 *
	 * Type-specific validation happens when the field id is known.
	 *
	 * @param mixed $value Incoming meta value.
	 */
	public static function sanitize_meta_value( mixed $value ): string {
		$config = self::parse_config( $value );
		return null === $config ? '' : (string) wp_json_encode( $config );
	}

	/**
	 * Returns a canonical config for a concrete field, or null when unsupported.
	 *
	 * @param int   $field_id Field post id.
	 * @param mixed $raw      Optional raw config override.
	 */
	public static function normalize_for_field( int $field_id, mixed $raw = null ): ?array {
		$type = (string) get_post_meta( $field_id, 'type', true );
		return self::normalize(
			null === $raw ? get_post_meta( $field_id, self::META_KEY, true ) : $raw,
			$type,
			self::option_values_for_field( $field_id )
		);
	}

	/**
	 * Normalizes a default config for a specific field type.
	 *
	 * @param mixed                  $raw           Raw default config.
	 * @param string                 $type          Cortext field type.
	 * @param array<int,string>|null $option_values Current option values; null skips option membership checks.
	 * @return array{mode:string,value?:mixed}|null
	 */
	public static function normalize( mixed $raw, string $type, ?array $option_values = null ): ?array {
		if ( ! in_array( $type, self::SUPPORTED_TYPES, true ) ) {
			return null;
		}

		$config = self::parse_config( $raw );
		if ( null === $config ) {
			return null;
		}

		if ( 'today' === $config['mode'] ) {
			return in_array( $type, array( 'date', 'datetime' ), true )
				? array( 'mode' => 'today' )
				: null;
		}

		if ( ! array_key_exists( 'value', $config ) ) {
			return null;
		}

		$value = $config['value'];
		switch ( $type ) {
			case 'text':
			case 'url':
			case 'email':
			case 'phone':
				$value = TextValue::normalize( $value );
				return '' === $value ? null : array(
					'mode'  => 'value',
					'value' => $value,
				);

			case 'number':
				if ( ! is_numeric( $value ) ) {
					return null;
				}
				$value = (float) $value;
				return is_finite( $value ) ? array(
					'mode'  => 'value',
					'value' => $value,
				) : null;

			case 'date':
				$value = trim( sanitize_text_field( (string) $value ) );
				if ( ! preg_match( '/^(\d{4})-(\d{2})-(\d{2})$/', $value, $matches ) ) {
					return null;
				}
				return checkdate( (int) $matches[2], (int) $matches[3], (int) $matches[1] )
					? array(
						'mode'  => 'value',
						'value' => $value,
					)
					: null;

			case 'datetime':
				$value = DateTimeValue::normalize( sanitize_text_field( (string) $value ) );
				return null === $value ? null : array(
					'mode'  => 'value',
					'value' => $value,
				);

			case 'checkbox':
				return array(
					'mode'  => 'value',
					'value' => self::boolean_value( $value ),
				);

			case 'select':
				$value = TextValue::normalize( $value );
				if ( '' === $value ) {
					return null;
				}
				if ( null !== $option_values && ! in_array( $value, $option_values, true ) ) {
					return null;
				}
				return array(
					'mode'  => 'value',
					'value' => $value,
				);

			case 'multiselect':
				$entries = is_array( $value ) ? $value : array( $value );
				$values  = array();
				foreach ( $entries as $entry ) {
					$entry = TextValue::normalize( $entry );
					if ( '' === $entry || in_array( $entry, $values, true ) ) {
						continue;
					}
					if ( null !== $option_values && ! in_array( $entry, $option_values, true ) ) {
						continue;
					}
					$values[] = $entry;
				}
				return count( $values ) > 0 ? array(
					'mode'  => 'value',
					'value' => $values,
				) : null;
		}

		return null;
	}

	/**
	 * Fills the properties a document has no value for with their defaults.
	 *
	 * @param int      $document_id        Document post id.
	 * @param int[]    $collection_ids     Collections the document just joined.
	 * @param string[] $explicit_meta_keys Field meta keys whose value was chosen, even when it is empty.
	 */
	public static function apply_to_document( int $document_id, array $collection_ids, array $explicit_meta_keys = array() ): void {
		$store = new FieldValueStore();

		foreach ( self::field_ids_in( $collection_ids ) as $field_id ) {
			$key = Relations::meta_key( $field_id );
			if ( in_array( $key, $explicit_meta_keys, true ) || metadata_exists( 'post', $document_id, $key ) ) {
				continue;
			}

			$config = self::normalize_for_field( $field_id );
			if ( null === $config ) {
				continue;
			}

			$type = (string) get_post_meta( $field_id, 'type', true );
			$store->write_value( $document_id, $field_id, $type, self::value_for_creation( $config, $type ) );
		}
	}

	/**
	 * Applies the defaults of the collections an existing document was added
	 * to. A document keeps its values when it leaves a collection, so one that
	 * comes back gets those, not the defaults of what was left empty.
	 *
	 * @param int   $document_id    Document post id.
	 * @param int[] $collection_ids Collections the document just joined.
	 */
	public static function apply_to_added_document( int $document_id, array $collection_ids ): void {
		$new_to = array_filter(
			$collection_ids,
			static function ( int $collection_id ) use ( $document_id ): bool {
				foreach ( self::field_ids_in( array( $collection_id ) ) as $field_id ) {
					if ( metadata_exists( 'post', $document_id, Relations::meta_key( $field_id ) ) ) {
						return false;
					}
				}
				return true;
			}
		);
		self::apply_to_document( $document_id, $new_to );
	}

	/**
	 * Fields of the given collections that can have a default.
	 *
	 * @param int[] $collection_ids Collection post ids.
	 * @return int[]
	 */
	private static function field_ids_in( array $collection_ids ): array {
		$field_ids = array_unique( array_merge( ...array_map( array( Document::class, 'collection_field_ids' ), array_values( $collection_ids ) ) ) );
		return array_filter(
			$field_ids,
			static fn( int $field_id ): bool => in_array( (string) get_post_meta( $field_id, 'type', true ), self::SUPPORTED_TYPES, true )
		);
	}

	/**
	 * Returns option values for a select-like field.
	 *
	 * @param int $field_id Field post id.
	 * @return string[]
	 */
	public static function option_values_for_field( int $field_id ): array {
		$raw = (string) get_post_meta( $field_id, 'options', true );
		if ( '' === $raw ) {
			return array();
		}
		$decoded = json_decode( $raw, true );
		if ( ! is_array( $decoded ) ) {
			return array();
		}

		$values = array();
		foreach ( $decoded as $entry ) {
			if ( is_string( $entry ) ) {
				$value = TextValue::normalize( $entry );
			} elseif ( is_array( $entry ) && isset( $entry['value'] ) ) {
				$value = TextValue::normalize( $entry['value'] );
			} else {
				continue;
			}
			if ( '' !== $value && ! in_array( $value, $values, true ) ) {
				$values[] = $value;
			}
		}

		return $values;
	}

	/**
	 * Encodes a normalized config for storage.
	 *
	 * @param array<string,mixed>|null $config Normalized config.
	 */
	public static function encode( ?array $config ): string {
		return null === $config ? '' : (string) wp_json_encode( $config );
	}

	/**
	 * Resolves a default config to the value written on a new row.
	 *
	 * @param array{mode:string,value?:mixed} $config Normalized config.
	 * @param string                          $type   Cortext field type.
	 */
	private static function value_for_creation( array $config, string $type ): mixed {
		if ( 'today' !== $config['mode'] ) {
			return $config['value'] ?? null;
		}

		if ( 'date' === $type ) {
			return wp_date( 'Y-m-d' );
		}
		if ( 'datetime' === $type ) {
			return wp_date( DATE_RFC3339 );
		}
		return null;
	}

	private static function parse_config( mixed $raw ): ?array {
		if ( is_string( $raw ) ) {
			$raw = trim( $raw );
			if ( '' === $raw ) {
				return null;
			}
			$decoded = json_decode( $raw, true );
			if ( ! is_array( $decoded ) ) {
				return null;
			}
			$raw = $decoded;
		} elseif ( is_object( $raw ) ) {
			$raw = (array) $raw;
		}

		if ( ! is_array( $raw ) || ! isset( $raw['mode'] ) ) {
			return null;
		}

		$mode = sanitize_key( (string) $raw['mode'] );
		if ( 'today' === $mode ) {
			return array( 'mode' => 'today' );
		}
		if ( 'value' !== $mode || ! array_key_exists( 'value', $raw ) ) {
			return null;
		}

		return array(
			'mode'  => 'value',
			'value' => self::sanitize_payload_value( $raw['value'] ),
		);
	}

	private static function sanitize_payload_value( mixed $value ): mixed {
		if ( is_array( $value ) ) {
			$values = array();
			foreach ( $value as $entry ) {
				if ( is_array( $entry ) || is_object( $entry ) ) {
					continue;
				}
				$values[] = TextValue::normalize( $entry );
			}
			return $values;
		}
		if ( is_bool( $value ) || is_int( $value ) || is_float( $value ) ) {
			return $value;
		}
		return TextValue::normalize( $value );
	}

	private static function boolean_value( mixed $value ): bool {
		if ( is_bool( $value ) ) {
			return $value;
		}
		if ( is_numeric( $value ) ) {
			return 0 !== (int) $value;
		}
		$value = strtolower( trim( (string) $value ) );
		return in_array( $value, array( '1', 'true', 'yes', 'on' ), true );
	}
}
