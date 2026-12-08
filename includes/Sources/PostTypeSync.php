<?php
/**
 * Keeps synced collections of this site's posts current as posts change.
 *
 * Saving a post, changing its terms, trashing, restoring or deleting it
 * updates its row in every synced collection of its post type right away,
 * so those collections never need to sync on open. A post that moves to a
 * status collections don't show, like Trash, leaves them.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sources;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\Sync\SyncRunner;
use WP_Post;

final class PostTypeSync {

	/**
	 * Synced collections by post type, for the request.
	 *
	 * @var array<string,int[]>|null
	 */
	private ?array $collections = null;

	public function register(): void {
		add_action( 'wp_after_insert_post', array( $this, 'post_saved' ), 20, 2 );
		add_action( 'set_object_terms', array( $this, 'terms_set' ), 20 );
		add_action( 'trashed_post', array( $this, 'post_gone' ) );
		add_action( 'before_delete_post', array( $this, 'post_gone' ) );
		add_action( 'added_post_meta', array( $this, 'forget_collections' ), 10, 3 );
		add_action( 'updated_post_meta', array( $this, 'forget_collections' ), 10, 3 );
	}

	/**
	 * Brings a saved post's row up to date, or takes it out when the post
	 * moved to a status collections don't show.
	 *
	 * @param int     $post_id Post ID.
	 * @param WP_Post $post    Post.
	 */
	public function post_saved( int $post_id, WP_Post $post ): void {
		$collections = $this->collections_for( $post->post_type );
		if ( array() === $collections ) {
			return;
		}
		if ( ! in_array( $post->post_status, PostTypeSource::STATUSES, true ) ) {
			$this->post_gone( $post_id );
			return;
		}
		$row    = PostTypeSource::row( $post );
		$runner = new SyncRunner();
		foreach ( $collections as $collection_id ) {
			$runner->apply_rows( $collection_id, array( $row ), PostTypeSource::term_options( array( $row ) ) );
		}
	}

	/**
	 * Terms changed outside a post save.
	 *
	 * @param int $object_id Object ID.
	 */
	public function terms_set( int $object_id ): void {
		$post = get_post( $object_id );
		if ( $post instanceof WP_Post ) {
			$this->post_saved( $object_id, $post );
		}
	}

	/**
	 * Takes a trashed or deleted post's row out of its collections.
	 *
	 * @param int $post_id Post ID.
	 */
	public function post_gone( int $post_id ): void {
		$collections = $this->collections_for( (string) get_post_type( $post_id ) );
		$runner      = new SyncRunner();
		foreach ( $collections as $collection_id ) {
			$runner->retire_source_row( $collection_id, (string) $post_id );
		}
	}

	/**
	 * Forgets the synced collections found so far when one is created.
	 *
	 * @param int    $meta_id   Meta ID.
	 * @param int    $object_id Post ID.
	 * @param string $meta_key  Meta key.
	 */
	public function forget_collections( $meta_id, $object_id, $meta_key ): void {
		if ( Sources::META_SOURCE === $meta_key ) {
			$this->collections = null;
		}
	}

	/**
	 * Synced collections that show a post type.
	 *
	 * @param string $post_type Post type.
	 * @return int[]
	 */
	private function collections_for( string $post_type ): array {
		if ( '' === $post_type || in_array( $post_type, array( Document::POST_TYPE, 'revision', 'nav_menu_item' ), true ) || ! Sources::enabled() ) {
			return array();
		}
		if ( null === $this->collections ) {
			$this->collections = array();
			$ids               = get_posts(
				array(
					'post_type'      => Document::POST_TYPE,
					'post_status'    => 'any',
					'meta_key'       => Sources::META_SOURCE, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
					'fields'         => 'ids',
					'posts_per_page' => -1,
					'no_found_rows'  => true,
				)
			);
			foreach ( $ids as $id ) {
				$synced = Sources::of( (int) $id );
				if ( null !== $synced && PostTypeSource::TYPE === $synced['type'] ) {
					$this->collections[ (string) $synced['config']['post_type'] ][] = (int) $id;
				}
			}
		}
		return $this->collections[ $post_type ] ?? array();
	}
}
