<?php
/**
 * Where visitors can find a document besides its own page.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Documents;

defined( 'ABSPATH' ) || exit;

use Cortext\Block\DataView;
use Cortext\Documents;
use Cortext\PostType\Document;
use Cortext\PostType\PublishedOnPages;
use WP_Post;

/**
 * A private document can still show to visitors as a row of a published
 * collection, and unpublishing a page leaves the collections it shows as they
 * were. The app reads both here to say what visitors see.
 *
 * Each collection says whether it's public, so the app can follow a change
 * made in the same session without asking for every document again. Private
 * collections the current user can't read are left out.
 */
final class PublicPlaces {

	/**
	 * The live collections a document is in and the ones its content shows. A
	 * collection without a page of its own also brings the published documents
	 * where visitors see it.
	 *
	 * @param WP_Post $document Document.
	 * @return array{in:array<int,array{id:int,title:string,path:string,public:bool}>,shows:array<int,array{id:int,title:string,path:string,public:bool}>,pages:array<int,array{id:int,title:string,path:string}>|null}
	 */
	public static function for_document( WP_Post $document ): array {
		$shown = array_filter(
			array_map( 'get_post', array_diff( DataView::collection_ids_in( $document->post_content ), array( (int) $document->ID ) ) ),
			static fn( ?WP_Post $collection ): bool => $collection instanceof WP_Post
				&& Document::is_collection_post( $collection )
				&& Documents::is_live_status( $collection->post_status )
		);

		return array(
			'in'    => self::collections_with( $document ),
			'shows' => self::summaries( $shown ),
			'pages' => PublishedOnPages::is_only_on_pages( $document->ID ) ? array_map( array( self::class, 'summary' ), self::pages_with( $document->ID ) ) : null,
		);
	}

	/**
	 * The published documents with a block for a collection.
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
	 * @param int  $collection_id Collection.
	 * @param bool $shown_only    Whether to skip blocks hidden in the editor.
	 * @return WP_Post[]
	 */
	public static function published_with_block( int $collection_id, bool $shown_only = false ): array {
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

		return array_values(
			array_filter(
				array_map( 'get_post', $candidate_ids ),
				static fn( ?WP_Post $post ): bool => $post instanceof WP_Post
					&& count( DataView::blocks_for_collection( $post->post_content, $collection_id, $shown_only ) ) > 0
			)
		);
	}

	/**
	 * The documents where visitors see a collection. A table asks for each of
	 * its rows, so the answer is kept until a document changes.
	 *
	 * @param int $collection_id Collection.
	 * @return WP_Post[]
	 */
	private static function pages_with( int $collection_id ): array {
		$key = 'pages_with_' . $collection_id . ':' . wp_cache_get_last_changed( 'posts' );
		$ids = wp_cache_get( $key, 'cortext_public_places' );
		if ( ! is_array( $ids ) ) {
			$pages = array_filter( self::published_with_block( $collection_id, true ), array( PublishedOnPages::class, 'has_address' ) );
			$ids   = array_values( wp_list_pluck( $pages, 'ID' ) );
			wp_cache_set( $key, $ids, 'cortext_public_places', HOUR_IN_SECONDS );
		}
		return array_values( array_filter( array_map( 'get_post', $ids ) ) );
	}

	/**
	 * Whether visitors see a collection now, on its own page or in others. One
	 * without a page stays published after the documents that showed it aren't.
	 *
	 * @param WP_Post $collection Collection.
	 */
	private static function is_seen( WP_Post $collection ): bool {
		return 'publish' === $collection->post_status
			&& ( ! PublishedOnPages::is_only_on_pages( $collection->ID ) || count( self::pages_with( $collection->ID ) ) > 0 );
	}

	/**
	 * The live collections a document is in.
	 *
	 * @param WP_Post $document Document.
	 * @return array<int,array{id:int,title:string,path:string,public:bool}>
	 */
	public static function collections_with( WP_Post $document ): array {
		return self::summaries( ( new Documents() )->find_live_traits_for_document( $document ) );
	}

	/**
	 * The published collections where visitors see a document's row now.
	 *
	 * @param WP_Post $document Document.
	 * @return array<int,array{id:int,title:string,path:string,public:bool}>
	 */
	public static function showing_row( WP_Post $document ): array {
		if ( ! in_array( $document->post_status, array( 'private', 'publish' ), true ) ) {
			return array();
		}
		return array_values( array_filter( self::collections_with( $document ), static fn( array $collection ): bool => $collection['public'] ) );
	}

	/**
	 * Names, addresses and public state of the collections the user can know about.
	 *
	 * @param WP_Post[] $collections Collections.
	 * @return array<int,array{id:int,title:string,path:string,public:bool}>
	 */
	private static function summaries( array $collections ): array {
		$summaries = array();
		foreach ( $collections as $collection ) {
			$is_public = self::is_seen( $collection );
			if ( ! $is_public && ! current_user_can( 'read_post', $collection->ID ) ) {
				continue;
			}
			$summaries[] = self::summary( $collection ) + array( 'public' => $is_public );
		}
		return $summaries;
	}

	/**
	 * Name and address in Cortext.
	 *
	 * @param WP_Post $document Document.
	 * @return array{id:int,title:string,path:string}
	 */
	private static function summary( WP_Post $document ): array {
		$documents = new Documents();
		return array(
			'id'    => (int) $document->ID,
			'title' => $documents->post_title( $document ),
			'path'  => $documents->path_for( $document ),
		);
	}
}
