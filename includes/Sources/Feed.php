<?php
/**
 * Synced collection source: an RSS or Atom feed.
 *
 * Each item in the feed is a row: its title, and its publication date,
 * authors, categories and link as properties, with the item's content as
 * the row's content. Core's `fetch_feed()` reads the feed, so a site's
 * address works too, and the feed is fetched through
 * `wp_safe_remote_request`.
 *
 * A feed only lists its latest items, so no listing is ever complete, and
 * rows for items the feed no longer lists stay in the collection.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Sources;

defined( 'ABSPATH' ) || exit;

use Cortext\Html\HtmlToBlocks;
use SimplePie\Item;
use SimplePie\Misc;
use SimplePie\SimplePie;
use WP_Error;
use WP_HTML_Tag_Processor;

final class Feed implements Source {

	public const TYPE = 'feed';

	/** Attributes holding addresses that relative ones resolve in. */
	private const URL_ATTRIBUTES = array( 'href', 'src', 'poster', 'cite' );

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
		return __( 'Feed', 'cortext' );
	}

	public function check( array $config, int $user_id ): array|WP_Error {
		$url = esc_url_raw( trim( (string) ( $config['url'] ?? '' ) ), array( 'http', 'https' ) );
		if ( '' === $url ) {
			return new WP_Error( 'cortext_feed_url', __( 'Couldn\'t tell which address that is. Paste one starting with https://.', 'cortext' ), array( 'status' => 400 ) );
		}
		$feed = $this->read( $url, 400 );
		if ( $feed instanceof WP_Error ) {
			return $feed;
		}

		return array(
			// The feed's own address, which a site's address leads to.
			'url'   => (string) ( $feed->subscribe_url() ?? $url ),
			'title' => self::text( (string) $feed->get_title() ),
			'link'  => (string) $feed->get_link(),
		);
	}

	public function can_sync( array $config, int $user_id ): bool {
		return true;
	}

	public function label( array $config ): string {
		$title = (string) ( $config['title'] ?? '' );
		return '' === $title ? (string) ( $config['url'] ?? '' ) : $title;
	}

	public function url( array $config ): string {
		return (string) ( $config['link'] ?? '' );
	}

	public function row_url( array $config, string $id ): string {
		return '';
	}

	public function stale_after(): int {
		return 15 * MINUTE_IN_SECONDS;
	}

	public function schema( array $config ): array {
		return array(
			array(
				'key'  => 'published',
				'name' => __( 'Published', 'cortext' ),
				'type' => 'datetime',
			),
			array(
				'key'  => 'author',
				'name' => __( 'Author', 'cortext' ),
				'type' => 'text',
			),
			array(
				'key'  => 'categories',
				'name' => __( 'Categories', 'cortext' ),
				'type' => 'multiselect',
			),
			array(
				'key'  => 'link',
				'name' => __( 'Link', 'cortext' ),
				'type' => 'url',
			),
		);
	}

	public function fetch( array $config, int $user_id, array $cursor ): array|WP_Error {
		$feed = $this->read( (string) ( $config['url'] ?? '' ), 502 );
		if ( $feed instanceof WP_Error ) {
			return $feed;
		}

		$rows    = array();
		$options = array();
		foreach ( $feed->get_items() as $item ) {
			$row = self::row( $item );
			if ( '' === $row['id'] ) {
				continue;
			}
			$rows[] = $row;
			foreach ( $row['values']['categories'] as $category ) {
				$options[] = array( 'value' => $category );
			}
		}

		return array(
			'rows'     => $rows,
			'options'  => array( 'categories' => $options ),
			'cursor'   => null,
			// A feed lists only its latest items.
			'complete' => false,
		);
	}

	/**
	 * Reads a feed, keeping it cached for as long as the collection stays
	 * fresh.
	 *
	 * @param string $url    The feed's address, or a site's.
	 * @param int    $status HTTP status of the error when it can't be read.
	 * @return SimplePie|WP_Error
	 */
	private function read( string $url, int $status ): SimplePie|WP_Error {
		$lifetime = fn(): int => $this->stale_after();
		add_filter( 'wp_feed_cache_transient_lifetime', $lifetime );
		$feed     = fetch_feed( $url );
		remove_filter( 'wp_feed_cache_transient_lifetime', $lifetime );

		if ( $feed instanceof WP_Error ) {
			return new WP_Error( 'cortext_feed_unreadable', __( 'Couldn\'t read a feed at that address.', 'cortext' ), array( 'status' => $status ) );
		}
		return $feed;
	}

	/**
	 * A row from a feed item.
	 *
	 * @param Item $item Feed item.
	 */
	private static function row( Item $item ): array {
		$published = (string) $item->get_gmdate( 'c' );
		$link      = (string) $item->get_permalink();
		$html      = (string) $item->get_content();

		return array(
			'id'          => (string) $item->get_id(),
			'title'       => self::text( (string) $item->get_title() ),
			'values'      => array(
				'published'  => $published,
				'author'     => implode( ', ', array_filter( array_map( static fn( $author ) => self::text( (string) ( $author->get_name() ?? $author->get_email() ) ), (array) $item->get_authors() ) ) ),
				'categories' => array_values( array_unique( array_filter( array_map( static fn( $category ) => self::text( (string) $category->get_label() ), (array) $item->get_categories() ) ) ) ),
				'link'       => $link,
			),
			'edited_time' => (string) ( $item->get_updated_gmdate( 'c' ) ?? $published ),
			'content'     => ( new HtmlToBlocks() )->convert( self::absolutize( $html, $item->get_base() ) ),
		);
	}

	/**
	 * HTML with relative addresses resolved against where it came from.
	 *
	 * @param string $html HTML.
	 * @param string $base Address the HTML belongs to.
	 */
	private static function absolutize( string $html, string $base ): string {
		if ( '' === $base ) {
			return $html;
		}
		$tags = new WP_HTML_Tag_Processor( $html );
		while ( $tags->next_tag() ) {
			foreach ( self::URL_ATTRIBUTES as $attribute ) {
				$value = $tags->get_attribute( $attribute );
				if ( ! is_string( $value ) || '' === $value || str_starts_with( $value, '#' ) ) {
					continue;
				}
				$absolute = Misc::absolutize_url( $value, $base );
				if ( false !== $absolute && $absolute !== $value ) {
					$tags->set_attribute( $attribute, $absolute );
				}
			}
		}
		return $tags->get_updated_html();
	}

	/**
	 * Plain text from a feed's text, which SimplePie hands back escaped.
	 *
	 * @param string $text Text from SimplePie.
	 */
	private static function text( string $text ): string {
		return trim( html_entity_decode( wp_strip_all_tags( $text ), ENT_QUOTES | ENT_HTML5, 'UTF-8' ) );
	}
}
