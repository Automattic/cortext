<?php
/**
 * Addresses of documents, made only of names that visitors can see.
 *
 * WordPress builds the address of a nested document from the names of every
 * document above it. That holds while all of them are public. Otherwise the
 * address is the document's ID and its own name, `/cortext/93/setup/`, for
 * everyone: an address gets copied and shared. The ID goes first because
 * WordPress never gives a document a name made only of digits, so it can't be
 * mistaken for another document's.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\PostType;

defined( 'ABSPATH' ) || exit;

use WP_Post;
use WP_Query;

final class DocumentAddress {

	/**
	 * Path asked for in this request, when it leads to a document.
	 *
	 * @var string|null
	 */
	private ?string $requested = null;

	public function register(): void {
		add_filter( 'get_page_uri', array( $this, 'uri' ), 10, 2 );
		add_filter( 'attachment_link', array( $this, 'attachment_link' ), 10, 2 );
		add_filter( 'get_the_guid', array( $this, 'guid' ), 10, 2 );
		add_filter( 'block_core_breadcrumbs_items', array( $this, 'breadcrumbs' ) );
		add_action( 'pre_get_posts', array( $this, 'resolve' ) );
		// Before WordPress's own redirects and the desktop app's.
		add_action( 'template_redirect', array( $this, 'redirect_to_current' ), 9 );

		// After mentions, which already bring their current address.
		add_filter( 'the_content', array( $this, 'refresh_saved' ), 13 );
		add_filter( 'render_block_core/navigation-link', array( $this, 'refresh_saved' ) );
		add_filter( 'render_block_core/navigation-submenu', array( $this, 'refresh_saved' ) );
		add_filter( 'wp_nav_menu', array( $this, 'refresh_saved' ) );
	}

	/**
	 * The last part of a document's address, which every link to it uses.
	 *
	 * @param string  $uri  Names of the documents above, then its own.
	 * @param WP_Post $post Post.
	 */
	public function uri( string $uri, WP_Post $post ): string {
		return Document::POST_TYPE === $post->post_type && '' !== $post->post_name && ! self::is_public_above( $post )
			? $post->ID . '/' . $post->post_name
			: $uri;
	}

	/**
	 * A file's own page sits under its document's address, where the numbered
	 * form has no room for it.
	 *
	 * @param string $link    Address of the file's page.
	 * @param int    $post_id Attachment ID.
	 */
	public function attachment_link( string $link, int $post_id ): string {
		$parent = get_post_parent( $post_id );
		return $parent instanceof WP_Post && Document::POST_TYPE === $parent->post_type
			&& ! ( PublishedOnPages::has_address( $parent ) && self::is_public_above( $parent ) )
				? home_url( '/?attachment_id=' . $post_id )
				: $link;
	}

	/**
	 * The identifier is saved once, with the address of that day. The ID alone
	 * never goes out of date.
	 *
	 * @param string $guid    Saved identifier.
	 * @param int    $post_id Post ID.
	 */
	public function guid( string $guid, int $post_id ): string {
		return Document::POST_TYPE === get_post_type( $post_id )
			? home_url( '/?post_type=' . Document::POST_TYPE . '&p=' . $post_id )
			: $guid;
	}

	/**
	 * Leaves out the documents above that the viewer can't open.
	 *
	 * @param array<int,array<string,mixed>> $items Breadcrumbs. They carry an address, but no ID.
	 * @return array<int,array<string,mixed>>
	 */
	public function breadcrumbs( array $items ): array {
		return array_values(
			array_filter(
				$items,
				static function ( array $item ): bool {
					$url = (string) ( $item['url'] ?? '' );
					if ( preg_match( '/[?&]p=(\d+)/', $url, $matches ) ) {
						$post = self::document( (int) $matches[1] );
					} else {
						$post = preg_match( self::pattern(), $url, $matches ) ? self::find( $matches['path'] ) : null;
					}
					return null === $post || self::can_open( $post );
				}
			)
		);
	}

	/**
	 * Finds the document an address asks for, in every query that looks one up
	 * by its path: the page itself and WordPress's search for the post behind an
	 * address.
	 *
	 * An address with a name the viewer can't see gets the same answer as one
	 * with an invented name.
	 *
	 * @param WP_Query $query Query about to run.
	 */
	public function resolve( WP_Query $query ): void {
		$path = $query->get( Document::POST_TYPE );
		if ( '' === $path && in_array( Document::POST_TYPE, (array) $query->get( 'post_type' ), true ) ) {
			$path = $query->get( 'pagename' );
		}
		if ( ! is_string( $path ) || '' === $path ) {
			return;
		}

		$post  = self::find( $path );
		$named = ! self::is_numbered( $path );
		if ( null !== $post && ! ( self::can_open( $post ) && ( ! $named || self::can_open_above( $post ) ) ) ) {
			$post = null;
		}
		if ( $query->is_main_query() ) {
			$this->requested = $path;
		}
		if ( null !== $post && $named ) {
			return;
		}
		if ( $named ) {
			$post = self::find_public_by_name( $path );
		}

		foreach ( array( Document::POST_TYPE, 'pagename', 'name' ) as $name ) {
			$query->set( $name, '' );
		}
		$query->set( 'post_type', Document::POST_TYPE );
		$query->set( 'p', $post->ID ?? 0 );
		if ( null === $post ) {
			$query->set( 'post__in', array( 0 ) );
		}
	}

	/**
	 * Takes visitors from an earlier address to the current one. The redirect
	 * is temporary because publishing a document above changes the address, and
	 * unpublishing it changes it back.
	 */
	public function redirect_to_current(): void {
		$post = is_singular( Document::POST_TYPE ) ? get_queried_object() : null;
		if ( null === $this->requested || ! $post instanceof WP_Post ) {
			return;
		}
		if ( self::comparable( $this->requested ) === self::comparable( (string) get_page_uri( $post ) ) ) {
			return;
		}

		$address = is_embed() ? (string) get_post_embed_url( $post ) : (string) get_permalink( $post );
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Only carries the visitor's own parameters over.
		$args = array_diff_key( wp_unslash( $_GET ), array_flip( array( Document::POST_TYPE, 'post_type', 'pagename', 'name', 'p' ) ) );
		if ( (int) get_query_var( 'page' ) > 1 ) {
			$args['page'] = get_query_var( 'page' );
		}
		if ( wp_safe_redirect( array() === $args ? $address : add_query_arg( urlencode_deep( $args ), $address ) ) ) {
			exit;
		}
	}

	/**
	 * Brings the addresses saved in a text up to date.
	 *
	 * Links keep the address the document had when they were added. One that
	 * leads nowhere keeps only its last name, since the others may be private.
	 *
	 * @param string $html Rendered HTML.
	 */
	public function refresh_saved( string $html ): string {
		return preg_replace_callback(
			self::pattern(),
			static function ( array $matches ): string {
				preg_match( '#^(.+?)(/(?:embed|\d+))?/*$#', $matches['path'], $parts );
				$path = $parts[1];
				$page = $parts[2] ?? '';
				$post = self::find( $path );
				if ( null === $post && ! self::is_numbered( $path ) ) {
					$post = self::find_public_by_name( $path );
				}
				if ( null === $post ) {
					return str_contains( $path, '/' ) && ! self::is_numbered( $path )
						? $matches['base'] . self::last_name( $path ) . '/'
						: $matches[0];
				}
				if ( 'attachment' === $post->post_type ) {
					return esc_url( (string) get_attachment_link( $post ) );
				}
				if ( self::comparable( $path ) === self::comparable( (string) get_page_uri( $post ) ) ) {
					return $matches[0];
				}
				$address = (string) get_permalink( $post );
				return esc_url( '' === $page ? $address : untrailingslashit( $address ) . $page . '/' );
			},
			$html
		) ?? $html;
	}

	/**
	 * Whether visitors can open everything above a document.
	 *
	 * @param WP_Post $post Document.
	 */
	private static function is_public_above( WP_Post $post ): bool {
		foreach ( get_post_ancestors( $post ) as $id ) {
			$above = get_post( $id );
			if ( $above instanceof WP_Post && ! PublishedOnPages::has_address( $above ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Whether the current viewer can open a post.
	 *
	 * @param WP_Post $post Post.
	 */
	private static function can_open( WP_Post $post ): bool {
		return PublishedOnPages::has_address( $post ) || current_user_can( 'read_post', $post->ID );
	}

	private static function can_open_above( WP_Post $post ): bool {
		foreach ( get_post_ancestors( $post ) as $id ) {
			$above = get_post( $id );
			if ( $above instanceof WP_Post && ! self::can_open( $above ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * The document or file at a path, whoever asks.
	 *
	 * @param string $path Path after the documents' base.
	 */
	private static function find( string $path ): ?WP_Post {
		if ( self::is_numbered( $path ) ) {
			return self::document( (int) $path );
		}
		$post = get_page_by_path( $path, OBJECT, Document::POST_TYPE );
		return $post instanceof WP_Post ? $post : null;
	}

	private static function document( int $post_id ): ?WP_Post {
		$post = $post_id > 0 ? get_post( $post_id ) : null;
		return $post instanceof WP_Post && Document::POST_TYPE === $post->post_type ? $post : null;
	}

	private static function is_numbered( string $path ): bool {
		return 1 === preg_match( '#^\d+(?:/[^/]*)?$#', trim( $path, '/' ) );
	}

	/**
	 * The only public document with the last name in a path. With several, there
	 * is no telling which one was meant.
	 *
	 * @param string $path Path after the documents' base.
	 */
	private static function find_public_by_name( string $path ): ?WP_Post {
		$found = get_posts(
			array(
				'post_type'                 => Document::POST_TYPE,
				'post_status'               => 'publish',
				'post_name__in'             => array( sanitize_title_for_query( rawurldecode( self::last_name( $path ) ) ) ),
				'numberposts'               => 2,
				'suppress_filters'          => false,
				PublishedOnPages::QUERY_VAR => true,
			)
		);
		return 1 === count( $found ) ? $found[0] : null;
	}

	private static function last_name( string $path ): string {
		$names = explode( '/', trim( $path, '/' ) );
		return end( $names );
	}

	private static function comparable( string $path ): string {
		return mb_strtolower( rawurldecode( trim( $path, '/' ) ) );
	}

	/**
	 * Matches the addresses of documents on this site, with or without pretty
	 * permalinks.
	 */
	private static function pattern(): string {
		global $wp_rewrite;

		$tag   = '%' . Document::POST_TYPE . '%';
		$bases = array( home_url( '/?' . Document::POST_TYPE . '=' ) );
		$named = $wp_rewrite->get_extra_permastruct( Document::POST_TYPE );
		if ( is_string( $named ) ) {
			$bases[] = home_url( substr( $named, 0, (int) strpos( $named, $tag ) ) );
		}
		$bases = array_map( static fn( string $base ): string => preg_quote( (string) preg_replace( '#^https?:#', '', $base ), '#' ), $bases );

		// Punctuation right after an address belongs to the sentence.
		return '#(?<base>(?:https?:)?(?:' . implode( '|', $bases ) . '))(?<path>[^\s"\'<>?\#&]*[^\s"\'<>?\#&.,;:!)])#i';
	}
}
