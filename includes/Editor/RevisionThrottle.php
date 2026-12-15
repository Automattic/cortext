<?php
/**
 * Throttles WordPress revision creation for Cortext-managed documents.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Editor;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use WP_Post;
use WP_REST_Request;
use stdClass;

/**
 * Keeps one revision per document every 10 minutes while someone edits: a
 * save inside that window replaces the latest revision instead of adding one,
 * so the latest revision always matches the document, as WordPress expects.
 */
final class RevisionThrottle {

	/**
	 * How long a revision keeps taking in the same person's saves.
	 */
	private const MIN_INTERVAL_SECONDS = 600;

	/**
	 * Marks a revision that is never replaced, such as one a restore made, so
	 * later saves start a revision of their own.
	 */
	public const KEPT_META = '_cortext_kept_revision';

	/**
	 * Total revisions to retain per Cortext document.
	 */
	private const REVISIONS_TO_KEEP = 50;

	/**
	 * Scoped bypass depth for operations that must snapshot the pre-change
	 * state even inside the autosave throttle window.
	 *
	 * @var int
	 */
	private static int $bypass_depth = 0;

	/**
	 * Scoped suppression depth for operations that take their own explicit
	 * snapshots and must not leave WordPress's automatic one behind.
	 *
	 * @var int
	 */
	private static int $suppress_depth = 0;

	/**
	 * The revision the next one saved replaces, keyed by document ID.
	 *
	 * @var array<int,WP_Post>
	 */
	private static array $replacing = array();

	public function register(): void {
		add_filter( 'wp_save_post_revision_post_has_changed', array( $this, 'throttle_revision' ), 10, 3 );
		add_filter( 'wp_revisions_to_keep', array( $this, 'cap_revisions' ), 10, 2 );
		add_filter( 'wp_insert_post_data', array( $this, 'keep_revision_start' ), 10, 1 );
		add_action( '_wp_put_post_revision', array( $this, 'settle_revision' ), 20, 2 );
		// Late, after the write guards and validators have had their say.
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $this, 'keep_created_state' ), 100, 2 );
		add_action( 'rest_after_insert_' . Document::POST_TYPE, array( $this, 'keep_new_document' ), 10, 3 );
	}

	/**
	 * Saves a document made in the app as its first version right away, with
	 * the properties it was made with, so History has it before any edit.
	 * WordPress saves no revision when a post is created. Like any version,
	 * it takes in its maker's edits for the next 10 minutes.
	 *
	 * @param WP_Post         $post     Document just saved.
	 * @param WP_REST_Request $request  The request that saved it.
	 * @param bool            $creating Whether it was just created.
	 */
	public function keep_new_document( WP_Post $post, WP_REST_Request $request, bool $creating ): void {
		if ( $creating && 'auto-draft' !== $post->post_status ) {
			wp_save_post_revision( $post->ID );
		}
	}

	/**
	 * Before the first edit in the editor of a document made outside the app,
	 * by an import or the seed, keeps the state it was created with as a
	 * version of its own. Its first version would otherwise already hold that
	 * first edit.
	 *
	 * Only editor saves do this, not imports, archive cascades or other bulk
	 * writes, which would add a version to every document they touch.
	 *
	 * @param stdClass|\WP_Error $prepared_post Post about to be saved.
	 * @param WP_REST_Request    $request       The save request.
	 * @return stdClass|\WP_Error
	 */
	public function keep_created_state( $prepared_post, WP_REST_Request $request ) {
		$post_id = (int) $request['id'];
		if ( is_wp_error( $prepared_post ) || $post_id < 1 || self::$suppress_depth > 0 ) {
			return $prepared_post;
		}
		$post          = get_post( $post_id );
		$has_revisions = (bool) wp_get_post_revisions(
			$post_id,
			array(
				'fields'         => 'ids',
				'posts_per_page' => 1,
			)
		);
		if ( ! $post || 'auto-draft' === $post->post_status || $has_revisions ) {
			return $prepared_post;
		}
		self::with_bypass( static fn() => wp_save_post_revision( $post_id ) );
		return $prepared_post;
	}

	/**
	 * Runs a callback while the revision throttle is bypassed.
	 *
	 * @template T
	 *
	 * @param callable():T $callback Operation that needs an immediate revision.
	 * @return T
	 */
	public static function with_bypass( callable $callback ) {
		++self::$bypass_depth;
		try {
			return $callback();
		} finally {
			self::$bypass_depth = max( 0, self::$bypass_depth - 1 );
		}
	}

	/**
	 * Runs a callback while revision creation is suppressed.
	 *
	 * @template T
	 *
	 * @param callable():T $callback Operation that snapshots on its own terms.
	 * @return T
	 */
	public static function with_suppression( callable $callback ) {
		++self::$suppress_depth;
		try {
			return $callback();
		} finally {
			self::$suppress_depth = max( 0, self::$suppress_depth - 1 );
		}
	}

	private static function is_bypassed(): bool {
		return self::$bypass_depth > 0;
	}

	/**
	 * Lets a changed document save a revision, and decides whether it replaces
	 * the latest one: it does when that one started less than 10 minutes ago,
	 * was saved by the same person, and isn't kept.
	 *
	 * @param bool    $post_has_changed Whether WordPress detected content changes.
	 * @param WP_Post $last_revision    The most recent prior revision.
	 * @param WP_Post $post             The post being saved.
	 */
	public function throttle_revision( bool $post_has_changed, WP_Post $last_revision, WP_Post $post ): bool {
		if ( ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return $post_has_changed;
		}
		unset( self::$replacing[ $post->ID ] );

		// Suppression wins over bypass: a caller that asked for neither an
		// automatic revision nor a throttled one gets none.
		if ( self::$suppress_depth > 0 ) {
			return false;
		}

		if ( ! $post_has_changed || self::is_bypassed() ) {
			return $post_has_changed;
		}

		$started = strtotime( $last_revision->post_date_gmt . ' UTC' );
		if (
			false !== $started &&
			( time() - $started ) < self::MIN_INTERVAL_SECONDS &&
			get_current_user_id() === (int) $last_revision->post_author &&
			! get_post_meta( $last_revision->ID, self::KEPT_META, true )
		) {
			self::$replacing[ $post->ID ] = $last_revision;
		}

		return true;
	}

	/**
	 * A revision that replaces another keeps its start, so the 10 minutes run
	 * from the first save in them, and History knows the one saved at creation.
	 *
	 * @param array $data Post data about to be inserted.
	 * @return array
	 */
	public function keep_revision_start( array $data ): array {
		$parent = (int) ( $data['post_parent'] ?? 0 );
		if ( 'revision' !== ( $data['post_type'] ?? '' ) || ! isset( self::$replacing[ $parent ] ) ) {
			return $data;
		}
		$data['post_date']     = self::$replacing[ $parent ]->post_date;
		$data['post_date_gmt'] = self::$replacing[ $parent ]->post_date_gmt;
		return $data;
	}

	/**
	 * Once a revision is saved, keeps it when a restore or another bypass made
	 * it, and deletes the one it replaces.
	 *
	 * @param int $revision_id Revision just saved.
	 * @param int $post_id     Document it belongs to.
	 */
	public function settle_revision( int $revision_id, int $post_id ): void {
		if ( self::is_bypassed() ) {
			update_metadata( 'post', $revision_id, self::KEPT_META, 1 );
		}
		if ( ! isset( self::$replacing[ $post_id ] ) ) {
			return;
		}
		$replaced = self::$replacing[ $post_id ];
		unset( self::$replacing[ $post_id ] );
		wp_delete_post_revision( $replaced->ID );
	}

	/**
	 * Caps the number of revisions retained per Cortext document.
	 *
	 * @param int     $num  Default number of revisions to keep.
	 * @param WP_Post $post The post being saved.
	 */
	public function cap_revisions( int $num, WP_Post $post ): int {
		if ( ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return $num;
		}
		return self::REVISIONS_TO_KEEP;
	}
}
