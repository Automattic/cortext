<?php
/**
 * Where an imported document, collection or property came from.
 *
 * Every source keeps the same pair of keys: which source it was and the
 * item's id there, so finding something an earlier import brought in works
 * the same whatever the source. The source names its own ids, with the kind
 * of item in front when its kinds could share an id (`post:12`,
 * `field:field_abc`), and with the workspace or site in the source name
 * when an id is only unique inside it. Both keys start with an underscore,
 * so they stay out of the REST API.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Import;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\PostType\Document;

final class Origin {

	/** The source an item came from, like `scf`. */
	public const META_SOURCE = '_cortext_source';

	/** The item's id in its source. */
	public const META_ID = '_cortext_source_id';

	/**
	 * Meta that records where an item came from, to save with it.
	 *
	 * @param string $source Source name.
	 * @param string $id     Id in the source.
	 * @return array<string,string>
	 */
	public static function meta( string $source, string $id ): array {
		return array(
			self::META_SOURCE => $source,
			self::META_ID     => $id,
		);
	}

	/**
	 * Records where an item that already exists came from.
	 *
	 * @param int    $post_id Document or property ID.
	 * @param string $source  Source name.
	 * @param string $id      Id in the source.
	 */
	public static function record( int $post_id, string $source, string $id ): void {
		foreach ( self::meta( $source, $id ) as $key => $value ) {
			update_post_meta( $post_id, $key, $value );
		}
	}

	/**
	 * The item's id in `$source`, or an empty string when it didn't come
	 * from there.
	 *
	 * @param int    $post_id Document or property ID.
	 * @param string $source  Source name.
	 */
	public static function id_in( int $post_id, string $source ): string {
		return get_post_meta( $post_id, self::META_SOURCE, true ) === $source
			? (string) get_post_meta( $post_id, self::META_ID, true )
			: '';
	}

	/**
	 * The newest document that came from `$source` as `$id` and isn't in
	 * Trash, or 0. An archived or locked one counts, so the importer can
	 * say why it won't update it instead of making a copy.
	 *
	 * @param string $source Source name.
	 * @param string $id     Id in the source.
	 */
	public static function find_document( string $source, string $id ): int {
		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array( 'publish', 'private', 'draft', Documents::STATUS_ARCHIVED ),
				'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					array(
						'key'   => self::META_SOURCE,
						'value' => $source,
					),
					array(
						'key'   => self::META_ID,
						'value' => $id,
					),
				),
				'fields'         => 'ids',
				'posts_per_page' => 1,
				'orderby'        => 'ID',
				'order'          => 'DESC',
				'no_found_rows'  => true,
			)
		);
		return (int) ( $ids[0] ?? 0 );
	}
}
