<?php
/**
 * Finding another WordPress site's REST API, and what it can list.
 *
 * A site announces its REST root in the `Link` header of its pages. When
 * it doesn't, the root is tried at `/wp-json/`, and then as `?rest_route=`,
 * the form sites without pretty permalinks use. WordPress.com announces a
 * root on its public API, `?rest_route=/sites/<site>`, whose routes put the
 * site after the namespace, like `/wp/v2/sites/<site>/posts`.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\WordPressSite;

defined( 'ABSPATH' ) || exit;

use WP_Error;

final class Site {

	/**
	 * Post types that hold the site's machinery rather than its content.
	 */
	private const HIDDEN_TYPES = array(
		'attachment',
		'nav_menu_item',
		'wp_block',
		'wp_template',
		'wp_template_part',
		'wp_global_styles',
		'wp_navigation',
		'wp_font_family',
		'wp_font_face',
		'feedback',
		'jetpack_form',
		'jp_pay_order',
		'jp_pay_product',
		'jp_act_log_event',
	);

	/**
	 * A site's address from what someone typed or pasted, as
	 * `scheme://host[:port][/path]` without a trailing slash, or null.
	 * Addresses without a scheme are taken as https.
	 *
	 * @param string $text Typed address.
	 */
	public static function address( string $text ): ?string {
		$text = trim( $text );
		if ( '' === $text ) {
			return null;
		}
		if ( ! preg_match( '#^[a-z][a-z0-9+.-]*://#i', $text ) ) {
			$text = 'https://' . $text;
		}
		$parts  = wp_parse_url( $text );
		$scheme = strtolower( (string) ( $parts['scheme'] ?? '' ) );
		if ( ! is_array( $parts ) || empty( $parts['host'] ) || ! in_array( $scheme, array( 'http', 'https' ), true ) ) {
			return null;
		}
		// A pasted REST root names its site too.
		$path = (string) preg_replace( '#/wp-json$#', '', rtrim( (string) ( $parts['path'] ?? '' ), '/' ) );
		$port = isset( $parts['port'] ) ? ':' . (int) $parts['port'] : '';
		return $scheme . '://' . strtolower( (string) $parts['host'] ) . $port . $path;
	}

	/**
	 * Finds the site's REST root and its name.
	 *
	 * @param string $address Site address, as `address` gives it.
	 * @param Client $client  Client, with the credentials to use, if any.
	 * @return array{root:string,name:string}|WP_Error
	 */
	public static function discover( string $address, Client $client ): array|WP_Error {
		$roots  = array_unique(
			array_filter(
				array(
					$client->announced_root( $address . '/' ),
					$address . '/wp-json/',
					$address . '/?rest_route=/',
				)
			)
		);
		$closed = null;
		foreach ( $roots as $root ) {
			$index = $client->get( self::endpoint( $root, '', array( '_fields' => 'name,namespaces' ) ) );
			if ( $index instanceof WP_Error ) {
				$code = $index->get_error_code();
				if ( in_array( $code, array( 'cortext_wordpress_site_rate_limited', 'cortext_wordpress_site_unauthorized' ), true ) ) {
					return $index;
				}
				if ( in_array( $code, array( 'cortext_wordpress_site_private', 'cortext_wordpress_site_forbidden', 'cortext_wordpress_site_redirected' ), true ) ) {
					$closed = $index;
				}
				continue;
			}
			if ( in_array( 'wp/v2', (array) ( $index['body']['namespaces'] ?? array() ), true ) ) {
				return array(
					'root' => $root,
					'name' => self::text( (string) ( $index['body']['name'] ?? '' ) ),
				);
			}
		}
		return $closed ?? new WP_Error( 'cortext_wordpress_site_missing', __( 'Couldn\'t find a WordPress site at that address. Check it and try again.', 'cortext' ), array( 'status' => 404 ) );
	}

	/**
	 * The kinds of content the site lists, with their taxonomies, as
	 * `{ slug, name, rest_base, taxonomies: { slug, name, rest_base }[] }`.
	 *
	 * @param Client $client Client.
	 * @param string $root   REST root.
	 * @return array[]|WP_Error
	 */
	public static function types( Client $client, string $root ): array|WP_Error {
		$types = $client->get( self::endpoint( $root, 'wp/v2/types' ) );
		if ( $types instanceof WP_Error ) {
			return $types;
		}
		$taxonomies = $client->get( self::endpoint( $root, 'wp/v2/taxonomies' ) );
		if ( $taxonomies instanceof WP_Error ) {
			return $taxonomies;
		}

		$known = array();
		foreach ( (array) $taxonomies['body'] as $slug => $taxonomy ) {
			if ( is_array( $taxonomy ) ) {
				$slug           = (string) ( $taxonomy['slug'] ?? $slug );
				$known[ $slug ] = array(
					'slug'      => $slug,
					'name'      => self::text( (string) ( $taxonomy['name'] ?? $slug ) ),
					'rest_base' => (string) ( $taxonomy['rest_base'] ?? $slug ),
				);
			}
		}

		$found = array();
		foreach ( (array) $types['body'] as $slug => $type ) {
			if ( ! is_array( $type ) ) {
				continue;
			}
			$slug      = (string) ( $type['slug'] ?? $slug );
			$rest_base = (string) ( $type['rest_base'] ?? '' );
			if (
				in_array( $slug, self::HIDDEN_TYPES, true )
				|| 'wp/v2' !== ( $type['rest_namespace'] ?? 'wp/v2' )
				// Routes with a pattern, like font faces, need a parent.
				|| ! preg_match( '#^[\w-]+(/[\w-]+)*$#', $rest_base )
			) {
				continue;
			}
			$found[] = array(
				'slug'       => $slug,
				'name'       => self::text( (string) ( $type['name'] ?? $slug ) ),
				'rest_base'  => $rest_base,
				'taxonomies' => array_values(
					array_filter(
						array_map(
							static fn( $taxonomy ) => $known[ (string) $taxonomy ] ?? null,
							(array) ( $type['taxonomies'] ?? array() )
						)
					)
				),
			);
		}
		return $found;
	}

	/**
	 * The address of a route under a REST root.
	 *
	 * @param string $root  REST root, like `https://example.com/wp-json/`
	 *                      or `https://example.com/?rest_route=/`.
	 * @param string $route Route, like `wp/v2/posts`, or empty for the root.
	 * @param array  $query Query arguments.
	 */
	public static function endpoint( string $root, string $route, array $query = array() ): string {
		$route = trim( $route, '/' );
		$query = array_map( 'rawurlencode', array_map( 'strval', $query ) );
		parse_str( (string) wp_parse_url( $root, PHP_URL_QUERY ), $root_query );
		if ( isset( $root_query['rest_route'] ) ) {
			$base = '/' . trim( (string) $root_query['rest_route'], '/' );
			if ( '' !== $route ) {
				// WordPress.com: `/sites/<site>` + `wp/v2/posts` is
				// `/wp/v2/sites/<site>/posts`.
				$base = preg_match( '#^/sites/[^/]+$#', $base ) && preg_match( '#^([^/]+/[^/]+)(.*)$#', $route, $match )
					? '/' . $match[1] . $base . $match[2]
					: rtrim( $base, '/' ) . '/' . $route;
			}
			return add_query_arg( array( 'rest_route' => $base ) + $query, $root );
		}
		$url = rtrim( strtok( $root, '?' ), '/' ) . '/' . ( '' === $route ? '' : $route );
		return array() === $query ? $url : add_query_arg( $query, $url );
	}

	/**
	 * Plain text from a name or title the REST API escaped for HTML. The
	 * no-break spaces texturize puts before a title's last word become
	 * plain ones.
	 *
	 * @param string $html Rendered text.
	 */
	public static function text( string $html ): string {
		return trim( str_replace( "\u{00A0}", ' ', html_entity_decode( wp_strip_all_tags( $html ), ENT_QUOTES | ENT_HTML5, 'UTF-8' ) ) );
	}
}
