<?php
/**
 * What published pages show instead of the title of a document the viewer
 * can't open: every mention, relation, rollup and formula follows this rule.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Frontend;

use Cortext\PostType\Document;
use Cortext\PostType\PublishedOnPages;
use Cortext\Relations;
use Cortext\Taxonomy\MentionTaxonomy;
use WP_Post;

defined( 'ABSPATH' ) || exit;

final class PrivateTitles {

	public function register(): void {
		add_action( 'transition_post_status', array( $this, 'refresh_pages' ), 20, 3 );
	}

	/**
	 * Whether the viewer can't open a document, so its title stays out of
	 * what they see.
	 *
	 * @param WP_Post $document Document a page names.
	 */
	public static function is_hidden( WP_Post $document ): bool {
		return ! PublishedOnPages::has_address( $document ) && ! current_user_can( 'read_post', $document->ID );
	}

	/**
	 * The words shown instead of the title.
	 *
	 * @param bool $is_list Whether they stand for the hidden ones of a list,
	 *                      which reads the same however many there are.
	 */
	public static function label( bool $is_list = false ): string {
		return $is_list ? __( 'Private documents', 'cortext' ) : __( 'Private document', 'cortext' );
	}

	/**
	 * Tells page caches to make again the published pages that name a
	 * document when it stops or starts being public, since they saved its
	 * title or the words instead.
	 *
	 * @param string  $new_status New status.
	 * @param string  $old_status Previous status.
	 * @param WP_Post $document   Document whose status changed.
	 */
	public function refresh_pages( string $new_status, string $old_status, WP_Post $document ): void {
		if ( Document::POST_TYPE !== $document->post_type || ( 'publish' === $new_status ) === ( 'publish' === $old_status ) ) {
			return;
		}

		$mention  = MentionTaxonomy::term_id_for_target( $document->ID );
		$page_ids = $mention > 0 ? get_objects_in_term( $mention, MentionTaxonomy::TAXONOMY ) : array();
		$page_ids = is_array( $page_ids ) ? $page_ids : array();
		// Both sides of a relation hold it, so the document knows who links to it.
		foreach ( array_keys( Document::trait_field_contexts( $document->ID ) ) as $field_id ) {
			if ( 'relation' === get_post_meta( $field_id, 'type', true ) ) {
				array_push( $page_ids, ...Relations::relation_values( $document->ID, $field_id ) );
			}
		}

		$page_ids = array_values( array_unique( array_map( 'intval', $page_ids ) ) );
		_prime_post_caches( $page_ids, false, false );
		foreach ( $page_ids as $page_id ) {
			if ( 'publish' === get_post_status( $page_id ) ) {
				clean_post_cache( $page_id );
			}
		}
	}
}
