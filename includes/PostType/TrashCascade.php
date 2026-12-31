<?php
/**
 * Trash cascade for `crtxt_document` posts.
 *
 * One class owns every cascade rule. Two composable rules cover the universal
 * document model:
 *   - Children of the trashed post via `post_parent` follow it to trash, and
 *     so do its sub-items in a collection, unless they are pages in the tree.
 *   - If the trashed post is a collection (has `cortext_fields` meta), its
 *     rows (documents outside the page tree that carry its trait term)
 *     follow too. A page in the tree that carries the trait stays put.
 *
 * A doc that is both nested under a page and a collection of its own gets
 * handled naturally: the parent's trash cascades down via `post_parent`, and
 * the doc's own trash cascades to its rows via the trait term.
 *
 * `DocumentsController` asks this class for descendants before restore or
 * permanent delete, because the WordPress hooks run synchronously inside
 * `wp_untrash_post` / `wp_delete_post` and a query after the call cannot tell
 * which descendants changed.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\FieldValues\FieldValueIndex;
use Cortext\Relations;
use WP_Error;
use WP_Post;
use WP_REST_Request;
use WP_REST_Response;

final class TrashCascade {

	/**
	 * Marks a child as trashed by its parent. The value is the immediate
	 * parent's id, so any restored node can find its own children. Children
	 * already in trash stay unmarked and do not come back with a later parent
	 * restore.
	 */
	public const PARENT_MARKER_META = '_cortext_trashed_by_parent';

	/**
	 * Marks a row as trashed after its last active collection is trashed. The
	 * value records the collection that caused that transition. Restoring any
	 * collection the row still belongs to revives it; rows already in trash
	 * stay unmarked.
	 */
	public const COLLECTION_MARKER_META = '_cortext_trashed_by_collection';

	/**
	 * User who moved the document to trash. Cascaded children record the
	 * same user as their root.
	 */
	public const TRASHED_BY_USER_META = '_cortext_trashed_by_user';

	/**
	 * Marks a row that was live when one of its trashed collections was deleted
	 * for good. It stays in Trash for its own 30 days, even if the rest of its
	 * collections are deleted before that.
	 */
	public const OUTLIVES_COLLECTIONS_META = '_cortext_outlives_collections';

	private const ACTIVE_STATUSES = array( 'publish', 'private', 'draft', 'pending', 'future', 'auto-draft', Documents::STATUS_ARCHIVED );

	private DocumentCascade $cascade;

	/**
	 * Documents whose children and rows have moved ahead of them in this
	 * batch (see `CascadeBatch`), as keys.
	 *
	 * @var array<int,true>
	 */
	private static array $inner_moved = array();

	public function __construct( ?DocumentCascade $cascade = null ) {
		$this->cascade = $cascade ?? new DocumentCascade(
			self::ACTIVE_STATUSES,
			Documents::STATUS_TRASH,
			self::PARENT_MARKER_META,
			self::COLLECTION_MARKER_META
		);
	}

	public function register(): void {
		// Attach filters immediately so tests and admin flows see them right
		// after register(). Marker meta still waits for init, matching
		// register_post_meta.
		add_action( 'init', array( $this, 'register_meta' ) );
		add_filter( 'pre_trash_post', array( $this, 'trash_inner_first' ), 10, 2 );
		add_filter( 'pre_untrash_post', array( $this, 'restore_inner_first' ), 10, 2 );
		add_filter( 'rest_request_before_callbacks', array( $this, 'start_batch' ), 10, 3 );
		add_filter( 'rest_request_after_callbacks', array( $this, 'finish_batch' ), 10, 3 );
		add_action( 'wp_trash_post', array( $this, 'on_trash' ), 10, 1 );
		add_action( 'untrashed_post', array( $this, 'on_restore' ), 10, 1 );
		// Runs before `TraitTaxonomy::sync_term_on_delete` (priority 10), so
		// `row_ids_for_collection()` still resolves the trait term and can collect the
		// collection's rows. Direct `wp_delete_post( $collection_id, true )`
		// would otherwise orphan rows if the term were gone first.
		add_action( 'before_delete_post', array( $this, 'on_delete' ), 5, 1 );
		add_action( 'rest_api_init', array( $this, 'register_rest_filters' ) );
		// Core adds wp_untrash_post_set_previous_status only in
		// wp-admin/edit.php's bulk-untrash flow. REST, WP-CLI, and the
		// cascade would otherwise restore documents as drafts.
		add_filter( 'wp_untrash_post_status', array( $this, 'restore_previous_status' ), 10, 3 );
		// edit.php's bulk loop calls `wp_die()` when `wp_trash_post` returns
		// false, which happens once the cascade already trashed a selected
		// descendant. Renaming the actions routes them through
		// `handle_bulk_actions-{screen}` so the no-op counts as processed
		// instead of dying.
		add_filter(
			'bulk_actions-edit-' . Document::POST_TYPE,
			array( $this, 'replace_bulk_actions' )
		);
		add_filter(
			'handle_bulk_actions-edit-' . Document::POST_TYPE,
			array( $this, 'handle_admin_bulk_action' ),
			10,
			3
		);
	}

	public function register_meta(): void {
		register_post_meta(
			Document::POST_TYPE,
			self::PARENT_MARKER_META,
			array(
				'type'          => 'integer',
				'single'        => true,
				// The sidebar Trash section reads this marker to show only
				// cascade roots and walk each subtree on the client.
				'show_in_rest'  => true,
				'auth_callback' => static function () {
					return current_user_can( Document::CAPABILITY );
				},
			)
		);

		register_post_meta(
			Document::POST_TYPE,
			self::COLLECTION_MARKER_META,
			array(
				'type'          => 'integer',
				'single'        => true,
				'show_in_rest'  => false,
				'auth_callback' => static function () {
					return false;
				},
			)
		);
	}

	public function register_rest_filters(): void {
		// Documents cascade into descendants and rows; the response to a REST
		// trash should carry those ids so the client can drop them from
		// favorites without re-computing the cascade locally.
		add_filter(
			'rest_prepare_' . Document::POST_TYPE,
			array( $this, 'extend_trash_response' ),
			10,
			3
		);
	}

	/**
	 * Cascades trash from a document down to its `post_parent` children and,
	 * if the document is a collection, to its rows.
	 *
	 * @param int $post_id Document id that was just moved to trash.
	 */
	public function on_trash( int $post_id ): void {
		if ( Document::POST_TYPE !== get_post_type( $post_id ) ) {
			return;
		}

		update_post_meta( $post_id, self::TRASHED_BY_USER_META, get_current_user_id() );

		// Markers left by a cascade that never finished would tie this document
		// to one that comes along with it, and Trash would list neither.
		if ( ! $this->cascade->is_running() ) {
			delete_post_meta( $post_id, self::PARENT_MARKER_META );
			delete_post_meta( $post_id, self::COLLECTION_MARKER_META );
		}

		if ( ! CascadeBatch::is_moving() || ! isset( self::$inner_moved[ $post_id ] ) ) {
			$this->trash_inner( $post_id );
		}
	}

	/**
	 * Moves what a document holds to the trash.
	 *
	 * @param int $post_id Document ID.
	 */
	private function trash_inner( int $post_id ): void {
		// A row stays live while another live collection still exposes it.
		// Retired memberships remain attached for restore, but do not count as
		// a home: retiring the last live collection must not leave a live row
		// visible nowhere.
		$this->cascade->cascade(
			$post_id,
			static fn( int $child_id ): bool => self::move( $child_id, 'wp_trash_post' ),
			array( DocumentCascade::class, 'has_other_live_membership' )
		);
	}

	/**
	 * Restores only the children this document moved to trash. Clears markers
	 * along the way so a later ancestor restore does not pull anything back
	 * twice.
	 *
	 * @param int $post_id Document id that was just restored.
	 */
	public function on_restore( int $post_id ): void {
		delete_post_meta( $post_id, self::TRASHED_BY_USER_META );
		delete_post_meta( $post_id, self::OUTLIVES_COLLECTIONS_META );

		$this->cascade->forget_markers( $post_id );
		if ( ! CascadeBatch::is_moving() || ! isset( self::$inner_moved[ $post_id ] ) ) {
			$this->restore_inner( $post_id );
		}

		// Rows archived with their last live collection have a live one again.
		// They go after the rows above, because a row archived before it was
		// trashed has just come back as archived.
		if ( Document::is_collection( $post_id ) && Documents::is_live_status( (string) get_post_status( $post_id ) ) ) {
			( new ArchiveCascade() )->unarchive_collection_rows( $post_id );
		}
	}

	/**
	 * Restores what a document's own trash took along.
	 *
	 * @param int $post_id Document ID.
	 */
	private function restore_inner( int $post_id ): void {
		if ( Document::POST_TYPE === get_post_type( $post_id ) ) {
			$this->cascade->restore_inner( $post_id, static fn( int $child_id ): bool => self::move( $child_id, 'wp_untrash_post' ), true );
		}
	}

	/**
	 * Moves one document of a cascade, unless this request has done enough.
	 *
	 * @param int      $post_id Document ID.
	 * @param callable $move    `wp_trash_post` or `wp_untrash_post`.
	 * @return bool Whether to go on with the next one.
	 */
	private static function move( int $post_id, callable $move ): bool {
		if ( ! CascadeBatch::is_moving() ) {
			$move( $post_id );
			return true;
		}
		if ( CascadeBatch::is_over() ) {
			return false;
		}
		// Another plugin can refuse. Counting it would end this request, and
		// every one after it, with nothing moved.
		if ( $move( $post_id ) ) {
			CascadeBatch::moved( $post_id );
		}
		return ! CascadeBatch::is_cut();
	}

	/**
	 * In a batch, trashes what a document holds before the document, which
	 * stays where it is when there's more than fits.
	 *
	 * @param mixed   $check Null to go on.
	 * @param WP_Post $post  Document about to be trashed.
	 * @return mixed
	 */
	public function trash_inner_first( $check, WP_Post $post ) {
		return $this->inner_first( $check, $post, array( $this, 'trash_inner' ) );
	}

	/**
	 * The same for a document about to be restored.
	 *
	 * @param mixed   $check Null to go on.
	 * @param WP_Post $post  Document about to be restored.
	 * @return mixed
	 */
	public function restore_inner_first( $check, WP_Post $post ) {
		return $this->inner_first( $check, $post, array( $this, 'restore_inner' ) );
	}

	/**
	 * Moves what a document holds, once.
	 *
	 * @param mixed    $check Null to go on.
	 * @param WP_Post  $post  Document about to move.
	 * @param callable $inner Moves what it holds.
	 * @return mixed False when something was left for the next request.
	 */
	private function inner_first( $check, WP_Post $post, callable $inner ) {
		if ( null !== $check || ! CascadeBatch::is_moving() || Document::POST_TYPE !== $post->post_type || isset( self::$inner_moved[ $post->ID ] ) ) {
			return $check;
		}
		// Noted before: a document can hold, further in, the one it's in.
		self::$inner_moved[ $post->ID ] = true;
		$inner( $post->ID );
		return CascadeBatch::is_cut() ? false : $check;
	}

	/** Starts moving documents a batch at a time. */
	public static function begin_batch(): void {
		self::$inner_moved = array();
		CascadeBatch::start( true );
	}

	/**
	 * Trashes through the REST API in batches.
	 *
	 * @param mixed           $response Response so far.
	 * @param array           $handler  Route handler.
	 * @param WP_REST_Request $request  Request.
	 * @return mixed
	 */
	public function start_batch( $response, $handler, WP_REST_Request $request ) {
		if ( self::is_trash_request( $request ) ) {
			self::begin_batch();
		}
		return $response;
	}

	/**
	 * Says so when a trash through the REST API has more to go.
	 *
	 * @param mixed           $response Response so far.
	 * @param array           $handler  Route handler.
	 * @param WP_REST_Request $request  Request.
	 * @return mixed
	 */
	public function finish_batch( $response, $handler, WP_REST_Request $request ) {
		return self::is_trash_request( $request ) ? ( CascadeBatch::finish() ?? $response ) : $response;
	}

	/**
	 * Whether a request moves a document to the trash.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	private static function is_trash_request( WP_REST_Request $request ): bool {
		return 'DELETE' === $request->get_method()
			&& ! $request['force']
			&& 1 === preg_match( '#^/wp/v2/' . Document::POST_TYPE . 's/\d+$#', $request->get_route() );
	}

	/**
	 * Rejects restoring a document that would come back nowhere: a page whose
	 * parent is in Trash, or a document outside the tree with no live
	 * collection and at least one of them in Trash. Once the parent or the
	 * collection is back, the document can be restored too. When they wait for
	 * this same document in turn, they come back with it instead (see
	 * `restore_loop()`).
	 *
	 * @param int $post_id Document about to be restored.
	 */
	public function restore_container_error( int $post_id ): ?WP_Error {
		if ( array() === $this->cascade->holding_containers( $post_id ) || array() !== $this->restore_loop( $post_id ) ) {
			return null;
		}

		return new WP_Error(
			'cortext_document_trashed_container',
			DocumentPlacement::is_in_tree( $post_id )
				? __( 'Couldn\'t restore this document. Restore its parent first.', 'cortext' )
				: __( 'Couldn\'t restore this document. Restore its collection first.', 'cortext' ),
			array( 'status' => 409 )
		);
	}

	/**
	 * Trashed documents that have to come back together with this one.
	 *
	 * @param int $post_id Document about to be restored.
	 * @return int[]
	 */
	public function restore_loop( int $post_id ): array {
		return $this->cascade->restore_loop( $post_id );
	}

	/**
	 * Rows of a collection that a collection's trash cascade moved to Trash.
	 *
	 * @param int $collection_id Collection document id.
	 * @return int[]
	 */
	public function rows_trashed_with_collection( int $collection_id ): array {
		return $this->cascade->rows_moved_by_any_collection( $collection_id );
	}

	/**
	 * On permanent delete, removes the rows of the collection. A row that is
	 * still live when its collection is deleted from Trash was never thrown
	 * away, so it goes to Trash instead (see `keep_row()`). The page
	 * subtree is handled leaves-first by `DocumentsController` via
	 * `descendants_for_root`, so the post_parent cascade is intentionally
	 * skipped here; WordPress's hierarchical reparenting would otherwise move
	 * non-leaf descendants before they can be cleaned up.
	 *
	 * @param int $post_id Document id about to be permanently deleted.
	 */
	public function on_delete( int $post_id ): void {
		if ( Document::POST_TYPE !== get_post_type( $post_id ) ) {
			return;
		}

		// Drop this document's id from the reverse relation fields of any row
		// that points at it, so a permanent delete never leaves a dangling
		// reference behind in meta or the field-value index. The collection
		// cascade below deletes each row with `wp_delete_post`, which re-enters
		// this hook, so cascaded rows get the same cleanup.
		Relations::remove_deleted_row_references( $post_id );

		if ( ! Document::is_collection( $post_id ) ) {
			return;
		}

		$rows               = $this->cascade->row_ids_for_collection(
			$post_id,
			array_merge( self::ACTIVE_STATUSES, array( Documents::STATUS_TRASH ) )
		);
		$relation_field_ids = array_values(
			array_filter(
				Document::collection_field_ids( $post_id ),
				static fn( int $field_id ): bool => 'relation' === (string) get_post_meta( $field_id, 'type', true )
			)
		);

		$is_from_trash = Documents::STATUS_TRASH === get_post_status( $post_id );

		foreach ( $rows as $row_id ) {
			// Keep pages in the tree, rows that outlive a collection deleted
			// from Trash, and rows that still belong to another collection. This
			// hook runs before `TraitTaxonomy::sync_term_on_delete` removes the
			// collection's term, so a shared row still reports both memberships
			// here; deleting the term later drops only this membership and leaves
			// the document alive in its other collections. The rest of the rows
			// are deleted with the collection.
			$other_collection_ids = DocumentCascade::other_memberships( $row_id, $post_id );
			$is_in_tree           = DocumentPlacement::is_in_tree( $row_id );
			$outlives             = ( $is_from_trash && Documents::STATUS_TRASH !== get_post_status( $row_id ) )
				|| '' !== (string) get_post_meta( $row_id, self::OUTLIVES_COLLECTIONS_META, true );
			if ( $is_in_tree || $outlives || count( $other_collection_ids ) > 0 ) {
				// The document survives, so its delete hook will not detach the
				// reverse pointers belonging exclusively to fields in the deleted
				// collection.
				// A field can be shared by schemas, so keep pointers for definitions
				// the row still owns through another membership.
				$retained_fields = array();
				foreach ( $other_collection_ids as $other_collection_id ) {
					foreach ( Document::collection_field_ids( $other_collection_id ) as $field_id ) {
						$retained_fields[ (int) $field_id ] = true;
					}
				}
				$detached_field_ids = array_values(
					array_filter(
						$relation_field_ids,
						static fn( int $field_id ): bool => ! isset( $retained_fields[ $field_id ] )
					)
				);
				if ( count( $detached_field_ids ) > 0 ) {
					Relations::remove_deleted_row_references( $row_id, $detached_field_ids );
				}

				if ( ! $is_in_tree ) {
					$this->keep_row( $row_id, $post_id, $is_from_trash, array() === $other_collection_ids );
				}
				continue;
			}
			if ( wp_get_post_parent_id( $post_id ) === $row_id ) {
				$this->delete_after( $row_id, $post_id );
				continue;
			}
			wp_delete_post( $row_id, true );
		}

		// Relation detachment can re-index surviving shared targets while the
		// collection's mirror term still exists. FieldValueIndex's normal hook
		// runs after that term is removed and can no longer recognize the post as
		// a collection, so make this the final collection-scoped sidecar write.
		$post = get_post( $post_id );
		( new FieldValueIndex() )->cleanup_deleted_post(
			$post_id,
			$post instanceof WP_Post ? $post : null
		);
	}

	/**
	 * Keeps a row whose collection is being deleted. With no live collection
	 * left it goes to Trash, out of the live set, until one of its collections
	 * is restored. With no collection left at all it becomes a page, so
	 * restoring it puts it back in the sidebar.
	 *
	 * @param int  $row_id        Row to keep.
	 * @param int  $collection_id Collection being deleted.
	 * @param bool $is_from_trash Whether the collection was in Trash.
	 * @param bool $is_last       Whether the row has no other collection.
	 */
	private function keep_row( int $row_id, int $collection_id, bool $is_from_trash, bool $is_last ): void {
		if ( $is_last ) {
			DocumentPlacement::place_in_tree( $row_id );
			delete_post_meta( $row_id, self::COLLECTION_MARKER_META );
			delete_post_meta( $row_id, self::OUTLIVES_COLLECTIONS_META );
		}

		if (
			! in_array( get_post_status( $row_id ), self::ACTIVE_STATUSES, true )
			|| DocumentCascade::has_other_live_membership( $row_id, $collection_id )
		) {
			return;
		}

		// Whoever deletes the collection may not be allowed to delete the row,
		// which then stays live. The scheduled cleanup and WP-CLI have no user.
		if ( $is_from_trash && is_user_logged_in() && ! current_user_can( 'delete_post', $row_id ) ) {
			return;
		}

		wp_trash_post( $row_id );
		if ( $is_last ) {
			return;
		}
		update_post_meta( $row_id, self::COLLECTION_MARKER_META, $collection_id );
		if ( $is_from_trash ) {
			update_post_meta( $row_id, self::OUTLIVES_COLLECTIONS_META, '1' );
		}
	}

	/**
	 * Deletes a row once the collection inside it is gone. WordPress moves a
	 * deleted document's children to its parent, so with the row gone first,
	 * the collection's other children would end up under a missing document.
	 *
	 * @param int $row_id        Row to delete.
	 * @param int $collection_id Collection being deleted, a child of the row.
	 */
	private function delete_after( int $row_id, int $collection_id ): void {
		$delete_row = static function ( int $deleted_id ) use ( &$delete_row, $row_id, $collection_id ): void {
			if ( $deleted_id === $collection_id ) {
				remove_action( 'after_delete_post', $delete_row );
				wp_delete_post( $row_id, true );
			}
		};
		add_action( 'after_delete_post', $delete_row );
	}

	/**
	 * Walks the trashed-and-marked subtree below a document. Combines both
	 * cascade rules with a BFS so a trashed collection nested under a page
	 * brings down its own rows.
	 *
	 * Permanent-delete calls this before mutating the root, because the
	 * synchronous WordPress hooks have already changed the descendants by the
	 * time the call returns. Shared rows are omitted so another membership can
	 * retain them.
	 *
	 * @param int $root_id Root document id to walk from.
	 * @return int[] Trashed descendant ids (root excluded), no guaranteed order.
	 */
	public function descendants_for_root( int $root_id ): array {
		return $this->cascade->descendants_for_root(
			$root_id,
			static fn( int $row_id, int $collection_id ): bool => count( DocumentCascade::other_memberships( $row_id, $collection_id ) ) > 0
		);
	}

	/**
	 * Walks the subtree that restoring a document will revive. Unlike the
	 * permanent-delete walk, this includes shared rows marked by any collection
	 * cascade: restoring one of their memberships makes them live again even
	 * when a different collection caused the original trash transition. Rows
	 * archived with a collection that becomes live again come back too, and so
	 * do the documents of `restore_loop()` with everything they bring.
	 *
	 * @param int $root_id Root document id to walk from.
	 * @return int[] Candidate ids (root excluded), no guaranteed order.
	 */
	public function restore_candidates_for_root( int $root_id ): array {
		$candidates = $this->cascade->restore_candidates_for_root( $root_id );
		$archive    = new ArchiveCascade();
		foreach ( array_merge( array( $root_id ), $candidates ) as $document_id ) {
			// A collection that returns to Archive leaves its archived rows there.
			if ( Documents::STATUS_ARCHIVED === (string) get_post_meta( $document_id, '_wp_trash_meta_status', true ) ) {
				continue;
			}
			$candidates = array_merge( $candidates, $archive->rows_archived_with_collection( $document_id ) );
		}

		return array_values( array_unique( $candidates ) );
	}

	/**
	 * Adds the cascade list to a REST trash response. The client uses it to
	 * filter favorites without re-walking the cascade locally.
	 *
	 * @param WP_REST_Response $response Prepared response.
	 * @param WP_Post          $post     Post being responded for.
	 * @param WP_REST_Request  $request  Incoming REST request.
	 */
	public function extend_trash_response( WP_REST_Response $response, WP_Post $post, WP_REST_Request $request ): WP_REST_Response {
		// A cut answers with what moved instead (see `finish_batch()`).
		if ( 'DELETE' !== $request->get_method() || CascadeBatch::is_cut() ) {
			return $response;
		}

		$data = $response->get_data();
		if ( ! is_array( $data ) ) {
			return $response;
		}

		$data['cascade_deleted'] = $this->cascade->descendants_for_root( (int) $post->ID );
		$response->set_data( $data );
		return $response;
	}

	/**
	 * Restores a `crtxt_document` to the status it had before being trashed,
	 * falling back to the default ('draft') when no previous status is
	 * recorded.
	 *
	 * @param string $new_status      Status WordPress would otherwise assign on restore.
	 * @param int    $post_id         ID of the document being restored.
	 * @param string $previous_status Status the document held before it was trashed.
	 */
	public function restore_previous_status( string $new_status, int $post_id, string $previous_status ): string {
		if ( Document::POST_TYPE !== get_post_type( $post_id ) ) {
			return $new_status;
		}
		return '' !== $previous_status ? $previous_status : $new_status;
	}

	/**
	 * Swaps core's trash/untrash bulk actions for Cortext-prefixed clones.
	 * Renaming routes the actions through `handle_bulk_actions-{screen}`,
	 * which does not `wp_die()` on a false return from `wp_trash_post`. The
	 * cascade is allowed to no-op when a row is already trashed by its
	 * collection (or a child by its parent) in the same bulk request.
	 *
	 * @param array<string,string> $actions Bulk-action dropdown entries.
	 * @return array<string,string>
	 */
	public function replace_bulk_actions( array $actions ): array {
		if ( isset( $actions['trash'] ) ) {
			unset( $actions['trash'] );
			$actions['cortext_trash'] = __( 'Move to Trash', 'cortext' );
		}
		if ( isset( $actions['untrash'] ) ) {
			unset( $actions['untrash'] );
			$actions['cortext_untrash'] = __( 'Restore', 'cortext' );
		}
		return $actions;
	}

	/**
	 * Handles the cascade-safe bulk trash/untrash actions. A selected
	 * document counts as processed once it ends up in the requested status,
	 * whether the bulk loop changed it directly or a cascade got there
	 * first.
	 *
	 * @param mixed             $sendback URL the admin will redirect to after processing.
	 * @param string            $action   Bulk action identifier.
	 * @param array<int,string> $post_ids Selected post ids.
	 * @return mixed
	 */
	public function handle_admin_bulk_action( $sendback, string $action, array $post_ids ) {
		if ( 'cortext_trash' === $action ) {
			return $this->run_admin_bulk( (string) $sendback, $post_ids, 'trash' );
		}
		if ( 'cortext_untrash' === $action ) {
			return $this->run_admin_bulk( (string) $sendback, $post_ids, 'untrash' );
		}
		return $sendback;
	}

	/**
	 * Shared handler for the cascade-safe trash and untrash actions.
	 *
	 * @param string            $sendback URL the admin will redirect to after processing.
	 * @param array<int,string> $post_ids Selected post ids.
	 * @param string            $action   Either 'trash' or 'untrash'.
	 */
	private function run_admin_bulk( string $sendback, array $post_ids, string $action ): string {
		$count  = 0;
		$locked = 0;

		foreach ( $post_ids as $post_id ) {
			$post_id = (int) $post_id;
			if ( ! current_user_can( 'delete_post', $post_id ) ) {
				wp_die(
					'trash' === $action
						? esc_html__( 'Sorry, you are not allowed to move this item to the Trash.', 'cortext' )
						: esc_html__( 'Sorry, you are not allowed to restore this item from the Trash.', 'cortext' )
				);
			}

			if ( 'trash' === $action ) {
				if ( wp_check_post_lock( $post_id ) ) {
					++$locked;
					continue;
				}
				wp_trash_post( $post_id );
				if ( 'trash' === get_post_status( $post_id ) ) {
					++$count;
				}
			} else {
				wp_untrash_post( $post_id );
				if ( 'trash' !== get_post_status( $post_id ) ) {
					++$count;
				}
			}
		}

		$count_key = 'trash' === $action ? 'trashed' : 'untrashed';
		$args      = array(
			$count_key => $count,
			'ids'      => implode( ',', array_map( 'intval', $post_ids ) ),
		);
		if ( 'trash' === $action ) {
			$args['locked'] = $locked;
		}

		return add_query_arg( $args, $sendback );
	}
}
