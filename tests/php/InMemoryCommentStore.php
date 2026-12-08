<?php
/**
 * Comment store for tests running on WorDBless, which has no `wp_comments`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Comments\CommentStore;

final class InMemoryCommentStore implements CommentStore {

	/**
	 * Comments by id.
	 *
	 * @var array<int,array<string,mixed>>
	 */
	public array $comments = array();

	private int $next_id = 1000;

	private int $clock = 0;

	public function for_document( int $document_id ): array {
		return array_values(
			array_filter(
				$this->comments,
				static fn( array $comment ): bool => $document_id === $comment['document_id']
			)
		);
	}

	public function find( int $id ): ?array {
		return $this->comments[ $id ] ?? null;
	}

	public function create( int $document_id, int $parent_id, int $author_id, string $content, string $anchor = 'document' ): int {
		$id = ++$this->next_id;
		// One second apart, so tests can rely on the order.
		$date = gmdate( 'Y-m-d H:i:s', 1767225600 + ( $this->clock++ ) );

		$this->comments[ $id ] = array(
			'id'          => $id,
			'document_id' => $document_id,
			'parent'      => $parent_id,
			'author_id'   => $author_id,
			'content'     => $content,
			'date_gmt'    => $date,
			'anchor'      => 0 === $parent_id && 'block' === $anchor ? 'block' : 'document',
			'resolved_by' => 0,
			'resolved_at' => '',
		);
		return $id;
	}

	public function update_content( int $id, string $content ): void {
		$this->comments[ $id ]['content'] = $content;
	}

	public function delete( int $id ): void {
		unset( $this->comments[ $id ] );
	}

	public function set_resolved( int $id, int $user_id ): void {
		$this->comments[ $id ]['resolved_by'] = $user_id;
		$this->comments[ $id ]['resolved_at'] = $user_id > 0 ? '2026-01-02 03:04:05' : '';
	}
}
