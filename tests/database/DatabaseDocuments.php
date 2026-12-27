<?php
/**
 * Creates collections, properties and documents the way the app does, for the
 * tests that need a real database.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\PostType\Document;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_REST_Request;
use WP_REST_Response;

trait DatabaseDocuments {

	private static function request( string $method, string $route, array $params = array() ): WP_REST_Response {
		$request = new WP_REST_Request( $method, $route );
		if ( 'GET' === $method ) {
			$request->set_query_params( $params );
		} else {
			$request->set_body_params( $params );
		}
		return rest_do_request( $request );
	}

	private static function create_document( string $title, string $status = 'private' ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => $title,
			)
		);
	}

	private static function create_collection( string $title ): int {
		$collection_id = self::create_document( $title );
		self::create_property( $collection_id, 'Notes', 'text' );
		return $collection_id;
	}

	/**
	 * @param int    $collection_id Collection.
	 * @param string $title         Name.
	 * @param string $type          Property type.
	 * @param array  $settings      The type's settings, as the route takes them.
	 */
	private static function create_property( int $collection_id, string $title, string $type, array $settings = array() ): int {
		$response = self::request(
			'POST',
			"/cortext/v1/collections/{$collection_id}/fields",
			array(
				'title' => $title,
				'type'  => $type,
			) + $settings
		);
		self::assertFalse( $response->is_error(), (string) wp_json_encode( $response->get_data() ) );
		return (int) $response->get_data()['id'];
	}

	/**
	 * @param int                        $collection_id Collection it belongs to.
	 * @param string                     $title         Title.
	 * @param array<int,string|string[]> $values        Values by property ID.
	 * @param string                     $status        Status.
	 */
	private static function create_row( int $collection_id, string $title, array $values = array(), string $status = 'private' ): int {
		$row_id = self::create_document( $title, $status );
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY );
		foreach ( $values as $field_id => $value ) {
			foreach ( (array) $value as $single ) {
				add_post_meta( $row_id, "field-{$field_id}", wp_slash( $single ) );
			}
		}
		return $row_id;
	}

	/**
	 * A property's values as the database has them, by post.
	 *
	 * @param int $field_id Property.
	 * @return array<int,string[]>
	 */
	private static function stored_values( int $field_id ): array {
		global $wpdb;
		$rows   = $wpdb->get_results( $wpdb->prepare( "SELECT post_id, meta_value FROM {$wpdb->postmeta} WHERE meta_key = %s ORDER BY post_id, meta_id", "field-{$field_id}" ) );
		$values = array();
		foreach ( $rows as $row ) {
			$values[ (int) $row->post_id ][] = $row->meta_value;
		}
		return $values;
	}
}
