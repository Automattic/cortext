<?php
/**
 * Collections that are public only because a published document shows them.
 *
 * Publishing a document also publishes the collections it shows, or their
 * views would come out empty. Such a collection has no address of its own:
 * visitors only read the views that published documents show, and it stays out
 * of lists, search and feeds. Publishing the collection itself opens its
 * address.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use WP_Post;
use WP_Query;

final class PublishedOnPages {

	/** Set on a collection while only documents that show it are public. */
	private const META_KEY = '_cortext_published_on_pages';

	/** Read-only REST field with the same, for the editor. */
	public const REST_FIELD = 'cortext_published_on_pages';

	/** Query var that leaves these collections out of a query. */
	private const QUERY_VAR = 'cortext_with_address_only';

	/**
	 * Whether a document is being published along with the collections it shows.
	 *
	 * @var bool
	 */
	private static bool $publishing_with_page = false;

	public function register(): void {
		// Early, so whatever else reacts to the change sees the right state.
		add_action( 'transition_post_status', array( $this, 'on_transition' ), 1, 3 );
		add_action( 'rest_api_init', array( $this, 'register_rest_field' ) );
		add_filter( 'map_meta_cap', array( $this, 'require_cortext_access' ), 10, 4 );
		add_action( 'pre_get_posts', array( $this, 'leave_out_of_main_query' ) );
		add_filter( 'rest_' . Document::POST_TYPE . '_query', array( $this, 'leave_out' ) );
		add_filter( 'query_loop_block_query_vars', array( $this, 'leave_out' ) );
		add_filter( 'posts_where', array( $this, 'where' ), 10, 2 );
		add_filter( 'get_previous_post_where', array( $this, 'adjacent_where' ) );
		add_filter( 'get_next_post_where', array( $this, 'adjacent_where' ) );
		add_filter( 'oembed_request_post_id', array( $this, 'leave_out_by_address' ) );
		add_filter( 'old_slug_redirect_post_id', array( $this, 'leave_out_by_address' ) );
	}

	/**
	 * Whether a collection is public only through the documents that show it.
	 *
	 * @param int $post_id Document ID.
	 */
	public static function is_only_on_pages( int $post_id ): bool {
		return (bool) get_post_meta( $post_id, self::META_KEY, true );
	}

	/**
	 * Whether visitors can open a post at its own address.
	 *
	 * @param WP_Post $post Post.
	 */
	public static function has_address( WP_Post $post ): bool {
		return is_post_publicly_viewable( $post ) && ! self::is_only_on_pages( $post->ID );
	}

	/**
	 * Runs the publishing of a collection that a document shows, so it comes
	 * out without an address.
	 *
	 * @template T
	 * @param callable():T $publish Publishes the collection.
	 * @return T
	 */
	public static function publish_with_page( callable $publish ): mixed {
		$previous                   = self::$publishing_with_page;
		self::$publishing_with_page = true;
		try {
			return $publish();
		} finally {
			self::$publishing_with_page = $previous;
		}
	}

	/**
	 * Gives a public collection its own address.
	 *
	 * @param int $post_id Collection document ID.
	 */
	public static function open_address( int $post_id ): void {
		delete_post_meta( $post_id, self::META_KEY );
	}

	/**
	 * Marks a collection when a document publishes it, and forgets it when the
	 * collection stops being public. Trash and Archive keep the mark, for when
	 * the collection comes back as it was.
	 *
	 * @param string  $new_status New status.
	 * @param string  $old_status Previous status.
	 * @param WP_Post $post       Post whose status changed.
	 */
	public function on_transition( string $new_status, string $old_status, WP_Post $post ): void {
		$set_aside = array( Documents::STATUS_TRASH, Documents::STATUS_ARCHIVED );
		if (
			Document::POST_TYPE !== $post->post_type
			|| $new_status === $old_status
			|| in_array( $new_status, $set_aside, true )
			|| ( 'publish' === $new_status && in_array( $old_status, $set_aside, true ) )
		) {
			return;
		}

		if ( 'publish' === $new_status && self::$publishing_with_page ) {
			update_post_meta( $post->ID, self::META_KEY, 1 );
		} else {
			self::open_address( $post->ID );
		}
	}

	public function register_rest_field(): void {
		register_rest_field(
			Document::POST_TYPE,
			self::REST_FIELD,
			array(
				'get_callback' => static fn( array $post ): bool => 'publish' === get_post_status( (int) $post['id'] )
					&& self::is_only_on_pages( (int) $post['id'] ),
				'schema'       => array(
					'description' => __( 'Whether the collection is public only in the published documents that show it, without an address of its own.', 'cortext' ),
					'type'        => 'boolean',
					'context'     => array( 'edit' ),
					'readonly'    => true,
				),
			)
		);
	}

	/**
	 * Drops a document found by its address when it has none.
	 *
	 * @param int $post_id Document ID, or 0.
	 */
	public function leave_out_by_address( int $post_id ): int {
		return self::is_only_on_pages( $post_id ) ? 0 : $post_id;
	}

	/**
	 * Any logged-in user can read a published post, subscribers included.
	 *
	 * @param string[] $caps    Primitive capabilities the user needs.
	 * @param string   $cap     Capability checked.
	 * @param int      $user_id User ID.
	 * @param mixed[]  $args    The post ID comes first.
	 * @return string[]
	 */
	public function require_cortext_access( array $caps, string $cap, int $user_id, array $args ): array {
		if ( 'read_post' === $cap && isset( $args[0] ) ) {
			$post = get_post( $args[0] );
			if ( $post instanceof WP_Post && Document::POST_TYPE === $post->post_type && self::is_only_on_pages( $post->ID ) ) {
				$caps[] = Document::CAPABILITY;
			}
		}
		return $caps;
	}

	/**
	 * Covers the collection's address, site search and feeds.
	 *
	 * @param WP_Query $query Query about to run.
	 */
	public function leave_out_of_main_query( WP_Query $query ): void {
		if ( $query->is_main_query() && ! is_admin() && ! current_user_can( Document::CAPABILITY ) ) {
			$query->set( self::QUERY_VAR, true );
		}
	}

	/**
	 * Same for a list with its own query.
	 *
	 * @param array<string,mixed> $args WP_Query args.
	 * @return array<string,mixed>
	 */
	public function leave_out( array $args ): array {
		return current_user_can( Document::CAPABILITY ) ? $args : array( self::QUERY_VAR => true ) + $args;
	}

	/**
	 * Applies the query var.
	 *
	 * @param string   $where WHERE clause.
	 * @param WP_Query $query Query about to run.
	 */
	public function where( string $where, WP_Query $query ): string {
		global $wpdb;

		return $query->get( self::QUERY_VAR ) ? $where . self::not_only_on_pages_sql( $wpdb->posts ) : $where;
	}

	/**
	 * Links to the previous and next document skip them.
	 *
	 * @param string $where WHERE clause, over the posts table as `p`.
	 */
	public function adjacent_where( string $where ): string {
		return current_user_can( Document::CAPABILITY ) ? $where : $where . self::not_only_on_pages_sql( 'p' );
	}

	/**
	 * Condition that leaves these collections out.
	 *
	 * @param string $posts Name or alias of the posts table.
	 */
	public static function not_only_on_pages_sql( string $posts ): string {
		global $wpdb;

		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Table names.
		return $wpdb->prepare( " AND NOT EXISTS ( SELECT 1 FROM {$wpdb->postmeta} AS cortext_on_pages WHERE cortext_on_pages.post_id = {$posts}.ID AND cortext_on_pages.meta_key = %s )", self::META_KEY );
	}
}
