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
use Cortext\PostType\DocumentLastEditor;
use WP_Post;
use WP_REST_Request;
use stdClass;
use WP_Error;

/**
 * Keeps one revision per document every 10 minutes while someone edits: saves
 * inside that window add none, so they stay as cheap as before. History calls
 * settle() to bring the latest revision up to date with the document, so the
 * one it marks Current matches it, as WordPress expects.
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

	/**
	 * Whether settle() is saving, so a revision in the window is replaced
	 * rather than skipped.
	 *
	 * @var bool
	 */
	private static bool $settling = false;

	public function register(): void {
		// Core's check reads a registered meta key's default when a document
		// has no row for it, and compares that to the revision, which has no
		// default: a document without an icon would always read as changed.
		remove_filter( 'wp_save_post_revision_post_has_changed', 'wp_check_revisioned_meta_fields_have_changed' );
		add_filter( 'wp_save_post_revision_post_has_changed', array( $this, 'meta_changed' ), 10, 3 );
		add_filter( 'wp_save_post_revision_post_has_changed', array( $this, 'throttle_revision' ), 10, 3 );
		add_filter( 'wp_revisions_to_keep', array( $this, 'cap_revisions' ), 10, 2 );
		add_filter( 'wp_insert_post_data', array( $this, 'keep_revision_start' ), 10, 1 );
		add_action( '_wp_put_post_revision', array( $this, 'settle_revision' ), 20, 2 );
		// Late, after the write guards and validators have had their say.
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, array( $this, 'before_editor_save' ), 100, 2 );
		// After the document's relations, files and people are written.
		add_action( 'rest_after_insert_' . Document::POST_TYPE, array( $this, 'keep_new_document' ), 100, 3 );
	}

	/**
	 * Saves a document made in the app as its first version right away, with
	 * the properties it was made with, so History has it before any edit.
	 * WordPress saves no revision when a post is created. Like any version,
	 * settle() updates it with its maker's edits for the next 10 minutes.
	 *
	 * @param WP_Post         $post     Document just saved.
	 * @param WP_REST_Request $request  The request that saved it.
	 * @param bool            $creating Whether it was just created.
	 */
	public function keep_new_document( WP_Post $post, WP_REST_Request $request, bool $creating ): void {
		if ( $creating ) {
			wp_save_post_revision( $post->ID );
		}
	}

	/**
	 * Before an editor save, makes sure a version holds what the save is about
	 * to change, when none does yet:
	 *
	 * - A document made outside the app, by an import or the seed, has no
	 *   version: its original state is kept as one, so the first edit never
	 *   overwrites it.
	 * - When someone else saves over edits no version holds yet, those edits
	 *   are settled first, so each person's changes stay under their name.
	 *
	 * Only editor saves do this, not imports, archive cascades or other bulk
	 * writes, which would add a version to every document they touch.
	 *
	 * @param stdClass|WP_Error $prepared_post Post about to be saved.
	 * @param WP_REST_Request   $request       The save request.
	 * @return stdClass|WP_Error
	 */
	public function before_editor_save( $prepared_post, WP_REST_Request $request ) {
		$post_id = (int) $request['id'];
		if ( is_wp_error( $prepared_post ) || $post_id < 1 || self::$suppress_depth > 0 ) {
			return $prepared_post;
		}
		$latest = self::latest_revision( $post_id );
		if ( ! $latest || get_current_user_id() !== (int) $latest->post_author ) {
			self::settle( $post_id );
		}
		return $prepared_post;
	}

	/**
	 * The latest revision of a document, if it has any.
	 *
	 * @param int $post_id Document ID.
	 */
	private static function latest_revision( int $post_id ): ?WP_Post {
		$revisions = wp_get_post_revisions(
			$post_id,
			array(
				'posts_per_page'         => 1,
				'update_post_meta_cache' => false,
				'update_post_term_cache' => false,
			)
		);
		$latest    = reset( $revisions );
		return $latest instanceof WP_Post ? $latest : null;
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
	 * Brings the latest revision of a document up to date with it: replaces
	 * that revision when it still takes in edits, or saves a new one. Costs a
	 * revision save only when the document changed since. A document with no
	 * revision yet, made outside the app, gets its original state kept.
	 *
	 * The revision is credited to who last edited the document, which may be
	 * someone else than who asked. Its content is the document's, already
	 * filtered when saved, so it isn't filtered again for that person.
	 *
	 * @param int $post_id Document ID.
	 * @return bool Whether a revision was saved.
	 */
	public static function settle( int $post_id ): bool {
		$post = get_post( $post_id );
		if ( ! $post ) {
			return false;
		}
		$save    = self::latest_revision( $post_id )
			? static fn() => wp_save_post_revision( $post_id )
			: static fn() => self::with_bypass( static fn() => wp_save_post_revision( $post_id ) );
		$user_id = get_current_user_id();
		$editor  = DocumentLastEditor::user_id( $post );
		wp_set_current_user( get_userdata( $editor ) ? $editor : $user_id );
		kses_remove_filters();
		self::$settling = true;
		try {
			return (bool) $save();
		} finally {
			self::$settling = false;
			wp_set_current_user( $user_id );
			kses_init();
		}
	}

	/**
	 * Keeps a document as it is now in its history, in a version that later
	 * saves never replace.
	 *
	 * @param int $post_id Document ID.
	 */
	public static function keep( int $post_id ): void {
		self::settle( $post_id );
		$latest = self::latest_revision( $post_id );
		if ( $latest ) {
			update_metadata( 'post', $latest->ID, self::KEPT_META, 1 );
		}
	}

	/**
	 * Whether a revisioned meta value differs between a post and its latest
	 * revision. As core's check, except that a key a document has no row for
	 * counts as empty rather than as its registered default.
	 *
	 * @param bool    $post_has_changed Whether WordPress detected changes so far.
	 * @param WP_Post $last_revision    The most recent prior revision.
	 * @param WP_Post $post             The post being saved.
	 */
	public function meta_changed( bool $post_has_changed, WP_Post $last_revision, WP_Post $post ): bool {
		if ( ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return wp_check_revisioned_meta_fields_have_changed( $post_has_changed, $last_revision, $post );
		}
		if ( $post_has_changed ) {
			return true;
		}
		foreach ( wp_post_revision_meta_keys( $post->post_type ) as $meta_key ) {
			$values = metadata_exists( 'post', $post->ID, $meta_key ) ? get_post_meta( $post->ID, $meta_key, false ) : array();
			if ( get_post_meta( $last_revision->ID, $meta_key, false ) !== $values ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Decides what a save does with revisions. Inside 10 minutes of the
	 * latest one, by the same person, and when that one isn't kept, a save
	 * adds none, and settle() replaces it instead. Otherwise a changed
	 * document gets a new revision.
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
			false === $started ||
			( time() - $started ) >= self::MIN_INTERVAL_SECONDS ||
			DocumentLastEditor::user_id( $post ) !== (int) $last_revision->post_author ||
			get_post_meta( $last_revision->ID, self::KEPT_META, true )
		) {
			return true;
		}
		if ( ! self::$settling ) {
			return false;
		}
		self::$replacing[ $post->ID ] = $last_revision;
		return true;
	}

	/**
	 * A revision that replaces another keeps its start, so the 10 minutes run
	 * from the first save in them, and History knows the one saved at
	 * creation.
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
	 * Caps the number of revisions retained per Cortext document. None while
	 * they're suppressed: WordPress saves the first one of a document without
	 * asking whether it changed.
	 *
	 * @param int     $num  Default number of revisions to keep.
	 * @param WP_Post $post The post being saved.
	 */
	public function cap_revisions( int $num, WP_Post $post ): int {
		if ( ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return $num;
		}
		if ( self::$suppress_depth > 0 && ! self::is_bypassed() ) {
			return 0;
		}
		return self::REVISIONS_TO_KEEP;
	}
}
