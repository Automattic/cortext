<?php
/**
 * Leaves out of a save the text it doesn't change.
 *
 * WordPress updates a post by reading all of it, changing what the save asks
 * for and writing all of it back. Two saves at almost the same moment, such as
 * a property in a table and the text in the editor, then undo each other: the
 * property save writes the text it read before the other one landed. The lost
 * text isn't always in History.
 *
 * Every save goes through `wp_insert_post()`, so leaving those columns out
 * there covers them all. The rest of the save stays as it was: the other
 * columns, the modified date, the hooks and the revisions. Only the data that
 * `pre_post_update` gets is different: it lacks the columns left out.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use WP_Post;

final class UnchangedText {

	private const POST_TYPES = array( Document::POST_TYPE, Template::POST_TYPE, Field::POST_TYPE );

	private const COLUMNS = array( 'post_title', 'post_content', 'post_excerpt' );

	/**
	 * Posts being saved, as they were read, by ID.
	 *
	 * @var array<int,WP_Post>
	 */
	private array $read = array();

	public function register(): void {
		// The first filter in a save. Trashing a post clears it from the cache
		// further on, and reading it then could bring someone else's text.
		add_filter( 'wp_insert_post_empty_content', array( $this, 'remember' ), PHP_INT_MIN, 2 );
		// Last, so a filter that changes the text on purpose is still written.
		add_filter( 'wp_insert_post_data', array( $this, 'leave_out' ), PHP_INT_MAX, 4 );
	}

	/**
	 * Keeps this request's copy of the post, the one `wp_update_post()` filled
	 * the save with.
	 *
	 * @param mixed               $is_empty Whether the save has no text. Returned as is.
	 * @param array<string,mixed> $postarr  Post data the save was given.
	 * @return mixed
	 */
	public function remember( $is_empty, array $postarr ) {
		$post = in_array( $postarr['post_type'] ?? '', self::POST_TYPES, true ) ? get_post( (int) ( $postarr['ID'] ?? 0 ) ) : null;
		if ( $post instanceof WP_Post ) {
			$this->read[ $post->ID ] = $post;
		}
		return $is_empty;
	}

	/**
	 * Drops the title, text and excerpt when the save has them as they were
	 * read. `$wpdb->update()` then doesn't write those columns.
	 *
	 * What the save was given is compared, not what sanitizing made of it:
	 * for someone who can't write unfiltered HTML, changing a property would
	 * otherwise count as changing the text.
	 *
	 * @param array<string,mixed> $data                Slashed post data about to be written.
	 * @param array<string,mixed> $postarr             The same data before other filters.
	 * @param array<string,mixed> $unsanitized_postarr Slashed post data the save was given.
	 * @param bool                $update              Whether the post exists already.
	 * @return array<string,mixed>
	 */
	public function leave_out( array $data, array $postarr, array $unsanitized_postarr, bool $update ): array {
		$post_id = (int) ( $postarr['ID'] ?? 0 );
		$read    = $this->read[ $post_id ] ?? null;
		unset( $this->read[ $post_id ] );
		if ( ! $update || null === $read ) {
			return $data;
		}

		// WordPress makes a missing slug out of the title it's writing.
		$needs_title = '' === (string) ( $data['post_name'] ?? '' )
			&& ! in_array( $data['post_status'] ?? '', array( 'draft', 'pending', 'auto-draft' ), true );

		foreach ( self::COLUMNS as $column ) {
			if (
				! isset( $data[ $column ], $postarr[ $column ], $unsanitized_postarr[ $column ] )
				|| $data[ $column ] !== $postarr[ $column ]
				|| wp_unslash( $unsanitized_postarr[ $column ] ) !== $read->$column
				|| ( 'post_title' === $column && $needs_title )
			) {
				continue;
			}
			unset( $data[ $column ] );
		}
		return $data;
	}
}
