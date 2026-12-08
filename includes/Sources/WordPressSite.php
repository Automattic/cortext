<?php
/**
 * Synced collection source: the posts, pages or other content of another
 * WordPress site, through its REST API.
 *
 * Each item is a row: its title, and its author, dates, terms and link as
 * properties, with the content, as the site renders it, converted to
 * blocks. Public sites need no credentials. Signed in to a site with an
 * application password, the collection brings drafts, pending, scheduled
 * and private items too, and their status.
 *
 * A listing goes by id, so an item edited while a sync pages through it
 * stays on its page. A sync after the first asks for what was modified
 * since the last one; only a listing of everything takes out what the
 * site no longer has, or no longer shows.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sources;

defined( 'ABSPATH' ) || exit;

use Cortext\Html\HtmlToBlocks;
use Cortext\WordPressSite\Client;
use Cortext\WordPressSite\Credentials;
use Cortext\WordPressSite\Site;
use WP_Error;

final class WordPressSite implements Source {

	public const TYPE = 'wordpress-site';

	private const PER_PAGE = 50;

	/**
	 * Seconds `modified_after` reaches back past the last sync, since the
	 * site's clock and this one's may not agree.
	 */
	private const CLOCK_MARGIN = 5 * MINUTE_IN_SECONDS;

	/** Terms per taxonomy the REST API embeds in an item at most. */
	private const EMBEDDED_TERMS = 10;

	/** What a listing asks the site to send of each item. */
	private const FIELDS = 'id,date_gmt,modified_gmt,status,link,title,content,_links,_embedded';

	/**
	 * Adds the source to the ones synced collections can sync from.
	 *
	 * @param array<string,Source> $sources Sources by type.
	 */
	public static function register( $sources ): array {
		$sources                 = is_array( $sources ) ? $sources : array();
		$sources[ self::TYPE ] ??= new self();
		return $sources;
	}

	public function name(): string {
		return __( 'A WordPress site', 'cortext' );
	}

	public function check( array $config, int $user_id ): array|WP_Error {
		$site = Site::address( (string) ( $config['site'] ?? $config['url'] ?? '' ) );
		if ( null === $site ) {
			return new WP_Error( 'cortext_wordpress_site_address', __( 'Couldn\'t tell which site that is. Type its address, like example.com.', 'cortext' ), array( 'status' => 400 ) );
		}
		$credentials = ( new Credentials( $user_id ) )->get( $site );
		$client      = new Client( $credentials );
		$found       = Site::discover( $site, $client );
		if ( $found instanceof WP_Error ) {
			return $found;
		}
		$types = Site::types( $client, $found['root'] );
		if ( $types instanceof WP_Error ) {
			return $types;
		}
		$slug = (string) ( $config['type'] ?? '' );
		$type = current( array_filter( $types, static fn( array $type ): bool => $type['slug'] === $slug ) );
		if ( false === $type ) {
			return new WP_Error( 'cortext_wordpress_site_type', __( 'Couldn\'t find that kind of content on the site. Pick another one.', 'cortext' ), array( 'status' => 400 ) );
		}

		$checked = array(
			'url'           => $found['root'],
			'site'          => $site,
			'site_name'     => $found['name'],
			'type'          => $slug,
			'type_name'     => $type['name'],
			'rest_base'     => $type['rest_base'],
			'taxonomies'    => array_map(
				static fn( array $taxonomy ): array => array(
					'slug' => $taxonomy['slug'],
					'name' => $taxonomy['name'],
				),
				$type['taxonomies']
			),
			'authenticated' => null !== $credentials,
		);
		// One item, asked for the way syncs ask, so a listing the site
		// turns down shows now rather than on the first sync.
		$probe = $client->get( self::listing_url( $checked, 1, array( 'per_page' => 1 ) ) );
		return $probe instanceof WP_Error ? $probe : $checked;
	}

	public function can_sync( array $config, int $user_id ): bool {
		return empty( $config['authenticated'] ) || null !== ( new Credentials( $user_id ) )->get( (string) ( $config['site'] ?? '' ) );
	}

	public function label( array $config ): string {
		$site = (string) ( $config['site_name'] ?? '' );
		return sprintf(
			/* translators: 1: site name, 2: kind of content, like "Posts". */
			__( '%1$s: %2$s', 'cortext' ),
			'' === $site ? (string) wp_parse_url( (string) ( $config['site'] ?? '' ), PHP_URL_HOST ) : $site,
			(string) ( $config['type_name'] ?? '' )
		);
	}

	public function url( array $config ): string {
		return (string) ( $config['site'] ?? '' );
	}

	public function row_url( array $config, string $id ): string {
		// The content is in Cortext; the Link property points to the site.
		return '';
	}

	public function stale_after(): int {
		return 15 * MINUTE_IN_SECONDS;
	}

	public function schema( array $config ): array {
		$schema = array(
			array(
				'key'  => 'author',
				'name' => __( 'Author', 'cortext' ),
				'type' => 'text',
			),
			array(
				'key'  => 'date',
				'name' => __( 'Date', 'cortext' ),
				'type' => 'datetime',
			),
			array(
				'key'  => 'modified',
				'name' => __( 'Modified', 'cortext' ),
				'type' => 'datetime',
			),
		);
		if ( ! empty( $config['authenticated'] ) ) {
			$schema[] = array(
				'key'     => 'status',
				'name'    => __( 'Status', 'cortext' ),
				'type'    => 'select',
				'options' => PostTypeSource::status_options(),
			);
		}
		foreach ( (array) ( $config['taxonomies'] ?? array() ) as $taxonomy ) {
			$schema[] = array(
				'key'  => 'tax:' . $taxonomy['slug'],
				'name' => (string) $taxonomy['name'],
				'type' => 'multiselect',
			);
		}
		$schema[] = array(
			'key'  => 'link',
			'name' => __( 'Link', 'cortext' ),
			'type' => 'url',
		);
		return $schema;
	}

	public function fetch( array $config, int $user_id, array $cursor ): array|WP_Error {
		$site        = (string) ( $config['site'] ?? '' );
		$credentials = null;
		if ( ! empty( $config['authenticated'] ) ) {
			$credentials = ( new Credentials( $user_id ) )->get( $site );
			if ( null === $credentials ) {
				return new WP_Error( 'cortext_wordpress_site_signed_out', __( 'Couldn\'t reach the site: sign in to it again first.', 'cortext' ), array( 'status' => 409 ) );
			}
		}

		$page  = max( 1, (int) ( $cursor['page'] ?? 1 ) );
		$query = array();
		$since = strtotime( (string) ( $cursor['since'] ?? '' ) );
		if ( empty( $cursor['full'] ) && false !== $since ) {
			$query['modified_after'] = gmdate( 'Y-m-d\TH:i:s\Z', $since - self::CLOCK_MARGIN );
		}
		$code   = '';
		$answer = ( new Client( $credentials ) )->get( self::listing_url( $config, $page, $query ) );
		if ( $answer instanceof WP_Error ) {
			$code = $answer->get_error_code();
			if ( 'cortext_wordpress_site_unauthorized' === $code ) {
				// The site no longer takes the application password, so it's
				// forgotten and whoever created the collection is asked to
				// sign in again.
				( new Credentials( $user_id ) )->delete( $site );
			}
			// Items deleted while the listing paged through leave fewer
			// pages than it counted at first.
			if ( 'cortext_wordpress_site_past_end' !== $code ) {
				return $answer;
			}
			$answer = array(
				'body'        => array(),
				'total'       => null,
				'total_pages' => null,
			);
		}

		$rows = array();
		foreach ( (array) $answer['body'] as $item ) {
			if ( is_array( $item ) && isset( $item['id'] ) ) {
				$rows[] = self::row( $config, $item );
			}
		}
		$rows = $this->with_all_terms( $config, $credentials, (array) $answer['body'], $rows );
		if ( $rows instanceof WP_Error ) {
			return $rows;
		}
		// The page count says when the listing ends. A page can hold fewer
		// items than asked for before then: signed in, the site leaves out
		// what the account can't edit, and still counts it. Without a page
		// count, a page that isn't full is the last one.
		$past_end = 'cortext_wordpress_site_past_end' === $code;
		$last     = $past_end || ( null !== $answer['total_pages']
			? $page >= $answer['total_pages']
			: count( (array) $answer['body'] ) < self::PER_PAGE );
		// Pages go by number, so an item deleted while the listing pages
		// through moves the next one onto a page already read. When the
		// count of items changed, or the pages ended before the count said,
		// the listing may have missed one.
		$total  = $cursor['total'] ?? $answer['total'];
		$steady = ( $cursor['steady'] ?? true ) && $total === $answer['total'] && ! ( $past_end && null !== $total );

		if ( $last && ! $steady && empty( $cursor['again'] ) ) {
			// Once, the listing starts over, so what it missed comes in.
			$next = array_merge(
				$cursor,
				array(
					'page'   => 1,
					'total'  => null,
					'steady' => true,
					'again'  => true,
				)
			);
		} elseif ( $last ) {
			$next = null;
		} else {
			$next = array_merge(
				$cursor,
				array(
					'page'   => $page + 1,
					'total'  => $total,
					'steady' => $steady,
				)
			);
		}

		return array(
			'rows'     => $rows,
			'options'  => PostTypeSource::term_options( $rows ),
			'cursor'   => $next,
			'complete' => ! empty( $cursor['full'] ) && $steady && null === $next,
		);
	}

	/**
	 * Rows with every term of an item, where the listing embedded only the
	 * first ones: the REST API embeds 10 terms per taxonomy at most, so for
	 * a taxonomy with that many, its terms are asked for again through the
	 * link the item gives.
	 *
	 * @param array      $config      Collection settings.
	 * @param array|null $credentials Username and application password.
	 * @param array      $items       Items from the REST API.
	 * @param array[]    $rows        Rows made from them.
	 * @return array[]|WP_Error The rows, or the error to wait on when the
	 *                          site asked to slow down. Other errors leave
	 *                          the first terms.
	 */
	private function with_all_terms( array $config, ?array $credentials, array $items, array $rows ): array|WP_Error {
		$client = new Client( $credentials );
		$index  = array_flip( array_column( $rows, 'id' ) );
		$wants  = array_flip( array_column( (array) ( $config['taxonomies'] ?? array() ), 'slug' ) );
		foreach ( $items as $item ) {
			if ( ! is_array( $item ) || ! isset( $index[ (string) ( $item['id'] ?? '' ) ] ) ) {
				continue;
			}
			foreach ( (array) ( $item['_embedded']['wp:term'] ?? array() ) as $position => $terms ) {
				$link     = $item['_links']['wp:term'][ $position ] ?? null;
				$taxonomy = (string) ( $link['taxonomy'] ?? '' );
				if ( self::EMBEDDED_TERMS > count( (array) $terms ) || ! isset( $wants[ $taxonomy ] ) || empty( $link['href'] ) ) {
					continue;
				}
				$all = $client->get(
					add_query_arg(
						array(
							'per_page' => 100,
							'_fields'  => 'name',
						),
						(string) $link['href']
					)
				);
				if ( $all instanceof WP_Error && isset( $all->get_error_data()['retry_after'] ) ) {
					return $all;
				}
				if ( is_array( $all ) ) {
					$rows[ $index[ (string) $item['id'] ] ]['values'][ 'tax:' . $taxonomy ] = array_map(
						static fn( $term ): string => Site::text( (string) ( $term['name'] ?? '' ) ),
						array_filter( (array) $all['body'], 'is_array' )
					);
				}
			}
		}
		return $rows;
	}

	/**
	 * The address of a page of the collection's listing.
	 *
	 * @param array $config Collection settings.
	 * @param int   $page   Page number.
	 * @param array $extra  More query arguments.
	 */
	private static function listing_url( array $config, int $page, array $extra = array() ): string {
		$query = array(
			'per_page' => self::PER_PAGE,
			// By id, so an item edited while the listing pages through
			// stays on the page it was on.
			'orderby'  => 'id',
			'order'    => 'asc',
			'page'     => $page,
			'_embed'   => 'author,wp:term',
			'_fields'  => self::FIELDS,
		);
		if ( ! empty( $config['authenticated'] ) ) {
			$query['status']  = 'any';
			$query['context'] = 'edit';
		}
		return Site::endpoint( (string) $config['url'], 'wp/v2/' . $config['rest_base'], array_merge( $query, $extra ) );
	}

	/**
	 * A row from an item.
	 *
	 * @param array $config Collection settings.
	 * @param array $item   Item from the REST API.
	 */
	private static function row( array $config, array $item ): array {
		$values = array(
			'author'   => Site::text( (string) ( $item['_embedded']['author'][0]['name'] ?? '' ) ),
			'date'     => self::gmt( $item['date_gmt'] ?? null ),
			'modified' => self::gmt( $item['modified_gmt'] ?? null ),
			'link'     => (string) ( $item['link'] ?? '' ),
		);
		if ( ! empty( $config['authenticated'] ) ) {
			$values['status'] = (string) ( $item['status'] ?? '' );
		}
		foreach ( (array) ( $config['taxonomies'] ?? array() ) as $taxonomy ) {
			$values[ 'tax:' . $taxonomy['slug'] ] = array();
		}
		foreach ( (array) ( $item['_embedded']['wp:term'] ?? array() ) as $terms ) {
			foreach ( array_filter( (array) $terms, 'is_array' ) as $term ) {
				$key = 'tax:' . (string) ( $term['taxonomy'] ?? '' );
				if ( isset( $values[ $key ] ) ) {
					$values[ $key ][] = Site::text( (string) ( $term['name'] ?? '' ) );
				}
			}
		}

		return array(
			'id'          => (string) $item['id'],
			// Signed in, `raw` is the title as written, without the
			// "Private:" or "Protected:" the site adds to the rendered one.
			'title'       => isset( $item['title']['raw'] ) ? (string) $item['title']['raw'] : Site::text( (string) ( $item['title']['rendered'] ?? '' ) ),
			'values'      => $values,
			'edited_time' => $values['modified'],
			// A password-protected item keeps its content to itself.
			'content'     => empty( $item['content']['protected'] )
				? ( new HtmlToBlocks() )->convert( (string) ( $item['content']['rendered'] ?? '' ) )
				: '',
		);
	}

	/**
	 * A GMT date as the REST API gives it, with its time zone, or an empty
	 * string for a draft that has none yet.
	 *
	 * @param mixed $date `Y-m-d\TH:i:s`, or null.
	 */
	private static function gmt( mixed $date ): string {
		return is_string( $date ) && '' !== $date ? $date . 'Z' : '';
	}
}
