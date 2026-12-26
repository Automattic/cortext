<?php
/**
 * Manual row order, scoped per collection.
 *
 * A row's position is stored in the `term_order` column of its `crtxt_trait`
 * relationship, so the same row can hold an independent order in every
 * collection it belongs to.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Formula\LiveValues;
use Cortext\PostType\Document;
use Cortext\Relations;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Error;
use WP_Post;

final class RowsManualOrder {

	private const SEED_META_KEY = '_cortext_manual_seeded';
	private const ORDER_STEP    = 100;

	public function is_seeded( int $collection_id ): bool {
		return '1' === (string) get_post_meta( $collection_id, self::SEED_META_KEY, true );
	}

	/**
	 * Moves a row between two neighboring rows.
	 *
	 * `before_id` is the row that should come after the moved row.
	 * `after_id` is the row that should come before the moved row.
	 *
	 * @param int        $collection_id Collection post ID.
	 * @param int        $row_id        Row post ID.
	 * @param int|null   $before_id     Next row ID, or null when moving to the end.
	 * @param int|null   $after_id      Previous row ID, or null when moving to the beginning.
	 * @param array|null $current_sort  Sort used to seed the collection, or null for the default order.
	 * @param bool       $right_next    With one neighbor, whether the row goes right next to it. Rows the caller doesn't know about, on another page, stay past it.
	 * @return array{row_id:int,menu_order:int,previous_order:int,reseeded:bool,manual_seeded:bool}|WP_Error `previous_order` puts the row back with `put_back()`.
	 */
	public function move_row(
		int $collection_id,
		int $row_id,
		?int $before_id,
		?int $after_id,
		?array $current_sort,
		bool $right_next = false
	): array|WP_Error {
		if ( null === $before_id && null === $after_id ) {
			return new WP_Error(
				'cortext_reorder_neighbor_required',
				__( 'Choose a position for the document.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		if ( $before_id === $row_id || $after_id === $row_id ) {
			return new WP_Error(
				'cortext_reorder_invalid_neighbor',
				__( 'A document can\'t be moved next to itself.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		$row = $this->movable_row( $collection_id, $row_id );
		if ( is_wp_error( $row ) ) {
			return $row;
		}
		$tt_id = TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id );

		$neighbor_archived = __( 'Unarchive the neighboring document before moving another one next to it.', 'cortext' );
		$neighbor_in_trash = __( 'Restore the neighboring document from Trash before moving another one next to it.', 'cortext' );
		$before            = null === $before_id ? null : $this->row_in_collection( $before_id, $collection_id, 'cortext_reorder_neighbor_hidden', $neighbor_archived, $neighbor_in_trash );
		if ( is_wp_error( $before ) ) {
			return $before;
		}
		$after = null === $after_id ? null : $this->row_in_collection( $after_id, $collection_id, 'cortext_reorder_neighbor_hidden', $neighbor_archived, $neighbor_in_trash );
		if ( is_wp_error( $after ) ) {
			return $after;
		}

		$manual_seeded = false;
		$reseeded      = false;
		$is_seeded     = $this->is_seeded( $collection_id );
		if ( ! $is_seeded || $this->should_seed_from_current_sort( $current_sort ) ) {
			$seeded = $this->seed_collection( $collection_id, $current_sort );
			if ( is_wp_error( $seeded ) ) {
				return $seeded;
			}
			$manual_seeded = ! $is_seeded;
			$reseeded      = true;
		}

		if ( $right_next && null === $before_id ) {
			$before_id = TraitTaxonomy::adjacent_member_id( $tt_id, (int) $after_id, true, $row->ID );
		} elseif ( $right_next && null === $after_id ) {
			$after_id = TraitTaxonomy::adjacent_member_id( $tt_id, $before_id, false, $row->ID );
		}

		$before_order = null === $before_id ? null : TraitTaxonomy::member_order( $before_id, $tt_id );
		$after_order  = null === $after_id ? null : TraitTaxonomy::member_order( $after_id, $tt_id );

		if ( null !== $before_order && null !== $after_order && $before_order < $after_order ) {
			return $this->invalid_neighbors_error();
		}

		// Neighbors that share a position (a row restored onto a slot another
		// row took meanwhile) or sit too close get renumbered first. Lists
		// break position ties by ID, and so does densify, so the renumbered
		// order matches what the user saw.
		if ( null !== $before_order && null !== $after_order && ( $before_order - $after_order ) < 2 ) {
			$densified = $this->densify( $collection_id );
			if ( is_wp_error( $densified ) ) {
				return $densified;
			}
			$reseeded = true;

			$before_order = null === $before_id ? null : TraitTaxonomy::member_order( $before_id, $tt_id );
			$after_order  = null === $after_id ? null : TraitTaxonomy::member_order( $after_id, $tt_id );
			if ( $before_order <= $after_order ) {
				return $this->invalid_neighbors_error();
			}
		}

		$previous_order = TraitTaxonomy::member_order( $row->ID, $tt_id );
		$menu_order     = $this->menu_order_between( $before_order, $after_order );
		$updated        = $this->set_row_order( $row->ID, $tt_id, $menu_order );
		if ( is_wp_error( $updated ) ) {
			return $updated;
		}

		return array(
			'row_id'         => $row->ID,
			'menu_order'     => $menu_order,
			'previous_order' => $previous_order,
			'reseeded'       => $reseeded,
			'manual_seeded'  => $manual_seeded || $this->is_seeded( $collection_id ),
		);
	}

	/**
	 * Moves a row after every other row of the collection, which is also after
	 * its siblings. No other row changes.
	 *
	 * @param int $collection_id Collection post ID.
	 * @param int $row_id        Row post ID, already checked with `movable_row()`.
	 * @return array{row_id:int,menu_order:int,previous_order:int,reseeded:bool,manual_seeded:bool}|WP_Error
	 */
	public function move_row_to_end( int $collection_id, int $row_id ): array|WP_Error {
		$tt_id          = TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id );
		$previous_order = TraitTaxonomy::member_order( $row_id, $tt_id );
		$menu_order     = TraitTaxonomy::max_member_order( $tt_id, $row_id ) + self::ORDER_STEP;
		$updated        = $this->set_row_order( $row_id, $tt_id, $menu_order );
		if ( is_wp_error( $updated ) ) {
			return $updated;
		}

		return array(
			'row_id'         => $row_id,
			'menu_order'     => $menu_order,
			'previous_order' => $previous_order,
			'reseeded'       => false,
			'manual_seeded'  => $this->is_seeded( $collection_id ),
		);
	}

	/**
	 * Undoes the last move of a row.
	 *
	 * @param int $collection_id  Collection post ID.
	 * @param int $row_id         Row post ID.
	 * @param int $previous_order The move's `previous_order`.
	 */
	public function put_back( int $collection_id, int $row_id, int $previous_order ): void {
		$this->set_row_order( $row_id, TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id ), $previous_order );
	}

	/**
	 * Returns the row when it can be moved: it's in the collection, and
	 * neither of them is archived or in Trash.
	 *
	 * @param int $collection_id Collection post ID.
	 * @param int $row_id        Row post ID.
	 */
	public function movable_row( int $collection_id, int $row_id ): WP_Post|WP_Error {
		$tt_id = $this->trait_tt_id( $collection_id );
		if ( is_wp_error( $tt_id ) ) {
			return $tt_id;
		}

		$hidden_collection = $this->hidden_error(
			get_post( $collection_id ),
			'cortext_reorder_collection_hidden',
			__( 'Unarchive this collection before reordering its documents.', 'cortext' ),
			__( 'Restore this collection from Trash before reordering its documents.', 'cortext' )
		);
		if ( $hidden_collection instanceof WP_Error ) {
			return $hidden_collection;
		}

		return $this->row_in_collection(
			$row_id,
			$collection_id,
			'cortext_reorder_row_hidden',
			__( 'Unarchive this document before moving it.', 'cortext' ),
			__( 'Restore this document from Trash before moving it.', 'cortext' )
		);
	}

	/**
	 * Copies the current server order into the collection's term_order.
	 *
	 * @param int        $collection_id Collection post ID.
	 * @param array|null $current_sort  Sort object from the current view, or null for default ordering.
	 * @return bool|WP_Error
	 */
	public function seed_collection( int $collection_id, ?array $current_sort ): bool|WP_Error {
		$tt_id = $this->trait_tt_id( $collection_id );
		if ( is_wp_error( $tt_id ) ) {
			return $tt_id;
		}

		$row_ids = $this->row_ids_for_sort( $collection_id, $current_sort );
		if ( is_wp_error( $row_ids ) ) {
			return $row_ids;
		}

		$order = self::ORDER_STEP;
		foreach ( $row_ids as $row_id ) {
			$updated = $this->set_row_order( $row_id, $tt_id, $order );
			if ( is_wp_error( $updated ) ) {
				return $updated;
			}
			$order += self::ORDER_STEP;
		}

		update_post_meta( $collection_id, self::SEED_META_KEY, '1' );
		return true;
	}

	/**
	 * Renumbers rows so there is room between order values.
	 *
	 * @param int $collection_id Collection post ID.
	 * @return bool|WP_Error
	 */
	public function densify( int $collection_id ): bool|WP_Error {
		$tt_id = $this->trait_tt_id( $collection_id );
		if ( is_wp_error( $tt_id ) ) {
			return $tt_id;
		}

		$row_ids = $this->row_ids_for_sort(
			$collection_id,
			array(
				'field'     => 'manual',
				'direction' => 'asc',
			)
		);
		if ( is_wp_error( $row_ids ) ) {
			return $row_ids;
		}

		$order = self::ORDER_STEP;
		foreach ( $row_ids as $row_id ) {
			$updated = $this->set_row_order( $row_id, $tt_id, $order );
			if ( is_wp_error( $updated ) ) {
				return $updated;
			}
			$order += self::ORDER_STEP;
		}

		return true;
	}

	private function menu_order_between( ?int $before_order, ?int $after_order ): int {
		if ( null === $before_order && null === $after_order ) {
			return self::ORDER_STEP;
		}
		if ( null === $before_order ) {
			return (int) $after_order + self::ORDER_STEP;
		}
		if ( null === $after_order ) {
			return (int) $before_order - self::ORDER_STEP;
		}

		return $after_order + intdiv( $before_order - $after_order, 2 );
	}

	public function should_seed_from_current_sort( ?array $current_sort ): bool {
		return ! empty( $current_sort['field'] ) && 'manual' !== $current_sort['field'];
	}

	private function trait_term_id( int $collection_id ): int|WP_Error {
		$collection = get_post( $collection_id );
		if ( ! $collection instanceof WP_Post || ! Document::is_collection_post( $collection ) ) {
			return new WP_Error(
				'cortext_collection_not_found',
				__( 'Collection not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		$term_id = Relations::trait_term_id_for_collection( $collection_id );
		if ( $term_id < 1 ) {
			return new WP_Error(
				'cortext_collection_not_registered',
				__( 'Collection mirror term is not registered.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return $term_id;
	}

	/**
	 * Resolves the collection's mirror term's `term_taxonomy_id`, which scopes
	 * every manual-order read and write to this collection's membership.
	 *
	 * @param int $collection_id Collection post ID.
	 * @return int|WP_Error
	 */
	private function trait_tt_id( int $collection_id ): int|WP_Error {
		$collection = get_post( $collection_id );
		if ( ! $collection instanceof WP_Post || ! Document::is_collection_post( $collection ) ) {
			return new WP_Error(
				'cortext_collection_not_found',
				__( 'Collection not found.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		$tt_id = TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id );
		if ( $tt_id < 1 ) {
			return new WP_Error(
				'cortext_collection_not_registered',
				__( 'Collection mirror term is not registered.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return $tt_id;
	}

	/**
	 * Loads a row of the collection, rejecting archived and trashed rows.
	 *
	 * @param int    $row_id           Row post ID.
	 * @param int    $collection_id    Collection post ID.
	 * @param string $hidden_code      Error code when the row is archived or trashed.
	 * @param string $archived_message Error message when the row is archived.
	 * @param string $trash_message    Error message when the row is in Trash.
	 */
	private function row_in_collection(
		int $row_id,
		int $collection_id,
		string $hidden_code,
		string $archived_message,
		string $trash_message
	): WP_Post|WP_Error {
		$row = get_post( $row_id );
		if (
			! $row instanceof WP_Post
			|| Document::POST_TYPE !== $row->post_type
			|| ! Relations::document_belongs_to_collection( $row_id, $collection_id )
		) {
			return new WP_Error(
				'cortext_row_not_found',
				__( 'Document not found in this collection.', 'cortext' ),
				array( 'status' => 404 )
			);
		}

		return $this->hidden_error( $row, $hidden_code, $archived_message, $trash_message ) ?? $row;
	}

	public function invalid_neighbors_error(): WP_Error {
		return new WP_Error(
			'cortext_reorder_invalid_neighbors',
			__( 'Those positions are no longer valid.', 'cortext' ),
			array( 'status' => 400 )
		);
	}

	/**
	 * Returns a conflict error for an archived or trashed post, or null.
	 *
	 * @param WP_Post|null $post             Post to check.
	 * @param string       $code             Error code.
	 * @param string       $archived_message Message when the post is archived.
	 * @param string       $trash_message    Message when the post is in Trash.
	 */
	private function hidden_error( ?WP_Post $post, string $code, string $archived_message, string $trash_message ): ?WP_Error {
		$message = match ( $post?->post_status ) {
			Documents::STATUS_ARCHIVED => $archived_message,
			Documents::STATUS_TRASH    => $trash_message,
			default                    => null,
		};

		return null === $message ? null : new WP_Error( $code, $message, array( 'status' => 409 ) );
	}

	/**
	 * Writes one row's manual order for a collection into the `term_order`
	 * column of its (row, trait term) relationship.
	 *
	 * @param int $row_id     Row post ID.
	 * @param int $tt_id      Collection mirror term's term_taxonomy_id.
	 * @param int $menu_order Order value to store.
	 * @return bool|WP_Error
	 */
	private function set_row_order( int $row_id, int $tt_id, int $menu_order ): bool|WP_Error {
		if ( ! TraitTaxonomy::set_member_order( $row_id, $tt_id, $menu_order ) ) {
			return new WP_Error(
				'cortext_reorder_update_failed',
				__( 'Couldn\'t save the new order.', 'cortext' ),
				array( 'status' => 500 )
			);
		}
		return true;
	}

	/**
	 * Returns row IDs for a collection in the given sort order.
	 *
	 * @param int        $collection_id Collection post ID.
	 * @param array|null $sort          Sort object, or null for default ordering.
	 * @return int[]|WP_Error
	 */
	private function row_ids_for_sort( int $collection_id, ?array $sort ): array|WP_Error {
		$trait_term_id = $this->trait_term_id( $collection_id );
		if ( is_wp_error( $trait_term_id ) ) {
			return $trait_term_id;
		}
		$order_tt_id = TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id );

		$row_query    = new RowsFilterQuery();
		$field_schema = $row_query->field_schema_for( $collection_id );
		$validation   = $row_query->validate_sort( $sort, $field_schema, $collection_id );
		if ( is_wp_error( $validation ) ) {
			return $validation;
		}

		// A formula calculated for the reader sorts by the values they see.
		$field_id = is_array( $sort ) ? (int) substr( (string) ( $sort['field'] ?? '' ), strlen( 'field-' ) ) : 0;
		$live     = LiveValues::is_volatile( $field_id ) ? LiveValues::for_editor( Document::collection_field_ids( $collection_id ) ) : null;
		if ( null !== $live ) {
			$row_ids = $this->row_ids_for_sort( $collection_id, null );
			if ( is_wp_error( $row_ids ) ) {
				return $row_ids;
			}
			$values = array();
			foreach ( $row_ids as $row_id ) {
				$values[ $row_id ] = $live->value( get_post( $row_id ), $field_id );
			}
			$desc = 'desc' === ( $sort['direction'] ?? 'asc' );
			usort( $row_ids, static fn( int $a, int $b ): int => RowsController::compare_live_values( $values[ $a ], $values[ $b ], $desc ) );
			return $row_ids;
		}

		$wordbless_ids = $this->wordbless_row_ids_for_sort( $trait_term_id, $order_tt_id, $sort, $field_schema );
		if ( null !== $wordbless_ids ) {
			return $wordbless_ids;
		}

		$args = array(
			'post_type'      => Document::POST_TYPE,
			'post_status'    => array( 'draft', 'private', 'publish', Documents::STATUS_ARCHIVED ),
			'posts_per_page' => -1,
			'no_found_rows'  => true,
			'tax_query'      => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
				array(
					'taxonomy' => TraitTaxonomy::TAXONOMY,
					'field'    => 'term_id',
					'terms'    => array( $trait_term_id ),
				),
			),
		);

		// Manual and default ordering come from term_order, applied by the scope's
		// manual-order clause. Field/date/title sorts bring their own ORDER BY.
		if ( is_array( $sort ) && ! empty( $sort['field'] ) ) {
			$direction = ( $sort['direction'] ?? 'asc' ) === 'desc' ? 'DESC' : 'ASC';
			if ( 'title' === $sort['field'] ) {
				$args['orderby'] = 'title';
				$args['order']   = $direction;
			} elseif ( 'created_at' === $sort['field'] ) {
				$args['orderby'] = 'date';
				$args['order']   = $direction;
			} elseif ( 'modified_at' === $sort['field'] ) {
				$args['orderby'] = 'modified';
				$args['order']   = $direction;
			} elseif ( 'manual' === $sort['field'] ) {
				$args['orderby'] = array( 'ID' => 'ASC' );
			} else {
				$args['orderby'] = 'none';
				$args['order']   = $direction;
			}
		} else {
			$args['orderby'] = array( 'ID' => 'ASC' );
		}

		$scope = new RowsQueryScope( $row_query, $field_schema, '', '', $sort, '', $order_tt_id );
		$query = $scope->run( $args );

		return array_map(
			static fn( WP_Post $post ) => (int) $post->ID,
			$query->posts
		);
	}

	/**
	 * WorDBless can fetch single posts but does not run WP_Query. Keep this
	 * fallback here so production keeps using WP_Query.
	 *
	 * @param int        $trait_term_id Mirror term id for the trait.
	 * @param int        $order_tt_id   Mirror term's term_taxonomy_id for manual order.
	 * @param array|null $sort          Sort object.
	 * @param array      $field_schema  Field schema.
	 * @return int[]|null
	 */
	private function wordbless_row_ids_for_sort( int $trait_term_id, int $order_tt_id, ?array $sort, array $field_schema ): ?array {
		if ( ! $this->is_wordbless_active() ) {
			return null;
		}

		$store = \WorDBless\Posts::init();
		$posts = array_values(
			array_filter(
				$store->posts,
				static fn( $post ) =>
					Document::POST_TYPE === $post->post_type &&
					in_array( $post->post_status, array( 'draft', 'private', 'publish', Documents::STATUS_ARCHIVED ), true ) &&
					has_term( $trait_term_id, TraitTaxonomy::TAXONOMY, (int) $post->ID )
			)
		);

		$field     = is_array( $sort ) ? (string) ( $sort['field'] ?? '' ) : '';
		$direction = is_array( $sort ) && ( $sort['direction'] ?? 'asc' ) === 'desc' ? -1 : 1;
		usort(
			$posts,
			function ( $a, $b ) use ( $field, $direction, $field_schema, $order_tt_id ): int {
				if ( '' === $field || 'manual' === $field ) {
					$result = TraitTaxonomy::member_order( (int) $a->ID, $order_tt_id ) <=> TraitTaxonomy::member_order( (int) $b->ID, $order_tt_id );
					if ( 0 === $result ) {
						return (int) $a->ID <=> (int) $b->ID;
					}
					return $result;
				} elseif ( 'created_at' === $field ) {
					$result = strcmp( $a->post_date_gmt, $b->post_date_gmt );
				} elseif ( 'modified_at' === $field ) {
					$result = strcmp( $a->post_modified_gmt, $b->post_modified_gmt );
				} elseif ( 'title' === $field ) {
					$result = strnatcasecmp( $a->post_title, $b->post_title );
				} elseif ( str_starts_with( $field, 'field-' ) && isset( $field_schema[ $field ] ) ) {
					$a_value = get_post_meta( (int) $a->ID, $field, true );
					$b_value = get_post_meta( (int) $b->ID, $field, true );
					$result  = 'number' === $field_schema[ $field ]['type']
						? ( (float) $a_value <=> (float) $b_value )
						: strnatcasecmp( (string) $a_value, (string) $b_value );
				} else {
					$result = (int) $a->ID <=> (int) $b->ID;
				}

				if ( 0 === $result ) {
					return (int) $a->ID <=> (int) $b->ID;
				}
				return $result * $direction;
			}
		);

		return array_map(
			static fn( $post ) => (int) $post->ID,
			$posts
		);
	}

	private function is_wordbless_active(): bool {
		return defined( 'WP_REPAIRING' ) && WP_REPAIRING && class_exists( '\WorDBless\Posts' );
	}
}
