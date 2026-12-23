<?php
/**
 * Materializes formula field values into row meta.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Formula;

// phpcs:disable Generic.Commenting.DocComment.MissingShort
// phpcs:disable Squiz.Commenting.FunctionComment.MissingParamTag,Squiz.Commenting.FunctionComment.ParamNameNoMatch,Squiz.Commenting.FunctionComment.IncorrectTypeHint,Squiz.Commenting.FunctionCommentThrowTag.Missing,Squiz.Commenting.FunctionComment.SpacingAfterParamType

use Cortext\Documents;
use Cortext\Fields\DateValue;
use Cortext\PostType\Document;
use Cortext\Relations;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Post;

final class Materializer {

	/** Rows loaded at once when recalculating a whole collection. */
	private const CHUNK = 500;

	public static function recompute_collection( int $collection_id ): void {
		// tech-debt.md#td-formula-materialized-values: v0 keeps formula output fresh with synchronous materialization.
		$field_ids = self::formula_field_ids_in_order( $collection_id );
		if ( array() === $field_ids ) {
			return;
		}
		$relation_ids = self::relation_field_ids_read_by( $field_ids );
		// A persistent cache is shared with other requests, so it keeps
		// what it holds.
		$drop = ! wp_using_ext_object_cache();

		// Rows load in chunks, with the documents their formulas read
		// through relations, and leave the cache once stored, so queries
		// don't grow with each row and memory stays about the same.
		foreach ( array_chunk( self::row_ids_for_collection( $collection_id ), self::CHUNK ) as $chunk ) {
			_prime_post_caches( $chunk, false, true );
			$linked = array();
			foreach ( $chunk as $row_id ) {
				foreach ( $relation_ids as $relation_id ) {
					foreach ( Relations::relation_values( $row_id, $relation_id ) as $linked_id ) {
						$linked[ $linked_id ] = true;
					}
				}
			}
			$linked = array_keys( array_diff_key( $linked, array_flip( $chunk ) ) );
			foreach ( array_chunk( $linked, self::CHUNK ) as $group ) {
				_prime_post_caches( $group, false, true );
			}

			foreach ( $chunk as $row_id ) {
				$row = get_post( $row_id );
				if ( $row instanceof WP_Post ) {
					foreach ( $field_ids as $field_id ) {
						self::materialize_field( $row, $field_id );
					}
				}
			}
			if ( $drop ) {
				$loaded = array_merge( $chunk, $linked );
				wp_cache_delete_multiple( $loaded, 'posts' );
				wp_cache_delete_multiple( $loaded, 'post_meta' );
			}
		}
	}

	public static function recompute_volatile_collection( int $collection_id ): void {
		if ( ! self::collection_has_volatile_formula( $collection_id ) ) {
			return;
		}
		self::recompute_collection( $collection_id );
	}

	public static function collection_has_volatile_formula( int $collection_id ): bool {
		foreach ( Document::collection_field_ids( $collection_id ) as $raw_field_id ) {
			$field_id = (int) $raw_field_id;
			if (
				$field_id > 0 &&
				'formula' === (string) get_post_meta( $field_id, 'type', true ) &&
				'1' === (string) get_post_meta( $field_id, 'formula_is_volatile', true )
			) {
				return true;
			}
		}
		return false;
	}

	public static function recompute_posts( int $collection_id, array $posts ): void {
		foreach ( $posts as $post ) {
			if ( $post instanceof WP_Post ) {
				self::recompute_row( $collection_id, $post->ID );
			}
		}
	}

	public static function recompute_row( int $collection_id, int $row_id ): void {
		$row = get_post( $row_id );
		if ( ! $row instanceof WP_Post ) {
			return;
		}

		foreach ( self::formula_field_ids_in_order( $collection_id ) as $field_id ) {
			self::materialize_field( $row, $field_id );
		}
	}

	/**
	 * Calculates a row's value for a formula without storing it.
	 *
	 * @param WP_Post         $row      Row the formula belongs to.
	 * @param int             $field_id Formula field id.
	 * @param LiveValues|null $live     For public reads: calculates the
	 *                                  volatile formulas this one reads too,
	 *                                  instead of reading their stored values.
	 */
	public static function formula_value( WP_Post $row, int $field_id, ?LiveValues $live = null ): mixed {
		$ast = self::stored_ast( $field_id );
		if ( null === $ast ) {
			return null;
		}
		try {
			$result = ( new Evaluator( $live ) )->evaluate( $ast, $row );
			// A date range keeps its end, stored the way date properties store one.
			if ( null !== $result['value'] && ! empty( $result['end'] ) ) {
				return DateValue::join( (string) $result['value'], (string) $result['end'] );
			}
			return $result['value'];
		} catch ( FormulaEvalError ) {
			return null;
		}
	}

	private static function materialize_field( WP_Post $row, int $field_id ): void {
		$value = self::formula_value( $row, $field_id );
		$key   = Relations::meta_key( $field_id );
		if ( null === $value || '' === $value ) {
			delete_post_meta( $row->ID, $key );
			return;
		}
		// Rows are recomputed on every editor read, so skip the write when the stored
		// value already matches. Core's own check compares strictly, and a
		// computed `2.0` never equals the stored `'2'`.
		$stored = get_metadata_raw( 'post', $row->ID, $key, false );
		if (
			is_array( $stored )
			&& count( $stored ) === 1
			&& (string) maybe_serialize( $stored[0] ) === (string) maybe_serialize( $value )
		) {
			return;
		}
		update_post_meta( $row->ID, $key, wp_slash( $value ) );
	}

	/**
	 * @return int[]
	 */
	private static function formula_field_ids_in_order( int $collection_id ): array {
		$field_ids = array();
		foreach ( Document::collection_field_ids( $collection_id ) as $raw_field_id ) {
			$field_id = (int) $raw_field_id;
			if ( $field_id > 0 && 'formula' === (string) get_post_meta( $field_id, 'type', true ) ) {
				$field_ids[] = $field_id;
			}
		}

		$formula_set = array_fill_keys( $field_ids, true );
		$deps        = array();
		foreach ( $field_ids as $field_id ) {
			$deps[ $field_id ] = array_values(
				array_filter(
					self::stored_deps( $field_id ),
					static fn( int $dep_id ): bool => isset( $formula_set[ $dep_id ] )
				)
			);
		}

		$ordered = array();
		$visited = array();
		$visit   = function ( int $field_id ) use ( &$visit, &$deps, &$visited, &$ordered ): void {
			if ( isset( $visited[ $field_id ] ) ) {
				return;
			}
			$visited[ $field_id ] = true;
			foreach ( $deps[ $field_id ] ?? array() as $dep_id ) {
				$visit( (int) $dep_id );
			}
			$ordered[] = $field_id;
		};
		foreach ( $field_ids as $field_id ) {
			$visit( $field_id );
		}
		return $ordered;
	}

	/**
	 * @return int[]
	 */
	private static function relation_field_ids_read_by( array $formula_ids ): array {
		$relation_ids = array();
		foreach ( $formula_ids as $formula_id ) {
			foreach ( self::stored_deps( $formula_id ) as $dep_id ) {
				$type = (string) get_post_meta( $dep_id, 'type', true );
				if ( 'rollup' === $type ) {
					$dep_id = (int) get_post_meta( $dep_id, 'rollup_relation_field_id', true );
					$type   = 'relation';
				}
				if ( $dep_id > 0 && 'relation' === $type ) {
					$relation_ids[ $dep_id ] = true;
				}
			}
		}
		return array_keys( $relation_ids );
	}

	/**
	 * @return int[]
	 */
	private static function row_ids_for_collection( int $collection_id ): array {
		$collection = get_post( $collection_id );
		if ( ! $collection instanceof WP_Post || ! Document::is_collection_post( $collection ) ) {
			return array();
		}
		$term_id = TraitTaxonomy::term_id_for_trait( $collection_id );
		if ( $term_id < 1 ) {
			return array();
		}
		if ( self::is_wordbless_active() ) {
			$ids = array();
			foreach ( \WorDBless\Posts::init()->posts as $post ) {
				if (
					is_object( $post ) &&
					Document::POST_TYPE === $post->post_type &&
					in_array( $post->post_status, array( 'draft', 'pending', 'private', 'publish', 'future', 'inherit', Documents::STATUS_ARCHIVED ), true )
				) {
					$term_ids = wp_get_object_terms( (int) $post->ID, TraitTaxonomy::TAXONOMY, array( 'fields' => 'ids' ) );
					if ( is_array( $term_ids ) && in_array( $term_id, array_map( 'intval', $term_ids ), true ) ) {
						$ids[] = (int) $post->ID;
					}
				}
			}
			return $ids;
		}
		return array_map(
			'intval',
			get_posts(
				array(
					'post_type'      => Document::POST_TYPE,
					'post_status'    => array( 'draft', 'pending', 'private', 'publish', 'future', 'inherit', Documents::STATUS_ARCHIVED ),
					'posts_per_page' => -1,
					'fields'         => 'ids',
					'tax_query'      => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query
						array(
							'taxonomy' => TraitTaxonomy::TAXONOMY,
							'field'    => 'term_id',
							'terms'    => array( $term_id ),
						),
					),
				)
			)
		);
	}

	private static function is_wordbless_active(): bool {
		return defined( 'WP_REPAIRING' ) && WP_REPAIRING && class_exists( '\WorDBless\Posts' );
	}

	/**
	 * @return array<string,mixed>|null
	 */
	private static function stored_ast( int $field_id ): ?array {
		$raw = (string) get_post_meta( $field_id, 'formula_ast', true );
		if ( '' === $raw ) {
			return null;
		}
		// Keyed by the source, so an edited formula decodes again.
		static $decoded    = array();
		$decoded[ $raw ] ??= json_decode( $raw, true );
		return is_array( $decoded[ $raw ] ) ? $decoded[ $raw ] : null;
	}

	/**
	 * @return int[]
	 */
	private static function stored_deps( int $field_id ): array {
		$raw = (string) get_post_meta( $field_id, 'formula_dep_field_ids', true );
		if ( '' === $raw ) {
			return array();
		}
		$decoded = json_decode( $raw, true );
		return is_array( $decoded ) ? array_values( array_filter( array_map( 'intval', $decoded ) ) ) : array();
	}
}
