<?php
/**
 * Whether the workspace holds the sample content.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;

/**
 * The pages the sample content adds carry a meta key, which tells them apart
 * from documents people write.
 */
final class SampleContent {

	/**
	 * Marks a page the seeder wrote, with the version of its content.
	 */
	public const PAGE_META = '_cortext_seed_content_version';

	/**
	 * Whether the workspace holds sample pages that haven't been trashed.
	 */
	public static function exists(): bool {
		$ids = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => array( 'draft', 'private', 'publish', Documents::STATUS_ARCHIVED ),
				'numberposts' => 1,
				'fields'      => 'ids',
				// phpcs:ignore WordPress.DB.SlowDBQuery
				'meta_key'    => self::PAGE_META,
			)
		);
		return array() !== $ids;
	}
}
