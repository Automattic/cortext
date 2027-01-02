<?php
/**
 * Lets a visitor's rows request name the published view it's for, and
 * nothing else about it.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Block;

defined( 'ABSPATH' ) || exit;

use Cortext\PostType\Document;
use Cortext\PostType\PublishedOnPages;
use Cortext\SubItems;
use WP_Post;

/**
 * Each view of a published data-view block gets a token when it renders. The
 * rows endpoint takes the view's filters, sort, grouping and properties from
 * it, so a request can't ask for more than the view shows.
 *
 * The token is encrypted, since a view can filter by a property it doesn't
 * show. It's the same for every visitor, so caches can share the responses.
 */
final class PublishedView {

	/** Request arg carrying the token. */
	public const PARAM = 'published_view';

	/**
	 * Tokens for the views of a rendered block, with the row keys each one
	 * shows.
	 *
	 * A view saved in the document the block sits in is looked up there again
	 * on every request, so changing or removing it, unpublishing the document
	 * or changing its password stops its token.
	 *
	 * Blocks also render outside a document's content, such as in a template,
	 * a widget area, a synced pattern or a Query Loop, with the document being
	 * shown as their `postId`. Those views show titles, and the properties the
	 * document itself shows of the collection. Their token carries the view
	 * and stops after two weeks.
	 *
	 * @param int     $collection_id Collection the block shows.
	 * @param int     $source_id     Document the block renders in, or 0.
	 * @param array[] $views         The block's views.
	 * @return array<int,array{token:string,keys:array<string,true>}> In the
	 *         order of the views. The token is empty when the viewer can't have one.
	 */
	public static function for_views( int $collection_id, int $source_id, array $views ): array {
		$source       = self::readable_source( $source_id, $collection_id );
		$field_ids    = Document::collection_field_ids( $collection_id );
		$children_key = SubItems::settings( $collection_id )['children_field'] ?? '';
		$source_views = null === $source ? array() : self::views_in( $source, $collection_id );
		$source_keys  = array();
		foreach ( $source_views as $view ) {
			$source_keys += PublicViewFields::keys( $view, $field_ids, $children_key );
		}
		$claims      = array( 'collection' => $collection_id ) + ( null === $source ? array() : array(
			'source' => $source->ID,
			'state'  => self::source_state( $source ),
		) );
		$signs_loose = self::can_show_any_view( $collection_id );

		$signed = array();
		foreach ( $views as $view ) {
			$keys = PublicViewFields::keys( $view, $field_ids, $children_key );
			$hash = self::view_hash( $view );
			if ( isset( $source_views[ $hash ] ) ) {
				$signed[] = array(
					'token' => self::encrypt( $claims + array( 'view_hash' => $hash ) ),
					'keys'  => $keys,
				);
				continue;
			}

			$keys     = array( 'title' => true ) + array_intersect_key( $keys, $source_keys );
			$signed[] = array(
				'token' => $signs_loose ? self::encrypt(
					$claims + array(
						'view' => $view,
						'keys' => array_keys( $keys ),
						'week' => self::week(),
					)
				) : '',
				'keys'  => $keys,
			);
		}
		return $signed;
	}

	/**
	 * The view a token names, while it's still published. Its `author` is the
	 * one of the document it's saved in, or 0 when it's saved elsewhere.
	 *
	 * @param string $token         Token from for_views().
	 * @param int    $collection_id Collection the request lists.
	 * @return array{view:array,keys:array<string,true>,source:int,author:int}|null
	 */
	public static function read( string $token, int $collection_id ): ?array {
		$claims = self::decrypt( $token );
		if ( null === $claims || $collection_id !== $claims['collection'] ) {
			return null;
		}

		$source_id = $claims['source'] ?? 0;
		$source    = $source_id > 0 ? get_post( $source_id ) : null;
		if ( $source_id > 0 && ( ! $source instanceof WP_Post || ! hash_equals( self::source_state( $source ), $claims['state'] ) ) ) {
			return null;
		}

		if ( isset( $claims['view'] ) ) {
			return in_array( $claims['week'], array( self::week(), self::week() - 1 ), true ) ? array(
				'view'   => $claims['view'],
				'keys'   => array_fill_keys( $claims['keys'], true ),
				'source' => $source_id,
				'author' => 0,
			) : null;
		}

		$view = null === $source ? null : self::views_in( $source, $collection_id )[ $claims['view_hash'] ] ?? null;
		return null === $view ? null : array(
			'view'   => $view,
			'keys'   => PublicViewFields::keys( $view, Document::collection_field_ids( $collection_id ), SubItems::settings( $collection_id )['children_field'] ?? '' ),
			'source' => $source_id,
			'author' => (int) $source->post_author,
		);
	}

	/**
	 * The document a block renders in, when the viewer can read it (and knows
	 * its password, when it has one). A block in a template renders even while
	 * the document's content asks for the password.
	 *
	 * The blocks of an unpublished document, as in a preview, count only for
	 * viewers who can read the collection in the editor.
	 *
	 * @param int $source_id     Document the block renders in.
	 * @param int $collection_id Collection the block shows.
	 */
	private static function readable_source( int $source_id, int $collection_id ): ?WP_Post {
		$source = $source_id > 0 ? get_post( $source_id ) : null;
		return $source instanceof WP_Post
			&& ! post_password_required( $source )
			&& ( PublishedOnPages::has_address( $source )
				|| ( current_user_can( 'read_post', $source->ID ) && self::can_read_in_editor( $collection_id ) ) )
			? $source
			: null;
	}

	/**
	 * Whether to sign a view that isn't saved in a published document. People
	 * who can write blocks but not read the collection could otherwise render
	 * any view of it, such as in a draft, and learn its values by filtering.
	 *
	 * @param int $collection_id Collection the block shows.
	 */
	private static function can_show_any_view( int $collection_id ): bool {
		return ! is_user_logged_in()
			|| self::can_read_in_editor( $collection_id )
			|| ( ! is_admin() && ! is_preview() && ! wp_is_serving_rest_request() );
	}

	private static function can_read_in_editor( int $collection_id ): bool {
		return current_user_can( Document::CAPABILITY ) && current_user_can( 'read_post', $collection_id );
	}

	/**
	 * The views a document's own blocks show of a collection, keyed by hash.
	 *
	 * @param WP_Post $source        Document.
	 * @param int     $collection_id Collection.
	 * @return array<string,array>
	 */
	private static function views_in( WP_Post $source, int $collection_id ): array {
		$views = array();
		foreach ( DataView::blocks_for_collection( $source->post_content, $collection_id, true ) as $attributes ) {
			foreach ( DataView::views_for_block( $attributes, $source->ID ) as $entry ) {
				$views[ self::view_hash( $entry['view'] ) ] = $entry['view'];
			}
		}
		return $views;
	}

	private static function view_hash( array $view ): string {
		return hash( 'sha256', (string) wp_json_encode( $view ) );
	}

	/**
	 * Changes when the document is published or unpublished, or its password
	 * changes.
	 *
	 * @param WP_Post $source Document.
	 */
	private static function source_state( WP_Post $source ): string {
		return hash_hmac( 'sha256', $source->post_status . '|' . $source->post_password, wp_salt( 'auth' ) );
	}

	private static function week(): int {
		return intdiv( time(), WEEK_IN_SECONDS );
	}

	private static function encrypt( array $claims ): string {
		$json = (string) wp_json_encode( $claims );
		// Derived from the content, so the same view always gets the same token.
		$nonce = substr( hash_hmac( 'sha256', $json, self::key( 'nonce' ), true ), 0, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES );
		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- Binary to text for a URL.
		return strtr( rtrim( base64_encode( $nonce . sodium_crypto_secretbox( $json, $nonce, self::key( 'token' ) ) ), '=' ), '+/', '-_' );
	}

	private static function decrypt( string $token ): ?array {
		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- Binary to text for a URL.
		$bytes = base64_decode( strtr( $token, '-_', '+/' ), true );
		if ( false === $bytes || strlen( $bytes ) <= SODIUM_CRYPTO_SECRETBOX_NONCEBYTES + SODIUM_CRYPTO_SECRETBOX_MACBYTES ) {
			return null;
		}
		$json   = sodium_crypto_secretbox_open(
			substr( $bytes, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES ),
			substr( $bytes, 0, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES ),
			self::key( 'token' )
		);
		$claims = false === $json ? null : json_decode( $json, true );
		return is_array( $claims ) ? $claims : null;
	}

	private static function key( string $purpose ): string {
		return hash_hmac( 'sha256', 'cortext-published-view-' . $purpose, wp_salt( 'auth' ), true );
	}
}
