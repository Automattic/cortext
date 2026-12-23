<?php
/**
 * Document comments stored in `wp_comments`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Comments;

defined( 'ABSPATH' ) || exit;

use WP_Comment;

/**
 * Content is plain text. It's stored HTML-escaped, the form core expects in
 * `comment_content`, so it reads safely anywhere core might print it and
 * survives the kses filter `wp_update_comment()` runs for some users.
 */
final class WpCommentStore implements CommentStore {

	private const RESOLVED_BY_META = '_crtxt_resolved_by';
	private const RESOLVED_AT_META = '_crtxt_resolved_at';
	private const ANCHOR_META      = '_crtxt_anchor';

	public function for_document( int $document_id ): array {
		$comments = get_comments(
			array(
				'post_id' => $document_id,
				'type'    => DocumentComments::COMMENT_TYPE,
				// A trashed document's comments are `post-trashed` until it's
				// restored, and still show on it meanwhile.
				'status'  => array( DocumentComments::STATUS_PRIVATE, 'post-trashed' ),
				'orderby' => array( 'comment_date_gmt', 'comment_ID' ),
				'order'   => 'ASC',
			)
		);

		return array_map( array( $this, 'to_array' ), $comments );
	}

	public function find( int $id ): ?array {
		$comment = get_comment( $id );
		if ( ! $comment instanceof WP_Comment || DocumentComments::COMMENT_TYPE !== $comment->comment_type ) {
			return null;
		}
		return $this->to_array( $comment );
	}

	public function create( int $document_id, int $parent_id, int $author_id, string $content, string $anchor = 'document' ): int {
		// Only block threads store their anchor; a thread without one is on
		// the document.
		$meta = 0 === $parent_id && 'block' === $anchor ? array( self::ANCHOR_META => 'block' ) : array();

		// `wp_insert_comment()` rather than `wp_new_comment()`: these are
		// workspace notes, not public comments, so they skip flood checks,
		// moderation and the emails to the post author.
		// The author is only `user_id`: the name and avatar come from the
		// account, so no copy of them goes stale or outlives it.
		return (int) wp_insert_comment(
			wp_slash(
				array(
					'comment_post_ID'  => $document_id,
					'comment_parent'   => $parent_id,
					'comment_type'     => DocumentComments::COMMENT_TYPE,
					'comment_content'  => _wp_specialchars( $content, ENT_QUOTES, false, true ),
					'comment_approved' => DocumentComments::STATUS_PRIVATE,
					'user_id'          => $author_id,
					'comment_meta'     => $meta,
				)
			)
		);
	}

	public function update_content( int $id, string $content ): void {
		wp_update_comment(
			wp_slash(
				array(
					'comment_ID'      => $id,
					'comment_content' => _wp_specialchars( $content, ENT_QUOTES, false, true ),
				)
			)
		);
	}

	public function delete( int $id ): void {
		wp_delete_comment( $id, true );
	}

	public function set_resolved( int $id, int $user_id ): void {
		if ( $user_id > 0 ) {
			update_comment_meta( $id, self::RESOLVED_BY_META, $user_id );
			update_comment_meta( $id, self::RESOLVED_AT_META, current_time( 'mysql', true ) );
			return;
		}
		delete_comment_meta( $id, self::RESOLVED_BY_META );
		delete_comment_meta( $id, self::RESOLVED_AT_META );
	}

	/**
	 * The store's array shape for a comment.
	 *
	 * @param WP_Comment $comment Comment.
	 * @return array<string,mixed>
	 */
	private function to_array( WP_Comment $comment ): array {
		$id = (int) $comment->comment_ID;
		return array(
			'id'          => $id,
			'document_id' => (int) $comment->comment_post_ID,
			'parent'      => (int) $comment->comment_parent,
			'author_id'   => (int) $comment->user_id,
			'content'     => wp_specialchars_decode( (string) $comment->comment_content, ENT_QUOTES ),
			'date_gmt'    => (string) $comment->comment_date_gmt,
			'anchor'      => 'block' === get_comment_meta( $id, self::ANCHOR_META, true ) ? 'block' : 'document',
			'resolved_by' => (int) get_comment_meta( $id, self::RESOLVED_BY_META, true ),
			'resolved_at' => (string) get_comment_meta( $id, self::RESOLVED_AT_META, true ),
		);
	}
}
