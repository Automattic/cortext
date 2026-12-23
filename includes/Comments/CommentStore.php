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
 * and, on a thread's first comment, `resolved_by` and `resolved_at`
 * (0 and '' while the thread is open).
 *
 * @phpstan-type Comment array{id:int,document_id:int,parent:int,author_id:int,content:string,date_gmt:string,resolved_by:int,resolved_at:string}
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

	public function create( int $document_id, int $parent_id, int $author_id, string $content ): int;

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
