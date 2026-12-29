<?php
/**
 * REST endpoints for Cortext documents.
 *
 * Handles listing, archive, restore, permanent delete, duplicate, and
 * collection create through the `Documents` service.
 *
 * Restore and permanent-delete walk descendants via `TrashCascade` so the
 * subtree moves with its root. Single-resource reads still go through
 * `DocumentLocatorController` plus `/wp/v2/<rest_base>/<id>`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\DataView;
use Cortext\Documents;
use Cortext\Documents\KindOfBackfill;
use Cortext\Documents\SearchFilters;
use Cortext\Fields\FieldDefaults;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentFreeze;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\DocumentWriteGuard;
use Cortext\PostType\PublishedOnPages;
use Cortext\PostType\TrashCascade;
use Cortext\Relations;
use Cortext\Rest\RowsManualOrder;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Error;
use WP_Post;
use WP_REST_Request;
use WP_REST_Response;

final class DocumentsController {

	private const NAMESPACE = 'cortext/v1';

	private Documents $documents;

	private TrashCascade $cascade;

	private ArchiveCascade $archive_cascade;

	public function __construct(
		?Documents $documents = null,
		?TrashCascade $cascade = null,
		?ArchiveCascade $archive_cascade = null
	) {
		$this->documents       = $documents ?? new Documents();
		$this->cascade         = $cascade ?? new TrashCascade();
		$this->archive_cascade = $archive_cascade ?? new ArchiveCascade();
	}

	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/documents',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_documents' ),
					'permission_callback' => array( $this, 'can_read' ),
					'args'                => array(
						'search'          => array(
							'type'    => 'string',
							'default' => '',
						),
						'status'          => array(
							'type'    => 'string',
							'default' => '',
							'enum'    => array( '', Documents::STATUS_ARCHIVED, Documents::STATUS_TRASH ),
						),
						'page'            => array(
							'type'    => 'integer',
							'default' => 1,
							'minimum' => 1,
						),
						'per_page'        => array(
							'type'              => 'integer',
							'default'           => 20,
							'validate_callback' => static fn( $value ) => (int) $value >= 1 && (int) $value <= 100,
						),
						// The tables each document shows, for previews.
						'include_tables'  => array(
							'type'    => 'boolean',
							'default' => false,
						),
						// Who, when and where the search shows up, in place of
						// the excerpt. With the filters below, for search.
						'include_matches' => array(
							'type'    => 'boolean',
							'default' => false,
						),
						'titles_only'     => array(
							'type'    => 'boolean',
							'default' => false,
						),
						'within'          => array(
							'type'    => 'integer',
							'default' => 0,
						),
						'author'          => array(
							'type'    => 'integer',
							'default' => 0,
						),
						'edited'          => array(
							'type'    => 'string',
							'default' => '',
							'enum'    => array( '', ...SearchFilters::periods() ),
						),
						'created'         => array(
							'type'    => 'string',
							'default' => '',
							'enum'    => array( '', ...SearchFilters::periods() ),
						),
						'public'          => array(
							'type'    => 'boolean',
							'default' => false,
						),
						// Adds the archived documents to the live ones.
						'with_archived'   => array(
							'type'    => 'boolean',
							'default' => false,
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/documents/filter-values',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_filter_values' ),
					'permission_callback' => array( $this, 'can_read' ),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/documents/lifecycle-counts',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_lifecycle_counts' ),
					'permission_callback' => array( $this, 'can_read' ),
				),
			)
		);

		$id_arg = array(
			'id' => array(
				'type'     => 'integer',
				'required' => true,
			),
		);

		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/archive',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'archive' ),
					'permission_callback' => array( $this, 'check_archive_permission' ),
					'args'                => $id_arg,
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/unarchive',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'unarchive' ),
					'permission_callback' => array( $this, 'check_unarchive_permission' ),
					'args'                => $id_arg,
				),
			)
		);

		foreach ( array( 'freeze', 'unfreeze' ) as $action ) {
			register_rest_route(
				self::NAMESPACE,
				'/documents/(?P<id>\d+)/' . $action,
				array(
					array(
						'methods'             => 'POST',
						'callback'            => array( $this, $action ),
						'permission_callback' => array( $this, 'check_freeze_permission' ),
						'args'                => $id_arg,
					),
				)
			);
		}

		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/restore',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'restore' ),
					'permission_callback' => array( $this, 'check_document_post' ),
					'args'                => $id_arg,
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/permanent-delete',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'permanent_delete' ),
					'permission_callback' => array( $this, 'check_document_post' ),
					'args'                => $id_arg,
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/documents/empty-trash',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'empty_trash' ),
					'permission_callback' => array( $this, 'can_empty_trash' ),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/duplicate',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'duplicate' ),
					'permission_callback' => array( $this, 'can_duplicate' ),
					'args'                => $id_arg,
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/dependent-pages',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'dependent_pages' ),
					'permission_callback' => array( $this, 'can_list_dependent_pages' ),
					'args'                => $id_arg,
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/traits',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_traits' ),
					'permission_callback' => array( $this, 'check_document_membership' ),
					'args'                => $id_arg,
				),
				array(
					'methods'             => 'PUT',
					'callback'            => array( $this, 'update_traits' ),
					'permission_callback' => array( $this, 'check_document_membership' ),
					'args'                => array(
						'id'             => array(
							'type'     => 'integer',
							'required' => true,
						),
						'collection_ids' => array(
							'type'     => 'array',
							'required' => true,
							'items'    => array( 'type' => 'integer' ),
						),
					),
				),
				array(
					'methods'             => 'PATCH',
					'callback'            => array( $this, 'change_traits' ),
					'permission_callback' => array( $this, 'check_document_membership' ),
					'args'                => array(
						'id'     => array(
							'type'     => 'integer',
							'required' => true,
						),
						'add'    => array(
							'type'    => 'array',
							'default' => array(),
							'items'   => array( 'type' => 'integer' ),
						),
						'remove' => array(
							'type'    => 'array',
							'default' => array(),
							'items'   => array( 'type' => 'integer' ),
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/kind-of',
			array(
				array(
					'methods'             => 'GET',
					'callback'            => array( $this, 'get_kind_of' ),
					'permission_callback' => array( $this, 'check_collection_kind_of_read' ),
					'args'                => $id_arg,
				),
				array(
					'methods'             => 'PUT',
					'callback'            => array( $this, 'update_kind_of' ),
					'permission_callback' => array( $this, 'check_collection_kind_of' ),
					'args'                => array(
						'id'             => array(
							'type'     => 'integer',
							'required' => true,
						),
						'collection_ids' => array(
							'type'     => 'array',
							'required' => true,
							'items'    => array( 'type' => 'integer' ),
							'maxItems' => 1,
						),
					),
				),
			)
		);

		register_rest_route(
			self::NAMESPACE,
			'/documents/(?P<id>\d+)/reorder',
			array(
				array(
					'methods'             => 'POST',
					'callback'            => array( $this, 'reorder' ),
					'permission_callback' => array( $this, 'can_reorder' ),
					'args'                => array(
						'id'            => array(
							'type'     => 'integer',
							'required' => true,
						),
						'collection_id' => array(
							'type'     => 'integer',
							'required' => false,
						),
						'before_id'     => array(
							'type'     => array( 'integer', 'null' ),
							'required' => false,
						),
						'after_id'      => array(
							'type'     => array( 'integer', 'null' ),
							'required' => false,
						),
						'parent_id'     => array(
							'description' => __( 'In a collection with sub-items, the document it goes under; 0 for the top level.', 'cortext' ),
							'type'        => array( 'integer', 'null' ),
							'minimum'     => 0,
							'required'    => false,
						),
						'current_sort'  => array(
							'type'     => array( 'object', 'null' ),
							'required' => false,
						),
					),
				),
			)
		);
	}

	public function can_read(): bool {
		return current_user_can( Document::CAPABILITY );
	}

	public function get_documents( WP_REST_Request $request ): WP_REST_Response {
		$status       = (string) $request->get_param( 'status' );
		$is_lifecycle = in_array( $status, array( Documents::STATUS_ARCHIVED, Documents::STATUS_TRASH ), true );
		$has_matches  = (bool) $request->get_param( 'include_matches' );
		if ( '' === $status ) {
			$status = $request->get_param( 'with_archived' ) ? array( ...Documents::DEFAULT_STATUSES, Documents::STATUS_ARCHIVED ) : null;
		}

		$result = $this->documents->list(
			array(
				'search'               => (string) $request->get_param( 'search' ),
				'status'               => $status,
				'titles_only'          => (bool) $request->get_param( 'titles_only' ),
				'within'               => (int) $request->get_param( 'within' ),
				'author'               => (int) $request->get_param( 'author' ),
				'edited'               => (string) $request->get_param( 'edited' ),
				'created'              => (string) $request->get_param( 'created' ),
				'public'               => (bool) $request->get_param( 'public' ),
				'include_matches'      => $has_matches,
				'page'                 => (int) $request->get_param( 'page' ),
				'per_page'             => (int) $request->get_param( 'per_page' ),
				'include_excerpt'      => ! $is_lifecycle && ! $has_matches,
				'include_tables'       => (bool) $request->get_param( 'include_tables' ),
				'include_parent_title' => true,
				'include_ancestors'    => $is_lifecycle,
			)
		);

		return new WP_REST_Response( $result, 200 );
	}

	/**
	 * The people and places the palette's filters offer.
	 */
	public function get_filter_values(): WP_REST_Response {
		return new WP_REST_Response( ( new SearchFilters( $this->documents ) )->values(), 200 );
	}

	/**
	 * How many items Trash and Archived hold, for the sidebar, which doesn't
	 * need the documents until one of them opens.
	 */
	public function get_lifecycle_counts(): WP_REST_Response {
		return new WP_REST_Response( $this->documents->lifecycle_counts(), 200 );
	}

	/**
	 * Permission gate for trash mutations. Returns a `WP_Error` with status 404
	 * when the post id is unknown or its post type does not opt into
	 * `cortext-document`, so the caller can tell "not found" from "not allowed"
	 * without leaking permission details. WP REST honours `WP_Error` returns
	 * from permission callbacks.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 *
	 * @return bool|WP_Error
	 */
	public function check_document_post( WP_REST_Request $request ) {
		$id   = (int) $request->get_param( 'id' );
		$post = get_post( $id );

		if ( ! $post || ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		// Trash, restore, and permanent-delete are gated on `delete_post` in
		// core's admin Pages list; keep the same convention here.
		if ( ! current_user_can( 'delete_post', $id ) ) {
			return false;
		}

		return true;
	}

	/**
	 * Checks permission to archive a document. What goes along with it follows.
	 *
	 * Archive does not delete the document, so it requires edit permission
	 * rather than the delete permission used by Trash.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 * @return bool|WP_Error
	 */
	public function check_archive_permission( WP_REST_Request $request ) {
		$id   = (int) $request->get_param( 'id' );
		$post = get_post( $id );

		if ( ! $post instanceof WP_Post || ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return $this->archive_cascade->current_user_can_archive( $id );
	}

	/**
	 * Checks permission to restore an archived document and its descendants.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 * @return bool|WP_Error
	 */
	public function check_unarchive_permission( WP_REST_Request $request ) {
		$id   = (int) $request->get_param( 'id' );
		$post = get_post( $id );

		if ( ! $post instanceof WP_Post || ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return $this->archive_cascade->current_user_can_unarchive( $id );
	}

	public function archive( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$id       = (int) $request->get_param( 'id' );
		$archived = $this->archive_cascade->archive( $id );
		if ( $archived instanceof WP_Error ) {
			return $archived;
		}

		$post = get_post( $id );
		return new WP_REST_Response(
			array(
				'archived' => $archived,
				'post'     => $post instanceof WP_Post ? $this->prepared_post( $post ) : null,
			),
			200
		);
	}

	public function unarchive( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$id       = (int) $request->get_param( 'id' );
		$restored = $this->archive_cascade->unarchive( $id );
		if ( $restored instanceof WP_Error ) {
			return $restored;
		}

		$post = get_post( $id );
		return new WP_REST_Response(
			array(
				'restored'  => $restored,
				'published' => $this->published_ids( $restored ),
				'post'      => $post instanceof WP_Post ? $this->prepared_post( $post ) : null,
			),
			200
		);
	}

	/**
	 * Checks permission to freeze or unfreeze a document. Anyone who can edit
	 * the document can toggle it.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 * @return bool|WP_Error
	 */
	public function check_freeze_permission( WP_REST_Request $request ) {
		$id   = (int) $request->get_param( 'id' );
		$post = get_post( $id );

		if ( ! $post instanceof WP_Post || ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return current_user_can( 'edit_post', $id );
	}

	public function freeze( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		return $this->toggle_freeze( (int) $request->get_param( 'id' ), true );
	}

	public function unfreeze( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		return $this->toggle_freeze( (int) $request->get_param( 'id' ), false );
	}

	private function toggle_freeze( int $id, bool $frozen ): WP_REST_Response|WP_Error {
		$post = get_post( $id );

		// Archived and trashed documents are already read-only; restore them first.
		$lifecycle_error = DocumentWriteGuard::lifecycle_error( $post );
		if ( $lifecycle_error instanceof WP_Error ) {
			return $lifecycle_error;
		}

		if ( $frozen ) {
			DocumentFreeze::freeze( $id );
		} else {
			DocumentFreeze::unfreeze( $id );
		}

		return new WP_REST_Response( array( 'post' => $this->prepared_post( $post ) ), 200 );
	}

	/**
	 * Permission gate for the traits (memberships) endpoint. The document must
	 * be a `crtxt_document` that is not itself a collection, and the user must be
	 * able to edit it. A collection cannot be a member of another collection, so
	 * that returns 400 rather than letting the write through.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 *
	 * @return bool|WP_Error
	 */
	public function check_document_membership( WP_REST_Request $request ) {
		$id   = (int) $request->get_param( 'id' );
		$post = get_post( $id );

		if ( ! $post instanceof WP_Post || Document::POST_TYPE !== $post->post_type ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		if ( Document::is_collection_post( $post ) ) {
			return new WP_Error(
				'cortext_membership_unsupported',
				__( 'Collections cannot belong to collections.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		return current_user_can( 'edit_post', $id );
	}

	/**
	 * GET /documents/<id>/traits: the collections a document currently belongs to.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 */
	public function get_traits( WP_REST_Request $request ): WP_REST_Response {
		$id = (int) $request->get_param( 'id' );

		return new WP_REST_Response(
			array( 'collections' => $this->documents->get_memberships( $id ) ),
			200
		);
	}

	/**
	 * PUT /documents/<id>/traits: replaces a document's collection memberships
	 * with `collection_ids`. A page in the tree can send an empty set to drop
	 * every trait; a row is refused one, since it lives only in collections.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 */
	public function update_traits( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$collection_ids = self::collection_ids_param( $request->get_param( 'collection_ids' ) );

		return $this->write_traits(
			(int) $request->get_param( 'id' ),
			static fn(): array => $collection_ids
		);
	}

	/**
	 * PATCH /documents/<id>/traits: adds the `add` collections and takes off
	 * the `remove` ones, on the memberships the document has when the request
	 * runs. Clients send what the user changed rather than a whole set, so a
	 * trait changed elsewhere since their copy loaded stays as it is now.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 */
	public function change_traits( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$add    = self::collection_ids_param( $request->get_param( 'add' ) );
		$remove = self::collection_ids_param( $request->get_param( 'remove' ) );

		return $this->write_traits(
			(int) $request->get_param( 'id' ),
			static fn( array $before ): array => array_values(
				array_diff( array_unique( array_merge( $before, $add ) ), $remove )
			)
		);
	}

	/**
	 * Writes a document's memberships from the set `$next` builds out of the
	 * current one, then answers with the memberships and what changed:
	 * `added` and `removed` include the collections a Kind of link brought
	 * along or took away, so sending them back the other way undoes the write.
	 *
	 * After the write it reconciles derived state for the collections that
	 * actually changed:
	 *   - Left collections: detach relation reverse pointers their fields hold on
	 *     other rows (so those rows stop pointing back), then drop the row's
	 *     field-value index rows for that collection. Forward field meta is kept,
	 *     so re-adding the collection restores the row's values.
	 *   - Joined collections: rebuild the index and relation reverse pointers for
	 *     the row's existing values of that collection's fields, so indexed reads
	 *     and related rows reflect the membership immediately instead of waiting
	 *     for a field edit or a full rebuild.
	 *
	 * @param int      $id   Document id.
	 * @param callable $next Gets the current collection ids, returns the new set.
	 */
	private function write_traits( int $id, callable $next ): WP_REST_Response|WP_Error {
		// Archived, trashed and locked documents are read-only, their traits
		// included.
		$read_only_error = DocumentWriteGuard::read_only_error( get_post( $id ) );
		if ( $read_only_error instanceof WP_Error ) {
			return $read_only_error;
		}

		// A page in the tree keeps its place with or without traits, so it can
		// drop them all. A row lives only in its collections and keeps a live one.
		$before         = $this->documents->membership_ids( $id );
		$collection_ids = $next( $before );
		$allowed        = $this->authorize_membership_changes( $before, $collection_ids, ! DocumentPlacement::is_in_tree( $id ) );
		if ( $allowed instanceof WP_Error ) {
			return $allowed;
		}

		$after = $this->documents->change_memberships( $id, $collection_ids );
		if ( $after instanceof WP_Error ) {
			return $after;
		}

		$added = array_values( array_diff( $after, $before ) );
		FieldDefaults::apply_to_added_document( $id, $added );
		foreach ( $added as $collection_id ) {
			Document::materialize_row_formulas( $collection_id, $id );
		}

		return new WP_REST_Response(
			array(
				'collections' => $this->documents->get_memberships( $id ),
				'added'       => $added,
				'removed'     => array_values( array_diff( $before, $after ) ),
			),
			200
		);
	}

	/**
	 * Positive, unique collection ids from a request parameter.
	 *
	 * @param mixed $raw Parameter value.
	 * @return int[]
	 */
	private static function collection_ids_param( mixed $raw ): array {
		return is_array( $raw )
			? array_values(
				array_unique(
					array_filter(
						array_map( 'intval', $raw ),
						static fn( int $collection_id ): bool => $collection_id > 0
					)
				)
			)
			: array();
	}

	/**
	 * Validates every requested membership before a write, then requires edit
	 * permission for each collection whose membership would actually change,
	 * counting the ones the requested collections are a kind of.
	 * Unchanged memberships do not mutate their collection and need no extra
	 * capability check.
	 *
	 * @param int[] $before         Current collection ids.
	 * @param int[] $collection_ids Requested collection ids.
	 * @param bool  $requires_live  Whether the document needs a live collection
	 *                              to stay addressable, as a row does.
	 * @return true|WP_Error
	 */
	private function authorize_membership_changes( array $before, array $collection_ids, bool $requires_live ): bool|WP_Error {
		$has_live_membership = false;
		foreach ( $collection_ids as $collection_id ) {
			$collection = get_post( $collection_id );
			$is_new     = ! in_array( $collection_id, $before, true );
			if (
				$collection instanceof WP_Post
				&& $is_new
				&& Documents::STATUS_ARCHIVED === $collection->post_status
			) {
				return new WP_Error(
					'cortext_membership_collection_archived',
					__( 'Unarchive this collection before adding documents to it.', 'cortext' ),
					array(
						'status'        => 409,
						'collection_id' => $collection_id,
					)
				);
			}
			if (
				! $collection instanceof WP_Post
				|| ( Documents::STATUS_TRASH === $collection->post_status && $is_new )
				|| ! Document::is_collection_post( $collection )
				|| TraitTaxonomy::term_id_for_trait( $collection_id ) < 1
			) {
				return new WP_Error(
					'cortext_trait_not_found',
					__( 'Collection not found.', 'cortext' ),
					array(
						'status'        => 404,
						'collection_id' => $collection_id,
					)
				);
			}

			if ( Documents::is_live_status( $collection->post_status ) ) {
				$has_live_membership = true;
			}
		}

		// A membership kept in an archived or trashed collection is not enough to
		// keep a live row addressable. Require at least one collection that can
		// actually surface the row before changing any taxonomy relationships.
		if ( $requires_live && ! $has_live_membership ) {
			return Documents::membership_empty_error();
		}

		// The collections the requested ones are a kind of come along, so they
		// change too and need the same permission.
		$after   = TraitHierarchy::closure( $collection_ids );
		$changed = array_values(
			array_unique(
				array_merge(
					array_diff( $before, $after ),
					array_diff( $after, $before )
				)
			)
		);
		foreach ( $changed as $collection_id ) {
			if ( ! current_user_can( 'edit_post', $collection_id ) ) {
				if ( ! in_array( $collection_id, $collection_ids, true ) && ! in_array( $collection_id, $before, true ) ) {
					return new WP_Error(
						'cortext_membership_collection_forbidden',
						__( 'Couldn\'t add the trait: it comes with another trait you\'re not allowed to change.', 'cortext' ),
						array( 'status' => rest_authorization_required_code() )
					);
				}
				return new WP_Error(
					'cortext_membership_collection_forbidden',
					__( 'You are not allowed to add or remove this trait.', 'cortext' ),
					array( 'status' => rest_authorization_required_code() )
				);
			}
		}

		return true;
	}

	/**
	 * Permission gate for the kind-of endpoint. Only a collection can be a kind
	 * of another one, and the user must be able to edit it.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 *
	 * @return bool|WP_Error
	 */
	public function check_collection_kind_of( WP_REST_Request $request ) {
		$id   = (int) $request->get_param( 'id' );
		$post = get_post( $id );

		if ( ! $post instanceof WP_Post || Document::POST_TYPE !== $post->post_type ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		if ( ! Document::is_collection_post( $post ) ) {
			return new WP_Error(
				'cortext_kind_of_unsupported',
				__( 'Only a collection can be a kind of another collection.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		return current_user_can( 'edit_post', $id );
	}

	/**
	 * Permission gate for reading what a collection is a kind of: the same
	 * checks as writing, but reading the collection is enough.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 *
	 * @return bool|WP_Error
	 */
	public function check_collection_kind_of_read( WP_REST_Request $request ) {
		$allowed = $this->check_collection_kind_of( $request );
		if ( $allowed instanceof WP_Error || $allowed ) {
			return $allowed;
		}
		return current_user_can( 'read_post', (int) $request->get_param( 'id' ) );
	}

	/**
	 * GET /documents/<id>/kind-of: the collections this one is a kind of, and
	 * how many of its documents are still missing them.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 */
	public function get_kind_of( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$id = (int) $request->get_param( 'id' );

		return $this->kind_of_response( $id, $this->documents->close_memberships( $id, 0 ) );
	}

	/**
	 * PUT /documents/<id>/kind-of: makes the collection a kind of the ones in
	 * `collection_ids` (an empty list clears it), then brings a batch of its
	 * documents into them. `remaining` says how many are left, and sending the
	 * same request again carries on from there. Left alone, the heartbeat
	 * finishes them (see `KindOfBackfill`).
	 *
	 * Clearing or changing the link takes nothing away from documents that
	 * already joined.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 */
	public function update_kind_of( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$id        = (int) $request->get_param( 'id' );
		$requested = array_values(
			array_unique(
				array_filter(
					array_map( 'intval', (array) $request->get_param( 'collection_ids' ) ),
					static fn( int $collection_id ): bool => $collection_id > 0
				)
			)
		);
		$current   = TraitHierarchy::parents( $id );

		// Sending the link it already has only carries on with its documents,
		// which a locked or archived collection can still do.
		if ( $requested !== $current ) {
			$read_only_error = DocumentWriteGuard::read_only_error( get_post( $id ) );
			if ( $read_only_error instanceof WP_Error ) {
				return $read_only_error;
			}

			foreach ( array_diff( $requested, $current ) as $parent_id ) {
				$error = $this->kind_of_error( $id, $parent_id );
				if ( $error instanceof WP_Error ) {
					return $error;
				}
			}

			TraitHierarchy::set_parents( $id, $requested );

			// Another request can link one of the new collections back to this
			// one between the check above and the write. Once both links are
			// stored, whichever request checks last sees the loop and takes
			// its own link back.
			if ( TraitHierarchy::in_cycle( $id ) ) {
				TraitHierarchy::set_parents( $id, $current );
				return $this->kind_of_cycle_error( array( 'status' => 409 ) );
			}
		}

		$remaining = $this->documents->close_memberships( $id, Documents::KIND_OF_BATCH_SIZE );
		if ( is_int( $remaining ) ) {
			KindOfBackfill::track( $id, $remaining );
		}

		return $this->kind_of_response( $id, $remaining );
	}

	/**
	 * Returns why a collection can't become a kind of another one, or null when
	 * it can.
	 *
	 * @param int $collection_id Collection that would become more specific.
	 * @param int $parent_id     Collection it would be a kind of.
	 */
	private function kind_of_error( int $collection_id, int $parent_id ): ?WP_Error {
		$parent = get_post( $parent_id );
		if ( ! $parent instanceof WP_Post || ! Document::is_collection_post( $parent ) ) {
			return new WP_Error(
				'cortext_trait_not_found',
				__( 'Collection not found.', 'cortext' ),
				array(
					'status'        => 404,
					'collection_id' => $parent_id,
				)
			);
		}

		if ( ! Documents::is_live_status( $parent->post_status ) ) {
			return new WP_Error(
				'cortext_kind_of_parent_retired',
				__( 'Couldn\'t set what this is a kind of: the collection you picked is archived or in Trash. Bring it back first.', 'cortext' ),
				array(
					'status'        => 409,
					'collection_id' => $parent_id,
				)
			);
		}

		if ( ! current_user_can( 'edit_post', $parent_id ) ) {
			return new WP_Error(
				'cortext_kind_of_forbidden',
				__( 'You are not allowed to change the collection you picked.', 'cortext' ),
				array( 'status' => rest_authorization_required_code() )
			);
		}

		// The documents also join every collection the picked one is a kind of.
		foreach ( TraitHierarchy::ancestors( $parent_id ) as $ancestor_id ) {
			if ( ! current_user_can( 'edit_post', $ancestor_id ) ) {
				return new WP_Error(
					'cortext_kind_of_forbidden',
					__( 'Couldn\'t set what this is a kind of: the collection you picked is a kind of another one you\'re not allowed to change.', 'cortext' ),
					array( 'status' => rest_authorization_required_code() )
				);
			}
		}

		if ( TraitHierarchy::would_cycle( $collection_id, $parent_id ) ) {
			return $this->kind_of_cycle_error(
				array(
					'status'        => 400,
					'collection_id' => $parent_id,
				)
			);
		}

		return null;
	}

	/**
	 * Error for a kind-of link that would make a collection a kind of itself.
	 *
	 * @param array<string,mixed> $data Error data, with the HTTP status.
	 */
	private function kind_of_cycle_error( array $data ): WP_Error {
		return new WP_Error(
			'cortext_kind_of_cycle',
			__( 'Couldn\'t set what this is a kind of: a collection can\'t be a kind of itself, directly or through another collection.', 'cortext' ),
			$data
		);
	}

	/**
	 * Shapes the kind-of response.
	 *
	 * @param int          $collection_id Collection document id.
	 * @param int|WP_Error $remaining     Documents still missing the collections it is a kind of.
	 */
	private function kind_of_response( int $collection_id, int|WP_Error $remaining ): WP_REST_Response|WP_Error {
		if ( $remaining instanceof WP_Error ) {
			return $remaining;
		}

		return new WP_REST_Response(
			array(
				'collections' => $this->documents->get_kind_of( $collection_id ),
				'remaining'   => $remaining,
			),
			200
		);
	}

	public function restore( WP_REST_Request $request ) {
		$id   = (int) $request->get_param( 'id' );
		$post = get_post( $id );

		if ( 'trash' !== $post->post_status ) {
			return new WP_Error(
				'cortext_document_not_trashed',
				__( 'Document is not in Trash.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		// Record the tagged subtree before the cascade runs. The
		// `untrashed_post` action fires synchronously inside `wp_untrash_post`,
		// so a post-call query alone could not tell which descendants this
		// restore brought back versus which were already out of trash.
		$candidates           = $this->cascade->restore_candidates_for_root( $id );
		$restoring_active_ids = array_values(
			array_filter(
				array_merge( array( $id ), $candidates ),
				static fn( int $post_id ): bool => Documents::STATUS_ARCHIVED
					!== (string) get_post_meta( $post_id, '_wp_trash_meta_status', true )
			)
		);
		// Documents that wait for each other can't be asked to unarchive first
		// one that is in Trash with them.
		$loop            = $this->cascade->restore_loop( $id );
		$container_error = $this->archive_cascade->container_error_for_documents(
			$restoring_active_ids,
			array() === $loop ? $restoring_active_ids : array_merge( $restoring_active_ids, $loop, array( $id ) )
		);
		if ( $container_error instanceof WP_Error ) {
			return $container_error;
		}

		// A document restored on its own while its parent or collection stays
		// in Trash would be live but visible nowhere, and deleted with that
		// container later.
		$trashed_container_error = $this->cascade->restore_container_error( $id );
		if ( $trashed_container_error instanceof WP_Error ) {
			return $trashed_container_error;
		}

		$result = wp_untrash_post( $id );
		if ( ! $result ) {
			return new WP_Error(
				'cortext_document_restore_failed',
				__( 'Couldn\'t restore the document.', 'cortext' ),
				array( 'status' => 500 )
			);
		}

		foreach ( $loop as $held_id ) {
			wp_untrash_post( $held_id );
		}

		$revived = array();
		foreach ( $candidates as $candidate_id ) {
			if ( 'trash' !== get_post_status( $candidate_id ) ) {
				$revived[] = $candidate_id;
			}
		}

		$restored = array_values( array_unique( array_merge( array( $id ), $revived ) ) );
		return new WP_REST_Response(
			array(
				'restored'  => $restored,
				'published' => $this->published_ids( $restored ),
				'post'      => $this->prepared_post( $post ),
			),
			200
		);
	}

	public function permanent_delete( WP_REST_Request $request ) {
		$id   = (int) $request->get_param( 'id' );
		$post = get_post( $id );

		if ( 'trash' !== $post->post_status ) {
			return new WP_Error(
				'cortext_document_not_trashed',
				__( 'Document is not in Trash.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$root_deleted = false;
		$deleted      = $this->capture_deleted_ids(
			function () use ( $id, &$root_deleted ): void {
				$root_deleted = $this->delete_trashed_tree( $id );
			}
		);

		if ( ! $root_deleted ) {
			return new WP_Error(
				'cortext_document_delete_failed',
				__( 'Couldn\'t delete the document.', 'cortext' ),
				array( 'status' => 500 )
			);
		}

		return new WP_REST_Response(
			array(
				'deleted' => $deleted,
			),
			200
		);
	}

	public function can_empty_trash(): bool {
		// Each document in Trash is still checked with `delete_post`.
		return current_user_can( Document::CAPABILITY );
	}

	/**
	 * Permanently deletes every trashed document the current user may delete.
	 * Works root by root, so each cascade is deleted the same way as a single
	 * permanent delete. Like that endpoint, the capability check covers the
	 * roots, not each descendant a root's cascade marked.
	 *
	 * @return WP_REST_Response
	 */
	public function empty_trash(): WP_REST_Response {
		$deletable_ids = array_values(
			array_filter(
				array_map(
					'intval',
					get_posts(
						array(
							'post_type'      => Document::POST_TYPE,
							'post_status'    => Documents::STATUS_TRASH,
							'fields'         => 'ids',
							'posts_per_page' => -1,
							'no_found_rows'  => true,
						)
					)
				),
				static fn( int $post_id ): bool => current_user_can( 'delete_post', $post_id )
			)
		);
		$deletable     = array_flip( $deletable_ids );

		// A document is a root unless its marker points at another document
		// this user can delete, which takes it along. When the marker points
		// at someone else's document, the user's own document is a root.
		$root_ids = array_filter(
			$deletable_ids,
			static function ( int $post_id ) use ( $deletable ): bool {
				foreach ( array( TrashCascade::PARENT_MARKER_META, TrashCascade::COLLECTION_MARKER_META ) as $marker ) {
					if ( isset( $deletable[ (int) get_post_meta( $post_id, $marker, true ) ] ) ) {
						return false;
					}
				}
				return true;
			}
		);

		$deleted = $this->capture_deleted_ids(
			function () use ( $root_ids ): void {
				foreach ( $root_ids as $root_id ) {
					// An earlier root may have taken this one with it, e.g.
					// a collection deletes all of its rows.
					if ( Documents::STATUS_TRASH === get_post_status( $root_id ) ) {
						$this->delete_trashed_tree( $root_id );
					}
				}
			}
		);

		return new WP_REST_Response( array( 'deleted' => $deleted ), 200 );
	}

	/**
	 * Deletes a trashed document and the descendants its trash cascade marked.
	 * Descendants go leaves-first so WordPress's hierarchical delete
	 * reparenting has no non-leaf pages left to move.
	 *
	 * @param int $root_id Trashed document.
	 * @return bool Whether the root itself was deleted.
	 */
	private function delete_trashed_tree( int $root_id ): bool {
		foreach ( array_reverse( $this->cascade->descendants_for_root( $root_id ) ) as $descendant_id ) {
			wp_delete_post( $descendant_id, true );
		}

		// A descendant can take the root with it: a collection deletes the row
		// it's in when that row has no other collection.
		wp_delete_post( $root_id, true );
		return null === get_post( $root_id );
	}

	/**
	 * Runs a delete and returns every post id that disappeared while it ran:
	 * explicit descendants, the roots, and posts removed by other cascades
	 * (collection rows or owned collections deleted on `before_delete_post`).
	 *
	 * @param callable $delete Performs the deletes.
	 * @return int[]
	 */
	private function capture_deleted_ids( callable $delete ): array {
		$deleted = array();
		$capture = static function ( $deleted_post_id ) use ( &$deleted ): void {
			$deleted[] = (int) $deleted_post_id;
		};
		add_action( 'deleted_post', $capture );

		try {
			$delete();
		} finally {
			remove_action( 'deleted_post', $capture );
		}

		return array_values( array_unique( $deleted ) );
	}

	/**
	 * Permission gate for duplicate. Mirrors `check_document_post` so a
	 * missing document returns 404 before capability checks can turn it into
	 * a generic forbidden response.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 *
	 * @return bool|WP_Error
	 */
	public function can_duplicate( WP_REST_Request $request ) {
		$id   = (int) $request->get_param( 'id' );
		$post = get_post( $id );

		if ( ! $post instanceof WP_Post || ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		if ( ! current_user_can( Document::CAPABILITY ) || ! current_user_can( 'edit_post', $id ) ) {
			return false;
		}

		// The copy lands under the same parent, so it needs edit access there.
		$parent_id = (int) $post->post_parent;
		if ( $parent_id > 0 && ! current_user_can( 'edit_post', $parent_id ) ) {
			return false;
		}

		// Duplicating a row creates a new member in every copied collection, so
		// enforce the same collection capability boundary as PUT /traits on the
		// collections the copy joins.
		foreach ( $this->documents->find_visible_traits_for_document( $post ) as $collection ) {
			if ( ! current_user_can( 'edit_post', $collection->ID ) ) {
				return new WP_Error(
					'cortext_duplicate_collection_forbidden',
					__( 'You are not allowed to duplicate this document into one of its collections.', 'cortext' ),
					array( 'status' => rest_authorization_required_code() )
				);
			}
		}

		return true;
	}

	public function duplicate( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$result = $this->documents->duplicate( (int) $request->get_param( 'id' ) );

		if ( $result instanceof WP_Error ) {
			return $result;
		}

		// Costs one internal REST request that runs the full row enrichment
		// (relations, rollups, formula materialization) for the new row. That
		// buys clients a canonical record they can cache instead of the
		// envelope, so a null here still leaves the duplicate successful.
		$post           = get_post( (int) $result['id'] );
		$result['post'] = $post instanceof WP_Post
			? $this->prepared_post( $post )
			: null;

		return new WP_REST_Response( $result, 201 );
	}

	/**
	 * Permission gate for reorder. Both the row and the resolved collection must
	 * be editable because manual order mutates their scoped taxonomy relationship
	 * and may seed state on the collection. SubItemMove checks a new parent.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 *
	 * @return bool|WP_Error
	 */
	public function can_reorder( WP_REST_Request $request ) {
		$scope = $this->validate_reorder_scope( $request );
		if ( $scope instanceof WP_Error ) {
			return $scope;
		}

		return current_user_can( 'edit_post', $scope['row']->ID )
			&& current_user_can( 'edit_post', $scope['collection']->ID );
	}

	public function reorder( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$scope = $this->validate_reorder_scope( $request );
		if ( $scope instanceof WP_Error ) {
			return $scope;
		}

		$row_id        = (int) $scope['row']->ID;
		$collection_id = (int) $scope['collection']->ID;
		$before_id     = $this->nullable_id( $request->get_param( 'before_id' ) );
		$after_id      = $this->nullable_id( $request->get_param( 'after_id' ) );
		$current_sort  = $request->get_param( 'current_sort' );
		$current_sort  = is_array( $current_sort ) ? $current_sort : null;
		$parent_id     = $request->get_param( 'parent_id' );

		if ( null === $before_id && null === $after_id && null === $parent_id ) {
			return new WP_Error(
				'cortext_reorder_neighbor_required',
				__( 'Choose a position for the document.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$manual_order = new RowsManualOrder();
		if (
			! $manual_order->is_seeded( $collection_id ) &&
			! array_key_exists( 'current_sort', $request->get_params() )
		) {
			return new WP_Error(
				'cortext_reorder_current_sort_required',
				__( 'Send the current sort before starting manual order.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$result = null === $parent_id
			? $manual_order->move_row( $collection_id, $row_id, $before_id, $after_id, $current_sort )
			: ( new SubItemMove( $manual_order ) )->move( $collection_id, $row_id, (int) $parent_id, $before_id, $after_id, $current_sort );
		if ( $result instanceof WP_Error ) {
			return $result;
		}
		unset( $result['previous_order'] );

		return new WP_REST_Response( $result, 200 );
	}

	/**
	 * Resolves and validates the collection-scoped row relationship requested by
	 * a reorder call. New clients send `collection_id` so a shared row can be
	 * ordered independently in each collection; legacy clients omit it and fall
	 * back to the row's first active trait.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 * @return array{row:WP_Post,collection:WP_Post}|WP_Error
	 */
	private function validate_reorder_scope( WP_REST_Request $request ): array|WP_Error {
		$row_id = (int) $request->get_param( 'id' );
		$row    = get_post( $row_id );
		if ( ! $row instanceof WP_Post || Document::POST_TYPE !== $row->post_type ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		if ( Document::is_collection_post( $row ) || count( $this->documents->find_traits_for_document( $row ) ) === 0 ) {
			return new WP_Error(
				'cortext_reorder_unsupported',
				__( 'Only documents in a collection can be reordered.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$has_explicit_collection = $request->has_param( 'collection_id' );
		$collection_id           = (int) $request->get_param( 'collection_id' );
		// Without an explicit collection, fall back to a hidden membership so the
		// manual-order service can ask for that collection to be restored.
		$collection = $has_explicit_collection
			? get_post( $collection_id )
			: (
				$this->documents->find_trait_for_document( $row )
				?? ( $this->documents->find_traits_for_document( $row )[0] ?? null )
			);
		if ( ! $has_explicit_collection && ! $collection instanceof WP_Post ) {
			return new WP_Error(
				'cortext_reorder_unsupported',
				__( 'Only documents in a collection can be reordered.', 'cortext' ),
				array( 'status' => 400 )
			);
		}
		if ( $collection instanceof WP_Post ) {
			$collection_id = (int) $collection->ID;
		}
		if ( ! $collection instanceof WP_Post || ! Document::is_collection_post( $collection ) ) {
			return new WP_Error(
				'cortext_collection_not_found',
				__( 'Collection not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		if ( ! Relations::document_belongs_to_collection( $row_id, $collection_id ) ) {
			return new WP_Error(
				'cortext_row_not_found',
				__( 'Document not found in this collection.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return array(
			'row'        => $row,
			'collection' => $collection,
		);
	}

	private function nullable_id( mixed $value ): ?int {
		if ( null === $value ) {
			return null;
		}
		$id = (int) $value;
		return $id > 0 ? $id : null;
	}

	/**
	 * Permission gate for dependent-pages. Only collections have block-level
	 * dependents to enumerate; for any other document kind return 404 so the
	 * caller cannot probe id existence by capability.
	 *
	 * @param WP_REST_Request $request Incoming REST request.
	 *
	 * @return bool|WP_Error
	 */
	public function can_list_dependent_pages( WP_REST_Request $request ) {
		$id   = (int) $request->get_param( 'id' );
		$post = get_post( $id );

		if ( ! $post instanceof WP_Post || ! Document::is_collection_post( $post ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return current_user_can( Document::CAPABILITY );
	}

	/**
	 * Returns the public pages containing a `cortext/data-view` block
	 * referencing this collection.
	 *
	 * @see DocumentPublishToggle for use case.
	 *
	 * For speed, search in two stages:
	 *
	 * 1. Match `"collectionId":%d,` or `"collectionId":%d}` in post_content.
	 *    This rules out prefix collisions (e.g. id 12 matching
	 *    `"collectionId":123`).
	 *
	 * 2. Run matching posts through `parse_blocks` to remove any false
	 *    positives (e.g. the fragment appearing inside a string value).
	 *
	 * @param WP_REST_Request $request Inbound request.
	 */
	public function dependent_pages( WP_REST_Request $request ): WP_REST_Response {
		$collection_id = (int) $request->get_param( 'id' );

		global $wpdb;

		$prefix       = sprintf( '"collectionId":%d', $collection_id );
		$needle_comma = '%' . $wpdb->esc_like( $prefix . ',' ) . '%';
		$needle_brace = '%' . $wpdb->esc_like( $prefix . '}' ) . '%';

		// An arbitrarily high LIMIT on SELECT, just to be safe. We never
		// expect it to be hit, because it would either mean that the same
		// collection is embedded in way too many different pages (at which
		// point it's irrelevant to the user whether we can list them all), or
		// it would mean that there are impossibly many false positives (such
		// as the string `"collectionId":123,` as plain text in post content).
		//
		// Let's not stress too much over this.
		$limit = 200;

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching
		$candidate_ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT ID FROM {$wpdb->posts}
				WHERE post_type = %s
					AND post_status = 'publish'
					AND ID != %d
					AND ( post_content LIKE %s OR post_content LIKE %s )
				LIMIT %d",
				Document::POST_TYPE,
				$collection_id,
				$needle_comma,
				$needle_brace,
				$limit
			)
		);

		$matches = array();
		foreach ( $candidate_ids as $candidate_id ) {
			$post = get_post( (int) $candidate_id );
			if ( ! $post instanceof WP_Post ) {
				continue;
			}
			if ( count( DataView::blocks_for_collection( $post->post_content, $collection_id ) ) === 0 ) {
				continue;
			}
			$link      = PublishedOnPages::has_address( $post ) ? get_permalink( $post ) : false;
			$matches[] = array(
				'id'    => (int) $post->ID,
				'title' => $post->post_title,
				'link'  => false === $link ? null : $link,
			);
		}

		return new WP_REST_Response( $matches );
	}

	/**
	 * Returns the given document IDs whose status is `publish`.
	 *
	 * @param int[] $ids Document IDs.
	 * @return int[]
	 */
	private function published_ids( array $ids ): array {
		return array_values(
			array_filter(
				$ids,
				static fn( int $post_id ): bool => 'publish' === get_post_status( $post_id )
			)
		);
	}

	/**
	 * Returns the document in the REST post shape expected by `useEntityRecord`.
	 * Restore and duplicate responses can include it instead of requiring
	 * another GET.
	 *
	 * @param WP_Post $post Document post to render.
	 *
	 * @return mixed
	 */
	private function prepared_post( WP_Post $post ) {
		$post_type_object = get_post_type_object( $post->post_type );
		$rest_base        = $post_type_object && ! empty( $post_type_object->rest_base )
			? $post_type_object->rest_base
			: $post->post_type;

		$rest_request = new WP_REST_Request( 'GET', '/wp/v2/' . $rest_base . '/' . $post->ID );
		$rest_request->set_param( 'context', 'edit' );
		$response = rest_do_request( $rest_request );
		return $response->is_error() ? null : $response->get_data();
	}
}
