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
use Cortext\PublicRows;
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
	 * The live collections a document is in and the ones its content shows.
	 *
	 * @param WP_Post $document Document.
	 * @return array{in:array<int,array{id:int,title:string,path:string,public:bool}>,shows:array<int,array{id:int,title:string,path:string,public:bool}>}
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
		);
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
		if ( ! in_array( $document->post_status, array( 'private', 'publish' ), true ) || ! PublicRows::is_ready( $document ) ) {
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
		$documents = new Documents();
		$summaries = array();
		foreach ( $collections as $collection ) {
			$is_public = 'publish' === $collection->post_status;
			if ( ! $is_public && ! current_user_can( 'read_post', $collection->ID ) ) {
				continue;
			}
			$summaries[] = array(
				'id'     => (int) $collection->ID,
				'title'  => $documents->post_title( $collection ),
				'path'   => $documents->path_for( $collection ),
				'public' => $is_public,
			);
		}
		return $summaries;
	}
}
