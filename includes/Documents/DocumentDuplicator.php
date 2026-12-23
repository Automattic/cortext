<?php
/**
 * Duplicates a document. The duplicate always inherits title, content,
 * excerpt, status, parent, icon, and thumbnail. If the source is a
 * collection, its field posts are cloned, and everything that points at them
 * (rollups, formulas, the row-detail layout and its views) is moved over
 * to the clones. It also keeps what the source is a kind of and its singular
 * name. If the source belongs to collections (carries trait terms), its live
 * memberships and their field values are copied so the duplicate lands in
 * every collection the source lives in.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Documents;

defined( 'ABSPATH' ) || exit;

use Cortext\Abilities\AiReach;
use Cortext\Collections\ViewConfig;
use Cortext\Documents;
use Cortext\Fields\FieldTypeRegistry;
use Cortext\Fields\OptionGroups;
use Cortext\FieldValues\PersonGuests;
use Cortext\FieldValues\PlaceValue;
use Cortext\FieldValues\UrlTitle;
use Cortext\Formula\Compiler as FormulaCompiler;
use Cortext\Formula\FormulaError;
use Cortext\Formula\Materializer as FormulaMaterializer;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\Taxonomy\TraitHierarchy;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Error;
use WP_Post;

final class DocumentDuplicator {

	/**
	 * Field meta keys carried over when cloning a schema. Relation-specific
	 * keys travel only for rollups that point at copied fields, since the
	 * relation field itself is skipped (see `clone_schema`).
	 */
	private const FIELD_META_WHITELIST = array(
		'type',
		'description',
		'default_value',
		'options',
		OptionGroups::META_KEY,
		'number_format',
		'date_format',
		'expression',
		'formula_result_type',
		'formula_is_volatile',
		'related_collection_id',
		'relation_multiple',
		'rollup_relation_field_id',
		'rollup_target_field_id',
		'rollup_aggregator',
		'rollup_target_type',
		'rollup_target_options',
		'rollup_target_number_format',
		'rollup_target_date_format',
		'rollup_target_related_collection_id',
		'rollup_target_relation_multiple',
		'rollup_invalid',
		'id_prefix',
		Field::URL_FULL_ADDRESS_META,
	);

	public function __construct( private Documents $documents ) {}

	/**
	 * Duplicates `$source` and returns the new document.
	 *
	 * @param WP_Post $source Source document post.
	 *
	 * @return array{document: WP_Post, collection_id: int, skipped_fields: array<int, array{id: int, title: string, reason: string}>}|WP_Error The active source remains the legacy collection id.
	 */
	public function duplicate( WP_Post $source ): array|WP_Error {
		if ( Document::POST_TYPE !== $source->post_type ) {
			return new WP_Error(
				'cortext_duplicate_invalid_post_type',
				__( 'Only documents can be duplicated through this path.', 'cortext' ),
				array( 'status' => 400 )
			);
		}

		// The copy joins the collections the source lives in and leaves archived
		// or trashed memberships behind. Without a live collection, an archived
		// one holds the copy back just like an archived parent.
		$parent                  = (int) $source->post_parent > 0 ? get_post( (int) $source->post_parent ) : null;
		$collections             = $this->documents->find_visible_traits_for_document( $source );
		$has_live_collection     = count( $this->documents->find_live_traits_for_document( $source ) ) > 0;
		$has_archived_collection = count(
			array_filter(
				$collections,
				static fn( WP_Post $collection ): bool => Documents::STATUS_ARCHIVED === $collection->post_status
			)
		) > 0;
		if (
			( $parent instanceof WP_Post && Documents::STATUS_ARCHIVED === $parent->post_status )
			|| ( ! $has_live_collection && $has_archived_collection )
		) {
			return new WP_Error(
				'cortext_duplicate_archived_container',
				__( 'Unarchive the parent or collection before making a copy.', 'cortext' ),
				array( 'status' => 409 )
			);
		}

		$new_id = wp_insert_post(
			array(
				'post_type'    => Document::POST_TYPE,
				'post_status'  => in_array( $source->post_status, array( 'auto-draft', Documents::STATUS_ARCHIVED ), true ) ? 'private' : $source->post_status,
				'post_title'   => wp_slash( $this->copy_title( $source ) ),
				'post_content' => wp_slash( $source->post_content ),
				'post_excerpt' => wp_slash( $source->post_excerpt ),
				'post_parent'  => (int) $source->post_parent,
				// From the start, so no AI tool reads the copy halfway.
				'meta_input'   => array_filter( array( AiReach::HIDDEN_META => get_post_meta( (int) $source->ID, AiReach::HIDDEN_META, true ) ) ),
			),
			true
		);
		if ( $new_id instanceof WP_Error ) {
			return $new_id;
		}
		$new_id = (int) $new_id;
		if ( ! DocumentPlacement::is_in_tree( (int) $source->ID ) ) {
			DocumentPlacement::place_outside_tree( $new_id );
		}

		$skipped_fields = array();
		if ( Document::is_collection_post( $source ) ) {
			[ $skipped_fields, $field_id_map ] = $this->clone_schema( (int) $source->ID, $new_id );
			$this->copy_collection_settings( $source, $new_id, $field_id_map );
			// Designate the duplicate a collection through its own mirror term.
			// Cloning fields creates the term as a side effect of the
			// `cortext_fields` write, but an empty source (or one whose only
			// fields are skipped relations) clones no field meta, so create it
			// explicitly. It also seeds a self-referencing data-view body when
			// the source had none to carry over.
			( new TraitTaxonomy() )->ensure_mirror_term( $new_id );
		}

		$collection_ids    = array_map(
			static fn( WP_Post $collection ): int => (int) $collection->ID,
			$collections
		);
		$source_collection = $this->documents->find_trait_for_document( $source );
		$collection_id     = $source_collection instanceof WP_Post ? (int) $source_collection->ID : 0;
		if ( count( $collection_ids ) > 0 ) {
			$result = $this->copy_memberships_and_values( $source, $new_id, $collection_ids );
			if ( $result instanceof WP_Error ) {
				$this->delete_partial_duplicate( $new_id );
				return $result;
			}
			$skipped_fields = array_merge( $skipped_fields, $result );
		}

		$this->copy_icon( $source, $new_id );
		$this->copy_thumbnail( $source, $new_id );

		$document = get_post( $new_id );
		if ( ! $document instanceof WP_Post ) {
			return new WP_Error(
				'cortext_duplicate_failed',
				__( 'Couldn\'t create the document.', 'cortext' ),
				array( 'status' => 500 )
			);
		}

		return array(
			'document'       => $document,
			'collection_id'  => $collection_id,
			'skipped_fields' => $skipped_fields,
		);
	}

	/**
	 * The copy of an untitled document stays untitled, so the interface shows
	 * it as `(untitled)` like any other.
	 *
	 * @param WP_Post $source Document being copied.
	 */
	private function copy_title( WP_Post $source ): string {
		$source_title = trim( (string) $source->post_title );
		if ( '' === $source_title ) {
			return '';
		}
		return sprintf(
			/* translators: %s: source document title */
			__( 'Copy of %s', 'cortext' ),
			$source_title
		);
	}

	/**
	 * Clones the source's `cortext_fields` schema onto the target. Relations
	 * are reported as skipped; see tech-debt.md#td-collection-duplication-relations. So are formulas that read
	 * one, or read a formula that does, since they can't work without it.
	 *
	 * @param int $source_id Source document id.
	 * @param int $target_id Newly created document id.
	 *
	 * @return array{0: array<int, array{id: int, title: string, reason: string}>, 1: array<string, int>} Skipped fields, and the clone of each source field id.
	 */
	private function clone_schema( int $source_id, int $target_id ): array {
		$source_field_ids = Document::collection_field_ids( $source_id );
		$field_id_map     = array();
		$skipped          = array();
		$left_out         = $this->formulas_reading_relations( $source_field_ids );

		foreach ( $source_field_ids as $source_field_id ) {
			$source_field = get_post( $source_field_id );
			if ( ! $source_field instanceof WP_Post || Field::POST_TYPE !== $source_field->post_type ) {
				continue;
			}

			$source_type = (string) get_post_meta( $source_field_id, 'type', true );
			// Skip relations: a safe copy must clone forward + reverse fields
			// together. See tech-debt.md#td-collection-duplication-relations.
			if ( 'relation' === $source_type ) {
				$skipped[] = array(
					'id'     => $source_field_id,
					'title'  => $source_field->post_title,
					'reason' => 'relation_unsupported',
				);
				continue;
			}

			if ( isset( $left_out[ (int) $source_field_id ] ) ) {
				$skipped[] = array(
					'id'     => (int) $source_field_id,
					'title'  => $source_field->post_title,
					'reason' => 'formula_reads_relation',
				);
				continue;
			}

			$meta = array();
			foreach ( self::FIELD_META_WHITELIST as $key ) {
				$value = get_post_meta( $source_field_id, $key, true );
				if ( '' !== $value && null !== $value ) {
					$meta[ $key ] = wp_slash( (string) $value );
				}
			}

			/* translators: %s: source property title */
			$clone_title = trim( sprintf( __( 'Copy of %s', 'cortext' ), $source_field->post_title ) );

			$new_field_id = wp_insert_post(
				array(
					'post_type'   => Field::POST_TYPE,
					'post_status' => 'private',
					'post_title'  => wp_slash( $clone_title ),
					'post_parent' => $target_id,
					'meta_input'  => $meta,
				),
				true
			);
			if ( is_wp_error( $new_field_id ) ) {
				$skipped[] = array(
					'id'     => $source_field_id,
					'title'  => $source_field->post_title,
					'reason' => 'insert_failed',
				);
				continue;
			}

			add_post_meta( $target_id, 'cortext_fields', (string) $new_field_id );
			$field_id_map[ (string) $source_field_id ] = (int) $new_field_id;
		}

		$this->remap_rollup_references( $field_id_map );
		foreach ( $field_id_map as $source_field_id => $new_field_id ) {
			$this->recompile_formula( (int) $source_field_id, $new_field_id, $target_id, $field_id_map );
		}
		return array( $skipped, $field_id_map );
	}

	/**
	 * The formulas among the fields that read a relation, directly or
	 * through other formulas, keyed by field id.
	 *
	 * @param array<int|string> $field_ids Source collection field ids.
	 * @return array<int,true>
	 */
	private function formulas_reading_relations( array $field_ids ): array {
		$relations = array();
		$reads     = array();
		foreach ( $field_ids as $field_id ) {
			$field_id = (int) $field_id;
			$type     = (string) get_post_meta( $field_id, 'type', true );
			if ( 'relation' === $type ) {
				$relations[ $field_id ] = true;
			} elseif ( 'formula' === $type ) {
				$reads[ $field_id ] = array_map( 'intval', array_filter( array_column( FormulaCompiler::stored_refs( $field_id ), 'id' ) ) );
			}
		}

		$left_out = array();
		do {
			$added = false;
			foreach ( $reads as $field_id => $ids ) {
				if ( isset( $left_out[ $field_id ] ) ) {
					continue;
				}
				foreach ( $ids as $id ) {
					if ( isset( $relations[ $id ] ) || isset( $left_out[ $id ] ) ) {
						$left_out[ $field_id ] = true;
						$added                 = true;
						break;
					}
				}
			}
		} while ( $added );
		return $left_out;
	}

	/**
	 * Compiles a cloned formula against the new collection. Its references
	 * resolve through the source's, moved to the cloned fields, because the
	 * clones carry new titles. A formula that doesn't compile on the source
	 * stays uncompiled on the copy too.
	 *
	 * @param int               $source_field_id Source field id.
	 * @param int               $new_field_id    Cloned field id.
	 * @param int               $target_id       Newly created collection id.
	 * @param array<string,int> $field_id_map    Clone of each source field id.
	 */
	private function recompile_formula( int $source_field_id, int $new_field_id, int $target_id, array $field_id_map ): void {
		if ( 'formula' !== get_post_meta( $new_field_id, 'type', true ) ) {
			return;
		}

		$refs = FormulaCompiler::stored_refs( $source_field_id );
		foreach ( $refs as $name => $ref ) {
			if ( isset( $ref['id'] ) && isset( $field_id_map[ (string) $ref['id'] ] ) ) {
				$refs[ $name ]['id'] = $field_id_map[ (string) $ref['id'] ];
			}
		}

		$expression = (string) get_post_meta( $new_field_id, 'expression', true );
		try {
			$compiled = ( new FormulaCompiler() )->compile( $expression, $target_id, $new_field_id, $refs );
		} catch ( FormulaError ) {
			return;
		}
		FormulaCompiler::persist( $new_field_id, $expression, $compiled );
	}

	/**
	 * Copies what defines a collection beyond its fields: the collections it
	 * is a kind of, its singular name, and its row-detail layout and views
	 * pointed at the cloned fields.
	 *
	 * @param WP_Post           $source       Source collection.
	 * @param int               $target_id    Newly created collection id.
	 * @param array<string,int> $field_id_map Clone of each source field id.
	 */
	private function copy_collection_settings( WP_Post $source, int $target_id, array $field_id_map ): void {
		TraitHierarchy::set_parents( $target_id, TraitHierarchy::parents( (int) $source->ID ) );

		$singular_name = (string) get_post_meta( (int) $source->ID, Document::SINGULAR_NAME_META, true );
		if ( '' !== $singular_name ) {
			update_post_meta( $target_id, Document::SINGULAR_NAME_META, wp_slash( $singular_name ) );
		}

		$layout = get_post_meta( (int) $source->ID, 'cortext_detail_layout', true );
		if ( is_array( $layout ) && array() !== $layout ) {
			update_post_meta( $target_id, 'cortext_detail_layout', $this->remap_field_keys( $layout, $field_id_map ) );
		}

		$view_config = ViewConfig::saved( (int) $source->ID );
		if ( null !== $view_config ) {
			$view_config = ViewConfig::normalize( $this->remap_field_keys( $view_config, $field_id_map ), false );
			if ( ! is_wp_error( $view_config ) ) {
				ViewConfig::save( $target_id, $view_config );
			}
		}

		// Rebuild the body from the source's, whose own views point at the
		// source and would be dropped from the copy as foreign.
		$blocks   = parse_blocks( $source->post_content );
		$has_view = false;
		foreach ( $blocks as $index => $block ) {
			if ( 'cortext/data-view' !== $block['blockName'] || (int) ( $block['attrs']['collectionId'] ?? 0 ) !== (int) $source->ID ) {
				continue;
			}
			$has_view                                  = true;
			$blocks[ $index ]['attrs']['collectionId'] = $target_id;
			if ( isset( $block['attrs']['view'] ) && is_array( $block['attrs']['view'] ) ) {
				$blocks[ $index ]['attrs']['view'] = $this->remap_field_keys( $block['attrs']['view'], $field_id_map );
			}
		}
		if ( $has_view ) {
			wp_update_post(
				array(
					'ID'           => $target_id,
					'post_content' => wp_slash( serialize_blocks( $blocks ) ),
				)
			);
		}
	}

	/**
	 * Swaps every `field-<id>` key or value for the clone's. Fields that
	 * weren't cloned keep their key; the editor drops properties a collection
	 * doesn't have.
	 *
	 * @param array<mixed>      $value        Layout or view settings.
	 * @param array<string,int> $field_id_map Clone of each source field id.
	 * @return array<mixed>
	 */
	private function remap_field_keys( array $value, array $field_id_map ): array {
		$remap  = static function ( mixed $item ) use ( $field_id_map ): mixed {
			if ( ! is_string( $item ) || 1 !== preg_match( '/^field-(\d+)$/', $item, $matches ) || ! isset( $field_id_map[ $matches[1] ] ) ) {
				return $item;
			}
			return 'field-' . $field_id_map[ $matches[1] ];
		};
		$result = array();
		foreach ( $value as $key => $item ) {
			$result[ $remap( $key ) ] = is_array( $item ) ? $this->remap_field_keys( $item, $field_id_map ) : $remap( $item );
		}
		return $result;
	}

	private function remap_rollup_references( array $field_id_map ): void {
		foreach ( $field_id_map as $new_field_id ) {
			foreach ( array( 'rollup_relation_field_id', 'rollup_target_field_id' ) as $meta_key ) {
				$existing = (string) get_post_meta( $new_field_id, $meta_key, true );
				if ( '' === $existing ) {
					continue;
				}
				if ( isset( $field_id_map[ $existing ] ) ) {
					update_post_meta( $new_field_id, $meta_key, (string) $field_id_map[ $existing ] );
				}
			}
		}
	}

	/**
	 * Reuses the given trait terms so the duplicate joins the same
	 * collections, along with every collection those are a kind of, then
	 * copies every distinct writable field once. Formula values are
	 * recomputed after their inputs have been copied rather than carrying
	 * over stale materialized output from the source.
	 *
	 * @param WP_Post $source         Source document.
	 * @param int     $target_id      Newly created document id.
	 * @param int[]   $collection_ids Collections the source belongs to.
	 * @return array<int, array{id: int, title: string, reason: string}>|WP_Error Properties whose values weren't copied.
	 */
	private function copy_memberships_and_values( WP_Post $source, int $target_id, array $collection_ids ): array|WP_Error {
		$skipped        = array();
		$collection_ids = TraitHierarchy::closure( $collection_ids );
		$trait_term_ids = array();
		$field_ids      = array();

		foreach ( $collection_ids as $collection_id ) {
			$trait_term_id = Relations::trait_term_id_for_collection( $collection_id );
			if ( $trait_term_id < 1 ) {
				return new WP_Error(
					'cortext_duplicate_membership_missing',
					__( 'Couldn\'t copy one of the document\'s traits.', 'cortext' ),
					array( 'status' => 500 )
				);
			}
			$trait_term_ids[] = $trait_term_id;
			foreach ( Document::collection_field_ids( $collection_id ) as $field_id ) {
				$field_ids[ (int) $field_id ] = true;
			}
		}

		$set = wp_set_object_terms( $target_id, $trait_term_ids, TraitTaxonomy::TAXONOMY, false );
		if ( $set instanceof WP_Error ) {
			return $set;
		}

		foreach ( array_keys( $field_ids ) as $field_id ) {
			$field_type = (string) get_post_meta( $field_id, 'type', true );

			if ( FieldTypeRegistry::is_computed( $field_type ) ) {
				continue;
			}

			if ( 'relation' === $field_type ) {
				if ( ! Relations::reverse_accepts_many( $field_id ) ) {
					continue;
				}
				// A copy can't add links into a collection the user can't read.
				if ( Relations::targets_hidden_collection( $field_id ) ) {
					if ( array() !== Relations::relation_values( (int) $source->ID, $field_id ) ) {
						$skipped[] = array(
							'id'     => $field_id,
							'title'  => (string) get_post_field( 'post_title', $field_id ),
							'reason' => 'hidden_collection',
						);
					}
					continue;
				}
				// Targets in Trash can't be linked to, so the copy leaves them out.
				$values = Relations::relation_values( (int) $source->ID, $field_id );
				$values = array_values( array_diff( $values, Relations::trashed_row_ids( $values ) ) );
				if ( count( $values ) === 0 ) {
					continue;
				}
				$synced = Relations::sync_relation_value( $target_id, $field_id, $values );
				if ( $synced instanceof WP_Error ) {
					return $synced;
				}
				continue;
			}

			$key = Relations::meta_key( $field_id );
			if ( in_array( $field_type, array( 'multiselect', 'files', 'person' ), true ) ) {
				foreach ( get_post_meta( (int) $source->ID, $key, false ) as $value ) {
					if ( '' !== $value && null !== $value ) {
						add_post_meta( $target_id, $key, wp_slash( $value ) );
					}
				}
				$guests = 'person' === $field_type ? (string) get_post_meta( (int) $source->ID, PersonGuests::key( $field_id ), true ) : '';
				if ( '' !== $guests ) {
					update_post_meta( $target_id, PersonGuests::key( $field_id ), wp_slash( $guests ) );
				}
				continue;
			}

			$keys = match ( $field_type ) {
				PlaceValue::TYPE => array( $key, ...PlaceValue::detail_keys( $field_id ) ),
				UrlTitle::TYPE   => array( $key, UrlTitle::key( $field_id ) ),
				default          => array( $key ),
			};
			foreach ( $keys as $copy_key ) {
				$value = get_post_meta( (int) $source->ID, $copy_key, true );
				if ( '' !== $value && null !== $value ) {
					update_post_meta( $target_id, $copy_key, wp_slash( $value ) );
				}
			}
		}

		foreach ( $collection_ids as $collection_id ) {
			FormulaMaterializer::recompute_row( $collection_id, $target_id );
		}

		return $skipped;
	}

	/**
	 * Removes a partially-built duplicate after a failure: the cloned field
	 * posts (if any) and the document itself, so a failed duplicate leaves
	 * nothing behind.
	 *
	 * @param int $new_id Newly created duplicate document id.
	 */
	private function delete_partial_duplicate( int $new_id ): void {
		foreach ( Document::collection_field_ids( $new_id ) as $field_id ) {
			wp_delete_post( $field_id, true );
		}
		wp_delete_post( $new_id, true );
	}

	private function copy_icon( WP_Post $source, int $target_id ): void {
		$icon = (string) get_post_meta( (int) $source->ID, 'cortext_document_icon', true );
		if ( '' !== $icon ) {
			update_post_meta( $target_id, 'cortext_document_icon', wp_slash( $icon ) );
		}
	}

	private function copy_thumbnail( WP_Post $source, int $target_id ): void {
		$thumbnail_id = (int) get_post_thumbnail_id( (int) $source->ID );
		if ( $thumbnail_id > 0 ) {
			set_post_thumbnail( $target_id, $thumbnail_id );
		}
	}
}
