<?php
/**
 * Picks the few documents worth going to from the one that is open.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Graph;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\Relations;
use Cortext\Taxonomy\TraitTaxonomy;
use WP_Post;
use WP_Query;

/**
 * The command palette loads these when a document opens, so this stops at a
 * handful instead of formatting every link like `Graph` does.
 */
final class RelatedDocuments {

	public const LIMIT = 8;

	// Rows checked for access before giving up on a collection.
	private const CANDIDATES = 50;

	private GraphEdges $edges;
	private Graph $graph;
	private Documents $documents;

	public function __construct( ?GraphEdges $edges = null, ?Graph $graph = null, ?Documents $documents = null ) {
		$this->edges     = $edges ?? new GraphEdges();
		$this->graph     = $graph ?? new Graph( $this->edges );
		$this->documents = $documents ?? new Documents();
	}

	/**
	 * The rows edited last in a collection, or the documents linked to any
	 * other document. Only documents the person can read.
	 *
	 * @param WP_Post $post Open document.
	 * @return array<int,array<string,mixed>> Documents, with the `link` that joins each one when there is one.
	 */
	public function for_document( WP_Post $post ): array {
		return Document::is_collection_post( $post )
			? $this->last_edited( (int) $post->ID )
			: $this->linked( (int) $post->ID );
	}

	/**
	 * Rows of a collection, the last edited first.
	 *
	 * @param int $collection_id Collection id.
	 * @return array<int,array<string,mixed>>
	 */
	private function last_edited( int $collection_id ): array {
		$query = new WP_Query(
			array(
				'post_type'           => Document::POST_TYPE,
				'post_status'         => Graph::STATUSES,
				'posts_per_page'      => self::CANDIDATES,
				'ignore_sticky_posts' => true,
				'no_found_rows'       => true,
				'orderby'             => array(
					'modified' => 'DESC',
					'ID'       => 'DESC',
				),
				// phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_tax_query -- Traits are how a collection knows its rows.
				'tax_query'           => array(
					array(
						'taxonomy' => TraitTaxonomy::TAXONOMY,
						'field'    => 'term_id',
						'terms'    => array( Relations::trait_term_id_for_collection( $collection_id ) ),
					),
				),
			)
		);
		return $this->take( array_fill_keys( wp_list_pluck( $query->posts, 'ID' ), null ) );
	}

	/**
	 * Documents linked to one: first one per property, in the order of its
	 * properties, then the rest. Links other documents make come after its own.
	 *
	 * @param int $id Document id.
	 * @return array<int,array<string,mixed>>
	 */
	private function linked( int $id ): array {
		$own   = array_fill_keys( array_keys( Document::trait_field_contexts( $id ) ), array() );
		$other = array();
		foreach ( $this->graph->visible_relations( $this->edges->relations( array( $id ) ) ) as list( $source, $target, $field_id ) ) {
			if ( $source === $id ) {
				$own[ $field_id ][] = $target;
			} else {
				$other[ $field_id ][] = $source;
			}
		}
		$mentions = array(
			'mentions'     => array(),
			'mentioned_in' => array(),
		);
		foreach ( $this->edges->mentions( array( $id ) ) as list( $source, $target ) ) {
			if ( $source === $id ) {
				$mentions['mentions'][] = $target;
			} else {
				$mentions['mentioned_in'][] = $source;
			}
		}

		$groups = array();
		foreach ( array( $own, $other ) as $fields ) {
			foreach ( $fields as $field_id => $ids ) {
				$groups[] = array( trim( (string) get_post_field( 'post_title', $field_id ) ), $ids );
			}
		}
		$groups[] = array( __( 'Mentioned here', 'cortext' ), $mentions['mentions'] );
		$groups[] = array( __( 'Mentions this', 'cortext' ), $mentions['mentioned_in'] );

		// A document goes with the first group that has it, so a two-way
		// relation is named by the open document's own property.
		$seen = array();
		foreach ( $groups as $index => list( , $ids ) ) {
			$ids                 = array_values( array_diff( array_unique( $ids ), $seen ) );
			$seen                = array_merge( $seen, $ids );
			$groups[ $index ][1] = $ids;
		}

		$links  = array();
		$rounds = array() === $seen ? 0 : max( array_map( static fn( array $group ): int => count( $group[1] ), $groups ) );
		for ( $round = 0; $round < $rounds; $round++ ) {
			foreach ( $groups as list( $label, $ids ) ) {
				if ( isset( $ids[ $round ] ) ) {
					$links[ $ids[ $round ] ] = $label;
				}
			}
		}
		return $this->take( $links );
	}

	/**
	 * Formats the first documents of a list that the person can read.
	 *
	 * @param array<int,?string> $links What joins each document, by document id.
	 * @return array<int,array<string,mixed>>
	 */
	private function take( array $links ): array {
		$found = array();
		foreach ( array_chunk( $links, self::LIMIT, true ) as $chunk ) {
			_prime_post_caches( array_keys( $chunk ), true, true );
			foreach ( $chunk as $id => $link ) {
				$post     = Graph::shown_post( $id );
				$document = null === $post
					? null
					: $this->documents->format_document(
						$post,
						array(
							'include_tables'       => true,
							'include_parent_title' => true,
						)
					);
				if ( null === $document ) {
					continue;
				}
				if ( null !== $link ) {
					$document['link'] = $link;
				}
				$found[] = $document;
				if ( count( $found ) >= self::LIMIT ) {
					return $found;
				}
			}
		}
		return $found;
	}
}
