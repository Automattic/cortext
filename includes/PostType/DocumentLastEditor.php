<?php
/**
 * Records who last edited a document.
 *
 * WordPress stores when a post changed (`post_modified`) but not who changed
 * it. Every save of a `crtxt_document` by a signed-in user stores that user
 * in `_modified_by`, which backs the "Last edited by" property. Saves without
 * a user (CLI, cron, imports run as user 0) keep the previous editor.
 *
 * Property edits go through core's posts controller, which always calls
 * `wp_update_post`, so they reach this hook too.
 *
 * Collections also expose `cortext_people`: everyone who created or last
 * edited one of their rows. The "Created by" and "Last edited by" filters
 * offer that list, which works for every role, unlike `/wp/v2/users`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use Cortext\Taxonomy\TraitTaxonomy;
use WP_Post;

final class DocumentLastEditor {

	/** User ID of the last person who saved the document. */
	public const META_KEY = '_modified_by';

	/** Read-only REST field on collections with their rows' people. */
	public const PEOPLE_REST_FIELD = 'cortext_people';

	public function register(): void {
		// Inside the save, so formulas recomputed after a REST save, on
		// `rest_after_insert_*`, already read the new editor.
		add_action( 'save_post_' . Document::POST_TYPE, array( $this, 'record' ) );
		add_action( 'rest_api_init', array( $this, 'register_rest_field' ) );
	}

	public function register_rest_field(): void {
		register_rest_field(
			Document::POST_TYPE,
			self::PEOPLE_REST_FIELD,
			array(
				'get_callback' => static fn( array $record ): ?array => TraitTaxonomy::is_trait_id( (int) $record['id'] )
					? self::people_for_collection( (int) $record['id'] )
					: null,
				'schema'       => array(
					'type'     => array( 'array', 'null' ),
					'context'  => array( 'edit' ),
					'readonly' => true,
					'items'    => array(
						'type'       => 'object',
						'properties' => array(
							'id'   => array( 'type' => 'integer' ),
							'name' => array( 'type' => 'string' ),
						),
					),
				),
			)
		);
	}

	/**
	 * Everyone who created or last edited a row of the collection, or is in
	 * one of its person properties, by name.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return array<int,array{id:int,name:string}>
	 */
	public static function people_for_collection( int $collection_id ): array {
		$tt_id = TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id );
		if ( $tt_id < 1 ) {
			return array();
		}

		$meta_keys = array( self::META_KEY );
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			if ( 'person' === (string) get_post_meta( (int) $field_id, 'type', true ) ) {
				$meta_keys[] = 'field-' . (int) $field_id;
			}
		}
		$placeholders = implode( ', ', array_fill( 0, count( $meta_keys ), '%s' ) );

		global $wpdb;

		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- One DISTINCT read over the collection's membership rows; the placeholders match the meta keys.
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT u.ID AS id, u.display_name AS name FROM {$wpdb->users} AS u WHERE u.ID IN (
					SELECT p.post_author FROM {$wpdb->posts} AS p
						INNER JOIN {$wpdb->term_relationships} AS tr ON tr.object_id = p.ID
						WHERE tr.term_taxonomy_id = %d AND p.post_type = %s
					UNION
					SELECT CAST(pm.meta_value AS UNSIGNED) FROM {$wpdb->postmeta} AS pm
						INNER JOIN {$wpdb->term_relationships} AS tr ON tr.object_id = pm.post_id
						WHERE tr.term_taxonomy_id = %d AND pm.meta_key IN ({$placeholders})
				) ORDER BY u.display_name ASC",
				array_merge( array( $tt_id, Document::POST_TYPE, $tt_id ), $meta_keys )
			),
			ARRAY_A
		);
		// phpcs:enable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber

		return array_map(
			static fn( array $row ): array => array(
				'id'   => (int) $row['id'],
				'name' => (string) $row['name'],
			),
			is_array( $rows ) ? $rows : array()
		);
	}

	public function record( int $post_id ): void {
		$user_id = get_current_user_id();
		if ( $user_id < 1 ) {
			return;
		}
		update_post_meta( $post_id, self::META_KEY, $user_id );
	}

	/**
	 * Returns the last editor's user ID, falling back to the author for
	 * documents nobody has saved since they were created.
	 *
	 * @param WP_Post $post Document.
	 */
	public static function user_id( WP_Post $post ): int {
		$user_id = (int) get_post_meta( $post->ID, self::META_KEY, true );
		return $user_id > 0 ? $user_id : (int) $post->post_author;
	}
}
