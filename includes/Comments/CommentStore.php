<?php
/**
 * Storage for document comments.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Comments;

defined( 'ABSPATH' ) || exit;

/**
 * Reads and writes document comments as plain arrays, so the REST layer
 * doesn't depend on `wp_comments` and tests can swap in a store in memory.
 *
 * A comment array has: `id`, `document_id`, `parent` (0 for the first
 * comment of a thread), `author_id`, `content`, `date_gmt` (MySQL format),
 * and, on a thread's first comment, `anchor` ('document' or 'block'),
 * `resolved_by` and `resolved_at` (0 and '' while the thread is open).
 *
 * @phpstan-type Comment array{id:int,document_id:int,parent:int,author_id:int,content:string,date_gmt:string,anchor:string,resolved_by:int,resolved_at:string}
 */
interface CommentStore {

	/**
	 * Every comment on a document, oldest first.
	 *
	 * @param int $document_id Document id.
	 * @return array<int,array<string,mixed>>
	 */
	public function for_document( int $document_id ): array;

	/**
	 * One comment, or null when it doesn't exist or isn't a document comment.
	 *
	 * @param int $id Comment id.
	 * @return array<string,mixed>|null
	 */
	public function find( int $id ): ?array;

	/**
	 * Saves a new comment and returns its id, or 0 when it couldn't.
	 *
	 * @param int    $document_id Document the comment is on.
	 * @param int    $parent_id   First comment of the thread, or 0 to start one.
	 * @param int    $author_id   Author.
	 * @param string $content     Plain text.
	 * @param string $anchor      Where a new thread hangs: 'document' or 'block'.
	 */
	public function create( int $document_id, int $parent_id, int $author_id, string $content, string $anchor = 'document' ): int;

	public function update_content( int $id, string $content ): void;

	public function delete( int $id ): void;

	/**
	 * Marks a thread resolved by a user, or reopens it when `$user_id` is 0.
	 *
	 * @param int $id      First comment of the thread.
	 * @param int $user_id User who resolved it, or 0.
	 */
	public function set_resolved( int $id, int $user_id ): void;
}
