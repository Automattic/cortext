<?php
/**
 * Keeps a document's derived state in step with its collection memberships:
 * relation reverse pointers on other documents, materialized formula values
 * and the field-value index.
 *
 * Forward field meta is never touched here. A document that leaves a
 * collection keeps its values, so joining again restores them.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Documents;

defined( 'ABSPATH' ) || exit;

use Cortext\FieldValues\FieldValueIndex;
use Cortext\Formula\Materializer as FormulaMaterializer;
use Cortext\PostType\Document;
use Cortext\Relations;
use Cortext\SubItems;

final class MembershipReconciler {

	private FieldValueIndex $index;

	public function __construct() {
		$this->index = new FieldValueIndex();
	}

	/**
	 * Reconciles a document that joined a collection: recomputes that
	 * collection's formulas, then rebuilds the index and the relation reverse
	 * pointers from the values the document already holds for its fields, so
	 * indexed reads and related documents reflect the membership right away.
	 *
	 * @param int $document_id   Document that joined.
	 * @param int $collection_id Collection it joined.
	 */
	public function joined( int $document_id, int $collection_id ): void {
		FormulaMaterializer::recompute_row( $collection_id, $document_id );
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			$field_id   = (int) $field_id;
			$field_type = (string) get_post_meta( $field_id, 'type', true );
			if ( 'relation' === $field_type ) {
				$this->restore_relation_pointers( $document_id, $field_id );
			}
			if ( '' !== $field_type && 'rollup' !== $field_type ) {
				$this->index->index_row_field( $document_id, $field_id, $collection_id );
			}
		}
	}

	/**
	 * Reconciles a document that left a collection: detaches the relation
	 * reverse pointers its fields hold on other documents, then drops the
	 * document's index rows for that collection.
	 *
	 * @param int   $document_id             Document that left.
	 * @param int   $collection_id           Collection it left.
	 * @param int[] $retained_collection_ids Memberships that remain on the document.
	 */
	public function left( int $document_id, int $collection_id, array $retained_collection_ids ): void {
		$detached_field_ids = $this->relation_field_ids( $collection_id, $retained_collection_ids );
		if ( count( $detached_field_ids ) > 0 ) {
			Relations::remove_deleted_row_references( $document_id, $detached_field_ids );
		}
		$this->index->delete_row_for_collection( $document_id, $collection_id );
	}

	/**
	 * Restores reverse pointers for a retained forward relation value when its
	 * collection membership returns. The normal relation update preparer sees
	 * the retained forward value as both current and desired and therefore has
	 * no delta to apply, so this recovery path explicitly starts from an empty
	 * reverse-pointer state.
	 *
	 * A single-valued reverse slot that another row took while this row was out
	 * of the collection keeps that newer link. The target is dropped from this
	 * row's retained forward value instead of being taken back. So is a
	 * target whose link would now put a document under one of its own
	 * sub-items, or nest it too deep, because the hierarchy changed while the
	 * row was out.
	 *
	 * @param int $row_id   Row whose membership was restored.
	 * @param int $field_id Relation field id.
	 */
	private function restore_relation_pointers( int $row_id, int $field_id ): void {
		$reverse_id = (int) get_post_meta( $field_id, 'relation_reverse_field_id', true );
		if ( $reverse_id < 1 || 'relation' !== (string) get_post_meta( $reverse_id, 'type', true ) ) {
			return;
		}

		$target_collection_id = (int) get_post_meta( $field_id, 'related_collection_id', true );
		$multiple             = Relations::relation_is_multiple( $field_id );
		$reverse_multiple     = Relations::relation_is_multiple( $reverse_id );
		$desired              = array_values(
			array_filter(
				Relations::normalize_row_ids(
					Relations::relation_values( $row_id, $field_id ),
					$multiple
				),
				static fn( int $target_id ): bool => Relations::document_belongs_to_collection(
					$target_id,
					$target_collection_id
				)
			)
		);

		$dropped = array();
		if ( ! $reverse_multiple ) {
			$dropped = array_values(
				array_filter(
					$desired,
					static fn( int $target_id ): bool => count(
						array_diff( Relations::relation_values( $target_id, $reverse_id ), array( $row_id ) )
					) > 0
				)
			);
		}
		foreach ( array_diff( $desired, $dropped ) as $target_id ) {
			if ( SubItems::relation_update_error( $row_id, $field_id, $reverse_id, array( $target_id ), array() ) instanceof \WP_Error ) {
				$dropped[] = $target_id;
			}
		}
		if ( count( $dropped ) > 0 ) {
			$desired = array_values( array_diff( $desired, $dropped ) );
			Relations::set_relation_values(
				$row_id,
				$field_id,
				array_values( array_diff( Relations::relation_values( $row_id, $field_id ), $dropped ) ),
				$multiple
			);
		}

		Relations::apply_relation_pointers(
			$row_id,
			$field_id,
			array(
				'reverse_id'       => $reverse_id,
				'multiple'         => $multiple,
				'reverse_multiple' => $reverse_multiple,
				'desired'          => $desired,
				'current'          => array(),
			)
		);

		// Verify through the public meta API that the batch write is visible.
		// This also repairs a genuinely missing pointer without duplicating one
		// that `apply_relation_pointers` already restored.
		foreach ( $desired as $target_id ) {
			$reverse_values = Relations::relation_values( $target_id, $reverse_id );
			if ( in_array( $row_id, $reverse_values, true ) ) {
				continue;
			}
			Relations::set_relation_values(
				$target_id,
				$reverse_id,
				$reverse_multiple ? array_merge( $reverse_values, array( $row_id ) ) : array( $row_id ),
				$reverse_multiple
			);
			$this->index->index_row_field( $target_id, $reverse_id );
		}
	}

	/**
	 * Relation field ids in a collection's schema that no retained collection
	 * still owns. A field definition may be shared by two schemas; leaving one
	 * must not detach reverse pointers while the row still exposes that same
	 * field through another membership.
	 *
	 * @param int   $collection_id           Collection document id.
	 * @param int[] $retained_collection_ids Memberships that remain on the row.
	 * @return int[]
	 */
	private function relation_field_ids( int $collection_id, array $retained_collection_ids ): array {
		$retained_fields = array();
		foreach ( $retained_collection_ids as $retained_collection_id ) {
			foreach ( Document::collection_field_ids( (int) $retained_collection_id ) as $field_id ) {
				$retained_fields[ (int) $field_id ] = true;
			}
		}

		$ids = array();
		foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
			if (
				! isset( $retained_fields[ (int) $field_id ] )
				&& 'relation' === (string) get_post_meta( (int) $field_id, 'type', true )
			) {
				$ids[] = (int) $field_id;
			}
		}
		return $ids;
	}
}
