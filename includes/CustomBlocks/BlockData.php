<?php
/**
 * What a custom block gets to read.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\CustomBlocks;

defined( 'ABSPATH' ) || exit;

use Cortext\OptionPalette;
use Cortext\PostType\Document;
use WP_Error;
use WP_REST_Request;

/**
 * Each document's title plus the properties someone matched to the ones the
 * block asks for, and nothing else. The rows endpoint does the reading, so its
 * permissions apply. The app and published pages share this, so a block sees
 * the same shape in both.
 */
final class BlockData {

	private const PER_PAGE = 100;

	/**
	 * Past this many pages the block gets part of the collection, and is told.
	 */
	private const MAX_PAGES = 10;

	/**
	 * Reads the documents a block shows.
	 *
	 * @param array  $block         Installed block, or null to take every matched property.
	 * @param int    $collection_id Collection to read.
	 * @param array  $matches       Field IDs keyed by the block's property keys.
	 * @param string $context       `edit` in the app, `view` on a published page.
	 * @param string $source        Signed document the block sits in, for `view`.
	 * @return array<string,mixed>|WP_Error
	 */
	public static function read( ?array $block, int $collection_id, array $matches, string $context, string $source = '' ): array|WP_Error {
		$fields = self::matched_fields( $block, $collection_id, $matches );
		$query  = array(
			'trait'    => $collection_id,
			'context'  => $context,
			'source'   => $source,
			'per_page' => self::PER_PAGE,
			'fields'   => array_values( array_map( static fn( int $id ): string => "field-{$id}", $fields ) ),
		);

		$documents   = array();
		$definitions = array();
		$page        = 0;
		do {
			++$page;
			$request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
			$request->set_query_params( $query + array( 'page' => $page ) );
			$response = rest_do_request( $request );
			if ( $response->is_error() ) {
				return $response->as_error();
			}
			$data        = $response->get_data();
			$definitions = array_column( $data['fields'], null, 'id' );
			foreach ( $data['rows'] as $row ) {
				$values = array();
				foreach ( $fields as $key => $field_id ) {
					$values[ $key ] = $row['meta'][ "field-{$field_id}" ] ?? null;
				}
				$documents[] = array(
					'title'      => $row['title']['raw'],
					'properties' => (object) $values,
				);
			}
		} while ( $page < min( $data['totalPages'], self::MAX_PAGES ) );

		$properties = array();
		foreach ( $fields as $key => $field_id ) {
			if ( isset( $definitions[ $field_id ] ) ) {
				$properties[ $key ] = self::property( $definitions[ $field_id ] );
			}
		}

		return array(
			'collection' => array( 'title' => get_post( $collection_id )->post_title ),
			'properties' => (object) $properties,
			'documents'  => $documents,
			'total'      => (int) $data['total'],
		);
	}

	/**
	 * The matched properties the collection really has, of a type the block
	 * asked for.
	 *
	 * @param array|null $block         Installed block.
	 * @param int        $collection_id Collection to read.
	 * @param array      $matches       Field IDs keyed by property key.
	 * @return array<string,int>
	 */
	private static function matched_fields( ?array $block, int $collection_id, array $matches ): array {
		$asked  = $block ? array_column( $block['properties'], 'types', 'key' ) : array_fill_keys( array_keys( $matches ), Library::PROPERTY_TYPES );
		$owned  = Document::collection_field_ids( $collection_id );
		$fields = array();
		foreach ( $asked as $key => $types ) {
			$field_id = (int) ( $matches[ $key ] ?? 0 );
			if ( in_array( $field_id, $owned, true ) && in_array( get_post_meta( $field_id, 'type', true ), $types, true ) ) {
				$fields[ $key ] = $field_id;
			}
		}
		return $fields;
	}

	private static function property( array $definition ): array {
		$options = $definition['options'];
		$options = is_string( $options ) ? json_decode( $options, true ) : $options;
		return array(
			'label'   => $definition['label'],
			'type'    => $definition['type'],
			'options' => array_map(
				static fn( array $option ): array => array(
					'value' => $option['value'],
					'label' => $option['label'],
					'color' => OptionPalette::display_color( (string) ( $option['color'] ?? '' ), (string) $option['label'] ),
					// Only a Status has groups: `todo`, `in_progress` or `done`.
					'group' => $option['group'] ?? null,
				),
				is_array( $options ) ? $options : array()
			),
		);
	}
}
