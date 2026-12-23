<?php
/**
 * Reads the links between documents in bulk.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Graph;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\Taxonomy\MentionTaxonomy;

/**
 * Each method returns raw `[ source, target ]` id pairs, one SQL query per
 * type. Nothing here checks status or access: `Graph` filters every node.
 *
 * Pass `$ids` to get only the links that touch those documents; leave it
 * null for every link in the workspace.
 */
class GraphEdges {

	public const TYPE_MENTION  = 'mention';
	public const TYPE_RELATION = 'relation';
	public const TYPE_PARENT   = 'parent';

	public const TYPES = array( self::TYPE_MENTION, self::TYPE_RELATION, self::TYPE_PARENT );

	/**
	 * Inline mentions, from the source document to the one it mentions. A
	 * mention of the document's own subpage is left out: adding a subpage
	 * leaves one in the parent, and the parent link already joins them.
	 *
	 * @param int[]|null $ids Documents the links must touch, or null for all.
	 * @return array<int,array{0:int,1:int}>
	 */
	public function mentions( ?array $ids ): array {
		global $wpdb;

		$sql = $wpdb->prepare(
			"SELECT tr.object_id AS source, t.slug AS target
			FROM {$wpdb->term_relationships} tr
			INNER JOIN {$wpdb->term_taxonomy} tt ON tt.term_taxonomy_id = tr.term_taxonomy_id
			INNER JOIN {$wpdb->terms} t ON t.term_id = tt.term_id
			INNER JOIN {$wpdb->posts} target ON target.ID = CAST(t.slug AS UNSIGNED)
			WHERE tt.taxonomy = %s AND target.post_parent <> tr.object_id",
			MentionTaxonomy::TAXONOMY
		);
		if ( null !== $ids ) {
			$list = self::id_list( $ids );
			// Mention term slugs are the target ids.
			$sql .= " AND ( tr.object_id IN ({$list}) OR t.slug IN ('" . str_replace( ',', "','", $list ) . "') )";
		}

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery -- Ids are cast to int; one read for the whole graph.
		return self::pairs( $wpdb->get_results( $sql, ARRAY_A ) );
	}

	/**
	 * Relation property values, from the row that holds the value to the row
	 * it points at, with the relation field. A two-way relation shows up once
	 * from each side, each with its own field.
	 *
	 * @param int[]|null $ids Documents the links must touch, or null for all.
	 * @return array<int,array{0:int,1:int,2:int}>
	 */
	public function relations( ?array $ids ): array {
		global $wpdb;

		$field_ids = get_posts(
			array(
				'post_type'      => Field::POST_TYPE,
				'post_status'    => 'any',
				'fields'         => 'ids',
				// phpcs:ignore WordPress.WP.PostsPerPage.posts_per_page_posts_per_page -- Every relation field; there are few.
				'posts_per_page' => -1,
				'no_found_rows'  => true,
				// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key, WordPress.DB.SlowDBQuery.slow_db_query_meta_value -- Field type lives in meta.
				'meta_key'       => 'type',
				'meta_value'     => 'relation', // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
			)
		);
		if ( array() === $field_ids ) {
			return array();
		}

		$keys = implode(
			',',
			array_map(
				static fn( $field_id ): string => "'" . esc_sql( Relations::meta_key( (int) $field_id ) ) . "'",
				$field_ids
			)
		);
		$sql  = "SELECT post_id AS source, meta_value AS target, meta_key AS field FROM {$wpdb->postmeta} WHERE meta_key IN ({$keys})";
		if ( null !== $ids ) {
			$list = self::id_list( $ids );
			$sql .= " AND ( post_id IN ({$list}) OR meta_value IN ('" . str_replace( ',', "','", $list ) . "') )";
		}

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery -- Keys are escaped, ids cast to int; one read for the whole graph.
		return self::pairs( $wpdb->get_results( $sql, ARRAY_A ) );
	}

	/**
	 * The collections each relation field belongs to. Revisions carry copies
	 * of `cortext_fields`, so only documents count.
	 *
	 * @param int[] $field_ids Relation field ids.
	 * @return array<int,int[]> Collection ids keyed by field id.
	 */
	public function field_collections( array $field_ids ): array {
		global $wpdb;

		$list = str_replace( ',', "','", self::id_list( $field_ids ) );
		$sql  = $wpdb->prepare(
			"SELECT meta.meta_value AS field, meta.post_id AS collection
			FROM {$wpdb->postmeta} meta
			INNER JOIN {$wpdb->posts} posts ON posts.ID = meta.post_id
			WHERE meta.meta_key = %s AND posts.post_type = %s",
			'cortext_fields',
			Document::POST_TYPE
		) . " AND meta.meta_value IN ('{$list}')";

		$collections = array();
		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery -- Ids are cast to int; one read for every relation field.
		foreach ( (array) $wpdb->get_results( $sql, ARRAY_A ) as $row ) {
			$collections[ (int) $row['field'] ][] = (int) $row['collection'];
		}
		return $collections;
	}

	/**
	 * Page hierarchy, from the parent to its subpage. Rows sit outside the
	 * tree with no parent, so they never show up here.
	 *
	 * @param int[]|null $ids Documents the links must touch, or null for all.
	 * @return array<int,array{0:int,1:int}>
	 */
	public function parents( ?array $ids ): array {
		global $wpdb;

		$sql = $wpdb->prepare(
			"SELECT post_parent AS source, ID AS target FROM {$wpdb->posts} WHERE post_type = %s AND post_parent > 0",
			Document::POST_TYPE
		);
		if ( null !== $ids ) {
			$list = self::id_list( $ids );
			$sql .= " AND ( ID IN ({$list}) OR post_parent IN ({$list}) )";
		}

		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.DirectDatabaseQuery -- Ids are cast to int; one read for the whole graph.
		return self::pairs( $wpdb->get_results( $sql, ARRAY_A ) );
	}

	/**
	 * Comma-separated ids for an `IN` clause.
	 *
	 * @param int[] $ids Document ids.
	 */
	private static function id_list( array $ids ): string {
		$ids = array_filter( array_map( 'intval', $ids ), static fn( int $id ): bool => $id > 0 );
		return array() === $ids ? '0' : implode( ',', $ids );
	}

	/**
	 * Id pairs from query rows, without self-links. Rows with a `field`
	 * column (a relation meta key) add the field id as a third item.
	 *
	 * @param mixed $rows Rows with `source` and `target` columns.
	 * @return array<int,array{0:int,1:int,2?:int}>
	 */
	private static function pairs( mixed $rows ): array {
		$pairs = array();
		foreach ( is_array( $rows ) ? $rows : array() as $row ) {
			$source = (int) ( $row['source'] ?? 0 );
			$target = (int) ( $row['target'] ?? 0 );
			if ( $source <= 0 || $target <= 0 || $source === $target ) {
				continue;
			}
			$pair = array( $source, $target );
			if ( isset( $row['field'] ) ) {
				// The meta key is `field-<id>` (Relations::meta_key()).
				$pair[] = (int) substr( (string) $row['field'], strlen( 'field-' ) );
			}
			$pairs[] = $pair;
		}
		return $pairs;
	}
}
