<?php
/**
 * Provides shared traversal for document status cascades.
 *
 * Cascades follow two relationships:
 *   - Children follow their immediate `post_parent`, and sub-items follow
 *     the document a collection's parent property points them at. A
 *     sub-item that is a page in the tree has its own place, so it stays
 *     put; any other sub-item follows, whatever else it belongs to.
 *   - Rows follow the collection whose trait term tags them. A page in the
 *     tree that carries the trait has its own place, so it stays put.
 *
 * Callers provide the statuses, marker keys, and transition callback. This
 * class handles marker lookups and walks descendants.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Relations;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Post;

final class DocumentCascade {

	/**
	 * Documents whose cascade is running, by ID. They can still have an active
	 * status, so a row that contains its own collection would come up again.
	 *
	 * @var array<int,true>
	 */
	private array $moving = array();

	/**
	 * Creates a cascade for one target status.
	 *
	 * @param string[] $active_statuses       Statuses eligible for the cascade.
	 * @param string   $target_status         Status to move documents into.
	 * @param string   $parent_marker_meta    Meta key that links a child to its parent.
	 * @param string   $collection_marker_meta Meta key that links a row to its collection.
	 */
	public function __construct(
		private array $active_statuses,
		private string $target_status,
		private string $parent_marker_meta,
		private string $collection_marker_meta
	) {}

	/**
	 * Moves a document's active children and rows to the target status. Skips
	 * the ones already on their way there, further up the same cascade.
	 *
	 * @param int           $post_id    Document whose children and rows should move.
	 * @param callable      $transition Moves each child or row. Returns false to
	 *                                  leave it and the rest for later.
	 * @param callable|null $keep_row   Returns true for a row that should stay
	 *                                  put, given the row and collection IDs
	 *                                  and the documents that are leaving, as
	 *                                  keys.
	 */
	public function cascade( int $post_id, callable $transition, ?callable $keep_row = null ): void {
		if ( Document::POST_TYPE !== get_post_type( $post_id ) ) {
			return;
		}

		$this->moving[ $post_id ] = true;
		try {
			foreach ( $this->active_child_ids( $post_id ) as $child_id ) {
				if ( isset( $this->moving[ $child_id ] ) ) {
					continue;
				}
				update_post_meta( $child_id, $this->parent_marker_meta, $post_id );
				if ( false === $transition( $child_id ) ) {
					return;
				}
			}

			if ( Document::is_collection( $post_id ) ) {
				foreach ( $this->active_row_ids( $post_id ) as $row_id ) {
					if (
						isset( $this->moving[ $row_id ] )
						|| ( null !== $keep_row && $keep_row( $row_id, $post_id, $this->moving ) )
					) {
						continue;
					}
					update_post_meta( $row_id, $this->collection_marker_meta, $post_id );
					if ( false === $transition( $row_id ) ) {
						return;
					}
				}
			}
		} finally {
			unset( $this->moving[ $post_id ] );
		}
	}

	/** Whether a cascade is running, so the next document moves because of it. */
	public function is_running(): bool {
		return array() !== $this->moving;
	}

	/**
	 * Finds every active descendant a cascade from this document would move.
	 *
	 * @param int           $root_id  Root document ID.
	 * @param callable|null $keep_row Returns true for a row that would stay put,
	 *                                given the row and collection IDs and the
	 *                                documents that are leaving, as keys.
	 * @return int[] Active descendant IDs, excluding the root.
	 */
	public function candidates_for_cascade( int $root_id, ?callable $keep_row = null ): array {
		if ( Document::POST_TYPE !== get_post_type( $root_id ) ) {
			return array();
		}

		$collected = array();
		$seen      = array( $root_id => true );
		$frontier  = array( $root_id );

		while ( ! empty( $frontier ) ) {
			$next = array();
			foreach ( $frontier as $current ) {
				$candidates = $this->active_child_ids( $current );
				if ( Document::is_collection( $current ) ) {
					$row_ids = $this->active_row_ids( $current );
					if ( null !== $keep_row ) {
						$row_ids = array_values(
							array_filter(
								$row_ids,
								static fn( int $row_id ): bool => ! $keep_row( $row_id, $current, $seen )
							)
						);
					}
					$candidates = array_merge( $candidates, $row_ids );
				}

				foreach ( $candidates as $candidate_id ) {
					if ( isset( $seen[ $candidate_id ] ) ) {
						continue;
					}
					$seen[ $candidate_id ] = true;
					$collected[]           = $candidate_id;
					$next[]                = $candidate_id;
				}
			}
			$frontier = $next;
		}

		return $collected;
	}

	/**
	 * Restores the children and rows marked by this document.
	 *
	 * @param int      $post_id               Document whose children and rows should be restored.
	 * @param callable $transition            Restores each marked child or row.
	 * @param bool     $any_collection_marker Also restore rows a different
	 *                                        collection's cascade moved. Rows that
	 *                                        belong to several collections come
	 *                                        back when any of them is restored.
	 */
	public function restore( int $post_id, callable $transition, bool $any_collection_marker = false ): void {
		if ( Document::POST_TYPE !== get_post_type( $post_id ) ) {
			return;
		}

		$this->forget_markers( $post_id );
		$this->restore_inner( $post_id, $transition, $any_collection_marker );
	}

	/**
	 * Clears a restored document's own markers, so a later ancestor restore
	 * can't pull it through the cascade again.
	 *
	 * @param int $post_id Restored document.
	 */
	public function forget_markers( int $post_id ): void {
		delete_post_meta( $post_id, $this->parent_marker_meta );
		delete_post_meta( $post_id, $this->collection_marker_meta );
	}

	/**
	 * Restores the children and rows marked by this document, and leaves the
	 * document as it is.
	 *
	 * @param int      $post_id               Document whose children and rows should be restored.
	 * @param callable $transition            Restores each one. Returns false to
	 *                                        leave it and the rest for later.
	 * @param bool     $any_collection_marker See `restore()`.
	 */
	public function restore_inner( int $post_id, callable $transition, bool $any_collection_marker ): void {
		foreach ( $this->children_marked_by( $post_id ) as $child_id ) {
			if ( false === $transition( $child_id ) ) {
				return;
			}
			delete_post_meta( $child_id, $this->parent_marker_meta );
		}

		if ( Document::is_collection( $post_id ) ) {
			$row_ids = $any_collection_marker
				? $this->rows_moved_by_any_collection( $post_id )
				: $this->rows_marked_by( $post_id );
			foreach ( $row_ids as $row_id ) {
				if ( false === $transition( $row_id ) ) {
					return;
				}
				delete_post_meta( $row_id, $this->collection_marker_meta );
			}
		}
	}

	/**
	 * Finds all marked descendants below a document.
	 *
	 * @param int           $root_id               Root document ID.
	 * @param callable|null $skip_row              Returns true for a row to leave
	 *                                             out, given the row and collection IDs.
	 * @param bool          $any_collection_marker Walk rows any collection's
	 *                                             cascade moved, as `restore()` does.
	 * @return int[] Descendant IDs, excluding the root.
	 */
	public function descendants_for_root( int $root_id, ?callable $skip_row = null, bool $any_collection_marker = false ): array {
		if ( Document::POST_TYPE !== get_post_type( $root_id ) ) {
			return array();
		}

		$collected = array();
		$seen      = array( $root_id => true );
		$frontier  = array( $root_id );

		while ( ! empty( $frontier ) ) {
			$next = array();
			foreach ( $frontier as $current ) {
				foreach ( $this->children_marked_by( $current ) as $child_id ) {
					if ( isset( $seen[ $child_id ] ) ) {
						continue;
					}
					$seen[ $child_id ] = true;
					$collected[]       = $child_id;
					$next[]            = $child_id;
				}
				if ( Document::is_collection( $current ) ) {
					$row_ids = $any_collection_marker
						? $this->rows_moved_by_any_collection( $current )
						: $this->rows_marked_by( $current );
					foreach ( $row_ids as $row_id ) {
						if ( isset( $seen[ $row_id ] ) ) {
							continue;
						}
						if ( null !== $skip_row && $skip_row( $row_id, $current ) ) {
							continue;
						}
						$seen[ $row_id ] = true;
						$collected[]     = $row_id;
						$next[]          = $row_id;
					}
				}
			}
			$frontier = $next;
		}

		return $collected;
	}

	/**
	 * Finds what restoring a document brings back: the rows and children any
	 * cascade moved, and the documents of `restore_loop()` with theirs.
	 *
	 * @param int $root_id Root document ID.
	 * @return int[] Document IDs, excluding the root.
	 */
	public function restore_candidates_for_root( int $root_id ): array {
		$candidates = $this->descendants_for_root( $root_id, null, true );
		foreach ( $this->restore_loop( $root_id ) as $held_id ) {
			$candidates = array_merge( $candidates, array( $held_id ), $this->descendants_for_root( $held_id, null, true ) );
		}

		return array_values( array_diff( array_unique( $candidates ), array( $root_id ) ) );
	}

	/**
	 * Documents in the target status that wait for this one to be restored
	 * while it waits for them, like a row and its only collection when the
	 * collection is inside the row. None can come back first, so they come
	 * back together.
	 *
	 * @param int $post_id Document about to be restored.
	 * @return int[] Ordered so each one's parent or collection comes before it,
	 *               starting from the restored document. Empty without a loop.
	 */
	public function restore_loop( int $post_id ): array {
		$held_by = array();
		$queue   = array( $post_id );
		while ( array() !== $queue ) {
			$current = array_shift( $queue );
			foreach ( $this->holding_containers( $current ) as $container_id ) {
				if ( $container_id === $post_id ) {
					$loop = array();
					while ( $current !== $post_id ) {
						$loop[]  = $current;
						$current = $held_by[ $current ];
					}
					return $loop;
				}
				if ( ! isset( $held_by[ $container_id ] ) ) {
					$held_by[ $container_id ] = $current;
					$queue[]                  = $container_id;
				}
			}
		}

		return array();
	}

	/**
	 * What keeps a document from being restored on its own: its parent in the
	 * target status or, outside the tree and with no live collection, its
	 * collections in that status.
	 *
	 * @param int $post_id Document ID.
	 * @return int[]
	 */
	public function holding_containers( int $post_id ): array {
		if ( DocumentPlacement::is_in_tree( $post_id ) ) {
			$parent_id = (int) wp_get_post_parent_id( $post_id );
			return $parent_id > 0 && get_post_status( $parent_id ) === $this->target_status
				? array( $parent_id )
				: array();
		}

		$holding = array();
		foreach ( self::other_memberships( $post_id, 0 ) as $collection_id ) {
			$status = (string) get_post_status( $collection_id );
			if ( Documents::is_live_status( $status ) ) {
				return array();
			}
			if ( $status === $this->target_status ) {
				$holding[] = $collection_id;
			}
		}
		return $holding;
	}

	/**
	 * Finds the documents carrying a collection's trait in any of the given
	 * statuses.
	 *
	 * @param int      $collection_id     Collection document ID.
	 * @param string[] $statuses          Statuses to include.
	 * @param bool     $outside_tree_only Leave out pages in the tree that carry the trait.
	 * @return int[]
	 */
	public function row_ids_for_collection( int $collection_id, array $statuses, bool $outside_tree_only = false ): array {
		$term_id = Relations::trait_term_id_for_collection( $collection_id );
		if ( $term_id < 1 ) {
			return array();
		}

		$args = array(
			'post_type'      => Document::POST_TYPE,
			'post_status'    => $statuses,
			'posts_per_page' => -1,
			'fields'         => 'ids',
			'no_found_rows'  => true,
			'tax_query'      => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
				array(
					'taxonomy' => TraitTaxonomy::TAXONOMY,
					'field'    => 'term_id',
					'terms'    => array( $term_id ),
				),
			),
		);
		if ( $outside_tree_only ) {
			$args['meta_query'] = array( DocumentPlacement::outside_tree_meta_clause() ); // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
		}

		return array_map( 'intval', get_posts( $args ) );
	}

	/**
	 * Valid collections a row belongs to other than `$collection_id`, in any
	 * status. Retired collections count because their membership is kept for
	 * restore; stale terms whose collection no longer exists do not.
	 *
	 * @param int $row_id        Row document ID.
	 * @param int $collection_id Collection being retired or deleted.
	 * @return int[]
	 */
	public static function other_memberships( int $row_id, int $collection_id ): array {
		$terms = wp_get_object_terms(
			$row_id,
			TraitTaxonomy::TAXONOMY,
			array( 'fields' => 'all' )
		);
		if ( ! is_array( $terms ) ) {
			return array();
		}

		$collection_ids = array();
		foreach ( $terms as $term ) {
			$other_id = TraitTaxonomy::trait_id_from_slug( (string) $term->slug );
			if ( $other_id < 1 || $other_id === $collection_id ) {
				continue;
			}
			$other = get_post( $other_id );
			if (
				$other instanceof WP_Post
				&& Document::POST_TYPE === $other->post_type
				&& Document::is_collection( $other_id )
			) {
				$collection_ids[ $other_id ] = true;
			}
		}

		return array_keys( $collection_ids );
	}

	/**
	 * Whether a row still lives in a collection other than `$collection_id`,
	 * one that is neither archived nor in the trash. Such a row stays where it
	 * is when `$collection_id` is archived, trashed, or deleted.
	 *
	 * @param int             $row_id        Row document ID.
	 * @param int             $collection_id Collection being retired or deleted.
	 * @param array<int,true> $leaving       Documents leaving in the same
	 *                                       cascade, by ID. They don't count,
	 *                                       even while their status is live.
	 */
	public static function has_other_live_membership( int $row_id, int $collection_id, array $leaving = array() ): bool {
		foreach ( self::other_memberships( $row_id, $collection_id ) as $other_id ) {
			if ( ! isset( $leaving[ $other_id ] ) && Documents::is_live_status( (string) get_post_status( $other_id ) ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Finds active children through `post_parent`, plus the active sub-items
	 * the document has in its collections that are not pages in the tree.
	 *
	 * @param int $parent_id Parent document ID.
	 * @return int[]
	 */
	private function active_child_ids( int $parent_id ): array {
		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_parent'    => $parent_id,
				'post_status'    => $this->active_statuses,
				'posts_per_page' => -1,
				'fields'         => 'ids',
				'no_found_rows'  => true,
				'orderby'        => 'ID',
				'order'          => 'ASC',
			)
		);

		$sub_item_ids = array_filter(
			SubItems::child_ids( $parent_id ),
			fn( int $id ): bool => in_array( get_post_status( $id ), $this->active_statuses, true )
				&& ! DocumentPlacement::is_in_tree( $id )
		);

		return array_values( array_unique( array_merge( array_map( 'intval', $ids ), $sub_item_ids ) ) );
	}

	/**
	 * Finds children in the target status marked by this parent.
	 *
	 * @param int $parent_id Parent ID stored in the marker.
	 * @return int[]
	 */
	private function children_marked_by( int $parent_id ): array {
		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => $this->target_status,
				'posts_per_page' => -1,
				'fields'         => 'ids',
				'no_found_rows'  => true,
				'meta_key'       => $this->parent_marker_meta, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
				'meta_value'     => (string) $parent_id,        // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
			)
		);

		return array_map( 'intval', $ids );
	}

	/**
	 * Finds active rows in a collection. Pages in the tree that carry its
	 * trait are left out: they don't follow the collection.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return int[]
	 */
	private function active_row_ids( int $collection_id ): array {
		return $this->row_ids_for_collection( $collection_id, $this->active_statuses, true );
	}

	/**
	 * Finds rows of this collection in the target status that any collection's
	 * cascade moved there. The marker can name another collection when a row
	 * belongs to several and they moved one after another.
	 *
	 * @param int $collection_id Collection document ID.
	 * @return int[]
	 */
	public function rows_moved_by_any_collection( int $collection_id ): array {
		return array_values(
			array_filter(
				$this->row_ids_for_collection( $collection_id, array( $this->target_status ) ),
				fn( int $row_id ): bool => (int) get_post_meta( $row_id, $this->collection_marker_meta, true ) > 0
			)
		);
	}

	/**
	 * Finds rows in the target status marked by this collection.
	 *
	 * @param int $collection_id Collection ID stored in the marker.
	 * @return int[]
	 */
	private function rows_marked_by( int $collection_id ): array {
		$term_id = Relations::trait_term_id_for_collection( $collection_id );
		if ( $term_id < 1 ) {
			return array();
		}

		$ids = get_posts(
			array(
				'post_type'      => Document::POST_TYPE,
				'post_status'    => $this->target_status,
				'posts_per_page' => -1,
				'fields'         => 'ids',
				'no_found_rows'  => true,
				'meta_key'       => $this->collection_marker_meta, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
				'meta_value'     => (string) $collection_id,       // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
				'tax_query'      => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
					array(
						'taxonomy' => TraitTaxonomy::TAXONOMY,
						'field'    => 'term_id',
						'terms'    => array( $term_id ),
					),
				),
			)
		);

		return array_map( 'intval', $ids );
	}
}
