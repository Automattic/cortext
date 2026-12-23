<?php
/**
 * The few properties the Graph view shows on a document's card.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Graph;

defined( 'ABSPATH' ) || exit;

use Cortext\Collections\ViewConfig;
use Cortext\Documents;
use Cortext\Fields\PropertyText;
use Cortext\PostType\Document;
use WP_Post;

final class CardProperties {

	private const LIMIT = 3;

	// Relations are the map's own lines, and file names say little.
	private const SKIPPED_TYPES = array( 'relation', 'files' );

	private Documents $documents;
	private PropertyText $property_text;

	public function __construct( ?Documents $documents = null, ?PropertyText $property_text = null ) {
		$this->documents     = $documents ?? new Documents();
		$this->property_text = $property_text ?? new PropertyText();
	}

	/**
	 * The first properties with a value that the document's collection shows
	 * in its first view, starting with the one the view groups by. Empty for
	 * a document outside any collection.
	 *
	 * @param WP_Post $post Document.
	 * @return array<int,array{label:string,value:string}>
	 */
	public function for_document( WP_Post $post ): array {
		// The same collection the map colors it by: one the person can read.
		$collection_id = (int) ( $this->documents->format_document( $post )['collection']['id'] ?? 0 );
		if ( 0 === $collection_id ) {
			return array();
		}

		$properties = array();
		foreach ( self::keys( $collection_id ) as $key ) {
			if ( ctype_digit( $key ) && in_array( get_post_meta( (int) $key, 'type', true ), self::SKIPPED_TYPES, true ) ) {
				continue;
			}
			$value = $this->property_text->for_row( $post->ID, $key );
			if ( '' === $value ) {
				continue;
			}
			$properties[] = array(
				'label' => PropertyText::name_for( $key ),
				'value' => html_entity_decode( $value, ENT_QUOTES | ENT_HTML5, 'UTF-8' ),
			);
			if ( self::LIMIT === count( $properties ) ) {
				break;
			}
		}
		return $properties;
	}

	/**
	 * The property keys of a collection's first view, in order. A view that
	 * hasn't chosen any shows them all.
	 *
	 * @param int $collection_id Collection document id.
	 * @return string[] Field ids, or system property names.
	 */
	private static function keys( int $collection_id ): array {
		$field_ids = array_map( 'strval', Document::collection_field_ids( $collection_id ) );
		$view      = ViewConfig::for_collection( $collection_id )['view_list'][0]['view'];
		$shown     = is_array( $view['fields'] ?? null ) ? $view['fields'] : array();
		$group     = is_array( $view['groupBy'] ?? null ) ? $view['groupBy']['field'] ?? null : null;
		$keys      = array_map(
			static fn( $id ): string => str_starts_with( (string) $id, 'field-' ) ? substr( (string) $id, strlen( 'field-' ) ) : (string) $id,
			array_filter( array( $group, ...$shown ), 'is_string' )
		);
		if ( array() === $shown ) {
			$keys = array( ...$keys, ...$field_ids );
		}
		return array_values( array_unique( array_intersect( $keys, array( ...$field_ids, ...PropertyText::SYSTEM_KEYS ) ) ) );
	}
}
