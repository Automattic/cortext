<?php
/**
 * Public entry point for Cortext document operations.
 *
 * Every editable document is a `crtxt_document` post. The "kind" labels
 * (`page`, `collection`, `row`) are UI copy derived from state at display
 * time, not part of the wire shape:
 *   - mirror term                -> collection (schema-bearing).
 *   - outside the page tree      -> row (lives only in its collections).
 *   - otherwise                  -> page, with or without traits.
 *
 * Callers outside this class should call `format_document` / `format_target`
 * instead of branching on the underlying meta or taxonomy themselves.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\DataView;
use Cortext\Documents\DocumentDuplicator;
use Cortext\Documents\MembershipReconciler;
use Cortext\Documents\SearchFilters;
use Cortext\Documents\SearchMatches;
use Cortext\Documents\SearchText;
use Cortext\Relations;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\Frontend\MentionRenderer;
use Cortext\Frontend\PropertyRenderer;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\TrashCascade;
use Cortext\Rest\RowsFilterQuery;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use DateTimeZone;
use WP_Error;
use WP_Post;
use WP_Query;
use WP_User;

final class Documents {

	public const KIND_PAGE       = 'page';
	public const KIND_ROW        = 'row';
	public const KIND_COLLECTION = 'collection';

	public const STATUS_ARCHIVED = 'crtxt_archived';
	public const STATUS_TRASH    = 'trash';

	public const DEFAULT_STATUSES = array( 'publish', 'draft', 'private' );

	/** Every status a document keeps between requests. */
	public const ALL_STATUSES = array( ...self::DEFAULT_STATUSES, self::STATUS_ARCHIVED, self::STATUS_TRASH );

	public const DEFAULT_PER_PAGE = 20;

	// The command palette previews at most this many tables per document.
	private const MAX_PREVIEW_TABLES = 2;
	private const MAX_PER_PAGE       = 100;

	/**
	 * Documents brought into the collections theirs is a kind of per call to
	 * `close_memberships()`. A document costs more as those collections grow:
	 * with 10000 documents a batch takes about half a second, and three at
	 * worst.
	 */
	public const KIND_OF_BATCH_SIZE = 100;

	/**
	 * Caches `document_id -> trait_post` lookups for this service instance.
	 *
	 * @var array<int,?WP_Post>
	 */
	private array $trait_cache = array();

	private RowsFilterQuery $rows_filter_query;
	private SearchText $search_text;

	public function __construct( ?RowsFilterQuery $rows_filter_query = null ) {
		$this->rows_filter_query = $rows_filter_query ?? new RowsFilterQuery();
		$this->search_text       = new SearchText();
	}

	/**
	 * Duplicates a document by id. See `DocumentDuplicator` for the
	 * capability-by-capability copy rules.
	 *
	 * @param int $id Source document post id.
	 *
	 * @return array<string,mixed>|WP_Error
	 */
	public function duplicate( int $id ): array|WP_Error {
		$post = get_post( $id );
		if ( ! $post instanceof WP_Post || ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		$result = ( new DocumentDuplicator( $this ) )->duplicate( $post );
		if ( $result instanceof WP_Error ) {
			return $result;
		}

		$document = $result['document'];
		return array(
			'id'             => (int) $document->ID,
			'title'          => $document->post_title,
			'slug'           => (string) $document->post_name,
			'restBase'       => 'crtxt_documents',
			'parent'         => (int) $document->post_parent,
			'collection_id'  => $result['collection_id'] > 0 ? $result['collection_id'] : null,
			'skipped_fields' => $result['skipped_fields'],
		);
	}

	/**
	 * Creates or updates a `crtxt_document`. Kind is derived from the
	 * payload, never declared:
	 *   - `fields` present -> writes the `cortext_fields` schema
	 *                          (collection in UI terms).
	 *   - `trait`  present -> create only. The new document is a row: it
	 *                          joins that collection, lives outside the
	 *                          page tree and takes no parent.
	 *   - neither          -> page.
	 *
	 * The same call shape covers create (no `id`) and update (with `id`).
	 *
	 * Payload keys:
	 *   - id      (int)             Update when present; create otherwise.
	 *   - title   (string)          post_title.
	 *   - status  (string)          post_status. Default 'draft' on create.
	 *   - parent  (int)             post_parent.
	 *   - content (string)          post_content.
	 *   - author  (int)             post_author.
	 *   - date_gmt (string)         post_date_gmt, UTC `Y-m-d H:i:s`, on
	 *                               create only. WordPress derives
	 *                               post_date in the site's time zone
	 *                               from it.
	 *   - fields  (int[]|string[])  Schema field ids. Rewrites all
	 *                               cortext_fields meta rows.
	 *   - trait   (int)             Collection document id the new
	 *                               document joins, on create only. An
	 *                               update with this key is rejected;
	 *                               traits change through
	 *                               `/documents/<id>/traits`.
	 *   - meta    (array)           Extra meta_input merged in
	 *                               (`field-<id>` values, breadcrumbs,
	 *                               `cortext_document_icon`, ...).
	 *
	 * @param array<string,mixed> $payload Save payload.
	 *
	 * @return int|WP_Error Document id, or WP_Error.
	 */
	public function save( array $payload ): int|WP_Error {
		$is_update = isset( $payload['id'] ) && (int) $payload['id'] > 0;
		if ( $is_update && array_key_exists( 'trait', $payload ) ) {
			return new WP_Error(
				'cortext_trait_on_update',
				__( 'A document\'s traits change through its traits endpoint, not on save.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$trait_id = (int) ( $payload['trait'] ?? 0 );
		$is_row   = $is_update
			? ! DocumentPlacement::is_in_tree( (int) $payload['id'] )
			: $trait_id > 0;

		if ( $is_row && (int) ( $payload['parent'] ?? 0 ) > 0 ) {
			return DocumentPlacement::parent_error();
		}

		$postarr = array( 'post_type' => Document::POST_TYPE );

		if ( $is_update ) {
			$post_id  = (int) $payload['id'];
			$existing = get_post( $post_id );
			if ( ! $existing instanceof WP_Post || Document::POST_TYPE !== $existing->post_type ) {
				return new WP_Error(
					'cortext_document_not_found',
					__( 'Document not found.', 'cortext' ),
					array( 'status' => 404 )
				);
			}
			$postarr['ID'] = $post_id;
		} else {
			$postarr['post_status'] = isset( $payload['status'] )
				? (string) $payload['status']
				: 'draft';
		}

		if ( array_key_exists( 'title', $payload ) ) {
			$postarr['post_title'] = (string) $payload['title'];
		}
		if ( $is_update && array_key_exists( 'status', $payload ) ) {
			$postarr['post_status'] = (string) $payload['status'];
		}
		if ( array_key_exists( 'parent', $payload ) ) {
			$postarr['post_parent'] = (int) $payload['parent'];
		}
		if ( array_key_exists( 'content', $payload ) ) {
			$postarr['post_content'] = (string) $payload['content'];
		}
		if ( array_key_exists( 'author', $payload ) ) {
			$postarr['post_author'] = (int) $payload['author'];
		}
		if ( ! $is_update && array_key_exists( 'date_gmt', $payload ) ) {
			$postarr['post_date_gmt'] = (string) $payload['date_gmt'];
		}

		// Single-row meta goes through `meta_input`. `cortext_fields` is
		// multi-row (registered with `single => false`); handled after the
		// post exists with `add_post_meta` in a loop.
		if ( isset( $payload['meta'] ) && is_array( $payload['meta'] ) && count( $payload['meta'] ) > 0 ) {
			$postarr['meta_input'] = $payload['meta'];
		}

		$result = $is_update
			? wp_update_post( $postarr, true )
			: wp_insert_post( $postarr, true );

		if ( $result instanceof WP_Error ) {
			return $result;
		}
		$document_id = (int) $result;

		if ( array_key_exists( 'fields', $payload ) && is_array( $payload['fields'] ) ) {
			// The `fields` key designates this document a collection, even when
			// the schema is empty (a new collection has only the implicit
			// title). Create the mirror term first so the document is a
			// collection regardless of how many custom fields it carries.
			( new TraitTaxonomy() )->ensure_mirror_term( $document_id );
			delete_post_meta( $document_id, 'cortext_fields' );
			foreach ( $payload['fields'] as $field_id ) {
				$value = (string) $field_id;
				if ( '' !== $value ) {
					add_post_meta( $document_id, 'cortext_fields', $value );
				}
			}
		}

		if ( $trait_id > 0 ) {
			$set = $this->change_memberships( $document_id, array( $trait_id ) );
			if ( $set instanceof WP_Error ) {
				return $set;
			}
			DocumentPlacement::place_outside_tree( $document_id );
		}

		return $document_id;
	}

	/**
	 * Returns the post types that opt into the `cortext-document` trait.
	 * After the universal-document refactor this is a stable, finite set.
	 *
	 * @return string[]
	 */
	public function get_document_post_types(): array {
		return array( Document::POST_TYPE );
	}

	/**
	 * Resolves a document by id. Returns null when the id is unknown, the
	 * post type does not opt into the trait, or the current user cannot edit
	 * the post. Callers treat null as "not found" without exposing whether
	 * the user lacked permission.
	 *
	 * Options:
	 *   - `include_excerpt` (bool, default false): include a derived excerpt.
	 *   - `allow_trash` (bool, default false): include trashed documents.
	 *
	 * @param int                $id   Document post id.
	 * @param array<string,bool> $opts Formatting options.
	 * @return array<string,mixed>|null
	 */
	public function find( int $id, array $opts = array() ): ?array {
		if ( $id < 1 ) {
			return null;
		}

		$post = get_post( $id );
		if ( ! $post instanceof WP_Post ) {
			return null;
		}

		if ( ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return null;
		}

		if ( empty( $opts['allow_trash'] ) && self::STATUS_TRASH === $post->post_status ) {
			return null;
		}

		if ( ! current_user_can( 'edit_post', $post->ID ) ) {
			return null;
		}

		return $this->format_document( $post, $opts );
	}

	/**
	 * Lists documents the current user can edit. Filters and paging mirror
	 * the conventions used by the rows endpoint.
	 *
	 * Arguments:
	 *   - `search` (string): split-term match across title, excerpt and the
	 *     text of the content, without its block markup (see `SearchText`).
	 *   - `status` (string|string[]): post status filter. Defaults to
	 *     `publish, draft, private`. Use `'trash'` or `'crtxt_archived'` to list
	 *     trashed or archived documents.
	 *   - `page`   (int):    1-based page number.
	 *   - `per_page` (int):  page size, clamped to MAX_PER_PAGE.
	 *   - `include_excerpt` (bool): include excerpt in formatted documents.
	 *   - `include_tables` (bool): include the tables each document shows.
	 *   - `include_parent_title` (bool): include the title of the page each document is in.
	 *   - `include_ancestors` (bool): include the live pages above each document.
	 *   - `include_matches` (bool): include who created each document, when it was
	 *     edited, whether it's archived, and where the search shows up in it
	 *     (see `SearchMatches`).
	 *
	 * Filters, each one narrowing what the others leave:
	 *   - `titles_only` (bool): search only titles.
	 *   - `within` (int):       inside this page or collection, at any depth.
	 *   - `author` (int):       created by this user.
	 *   - `edited`, `created` (string): in a period of `SearchFilters`.
	 *   - `public` (bool):      published and without a password.
	 *
	 * @param array<string,mixed> $args
	 * @return array{documents: array<int,array<string,mixed>>, total: int}
	 */
	public function list( array $args = array() ): array {
		$statuses             = $this->normalize_statuses( $args['status'] ?? null );
		$is_trash             = array( self::STATUS_TRASH ) === $statuses;
		$is_archived          = array( self::STATUS_ARCHIVED ) === $statuses;
		$is_lifecycle_listing = $is_trash || $is_archived;
		$page                 = max( 1, (int) ( $args['page'] ?? 1 ) );
		$per_page             = min(
			self::MAX_PER_PAGE,
			max( 1, (int) ( $args['per_page'] ?? self::DEFAULT_PER_PAGE ) )
		);
		$search               = isset( $args['search'] ) ? trim( (string) $args['search'] ) : '';

		$query_args = array(
			'post_type'           => Document::POST_TYPE,
			'post_status'         => $statuses,
			'fields'              => 'ids',
			'posts_per_page'      => -1,
			'ignore_sticky_posts' => true,
			'no_found_rows'       => true,
		);

		// A user who can edit every document gets the page straight from SQL.
		// Anyone else needs `edit_post` checked per document before paging,
		// and without `edit_others_posts` only their own documents qualify.
		// Trash and Archived always come back whole: the shell groups them
		// by cascade root. `lifecycle_counts()` counts those roots.
		$caps            = get_post_type_object( Document::POST_TYPE )->cap;
		$can_edit_others = current_user_can( $caps->edit_others_posts );
		$can_edit_all    = self::can_edit_all();
		$paged_in_sql    = $can_edit_all && ! $is_lifecycle_listing;
		if ( $paged_in_sql ) {
			$query_args['posts_per_page'] = $per_page;
			$query_args['paged']          = $page;
			$query_args['no_found_rows']  = false;
		} elseif ( ! $can_edit_others ) {
			$query_args['author'] = get_current_user_id();
		}

		$author = (int) ( $args['author'] ?? 0 );
		if ( $author > 0 ) {
			if ( ! $can_edit_others && get_current_user_id() !== $author ) {
				return array(
					'documents' => array(),
					'total'     => 0,
				);
			}
			$query_args['author'] = $author;
		}

		if ( '' === $search ) {
			// No search: most recently modified first, by id within the same
			// second so pages never overlap.
			$query_args['orderby'] = array(
				'modified' => 'DESC',
				'ID'       => 'DESC',
			);
		} else {
			// With a search term, let `WP_Query` apply its
			// `search_orderby_title` scoring so title hits bubble up before
			// body/meta-only matches.
			$query_args['s'] = $search;
		}

		$titles_only   = '' !== $search && ! empty( $args['titles_only'] );
		$search_filter = $this->build_search_filter( $search, $titles_only );
		if ( null !== $search_filter ) {
			add_filter( 'posts_search', $search_filter, 10, 2 );
		}

		$orderby_filter = $this->build_search_orderby_filter( $search, $titles_only );
		if ( null !== $orderby_filter ) {
			add_filter( 'posts_search_orderby', $orderby_filter, 10, 2 );
		}

		$join_filter = '' === $search || $titles_only ? null : fn( string $join ): string => $join . $this->search_text->join();
		if ( null !== $join_filter ) {
			add_filter( 'posts_join', $join_filter );
		}

		$filters_sql  = $this->filters_sql( $args, $statuses );
		$where_filter = '' === $filters_sql ? null : static fn( string $where ): string => $where . $filters_sql;
		if ( null !== $where_filter ) {
			add_filter( 'posts_where', $where_filter );
		}

		$query = new WP_Query( $query_args );
		$total = (int) $query->found_posts;
		if ( $paged_in_sql && 0 === $total && $page > 1 ) {
			// WordPress skips the count when the page is past the end.
			$total = (int) ( new WP_Query( array_merge( $query_args, array( 'paged' => 1 ) ) ) )->found_posts;
		}

		if ( null !== $search_filter ) {
			remove_filter( 'posts_search', $search_filter, 10 );
		}
		if ( null !== $orderby_filter ) {
			remove_filter( 'posts_search_orderby', $orderby_filter, 10 );
		}
		if ( null !== $join_filter ) {
			remove_filter( 'posts_join', $join_filter );
		}
		if ( null !== $where_filter ) {
			remove_filter( 'posts_where', $where_filter );
		}

		$ids = array_map( 'intval', $query->posts );
		if ( $paged_in_sql ) {
			$page_ids = $ids;
		} else {
			if ( ! $can_edit_all ) {
				// `edit_post` reads each post, and lifecycle statuses from meta.
				_prime_post_caches( $ids, false, $is_lifecycle_listing || in_array( self::STATUS_ARCHIVED, $statuses, true ) );
				$ids = array_values(
					array_filter(
						$ids,
						static fn( int $post_id ): bool => current_user_can( 'edit_post', $post_id )
					)
				);
			}
			$total    = count( $ids );
			$page_ids = $is_lifecycle_listing
				? $ids
				: array_slice( $ids, ( $page - 1 ) * $per_page, $per_page );
		}
		_prime_post_caches( $page_ids );

		$opts    = array(
			'include_excerpt'      => ! empty( $args['include_excerpt'] ),
			'include_tables'       => ! empty( $args['include_tables'] ),
			'include_parent_title' => ! empty( $args['include_parent_title'] ),
			'include_trash_meta'   => $is_trash,
			'include_archive_meta' => $is_archived,
			'include_ancestors'    => ! empty( $args['include_ancestors'] ),
			// Archived rows went along with their collection.
			'include_retired'      => in_array( self::STATUS_ARCHIVED, $statuses, true ),
		);
		$matches = null;
		if ( ! empty( $args['include_matches'] ) ) {
			$matches = new SearchMatches( $this, $this->rows_filter_query, $search );
			cache_users( array_map( static fn( int $id ): int => (int) get_post_field( 'post_author', $id ), $page_ids ) );
		}
		$documents = array();
		if ( $opts['include_ancestors'] ) {
			self::prime_parents( $page_ids );
		}
		foreach ( $page_ids as $post_id ) {
			$post = get_post( $post_id );
			if ( ! $post instanceof WP_Post ) {
				continue;
			}
			$document = $this->format_document( $post, $opts );
			if ( null !== $document ) {
				if ( null !== $matches ) {
					$document['author']   = SearchFilters::person( (int) $post->post_author );
					$document['edited']   = $this->format_gmt_date( $post->post_modified_gmt );
					$document['archived'] = self::STATUS_ARCHIVED === $post->post_status;
					$document['matches']  = $matches->find( $post, $titles_only );
				}
				$documents[] = $document;
			}
		}

		return array(
			'documents' => $documents,
			'total'     => $total,
		);
	}

	/**
	 * SQL for the filters of `list()` that `WP_Query` doesn't take.
	 *
	 * @param array<string,mixed> $args     Arguments of `list()`.
	 * @param string[]            $statuses Statuses listed.
	 */
	private function filters_sql( array $args, array $statuses ): string {
		global $wpdb;

		$sql     = '';
		$edited  = SearchFilters::start_of( (string) ( $args['edited'] ?? '' ) );
		$created = SearchFilters::start_of( (string) ( $args['created'] ?? '' ) );
		if ( null !== $edited ) {
			$sql .= $wpdb->prepare( " AND {$wpdb->posts}.post_modified_gmt >= %s", $edited->setTimezone( new DateTimeZone( 'UTC' ) )->format( 'Y-m-d H:i:s' ) );
		}
		if ( null !== $created ) {
			// Drafts have no `post_date_gmt`.
			$sql .= $wpdb->prepare( " AND {$wpdb->posts}.post_date >= %s", $created->format( 'Y-m-d H:i:s' ) );
		}
		if ( ! empty( $args['public'] ) ) {
			$sql .= " AND {$wpdb->posts}.post_status = 'publish' AND {$wpdb->posts}.post_password = ''";
		}
		if ( (int) ( $args['within'] ?? 0 ) > 0 ) {
			$sql .= ' AND ' . ( new SearchFilters( $this ) )->within_sql( (int) $args['within'], $statuses );
		}
		return $sql;
	}

	/**
	 * How many items Trash and Archived list for the current user: the cascade
	 * roots, without the documents that went along with one of them. Counts
	 * what `list()` returns, grouped as `src/components/computeCascadeRoots.js`
	 * groups it. Also says whether the Published screen lists anything.
	 *
	 * @return array{trash: int, archived: int, published: bool}
	 */
	public function lifecycle_counts(): array {
		return array(
			'trash'     => $this->count_lifecycle_roots(
				self::STATUS_TRASH,
				array( TrashCascade::PARENT_MARKER_META, TrashCascade::COLLECTION_MARKER_META )
			),
			'archived'  => $this->count_lifecycle_roots(
				self::STATUS_ARCHIVED,
				array( ArchiveCascade::PARENT_MARKER_META, ArchiveCascade::COLLECTION_MARKER_META )
			),
			'published' => $this->has_published(),
		);
	}

	/**
	 * Whether the current user has a published document to list. It looks at
	 * the same documents as `Document::list_only_editable_documents()`, and
	 * stops at the first one.
	 */
	public function has_published(): bool {
		$args = array(
			'post_type'      => Document::POST_TYPE,
			'post_status'    => 'publish',
			'posts_per_page' => 1,
			'fields'         => 'ids',
			'no_found_rows'  => true,
		);
		if ( ! current_user_can( get_post_type_object( Document::POST_TYPE )->cap->edit_others_posts ) ) {
			$args['author'] = get_current_user_id();
		}
		return array() !== ( new WP_Query( $args ) )->posts;
	}

	/**
	 * Counts the documents in a lifecycle status that aren't nested in another
	 * one. A document whose marker points to a document that isn't listed
	 * counts too, since the views list it on its own.
	 *
	 * @param string   $status      Lifecycle status.
	 * @param string[] $marker_keys Meta keys naming the document it went along
	 *                              with. The first one set is used.
	 */
	private function count_lifecycle_roots( string $status, array $marker_keys ): int {
		if ( self::can_edit_all() ) {
			$markers = self::query_lifecycle_markers( $status, $marker_keys );
		} else {
			// Which documents count depends on `edit_post` for each one.
			$markers = array();
			foreach ( $this->list( array( 'status' => $status ) )['documents'] as $document ) {
				$markers[ $document['id'] ] = $document['meta'][ $marker_keys[0] ] > 0
					? $document['meta'][ $marker_keys[0] ]
					: $document['meta'][ $marker_keys[1] ];
			}
		}

		return count( array_filter( $markers, static fn( int $marker ): bool => ! isset( $markers[ $marker ] ) ) );
	}

	/**
	 * The documents `list()` returns for a lifecycle status to a user who can
	 * edit every document, without loading them.
	 *
	 * @param string   $status      Lifecycle status.
	 * @param string[] $marker_keys Meta keys, as in `count_lifecycle_roots()`.
	 * @return array<int, int> Marker keyed by document ID, 0 without one.
	 */
	private static function query_lifecycle_markers( string $status, array $marker_keys ): array {
		global $wpdb;

		// Counting the collections of a row, unlike EXISTS, keeps MariaDB from
		// reading every membership in the workspace first.
		$sql = "SELECT p.ID, first_marker.meta_value AS first_marker, second_marker.meta_value AS second_marker,
				outside.meta_id IS NOT NULL AND (
					SELECT COUNT(*) FROM {$wpdb->term_relationships} membership
					INNER JOIN {$wpdb->term_taxonomy} trait ON trait.term_taxonomy_id = membership.term_taxonomy_id AND trait.taxonomy = %s
					INNER JOIN {$wpdb->terms} term ON term.term_id = trait.term_id
					INNER JOIN {$wpdb->posts} collection ON collection.ID = CAST( term.slug AS UNSIGNED ) AND collection.post_type = %s
					WHERE membership.object_id = p.ID
				) = 0 AS is_stray
			FROM {$wpdb->posts} p
			LEFT JOIN {$wpdb->postmeta} first_marker ON first_marker.post_id = p.ID AND first_marker.meta_key = %s
			LEFT JOIN {$wpdb->postmeta} second_marker ON second_marker.post_id = p.ID AND second_marker.meta_key = %s
			LEFT JOIN {$wpdb->postmeta} outside ON outside.post_id = p.ID AND outside.meta_key = %s AND outside.meta_value <> ''
			WHERE p.post_type = %s AND p.post_status = %s";

		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- No core API reads two meta values without loading the posts, and each lifecycle change needs them fresh.
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				$sql, // phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- Built above from table names and placeholders.
				TraitTaxonomy::TAXONOMY,
				Document::POST_TYPE,
				$marker_keys[0],
				$marker_keys[1],
				DocumentPlacement::OUTSIDE_TREE_META,
				Document::POST_TYPE,
				$status
			)
		);

		$markers = array();
		foreach ( $rows as $row ) {
			// `format_document()` leaves out a row whose collections are all gone.
			if ( $row->is_stray && ! TraitTaxonomy::is_trait_id( (int) $row->ID ) ) {
				continue;
			}
			$markers[ (int) $row->ID ] = absint( $row->first_marker ) > 0 ? absint( $row->first_marker ) : absint( $row->second_marker );
		}
		return $markers;
	}

	/**
	 * Whether the current user can edit every document, so queries needn't
	 * check `edit_post` on each. This holds because callers gate on
	 * `Document::CAPABILITY` first and no `map_meta_cap` filter takes
	 * `edit_post` away from such a user (the XML-RPC guard does, but XML-RPC
	 * requests never list here); a new caller or filter has to keep both true.
	 */
	public static function can_edit_all(): bool {
		$caps = get_post_type_object( Document::POST_TYPE )->cap;
		return current_user_can( $caps->edit_others_posts )
			&& current_user_can( $caps->edit_private_posts )
			&& current_user_can( $caps->edit_published_posts );
	}

	/**
	 * Normalises the status arg. Accepts a string, an array of strings, or
	 * null (default set). Unknown statuses fall back to the default set.
	 *
	 * @param mixed $status Status request value.
	 * @return string[]
	 */
	private function normalize_statuses( $status ): array {
		if ( null === $status || '' === $status ) {
			return self::DEFAULT_STATUSES;
		}

		$candidates = array_values(
			array_filter(
				array_map(
					static fn( $value ): string => is_string( $value ) ? $value : '',
					(array) $status
				),
				static fn( string $value ): bool => '' !== $value
			)
		);
		if ( empty( $candidates ) ) {
			return self::DEFAULT_STATUSES;
		}

		$allowed = self::ALL_STATUSES;
		$valid   = array_values( array_intersect( $candidates, $allowed ) );

		return empty( $valid ) ? self::DEFAULT_STATUSES : $valid;
	}

	/**
	 * Formats one document for the shared response shape. Row documents
	 * include the summary of their most specific live collection the current
	 * user can read, so callers can render breadcrumbs without a second
	 * lookup. A row with no readable collection comes back without one.
	 * Returns null when the post is not a Cortext document.
	 *
	 * @param WP_Post            $post Document post.
	 * @param array<string,bool> $opts Formatting flags.
	 * @return array<string,mixed>|null
	 */
	public function format_document( WP_Post $post, array $opts = array() ): ?array {
		$kind = self::kind_for_document( $post );
		if ( null === $kind ) {
			return null;
		}

		// A row needs at least one live collection to be openable.
		$label_collection = null;
		if ( self::KIND_ROW === $kind ) {
			$collections = $this->find_live_traits_for_document( $post );

			// Trash and Archive listings still need their collection shape when the
			// collection was retired with the row. Normal live targets must have a
			// live collection or Favorites/Recents would retain an orphaned row.
			if (
				count( $collections ) === 0
				&& (
					! empty( $opts['include_trash_meta'] )
					|| ! empty( $opts['include_archive_meta'] )
					|| ( ! empty( $opts['include_retired'] ) && self::STATUS_ARCHIVED === $post->post_status )
				)
			) {
				$collections = $this->find_traits_for_document( $post );
			}
			if ( count( $collections ) === 0 ) {
				return null;
			}

			// The label names the most specific collection the user can read,
			// so it never gives away one they can't.
			foreach ( $collections as $collection ) {
				if ( current_user_can( 'read_post', $collection->ID ) ) {
					$label_collection = $collection;
					break;
				}
			}
		}

		$document = array(
			'id'     => (int) $post->ID,
			'title'  => $this->post_title( $post ),
			'path'   => $this->path_for( $post ),
			'parent' => (int) $post->post_parent,
		);

		if ( ! empty( $opts['include_excerpt'] ) ) {
			$document['excerpt'] = $this->build_excerpt( $post );
		}

		if ( ! empty( $opts['include_parent_title'] ) ) {
			$document += $this->parent_title_entry( $post );
		}

		if ( ! empty( $opts['include_tables'] ) ) {
			$tables = $this->preview_tables( $post );
			if ( count( $tables ) > 0 ) {
				$document['tables'] = $tables;
			}
		}

		$icon = (string) get_post_meta( $post->ID, DocumentIdentity::META_KEY, true );
		if ( '' !== $icon ) {
			$document['icon'] = $icon;
		}

		if ( $label_collection instanceof WP_Post ) {
			$document['collection'] = $this->format_collection_summary( $label_collection );
		}

		if ( ! empty( $opts['include_ancestors'] ) ) {
			$ancestors = $this->live_parent_pages( $post );
			if ( count( $ancestors ) > 0 ) {
				$document['ancestors'] = $ancestors;
			}
		}

		$include_trash_meta     = ! empty( $opts['include_trash_meta'] );
		$include_archive_meta   = ! empty( $opts['include_archive_meta'] );
		$include_lifecycle_meta = $include_trash_meta || $include_archive_meta;

		if ( ! empty( $opts['include_trait_flags'] ) || $include_lifecycle_meta ) {
			// Mirror the `cortext_defines_trait`, `cortext_in_tree` and `crtxt_trait`
			// fields exposed by `/wp/v2/crtxt_documents`, so callers can tell pages,
			// collections, and rows apart. Trash and archived listings also use
			// these fields for cascade details and collection actions.
			$document['cortext_defines_trait'] = Document::is_collection_post( $post );
			$document['cortext_in_tree']       = DocumentPlacement::is_in_tree( (int) $post->ID );
			$terms                             = get_the_terms( $post, TraitTaxonomy::TAXONOMY );
			$document['crtxt_trait']           = is_array( $terms )
				? array_map( 'intval', wp_list_pluck( $terms, 'term_id' ) )
				: array();
		}

		if ( $include_lifecycle_meta ) {
			$document['modified_at'] = $this->format_gmt_date( $post->post_modified_gmt );
			$meta                    = array(
				'cortext_document_icon' => $icon,
				'cortext_fields'        => Document::collection_field_ids( (int) $post->ID ),
			);
			if ( $include_trash_meta ) {
				$meta[ TrashCascade::PARENT_MARKER_META ]     = (int) get_post_meta( $post->ID, TrashCascade::PARENT_MARKER_META, true );
				$meta[ TrashCascade::COLLECTION_MARKER_META ] = (int) get_post_meta( $post->ID, TrashCascade::COLLECTION_MARKER_META, true );
				$document                                     = array_merge( $document, $this->trash_details( $post ) );
			}
			if ( $include_archive_meta ) {
				$meta[ ArchiveCascade::PARENT_MARKER_META ]     = (int) get_post_meta( $post->ID, ArchiveCascade::PARENT_MARKER_META, true );
				$meta[ ArchiveCascade::COLLECTION_MARKER_META ] = (int) get_post_meta( $post->ID, ArchiveCascade::COLLECTION_MARKER_META, true );
				$document                                       = array_merge(
					$document,
					self::lifecycle_details(
						'archived',
						(int) get_post_meta( $post->ID, ArchiveCascade::TIME_META, true ),
						(int) get_post_meta( $post->ID, ArchiveCascade::ARCHIVED_BY_USER_META, true )
					)
				);
			}
			$document['meta'] = $meta;
		}

		return $document;
	}

	/**
	 * The title of the page a document is in, to tell documents with the same
	 * name apart. Empty at the top level, and when the user can't read that page.
	 *
	 * @param WP_Post $post Document post.
	 * @return array{parent_title?:string}
	 */
	private function parent_title_entry( WP_Post $post ): array {
		$parent = $post->post_parent > 0 ? get_post( $post->post_parent ) : null;
		if (
			! $parent instanceof WP_Post
			|| ! self::is_live_status( $parent->post_status )
			|| ! current_user_can( 'read_post', $parent->ID )
		) {
			return array();
		}
		return array( 'parent_title' => $this->post_title( $parent ) );
	}

	/**
	 * Ids of the documents above one, as the breadcrumb climbs them: a page's
	 * parent, a row's parent and its collections, and whatever is above those.
	 * Stops at a document the current user doesn't get in lists, so it never
	 * tells what is above it.
	 *
	 * @param int $id Document id.
	 * @return int[]
	 */
	public function ancestor_ids( int $id ): array {
		// `get_post( 0 )` is the global post.
		if ( $id < 1 ) {
			return array();
		}

		$ids   = array();
		$seen  = array( $id => true );
		$queue = array();
		for ( $next = $id; null !== $next; $next = array_shift( $queue ) ) {
			$post = get_post( $next );
			if ( ! $post instanceof WP_Post || Document::POST_TYPE !== $post->post_type || ! self::is_listed( $post ) ) {
				continue;
			}
			if ( $id !== $post->ID ) {
				$ids[] = $post->ID;
			}
			$above = array( (int) $post->post_parent );
			if ( ! DocumentPlacement::is_in_tree( $post->ID ) ) {
				$above = array_merge( $above, $this->membership_ids( $post->ID ) );
			}
			foreach ( $above as $above_id ) {
				if ( $above_id > 0 && ! isset( $seen[ $above_id ] ) ) {
					$seen[ $above_id ] = true;
					$queue[]           = $above_id;
				}
			}
		}
		return $ids;
	}

	/**
	 * Loads every document above the given ones, a level at a time, so
	 * climbing from each doesn't read them one by one.
	 *
	 * @param int[] $ids Loaded documents.
	 */
	private static function prime_parents( array $ids ): void {
		$primed = array();
		while ( array() !== $ids ) {
			$parents = array_filter( array_unique( array_map( 'wp_get_post_parent_id', $ids ) ) );
			$ids     = array_diff( $parents, $primed );
			$primed  = array_merge( $primed, $ids );
			_prime_post_caches( $ids, false );
		}
	}

	/**
	 * The live pages right above a document, nearest first, up to one that's
	 * retired, outside the page tree, or not listed for the current user.
	 * Trash and Archived show where a document came from with them.
	 *
	 * @param WP_Post $post Document post.
	 * @return array<int,array{id: int, parent: int, title: string}>
	 */
	private function live_parent_pages( WP_Post $post ): array {
		$pages  = array();
		$seen   = array( $post->ID => true );
		$parent = $post->post_parent > 0 ? get_post( $post->post_parent ) : null;
		while (
			$parent instanceof WP_Post
			&& ! isset( $seen[ $parent->ID ] )
			&& Document::POST_TYPE === $parent->post_type
			&& self::is_live_status( $parent->post_status )
			&& DocumentPlacement::is_in_tree( $parent->ID )
			&& self::is_listed( $parent )
		) {
			$seen[ $parent->ID ] = true;
			$pages[]             = array(
				'id'     => $parent->ID,
				'parent' => (int) $parent->post_parent,
				'title'  => trim( $parent->post_title ),
			);

			$parent = $parent->post_parent > 0 ? get_post( $parent->post_parent ) : null;
		}
		return $pages;
	}

	/**
	 * Whether the current user gets a document in the lists of
	 * `/wp/v2/crtxt_documents` in edit context: without `edit_others_posts`,
	 * only their own. See `Document::list_only_editable_documents()`.
	 *
	 * @param WP_Post $post Document post.
	 */
	private static function is_listed( WP_Post $post ): bool {
		return ( get_current_user_id() === (int) $post->post_author || current_user_can( get_post_type_object( Document::POST_TYPE )->cap->edit_others_posts ) )
			&& current_user_can( 'read_post', $post->ID );
	}

	/**
	 * When the document went to trash, who sent it there, and when WordPress's
	 * scheduled cleanup will delete it. With `EMPTY_TRASH_DAYS` at 0 the
	 * cleanup's cutoff is now, so `purge_at` equals `trashed_at` and the next
	 * daily run deletes it. `trashed_by` is null for
	 * documents trashed before the user was recorded, or whose user is gone.
	 *
	 * @param WP_Post $post Trashed document.
	 * @return array{trashed_at: string, purge_at: string, trashed_by: ?array{id: int, name: string}}
	 */
	private function trash_details( WP_Post $post ): array {
		$trashed_at = (int) get_post_meta( $post->ID, '_wp_trash_meta_time', true );

		$details             = self::lifecycle_details(
			'trashed',
			$trashed_at,
			(int) get_post_meta( $post->ID, TrashCascade::TRASHED_BY_USER_META, true )
		);
		$details['purge_at'] = $trashed_at > 0
			? gmdate( 'c', $trashed_at + EMPTY_TRASH_DAYS * DAY_IN_SECONDS )
			: '';

		return $details;
	}

	/**
	 * When a document entered a lifecycle state and who put it there, as
	 * `{$state}_at` and `{$state}_by` (`trashed_at`, `archived_by`, `frozen_at`, ...).
	 * The date is empty when none was recorded. The user is null when none
	 * was recorded or the user is gone.
	 *
	 * @param string $state   Key prefix, such as `trashed`, `archived` or `frozen`.
	 * @param int    $time    Unix timestamp the state was entered, 0 if unknown.
	 * @param int    $user_id User who moved the document there, 0 if unknown.
	 * @return array<string, mixed>
	 */
	public static function lifecycle_details( string $state, int $time, int $user_id ): array {
		$user = get_userdata( $user_id );

		return array(
			"{$state}_at" => $time > 0 ? gmdate( 'c', $time ) : '',
			"{$state}_by" => $user instanceof WP_User
				? array(
					'id'   => (int) $user->ID,
					'name' => $user->display_name,
				)
				: null,
		);
	}

	private function format_gmt_date( string $mysql_gmt ): string {
		$timestamp = strtotime( $mysql_gmt . ' UTC' );
		return false === $timestamp ? '' : gmdate( 'c', $timestamp );
	}

	/**
	 * Whether a document status keeps it live: neither archived nor in the
	 * trash. A row lives in the collections whose status is live.
	 *
	 * @param string $status Post status.
	 */
	public static function is_live_status( string $status ): bool {
		return ! in_array( $status, array( self::STATUS_ARCHIVED, self::STATUS_TRASH ), true );
	}

	/**
	 * A row lives only in its collections, so it can't be left without one.
	 */
	public static function membership_empty_error(): WP_Error {
		return new WP_Error(
			'cortext_membership_empty',
			__( 'This document lives only in its collections, so it needs at least one trait.', 'cortext' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * Derives the document kind label from state for internal branching.
	 * Returns null when the post does not opt into the `cortext-document`
	 * trait. Not part of the wire shape; consumers derive UI copy from the
	 * loaded record's capabilities.
	 *
	 * @param WP_Post $post Document post.
	 */
	public static function kind_for_document( WP_Post $post ): ?string {
		if ( ! post_type_supports( $post->post_type, 'cortext-document' ) ) {
			return null;
		}
		if ( Document::is_collection_post( $post ) ) {
			return self::KIND_COLLECTION;
		}
		if ( ! DocumentPlacement::is_in_tree( (int) $post->ID ) ) {
			return self::KIND_ROW;
		}
		return self::KIND_PAGE;
	}

	/**
	 * Workspace path for any document: `<slug>-<id>`, or `<id>` for fresh
	 * drafts with no `post_name`. Mirrors `computeDocumentUri` on the JS side.
	 *
	 * @param WP_Post $post Document post.
	 */
	private function path_for( WP_Post $post ): string {
		$slug = trim( (string) $post->post_name );
		return '' === $slug ? (string) $post->ID : "{$slug}-{$post->ID}";
	}

	/**
	 * Returns the most specific live collection a document belongs to, for
	 * callers that need a single one. Callers that need every collection use
	 * `find_live_traits_for_document`, or `find_traits_for_document` to
	 * include retired memberships kept for restore.
	 *
	 * @param WP_Post $document Row document post.
	 */
	public function find_trait_for_document( WP_Post $document ): ?WP_Post {
		$document_id = (int) $document->ID;
		if ( array_key_exists( $document_id, $this->trait_cache ) ) {
			$cached = $this->trait_cache[ $document_id ];
			if ( $cached instanceof WP_Post ) {
				$fresh = get_post( $cached->ID );
				if ( $fresh instanceof WP_Post && self::is_live_status( $fresh->post_status ) ) {
					return $fresh;
				}
			}
			unset( $this->trait_cache[ $document_id ] );
		}

		$live_traits = $this->find_live_traits_for_document( $document );
		$trait       = $live_traits[0] ?? null;

		$this->trait_cache[ $document_id ] = $trait;
		return $trait;
	}

	/**
	 * Returns every collection (trait) document a row is a member of, most
	 * specific first: a collection comes after every one that is a kind of it.
	 * A row can carry several `crtxt_trait` terms; `find_trait_for_document`
	 * returns the first of these as the source collection. Terms whose mirror
	 * document no longer exists or is no longer a collection are skipped.
	 *
	 * @param WP_Post $document Row document post.
	 * @return WP_Post[]
	 */
	public function find_traits_for_document( WP_Post $document ): array {
		$terms = get_the_terms( (int) $document->ID, TraitTaxonomy::TAXONOMY );
		if ( ! is_array( $terms ) || count( $terms ) === 0 ) {
			return array();
		}

		$collections = array();
		foreach ( $terms as $term ) {
			$trait_id = TraitTaxonomy::trait_id_from_slug( (string) $term->slug );
			if ( $trait_id < 1 ) {
				continue;
			}
			$candidate = get_post( $trait_id );
			if (
				$candidate instanceof WP_Post
				&& Document::POST_TYPE === $candidate->post_type
				&& Document::is_collection( $trait_id )
			) {
				$collections[ $trait_id ] = $candidate;
			}
		}
		if ( count( $collections ) < 2 ) {
			return array_values( $collections );
		}

		return array_map(
			static fn( int $trait_id ): WP_Post => $collections[ $trait_id ],
			TraitHierarchy::specific_first( array_keys( $collections ) )
		);
	}

	/**
	 * Returns the row's live collection memberships: those neither archived
	 * nor in the trash. Full membership lookup keeps retired collections so
	 * their cascades can restore shared rows; source selection ignores them.
	 *
	 * @param WP_Post $document Row document post.
	 * @return WP_Post[]
	 */
	public function find_live_traits_for_document( WP_Post $document ): array {
		return array_values(
			array_filter(
				$this->find_traits_for_document( $document ),
				static fn( WP_Post $collection ): bool => self::is_live_status( $collection->post_status )
			)
		);
	}

	/**
	 * Returns the collections whose properties a document shows. A document
	 * that still lives somewhere shows only its live collections; a row retired
	 * together with all of its collections keeps showing them, read-only. A
	 * page in the tree lives there on its own, so it never shows a retired one.
	 *
	 * @param WP_Post $document Document post.
	 * @return WP_Post[]
	 */
	public function find_visible_traits_for_document( WP_Post $document ): array {
		$live = $this->find_live_traits_for_document( $document );
		if ( count( $live ) > 0 || DocumentPlacement::is_in_tree( (int) $document->ID ) ) {
			return $live;
		}
		return $this->find_traits_for_document( $document );
	}

	/**
	 * Collection ids a document currently belongs to. Thin wrapper over
	 * `find_traits_for_document` for callers that only need the ids (membership
	 * diffs, sidecar cleanup).
	 *
	 * @param int $document_id Document id.
	 * @return int[]
	 */
	public function membership_ids( int $document_id ): array {
		$post = get_post( $document_id );
		if ( ! $post instanceof WP_Post || Document::POST_TYPE !== $post->post_type ) {
			return array();
		}
		return array_map(
			static fn( WP_Post $collection ): int => (int) $collection->ID,
			$this->find_traits_for_document( $post )
		);
	}

	/**
	 * Formatted `{id,title,path,icon,singular_name,active,readable,implied_by}`
	 * summaries for every collection a document belongs to. The traits REST
	 * endpoint and the membership chips render this. `active` is false for
	 * memberships whose collection is archived or in the trash: those stay in
	 * the set so restore keeps working, but a row that lives elsewhere does
	 * not show or write their fields. A collection the current user cannot read is listed with
	 * its id and flags only (`readable` false), so a write can keep the
	 * membership without learning what the collection is. `implied_by` lists
	 * the document's collections that are a kind of this one, which is why it
	 * can't be removed on its own.
	 *
	 * @param int $document_id Document id.
	 * @return array<int,array<string,mixed>>
	 */
	public function get_memberships( int $document_id ): array {
		$post = get_post( $document_id );
		if ( ! $post instanceof WP_Post || Document::POST_TYPE !== $post->post_type ) {
			return array();
		}
		$collections    = $this->find_traits_for_document( $post );
		$collection_ids = array_map(
			static fn( WP_Post $collection ): int => (int) $collection->ID,
			$collections
		);
		return array_map(
			function ( WP_Post $collection ) use ( $collection_ids ): array {
				$summary               = $this->membership_summary( $collection );
				$summary['implied_by'] = TraitHierarchy::implied_by( (int) $collection->ID, $collection_ids );
				return $summary;
			},
			$collections
		);
	}

	/**
	 * Formatted `{id,title,path,icon,singular_name,active,readable}` summaries of the
	 * collections the given one is directly a kind of.
	 *
	 * @param int $collection_id Collection document id.
	 * @return array<int,array<string,mixed>>
	 */
	public function get_kind_of( int $collection_id ): array {
		return array_map(
			fn( int $parent_id ): array => $this->membership_summary( get_post( $parent_id ) ),
			TraitHierarchy::parents( $collection_id )
		);
	}

	/**
	 * Summary of a collection for the current user: its details when they can
	 * read it, its id alone when they can't, and the `active` and `readable`
	 * flags either way.
	 *
	 * @param WP_Post $collection Collection document post.
	 * @return array<string,mixed>
	 */
	private function membership_summary( WP_Post $collection ): array {
		$readable = current_user_can( 'read_post', $collection->ID );
		$summary  = $readable
			? $this->format_collection_summary( $collection )
			: array( 'id' => (int) $collection->ID );

		$summary['active']   = self::is_live_status( $collection->post_status );
		$summary['readable'] = $readable;
		return $summary;
	}

	/**
	 * Brings a collection's documents into the collections it is a kind of.
	 * Takes up to `$limit` documents that are still missing them, in any
	 * status, so a trashed or archived document is already complete when it
	 * comes back. Locked documents join too: a lock stops people from editing
	 * a document, and this only keeps its traits in line with its collection.
	 * The documents left are found again on the next call, so the work can
	 * stop anywhere and pick up later. A limit of 0 only counts.
	 *
	 * @param int $collection_id Collection whose documents to bring along.
	 * @param int $limit         Most documents to handle in this call.
	 * @return int|WP_Error Documents still missing those collections.
	 */
	public function close_memberships( int $collection_id, int $limit ): int|WP_Error {
		$parent_term_ids = array_map(
			array( TraitTaxonomy::class, 'term_id_for_trait' ),
			TraitHierarchy::parents( $collection_id )
		);
		if ( count( $parent_term_ids ) === 0 ) {
			return 0;
		}

		$query = new WP_Query(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => self::ALL_STATUSES,
				'fields'         => 'ids',
				'posts_per_page' => max( 1, $limit ),
				'orderby'        => 'ID',
				'order'          => 'ASC',
				'tax_query'      => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
					array(
						'taxonomy' => TraitTaxonomy::TAXONOMY,
						'field'    => 'term_id',
						'terms'    => array( TraitTaxonomy::term_id_for_trait( $collection_id ) ),
					),
					array(
						'taxonomy' => TraitTaxonomy::TAXONOMY,
						'field'    => 'term_id',
						'terms'    => $parent_term_ids,
						'operator' => 'NOT IN',
					),
				),
			)
		);

		$document_ids = array_slice( array_map( 'intval', $query->posts ), 0, $limit );
		foreach ( $document_ids as $document_id ) {
			$changed = $this->change_memberships( $document_id, $this->membership_ids( $document_id ) );
			if ( $changed instanceof WP_Error ) {
				return $changed;
			}
		}

		return (int) $query->found_posts - count( $document_ids );
	}

	/**
	 * Replaces a document's collection memberships with the given set, letting a
	 * row belong to several collections at once. Each id must be a
	 * collection (resolve a mirror term); unknown or non-collection ids abort the
	 * whole write. Deduplicates and writes the full term set in one call, so the
	 * manual-order append hook only fires for genuinely new memberships. An empty
	 * set removes every membership, which only a document in the page tree can
	 * do: a row keeps at least one.
	 *
	 * The document also joins every collection the given ones are a kind of
	 * (see `TraitHierarchy`), whatever state that collection is in: a
	 * membership in an archived or trashed collection stays hidden until the
	 * collection comes back.
	 *
	 * @param int   $document_id    Row document id.
	 * @param int[] $collection_ids Collections the document should belong to.
	 * @return int[]|WP_Error Collection ids the document ends up in, including the ones the given set brought along.
	 */
	public function set_memberships( int $document_id, array $collection_ids ): array|WP_Error {
		$post = get_post( $document_id );
		if ( ! $post instanceof WP_Post || Document::POST_TYPE !== $post->post_type ) {
			return new WP_Error(
				'cortext_document_not_found',
				__( 'Document not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		$current_ids = $this->membership_ids( $document_id );
		$requested   = array_filter(
			array_map( 'intval', $collection_ids ),
			static fn( int $collection_id ): bool => $collection_id > 0
		);
		$resolved    = TraitHierarchy::closure( $requested );
		$term_ids    = array();
		foreach ( $resolved as $collection_id ) {
			$collection = get_post( $collection_id );
			$term_id    = TraitTaxonomy::term_id_for_trait( $collection_id );
			if (
				! $collection instanceof WP_Post
				|| (
					! self::is_live_status( $collection->post_status )
					&& ! in_array( $collection_id, $current_ids, true )
					&& in_array( $collection_id, $requested, true )
				)
				|| $term_id < 1
				|| ! Document::is_collection_post( $collection )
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
			$term_ids[] = $term_id;
		}

		if ( count( $term_ids ) === 0 && ! DocumentPlacement::is_in_tree( $document_id ) ) {
			return self::membership_empty_error();
		}

		$set = wp_set_object_terms( $document_id, $term_ids, TraitTaxonomy::TAXONOMY, false );
		if ( $set instanceof WP_Error ) {
			return $set;
		}

		unset( $this->trait_cache[ $document_id ] );
		return $resolved;
	}

	/**
	 * Replaces a document's memberships like `set_memberships()`, then brings
	 * its derived state in line for every collection it joined or left:
	 * relation links on other documents, formulas and the field-value index.
	 *
	 * @param int   $document_id    Document id.
	 * @param int[] $collection_ids Collections the document should belong to.
	 * @return int[]|WP_Error Collection ids the document ends up in.
	 */
	public function change_memberships( int $document_id, array $collection_ids ): array|WP_Error {
		$before = $this->membership_ids( $document_id );
		$after  = $this->set_memberships( $document_id, $collection_ids );
		if ( $after instanceof WP_Error ) {
			return $after;
		}

		$reconciler = new MembershipReconciler();
		foreach ( array_diff( $before, $after ) as $left_collection_id ) {
			$reconciler->left( $document_id, (int) $left_collection_id, $after );
		}
		foreach ( array_diff( $after, $before ) as $joined_collection_id ) {
			$reconciler->joined( $document_id, (int) $joined_collection_id );
		}

		return $after;
	}

	/**
	 * Formats a document into the `{id,title,path,icon,singular_name}` summary
	 * the shell renders as breadcrumb segments, trait headers and the Traits
	 * view, with its `color`. `icon` and `singular_name` are left out when the
	 * document has none.
	 *
	 * @param WP_Post $collection Document post, usually a collection.
	 * @return array<string,mixed>
	 */
	public function format_collection_summary( WP_Post $collection ): array {
		$summary = array(
			'id'    => (int) $collection->ID,
			'title' => $this->post_title( $collection ),
			'path'  => $this->path_for( $collection ),
			'color' => Document::collection_color( (int) $collection->ID ),
		);
		$icon    = (string) get_post_meta( $collection->ID, DocumentIdentity::META_KEY, true );
		if ( '' !== $icon ) {
			$summary['icon'] = $icon;
		}
		$singular_name = (string) get_post_meta( $collection->ID, Document::SINGULAR_NAME_META, true );
		if ( '' !== $singular_name ) {
			$summary['singular_name'] = $singular_name;
		}
		return $summary;
	}

	/**
	 * Resolves a document target by id and returns the shape used by
	 * Favorites, Recents, and Workspace Home. Those callers pass an id, and
	 * the documents service handles kind lookup, validation, and formatting
	 * in one place.
	 *
	 * @param int   $id   Target document id.
	 * @param array $opts {
	 *     Optional. Validation options.
	 *
	 *     @type bool $require_edit   Enforce `edit_post` capability. Defaults to true.
	 *     @type bool $include_tables Include the tables the document shows.
	 *     @type bool $include_parent_title Include the title of the page it's in.
	 * }
	 * @return array<string,mixed>|WP_Error
	 */
	public function format_target( int $id, array $opts = array() ) {
		$require_edit = ! array_key_exists( 'require_edit', $opts ) || (bool) $opts['require_edit'];

		if ( $id < 1 ) {
			return $this->invalid_target_error();
		}

		$post = get_post( $id );
		if ( ! $post instanceof WP_Post || self::STATUS_TRASH === $post->post_status ) {
			return $this->target_not_found_error();
		}

		$kind = self::kind_for_document( $post );
		if ( null === $kind ) {
			return $this->target_not_found_error();
		}
		if ( self::STATUS_ARCHIVED === $post->post_status ) {
			return $this->target_hidden_error();
		}

		if ( self::KIND_ROW === $kind ) {
			$row_check = $this->validate_row_target( $post, $require_edit );
			if ( $row_check instanceof WP_Error ) {
				return $row_check;
			}
			$document = $this->format_document(
				$post,
				array( 'include_tables' => ! empty( $opts['include_tables'] ) )
			);
			return $document ?? $this->target_not_found_error();
		}

		if ( $require_edit && ! current_user_can( 'edit_post', $id ) ) {
			return $this->target_forbidden_error();
		}

		$target = array(
			'id'    => $id,
			'title' => $this->post_title( $post ),
			'path'  => $this->path_for( $post ),
		);

		if ( ! empty( $opts['include_parent_title'] ) ) {
			$target += $this->parent_title_entry( $post );
		}

		$icon = (string) get_post_meta( $id, DocumentIdentity::META_KEY, true );
		if ( '' !== $icon ) {
			$target['icon'] = $icon;
		}

		if ( ! empty( $opts['include_tables'] ) ) {
			$tables = $this->preview_tables( $post );
			if ( count( $tables ) > 0 ) {
				$target['tables'] = $tables;
			}
		}

		return $target;
	}

	/**
	 * Checks that a row can be a Favorites, Recents or Home target. The row
	 * needs a live collection to be reachable. With `$require_edit`, the user
	 * must be able to edit the row and at least one of its live collections.
	 *
	 * @param WP_Post $row          Row document post.
	 * @param bool    $require_edit Enforce `edit_post` on the row and on one of
	 *                              its live collections.
	 */
	private function validate_row_target( WP_Post $row, bool $require_edit ): ?WP_Error {
		// A shared row stays reachable through any live collection. Without one,
		// an archived collection hides it and a trashed one makes it unreachable.
		$live_collections = $this->find_live_traits_for_document( $row );
		if ( count( $live_collections ) === 0 ) {
			foreach ( $this->find_traits_for_document( $row ) as $collection ) {
				if ( self::STATUS_ARCHIVED === $collection->post_status ) {
					return $this->target_hidden_error();
				}
			}
			return $this->target_not_found_error();
		}

		if ( ! $require_edit ) {
			return null;
		}
		if ( ! current_user_can( 'edit_post', $row->ID ) ) {
			return $this->target_forbidden_error();
		}
		foreach ( $live_collections as $collection ) {
			if ( current_user_can( 'edit_post', $collection->ID ) ) {
				return null;
			}
		}

		return $this->target_forbidden_error();
	}

	private function invalid_target_error(): WP_Error {
		return new WP_Error(
			'cortext_document_target_invalid',
			__( 'Target document is invalid.', 'cortext' ),
			array( 'status' => 400 )
		);
	}

	private function target_not_found_error(): WP_Error {
		return new WP_Error(
			'cortext_document_target_not_found',
			__( 'Target document was not found.', 'cortext' ),
			array( 'status' => 404 )
		);
	}

	private function target_hidden_error(): WP_Error {
		return new WP_Error(
			'cortext_document_target_hidden',
			__( 'Target document is hidden.', 'cortext' ),
			array( 'status' => 404 )
		);
	}

	private function target_forbidden_error(): WP_Error {
		return new WP_Error(
			'cortext_document_target_forbidden',
			__( 'You are not allowed to use this document target.', 'cortext' ),
			array( 'status' => 403 )
		);
	}

	/**
	 * A document's title as people see it, with a name when it has none.
	 *
	 * @param WP_Post $post Document.
	 */
	public function post_title( WP_Post $post ): string {
		$title = trim( $post->post_title );
		return '' === $title ? __( '(untitled)', 'cortext' ) : $title;
	}

	/**
	 * The tables a document shows at its top level, so the command palette
	 * can ask for their rows before the content arrives: each one's
	 * collection and, for a collection shown on another document, the views
	 * its block keeps. A collection's own table keeps its views with the
	 * collection.
	 *
	 * @param WP_Post $post Document post.
	 * @return array<int,array<string,mixed>>
	 */
	private function preview_tables( WP_Post $post ): array {
		if ( ! has_block( DataView::BLOCK_NAME, $post ) ) {
			return array();
		}

		$tables = array();
		foreach ( parse_blocks( $post->post_content ) as $block ) {
			$collection_id = (int) ( $block['attrs']['collectionId'] ?? 0 );
			if ( DataView::BLOCK_NAME !== $block['blockName'] || $collection_id < 1 ) {
				continue;
			}

			$table = array( 'collectionId' => $collection_id );
			if ( $collection_id !== $post->ID ) {
				$table += array_intersect_key(
					$block['attrs'],
					array_flip( array( 'view_list', 'default_view', 'default_layouts', 'view' ) )
				);
			}
			$tables[] = $table;
			if ( count( $tables ) === self::MAX_PREVIEW_TABLES ) {
				break;
			}
		}
		return $tables;
	}

	/**
	 * How many words an excerpt keeps.
	 */
	private const EXCERPT_WORDS = 30;

	/**
	 * The saved markup a template's start keeps: links and spans, which carry
	 * its inline tokens (mentions of documents and people, property
	 * references) and inline formats like underline. Everything else reads
	 * as plain text.
	 */
	private const EXCERPT_TAGS = array(
		'a'    => array(
			'class'  => true,
			'data-*' => true,
		),
		'span' => array(
			'class'  => true,
			'style'  => true,
			'data-*' => true,
		),
	);

	/**
	 * Builds a short, plain-text excerpt for search results. Prefers the
	 * explicit `post_excerpt` when set; falls back to a trimmed version of
	 * `post_content` with blocks stripped.
	 *
	 * @param WP_Post $post Document post to summarise.
	 */
	private function build_excerpt( WP_Post $post ): string {
		$explicit = trim( (string) $post->post_excerpt );
		if ( '' !== $explicit ) {
			return wp_strip_all_tags( $explicit );
		}

		$content = (string) $post->post_content;
		if ( '' === trim( $content ) ) {
			return '';
		}

		$rendered = excerpt_remove_blocks( $content );
		$rendered = wp_strip_all_tags( $rendered );
		$rendered = preg_replace( '/\s+/', ' ', $rendered ?? '' );
		$rendered = trim( (string) $rendered );

		return wp_trim_words( $rendered, self::EXCERPT_WORDS, '…' );
	}

	/**
	 * How a template starts, with its inline tokens kept so a list can draw
	 * them as its editor does: mentions with their documents' and people's
	 * current names, and property references, its blanks, with their
	 * properties' current names. Links become spans, since the start is for
	 * reading and chips are styled by class. Safe to print as HTML.
	 *
	 * @param WP_Post $post Template post.
	 */
	public static function build_template_excerpt( WP_Post $post ): string {
		$content = (string) $post->post_content;
		if ( '' === trim( $content ) ) {
			return '';
		}

		// Clean what was saved first, then draw the tokens: the renderers'
		// markup is escaped, and keeps the styles their icons are drawn with.
		$html = wp_kses( excerpt_remove_blocks( $content ), self::EXCERPT_TAGS );
		$html = ( new MentionRenderer() )->refresh_mentions( $html );
		$html = ( new PropertyRenderer() )->with_names( $html );

		$links = new \WP_HTML_Tag_Processor( $html );
		while ( $links->next_tag( 'a' ) ) {
			foreach ( array( 'href', 'target', 'rel' ) as $attribute ) {
				$links->remove_attribute( $attribute );
			}
		}
		$html = (string) preg_replace( array( '#<a\b#i', '#</a>#i' ), array( '<span', '</span>' ), $links->get_updated_html() );
		$html = trim( (string) preg_replace( '/\s+/', ' ', $html ) );

		return self::trim_html_words( $html, self::EXCERPT_WORDS );
	}

	/**
	 * Keeps the first words of `$html`, counting only its text, and closes
	 * the tags a cut leaves open, like `wp_trim_words()` for markup.
	 *
	 * @param string $html  Markup with whitespace already collapsed.
	 * @param int    $limit Words to keep.
	 */
	private static function trim_html_words( string $html, int $limit ): string {
		$kept  = '';
		$words = 0;
		foreach ( preg_split( '/(<[^>]*>)/', $html, -1, PREG_SPLIT_DELIM_CAPTURE | PREG_SPLIT_NO_EMPTY ) as $part ) {
			if ( str_starts_with( $part, '<' ) ) {
				$kept .= $part;
				continue;
			}
			foreach ( preg_split( '/(\s+)/', $part, -1, PREG_SPLIT_DELIM_CAPTURE | PREG_SPLIT_NO_EMPTY ) as $piece ) {
				if ( '' !== trim( $piece ) ) {
					if ( $words === $limit ) {
						// A token that would open with no words left would
						// draw as an empty chip, so it goes.
						$kept = (string) preg_replace( '#(?:<span\b[^>]*>)+$#', '', rtrim( $kept ) );
						return force_balance_tags( rtrim( $kept ) ) . '…';
					}
					++$words;
				}
				$kept .= $piece;
			}
		}
		return $kept;
	}

	/**
	 * Returns a `posts_search` filter that reads a document's text instead of
	 * its markup, and also matches the text-like properties (text, email,
	 * url) of documents in collections. Null for an empty search.
	 *
	 * Without any such property in the workspace, the terms are the ones
	 * WordPress found, so quotes and excluded words keep working there.
	 *
	 * @param string $search      Trimmed search string.
	 * @param bool   $titles_only Whether to search only titles.
	 */
	private function build_search_filter( string $search, bool $titles_only ): ?callable {
		if ( '' === $search ) {
			return null;
		}

		if ( $titles_only ) {
			return static function () use ( $search ): string {
				global $wpdb;
				$sql = '';
				foreach ( (array) preg_split( '/\s+/', $search ) as $term ) {
					$sql .= $wpdb->prepare( " AND {$wpdb->posts}.post_title LIKE %s", '%' . $wpdb->esc_like( $term ) . '%' );
				}
				return $sql;
			};
		}

		$row_text_keys = $this->collect_row_text_keys();

		return function ( string $search_sql, WP_Query $wp_query ) use ( $search, $row_text_keys ): string {
			unset( $search_sql );
			if ( array() !== $row_text_keys ) {
				return $this->build_documents_search_sql( (array) preg_split( '/\s+/', $search ), $row_text_keys );
			}
			$terms    = (array) $wp_query->get( 'search_terms' );
			$excluded = array_filter( $terms, static fn( string $term ): bool => str_starts_with( $term, '-' ) );
			return $this->build_documents_search_sql(
				array_diff( $terms, $excluded ),
				array(),
				array_map( static fn( string $term ): string => substr( $term, 1 ), $excluded )
			);
		};
	}

	/**
	 * Collects the text-like field meta keys across every trait in the
	 * workspace. Returns the unique set of keys; trait-specific scoping is
	 * not required because the meta key encodes the field id.
	 *
	 * @return string[]
	 */
	private function collect_row_text_keys(): array {
		$keys   = array();
		$traits = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => array( 'publish', 'draft', 'private' ),
				'posts_per_page' => -1,
				'fields'         => 'ids',
				'meta_query'     => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
					array(
						'key'     => 'cortext_fields',
						'compare' => 'EXISTS',
					),
				),
			)
		);
		foreach ( $traits as $trait_id ) {
			$schema = $this->rows_filter_query->field_schema_for( (int) $trait_id );
			foreach ( $schema as $field ) {
				if ( empty( $field['system'] ) && FieldTypeRegistry::is_text_like( (string) $field['type'] ) ) {
					$keys[ (string) $field['key'] ] = true;
				}
			}
		}
		return array_keys( $keys );
	}

	/**
	 * Builds the SQL used by the documents endpoint instead of WP_Query's
	 * default search clause. Each search term must match somewhere. Pages
	 * and traits use title/excerpt/text; row documents can also use
	 * text-like trait field meta values.
	 *
	 * @param string[] $terms         Terms that must match.
	 * @param string[] $row_text_keys Text-like field meta keys.
	 * @param string[] $excluded      Terms that must not.
	 */
	private function build_documents_search_sql( array $terms, array $row_text_keys, array $excluded = array() ): string {
		$clauses = array();
		foreach ( $terms as $term ) {
			$clauses[] = $this->search_term_sql( $term, $row_text_keys );
		}
		foreach ( $excluded as $term ) {
			// Null when a document has no text to compare, which isn't a match.
			$clauses[] = 'NOT COALESCE( ' . $this->search_term_sql( $term, $row_text_keys ) . ', 0 )';
		}

		return array() === $clauses ? '' : ' AND ( ' . implode( ' AND ', $clauses ) . ' )';
	}

	/**
	 * SQL for documents where a term matches somewhere.
	 *
	 * @param string   $term          Search term.
	 * @param string[] $row_text_keys Text-like field meta keys.
	 */
	private function search_term_sql( string $term, array $row_text_keys ): string {
		global $wpdb;

		$like = '%' . $wpdb->esc_like( $term ) . '%';
		// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
		$branches = array(
			$wpdb->prepare( "{$wpdb->posts}.post_title LIKE %s OR {$wpdb->posts}.post_excerpt LIKE %s", $like, $like ),
			$this->search_text->matches( $like ),
		);
		// phpcs:enable

		$meta_sql = array() === $row_text_keys ? '' : $this->rows_filter_query->meta_search_sql( $row_text_keys, $like );
		if ( '' !== $meta_sql ) {
			$branches[] = $meta_sql;
		}

		return '( ' . implode( ' OR ', $branches ) . ' )';
	}

	/**
	 * Returns a `posts_search_orderby` filter that ranks documents by where
	 * the query lives in them, newest first within a rank and by id after
	 * that, so pages never overlap. WordPress appends its own `post_date`
	 * order after this one, which changes nothing.
	 *
	 * @param string $search      Trimmed search string.
	 * @param bool   $titles_only Whether to search only titles.
	 */
	private function build_search_orderby_filter( string $search, bool $titles_only ): ?callable {
		if ( '' === $search ) {
			return null;
		}

		return function (
			string $search_orderby,
			WP_Query $wp_query
		) use (
			$search,
			$titles_only
): string {
			unset( $wp_query, $search_orderby );

			global $wpdb;
			$like_prefix   = $wpdb->esc_like( $search ) . '%';
			$like_anywhere = '%' . $wpdb->esc_like( $search ) . '%';
			$in_text       = $titles_only ? '1 = 0' : $this->search_text->matches( $like_anywhere );

			// phpcs:disable WordPress.DB.PreparedSQL.InterpolatedNotPrepared
			return $wpdb->prepare(
				"(CASE
					WHEN {$wpdb->posts}.post_title LIKE %s THEN 1
					WHEN {$wpdb->posts}.post_title LIKE %s THEN 2
					WHEN {$wpdb->posts}.post_excerpt LIKE %s THEN 3
					WHEN {$in_text} THEN 4
					ELSE 5
				END), {$wpdb->posts}.post_date DESC, {$wpdb->posts}.ID DESC",
				$like_prefix,
				$like_anywhere,
				$like_anywhere
			);
			// phpcs:enable
		};
	}
}
