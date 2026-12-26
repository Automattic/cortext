<?php
/**
 * Names published views the way the pages showing them do.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Block\DataView;
use Cortext\Block\PublishedView;

trait PublishedViewTokens {

	/**
	 * The token a document's page carries for the first view of a collection.
	 *
	 * @param int $page_id       Document showing the collection.
	 * @param int $collection_id Collection.
	 */
	private static function view_token( int $page_id, int $collection_id ): string {
		$blocks = DataView::blocks_for_collection( get_post( $page_id )->post_content, $collection_id );
		$views  = DataView::views_for_block( $blocks[0] ?? array( 'collectionId' => $collection_id ), $page_id );

		return PublishedView::for_views( $collection_id, $page_id, array_column( $views, 'view' ) )[0]['token'];
	}
}
