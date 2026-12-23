<?php
/**
 * Moves a document in a collection with sub-items: under another document,
 * out to the top level, or to another place among its siblings.
 *
 * Its place is one number for the whole collection (see RowsManualOrder), and
 * each level lists its documents by it, so a move only has to place the
 * document next to its new siblings.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Rest;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\Relations;
use Cortext\Sources\Sources;
use Cortext\SubItems;
use WP_Error;
use WP_REST_Request;

final class SubItemMove {

	/** The statuses a collection's table lists. */
	private const LISTED_STATUSES = array( 'draft', 'private', 'publish' );

	public function __construct( private RowsManualOrder $order ) {}

	/**
	 * Saves a document's parent and place together. Everything that can be
	 * refused is checked before anything is written, and a parent that can't
	 * be saved takes the place back.
	 *
	 * Without neighbors the document goes after the parent's other sub-items;
	 * the top level needs one. While a view is sorted by a property, that would
	 * be an order nobody sees, so only the parent changes.
	 *
	 * @param int        $collection_id Collection document ID.
	 * @param int        $row_id        Document to move.
	 * @param int        $parent_id     Its parent, 0 for the top level.
	 * @param int|null   $before_id     Sibling that comes after it.
	 * @param int|null   $after_id      Sibling that comes before it.
	 * @param array|null $current_sort  The view's sort, which seeds the order when the document is placed between others.
	 * @return array{row_id:int,parent:int,menu_order?:int,reseeded?:bool,manual_seeded?:bool,post?:array}|WP_Error `post` is the saved document when its parent changed.
	 */
	public function move( int $collection_id, int $row_id, int $parent_id, ?int $before_id, ?int $after_id, ?array $current_sort ): array|WP_Error {
		$parent_field_id = SubItems::parent_field_id( $collection_id );
		if ( $parent_field_id < 1 ) {
			return new WP_Error(
				'cortext_sub_items_off',
				__( 'Turn on sub-items before moving documents under others.', 'cortext' ),
				array( 'status' => 409 )
			);
		}

		$row = $this->order->movable_row( $collection_id, $row_id );
		if ( $row instanceof WP_Error ) {
			return $row;
		}

		$neighbor_ids = array_filter( array( $before_id, $after_id ) );
		$parents      = SubItems::hierarchy_for_rows( array( $row_id, ...array_values( $neighbor_ids ) ), $collection_id, self::LISTED_STATUSES )['parents'];
		foreach ( $neighbor_ids as $neighbor_id ) {
			// It moved to another level since the table was read.
			if ( ( $parents[ $neighbor_id ] ?? 0 ) !== $parent_id ) {
				return $this->order->invalid_neighbors_error();
			}
		}

		// A parent in Trash isn't listed, so its sub-item shows at the top
		// level. Moving it there keeps the link, which comes back with the
		// parent.
		$changes_parent = ( $parents[ $row_id ] ?? 0 ) !== $parent_id;
		if ( $changes_parent && Sources::is_synced_field( $parent_field_id ) ) {
			return new WP_Error(
				'cortext_sub_items_synced',
				__( 'Couldn\'t move it: which document it goes under comes from the source, so change it there.', 'cortext' ),
				array( 'status' => 409 )
			);
		}
		if ( $changes_parent ) {
			$error = $this->parent_error( $collection_id, $row_id, $parent_id, $parent_field_id );
			if ( $error instanceof WP_Error ) {
				return $error;
			}
		}

		$placed    = null;
		$is_sorted = $this->order->should_seed_from_current_sort( $current_sort );
		if ( count( $neighbor_ids ) > 0 || ( 0 === $parent_id && ! $is_sorted ) ) {
			$placed = $this->order->move_row( $collection_id, $row_id, $before_id, $after_id, $current_sort, true );
		} elseif ( ! $is_sorted && $this->has_other_sub_items( $collection_id, $parent_id, $row_id ) ) {
			$placed = $this->order->move_row_to_end( $collection_id, $row_id );
		}
		if ( $placed instanceof WP_Error ) {
			return $placed;
		}

		$result = array_merge(
			array( 'row_id' => $row_id ),
			$placed ?? array(),
			array( 'parent' => $parent_id )
		);
		if ( $changes_parent ) {
			$saved = $this->save_parent( $row_id, $parent_id, $parent_field_id );
			if ( $saved instanceof WP_Error ) {
				if ( null !== $placed ) {
					$this->order->put_back( $collection_id, $row_id, $placed['previous_order'] );
				}
				return $saved;
			}
			$result['post'] = $saved;
		}

		return $result;
	}

	/**
	 * Says why a document can't go under a parent, or null when it can.
	 *
	 * @param int $collection_id   Collection document ID.
	 * @param int $row_id          Document to move.
	 * @param int $parent_id       Its new parent, 0 for the top level.
	 * @param int $parent_field_id The collection's parent property.
	 */
	private function parent_error( int $collection_id, int $row_id, int $parent_id, int $parent_field_id ): ?WP_Error {
		if ( $parent_id < 1 ) {
			return null;
		}

		if ( ! Relations::document_belongs_to_collection( $parent_id, $collection_id ) ) {
			return new WP_Error(
				'cortext_row_not_found',
				__( 'Document not found in this collection.', 'cortext' ),
				array( 'status' => 404 )
			);
		}
		if ( ! current_user_can( 'edit_post', $parent_id ) ) {
			return new WP_Error(
				'cortext_sub_item_parent_forbidden',
				__( 'Sorry, you are not allowed to move documents under that one.', 'cortext' ),
				array( 'status' => rest_authorization_required_code() )
			);
		}
		if ( ! Documents::is_live_status( (string) get_post_status( $parent_id ) ) ) {
			return new WP_Error(
				'cortext_sub_item_parent_hidden',
				__( 'Restore that document before moving another one under it.', 'cortext' ),
				array( 'status' => 409 )
			);
		}

		// Loops and the depth cap.
		$prepared = Relations::prepare_relation_update( $row_id, $parent_field_id, array( $parent_id ) );
		return $prepared instanceof WP_Error ? $prepared : null;
	}

	private function has_other_sub_items( int $collection_id, int $parent_id, int $row_id ): bool {
		$sub_item_ids = Relations::relation_values( $parent_id, SubItems::children_field_id( $collection_id ) );
		return count( array_diff( $sub_item_ids, array( $row_id ) ) ) > 0;
	}

	/**
	 * Saves the parent like the document's own editor does, so its lock, its
	 * revisions and the values calculated from the property all follow.
	 *
	 * @param int $row_id          Document to save.
	 * @param int $parent_id       Its parent, 0 for none.
	 * @param int $parent_field_id The collection's parent property.
	 * @return array<string,mixed>|WP_Error The saved document.
	 */
	private function save_parent( int $row_id, int $parent_id, int $parent_field_id ): array|WP_Error {
		$request = new WP_REST_Request( 'POST', rest_get_route_for_post( $row_id ) );
		$request->set_param( 'meta', array( Relations::meta_key( $parent_field_id ) => $parent_id > 0 ? array( $parent_id ) : array() ) );
		$response = rest_do_request( $request );
		return $response->as_error() ?? $response->get_data();
	}
}
