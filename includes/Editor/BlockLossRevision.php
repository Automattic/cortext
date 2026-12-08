<?php
/**
 * Keeps a revision of a Cortext document before an update drops its blocks.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Editor;

use Cortext\Sources\Sources;

defined( 'ABSPATH' ) || exit;

/**
 * WordPress stores a revision of the content after each update, and
 * RevisionThrottle skips most of those. An update that loses blocks by
 * mistake would leave no copy of what was there. Before an update removes a
 * Cortext block, or more than half of the blocks, this saves the stored
 * content as a revision so it can be restored from the document's revisions.
 * These revisions skip the throttle, and a deliberate removal gets one too.
 */
final class BlockLossRevision {

	public function register(): void {
		add_action( 'pre_post_update', array( $this, 'keep_content_before_block_loss' ), 10, 2 );
	}

	/**
	 * Saves the stored content as a revision when the update drops blocks.
	 *
	 * @param int                  $post_id Post being updated.
	 * @param array<string, mixed> $data    Unslashed post data about to be saved.
	 */
	public function keep_content_before_block_loss( int $post_id, array $data ): void {
		$post = get_post( $post_id );
		if (
			! $post ||
			! post_type_supports( $post->post_type, 'cortext-document' ) ||
			// A synced row's content comes from its source, which keeps it.
			Sources::is_synced_row( $post_id ) ||
			! isset( $data['post_content'] ) ||
			! self::drops_blocks( $post->post_content, (string) $data['post_content'] )
		) {
			return;
		}

		$latest = wp_get_post_revisions( $post_id, array( 'posts_per_page' => 1 ) );
		$latest = reset( $latest );
		if ( $latest && $latest->post_content === $post->post_content ) {
			return;
		}

		_wp_put_post_revision( $post );
	}

	/**
	 * Whether the new content has fewer Cortext blocks than the stored one, or
	 * less than half of its blocks. `cortext/page` doesn't count: it turns
	 * into a paragraph once its child page exists, so it always goes away.
	 *
	 * @param string $stored  Content in the database.
	 * @param string $updated Content about to be saved.
	 */
	public static function drops_blocks( string $stored, string $updated ): bool {
		$cortext_pattern = '#<!--\s+wp:cortext/(?!page\b)#';
		$block_pattern   = '#<!--\s+wp:[a-z]#';

		return preg_match_all( $cortext_pattern, $updated ) < preg_match_all( $cortext_pattern, $stored ) ||
			2 * preg_match_all( $block_pattern, $updated ) < preg_match_all( $block_pattern, $stored );
	}
}
