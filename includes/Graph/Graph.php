<?php
/**
 * Builds the graph of links between the documents a person can read.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Graph;

defined( 'ABSPATH' ) || exit;

use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use WP_Post;

final class Graph {

	public const LIMIT     = 1000;
	public const MAX_DEPTH = 2;

	// Around a document, the ones past its direct links only come along when
	// all of them fit in a map this size.
	public const AROUND_LIMIT = 60;

	// Archived and trashed documents stay out, like in backlinks.
	public const STATUSES = array( 'publish', 'draft', 'private' );

	// Posts are loaded this many at a time while checking access.
	private const CHUNK = 200;

	private GraphEdges $edges;
	private Documents $documents;

	/**
	 * Summary of each collection a formatted node belongs to, by id.
	 *
	 * @var array<int,array<string,mixed>>
	 */
	private array $collections = array();

	/**
	 * Relation field titles by id.
	 *
	 * @var array<int,string>
	 */
	private array $field_titles = array();

	/**
	 * Whether the person can see each relation field, by id.
	 *
	 * @var array<int,bool>
	 */
	private array $visible_fields = array();

	public function __construct( ?GraphEdges $edges = null, ?Documents $documents = null ) {
		$this->edges     = $edges ?? new GraphEdges();
		$this->documents = $documents ?? new Documents();
	}

	/**
	 * Every linked document in the workspace, most linked first, up to
	 * `$limit`. Documents with no links to other shown ones are left out.
	 *
	 * @param string[] $types Link types to include.
	 * @param int      $limit Most documents to return.
	 * @return array{nodes:array<int,array<string,mixed>>,edges:array<int,array{source:int,target:int,type:string,names?:array<int,string[]>}>,collections:array<int,array<string,mixed>>,truncated:bool}
	 */
	public function workspace( array $types, int $limit ): array {
		$this->collections = array();
		$edges             = $this->collect( $types, null );
		$degree            = self::degrees( $edges );
		uksort(
			$degree,
			static fn( int $a, int $b ): int => array( $degree[ $b ], $a ) <=> array( $degree[ $a ], $b )
		);

		list( $nodes, $truncated ) = $this->readable_nodes( array_keys( $degree ), $limit );
		return $this->shape( $nodes, $edges, $truncated, true );
	}

	/**
	 * The documents within `$depth` links of `$center`. A path only goes on
	 * through documents the person can read. Past the direct links, a step
	 * that would make more than `$around_limit` documents is left out whole:
	 * part of it would look as if the other documents had no links.
	 *
	 * @param int      $center Document in the middle.
	 * @param int      $depth  How many links away to go.
	 * @param string[] $types  Link types to include.
	 * @param int      $limit        Most documents to return.
	 * @param int      $around_limit Most documents to return when going past the direct links.
	 * @return array{nodes:array<int,array<string,mixed>>,edges:array<int,array{source:int,target:int,type:string,names?:array<int,string[]>}>,collections:array<int,array<string,mixed>>,truncated:bool}
	 */
	public function around( int $center, int $depth, array $types, int $limit, int $around_limit = self::AROUND_LIMIT ): array {
		$this->collections = array();
		list( $nodes )     = $this->readable_nodes( array( $center ), 1 );
		$edges             = array();
		$truncated         = false;
		$frontier          = array_keys( $nodes );

		for ( $hop = 0; $hop < $depth && array() !== $frontier; $hop++ ) {
			$found  = $this->collect( $types, $frontier );
			$edges += $found;

			$next = array();
			foreach ( $found as $edge ) {
				foreach ( array( $edge['source'], $edge['target'] ) as $id ) {
					if ( ! isset( $nodes[ $id ] ) ) {
						$next[ $id ] = true;
					}
				}
			}

			if ( 0 === $hop ) {
				list( $added, $truncated ) = $this->readable_nodes( array_keys( $next ), $limit - count( $nodes ) );
			} else {
				// One more than fits is enough to know that they don't.
				$room          = max( 0, min( $limit, $around_limit ) - count( $nodes ) );
				list( $added ) = $this->readable_nodes( array_keys( $next ), $room + 1 );
				if ( count( $added ) > $room ) {
					$truncated = true;
					break;
				}
			}
			$nodes   += $added;
			$frontier = array_keys( $added );
		}

		return $this->shape( $nodes, $edges, $truncated, false );
	}

	/**
	 * Links of the given types, one per pair of documents and type, keyed so
	 * that merging two sets drops repeats. A two-way relation is one link.
	 *
	 * @param string[]   $types Link types.
	 * @param int[]|null $ids   Documents the links must touch, or null for all.
	 * @return array<string,array{source:int,target:int,type:string}>
	 */
	private function collect( array $types, ?array $ids ): array {
		$readers = array(
			GraphEdges::TYPE_MENTION  => array( $this->edges, 'mentions' ),
			GraphEdges::TYPE_RELATION => array( $this->edges, 'relations' ),
			GraphEdges::TYPE_PARENT   => array( $this->edges, 'parents' ),
		);

		$edges = array();
		foreach ( array_intersect( GraphEdges::TYPES, $types ) as $type ) {
			$pairs = call_user_func( $readers[ $type ], $ids );
			if ( GraphEdges::TYPE_RELATION === $type ) {
				$pairs = $this->visible_relations( $pairs );
			}
			foreach ( $pairs as $pair ) {
				list( $source, $target ) = $pair;
				$key                     = $type . ':' . min( $source, $target ) . '-' . max( $source, $target );
				if ( ! isset( $edges[ $key ] ) ) {
					$edges[ $key ] = array(
						'source' => $source,
						'target' => $target,
						'type'   => $type,
					);
				}
				// A relation is named by its field, as seen from the document
				// that holds it: Books on a publisher, Publisher on a book.
				$name = isset( $pair[2] ) ? $this->field_title( $pair[2] ) : '';
				if ( '' !== $name && ! in_array( $name, $edges[ $key ]['names'][ $source ] ?? array(), true ) ) {
					$edges[ $key ]['names'][ $source ][] = $name;
				}
			}
		}
		return $edges;
	}

	/**
	 * Drops relations held in properties of collections the person can't see,
	 * so neither the link nor the property's name gives them away.
	 *
	 * @param array<int,array{0:int,1:int,2?:int}> $pairs Relation pairs with their field.
	 * @return array<int,array{0:int,1:int,2?:int}>
	 */
	public function visible_relations( array $pairs ): array {
		$field_ids = array_diff(
			array_unique( array_column( $pairs, 2 ) ),
			array_keys( $this->visible_fields )
		);
		if ( array() !== $field_ids ) {
			$owners = $this->edges->field_collections( $field_ids );
			if ( array() !== $owners ) {
				_prime_post_caches( array_unique( array_merge( ...array_values( $owners ) ) ), false, false );
			}
			foreach ( $field_ids as $field_id ) {
				$this->visible_fields[ $field_id ] = array() !== array_filter(
					array_map( 'get_post', $owners[ $field_id ] ?? array() ),
					static fn( ?WP_Post $collection ): bool => $collection instanceof WP_Post
						&& Document::can_access_collection_fields( $collection, 'view' )
				);
			}
		}

		return array_filter(
			$pairs,
			fn( array $pair ): bool => $this->visible_fields[ $pair[2] ?? 0 ] ?? false
		);
	}

	/**
	 * The title of a relation field, looked up once per request.
	 *
	 * @param int $field_id Relation field id.
	 */
	private function field_title( int $field_id ): string {
		if ( ! isset( $this->field_titles[ $field_id ] ) ) {
			$this->field_titles[ $field_id ] = trim( (string) get_post_field( 'post_title', $field_id ) );
		}
		return $this->field_titles[ $field_id ];
	}

	/**
	 * Formats the readable, live documents among `$ids`, in order, stopping
	 * at `$limit`.
	 *
	 * @param int[] $ids   Document ids, in the order to take them.
	 * @param int   $limit Most nodes to return.
	 * @return array{0:array<int,array<string,mixed>>,1:bool} Nodes keyed by id, and whether some were left out.
	 */
	private function readable_nodes( array $ids, int $limit ): array {
		$nodes = array();
		foreach ( array_chunk( $ids, max( 1, min( self::CHUNK, $limit ) ) ) as $chunk ) {
			_prime_post_caches( $chunk, true, true );
			DocumentIdentity::prime_icon_images( $chunk );
			foreach ( $chunk as $id ) {
				if ( count( $nodes ) >= $limit ) {
					return array( $nodes, true );
				}
				$node = $this->node( (int) $id );
				if ( null !== $node ) {
					$nodes[ $node['id'] ] = $node;
				}
			}
		}
		return array( $nodes, false );
	}

	/**
	 * A live document the person can read, or null.
	 *
	 * @param int $id Document id.
	 */
	public static function shown_post( int $id ): ?WP_Post {
		$post = get_post( $id );
		return $post instanceof WP_Post
			&& Document::POST_TYPE === $post->post_type
			&& in_array( $post->post_status, self::STATUSES, true )
			&& current_user_can( 'read_post', $id )
			? $post
			: null;
	}

	/**
	 * The node for a document, or null when it isn't shown.
	 *
	 * @param int $id Document id.
	 * @return array<string,mixed>|null
	 */
	private function node( int $id ): ?array {
		$post = self::shown_post( $id );
		if ( null === $post ) {
			return null;
		}

		// Null for a row with no live collection.
		$document = $this->documents->format_document( $post );
		if ( null === $document ) {
			return null;
		}

		$kind = Documents::kind_for_document( $post );
		$node = array(
			'id'         => $document['id'],
			'title'      => $document['title'],
			'path'       => $document['path'],
			'kind'       => $kind,
			'collection' => $document['collection']['id'] ?? null,
		);
		if ( isset( $document['icon'] ) ) {
			$node['icon'] = $document['icon'];
			// An uploaded icon goes with its address, so the map can draw it.
			$url = DocumentIdentity::icon_image_url( $document['icon'] );
			if ( '' !== $url ) {
				$node['icon_url'] = $url;
			}
		}

		// A row's collection, or a collection itself, names a group of the map.
		$summary = Documents::KIND_COLLECTION === $kind ? $document : ( $document['collection'] ?? null );
		if ( null !== $summary ) {
			$this->collections[ $summary['id'] ] = array(
				'id'    => $summary['id'],
				'title' => $summary['title'],
				'color' => Document::collection_color( $summary['id'] ),
			);
		}
		return $node;
	}

	/**
	 * Keeps the links whose two ends are shown and counts each node's links.
	 *
	 * @param array<int,array<string,mixed>>                         $nodes         Nodes keyed by id.
	 * @param array<string,array{source:int,target:int,type:string}> $edges         Candidate links.
	 * @param bool                                                   $truncated     Whether nodes were left out.
	 * @param bool                                                   $drop_isolated Whether to leave out nodes with no links.
	 * @return array{nodes:array<int,array<string,mixed>>,edges:array<int,array{source:int,target:int,type:string,names?:array<int,string[]>}>,collections:array<int,array<string,mixed>>,truncated:bool}
	 */
	private function shape( array $nodes, array $edges, bool $truncated, bool $drop_isolated ): array {
		$edges  = array_values(
			array_filter(
				$edges,
				static fn( array $edge ): bool => isset( $nodes[ $edge['source'] ], $nodes[ $edge['target'] ] )
			)
		);
		$degree = self::degrees( $edges );

		$shown       = array();
		$collections = array();
		foreach ( $nodes as $id => $node ) {
			$node['degree'] = $degree[ $id ] ?? 0;
			if ( $drop_isolated && 0 === $node['degree'] ) {
				continue;
			}
			$shown[] = $node;
			$group   = Documents::KIND_COLLECTION === $node['kind'] ? $node['id'] : $node['collection'];
			if ( null !== $group && isset( $this->collections[ $group ] ) ) {
				$collections[ $group ] = $this->collections[ $group ];
			}
		}

		return array(
			'nodes'       => $shown,
			'edges'       => $edges,
			'collections' => array_values( $collections ),
			'truncated'   => $truncated,
		);
	}

	/**
	 * Counts the links of each document.
	 *
	 * @param array<array{source:int,target:int,type:string}> $edges Links.
	 * @return array<int,int> Link count keyed by document id.
	 */
	private static function degrees( array $edges ): array {
		$degree = array();
		foreach ( $edges as $edge ) {
			$degree[ $edge['source'] ] = ( $degree[ $edge['source'] ] ?? 0 ) + 1;
			$degree[ $edge['target'] ] = ( $degree[ $edge['target'] ] ?? 0 ) + 1;
		}
		return $degree;
	}
}
