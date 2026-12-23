<?php
/**
 * Titles of the pages URL property values link to.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\FieldValues;

defined( 'ABSPATH' ) || exit;

use Cortext\MetaJson;
use Cortext\PostType\Field;
use Cortext\RemoteIcon;

/**
 * A URL property stores its address in `field-<id>`, so sorting, filters,
 * formulas, imports and exports read the address. The page's title lives next
 * to it in `url-title-<id>`, as JSON with the address it was read from, and
 * only counts while the property still holds that address. That way no write
 * path, REST or not, can leave the old title on a new address.
 *
 * The key isn't registered as REST meta: titles come from other sites, so
 * requests can't set them, only ask `UrlTitlesController` to read one when
 * someone adds or changes a link. Responses carry them only
 * beside values they already show. They are plain text, never markup: every
 * output has to escape them.
 *
 * The editor builds the same labels in `src/utils/urlLabel.js`. Both sides
 * run `tests/fixtures/url-labels.json`.
 */
final class UrlTitle {

	public const TYPE = 'url';

	private const PREFIX = 'url-title-';

	/**
	 * Longest title kept. Titles show on one line.
	 */
	private const MAX_LENGTH = 300;

	private const MAX_ICON_LENGTH = 2000;

	private const GITHUB_PATTERN = '#^https?://(?:www\.)?github\.com/([\w.-]+/[\w.-]+)/(issues|pull)/(\d+)(?=[/?\#]|$)#i';

	public function register(): void {
		// Runs for every write, REST or not. A stale title never shows, but it
		// shouldn't outlive the address it came from either.
		add_action( 'added_post_meta', array( $this, 'delete_stale' ), 10, 4 );
		add_action( 'updated_post_meta', array( $this, 'delete_stale' ), 10, 4 );
	}

	/**
	 * Meta key holding a URL field's title.
	 *
	 * @param int $field_id Field post ID.
	 */
	public static function key( int $field_id ): string {
		return self::PREFIX . $field_id;
	}

	/**
	 * Whether a URL property shows titles. It does unless it was set to show
	 * the full address.
	 *
	 * @param int $field_id URL field post ID.
	 */
	public static function is_shown( int $field_id ): bool {
		return ! get_post_meta( $field_id, Field::URL_FULL_ADDRESS_META, true );
	}

	/**
	 * The stored title and site icon for a row's current address, or null when
	 * there is none, or when the property shows the full address.
	 *
	 * @param int $row_id   Row post ID.
	 * @param int $field_id URL field post ID.
	 * @return array{url:string,title:string,icon:string}|null
	 */
	public static function for_row( int $row_id, int $field_id ): ?array {
		$stored = json_decode( (string) get_post_meta( $row_id, self::key( $field_id ), true ), true );
		if (
			! is_array( $stored )
			|| '' === (string) ( $stored['title'] ?? '' )
			|| trim( (string) get_post_meta( $row_id, "field-{$field_id}", true ) ) !== ( $stored['url'] ?? null )
			|| ! self::is_shown( $field_id )
		) {
			return null;
		}
		$icon = (string) ( $stored['icon'] ?? '' );
		return array(
			'url'   => (string) $stored['url'],
			'title' => (string) $stored['title'],
			'icon'  => RemoteIcon::is_web_address( $icon ) ? $icon : '',
		);
	}

	/**
	 * Stores the title read from an address.
	 *
	 * @param int    $row_id   Row post ID.
	 * @param int    $field_id URL field post ID.
	 * @param string $url      Address the title was read from.
	 * @param string $title    Title, as the page gives it.
	 * @param string $icon     The site's icon, or ''.
	 */
	public static function store( int $row_id, int $field_id, string $url, string $title, string $icon = '' ): void {
		$title = self::normalize( $title, $url );
		if ( '' === $title ) {
			return;
		}
		$data = array(
			'url'   => $url,
			'title' => $title,
		);
		// Only web addresses: a `data:` icon would bloat the meta.
		$icon = RemoteIcon::is_web_address( $icon ) ? esc_url_raw( $icon ) : '';
		if ( '' !== $icon && strlen( $icon ) <= self::MAX_ICON_LENGTH ) {
			$data['icon'] = $icon;
		}
		update_post_meta( $row_id, self::key( $field_id ), wp_slash( MetaJson::encode( $data ) ) );
	}

	/**
	 * A page's title as it's stored: one line of text, cut to length, without
	 * what GitHub adds after an issue's or pull request's own title.
	 *
	 * @param string $title Title, as the page gives it.
	 * @param string $url   Address it was read from.
	 */
	public static function normalize( string $title, string $url ): string {
		$title = (string) preg_replace( '/\s+/u', ' ', TextValue::normalize( $title ) );
		if ( null !== self::github_reference( $url ) ) {
			$title = (string) preg_replace( '/(?: · Issue| by [\w-]+(?:\[bot\])? · Pull Request) #\d+ · \S+(?: · GitHub)?$/u', '', $title );
		}
		return trim( mb_substr( $title, 0, self::MAX_LENGTH ) );
	}

	/**
	 * What a link shows: its page's title, after the number for a GitHub issue
	 * or pull request, or its short address while there's no title.
	 *
	 * @param string $url   Address.
	 * @param string $title Stored title, or ''.
	 */
	public static function label( string $url, string $title = '' ): string {
		$github = self::github_reference( $url );
		if ( '' !== $title ) {
			return null === $github ? $title : "#{$github['number']} {$title}";
		}
		return null === $github
			? (string) preg_replace( array( '#^https?://(?:www\.)?#i', '#/$#' ), '', $url )
			: "{$github['repository']}#{$github['number']}";
	}

	/**
	 * The issue or pull request a GitHub address leads to, or null.
	 *
	 * @param string $url Address.
	 * @return array{repository:string,number:string}|null
	 */
	private static function github_reference( string $url ): ?array {
		return 1 === preg_match( self::GITHUB_PATTERN, $url, $matches )
			? array(
				'repository' => $matches[1],
				'number'     => $matches[3],
			)
			: null;
	}

	/**
	 * Deletes a stored title once its property holds another address. Writing
	 * the same address again, as restoring a version does, keeps it.
	 *
	 * @param int    $meta_id    Meta row ID.
	 * @param int    $post_id    Post the meta belongs to.
	 * @param string $meta_key   Meta key.
	 * @param mixed  $meta_value New value.
	 */
	public function delete_stale( $meta_id, $post_id, $meta_key, $meta_value ): void {
		unset( $meta_id );
		// The type comes first: the write just cleared the document's cached meta,
		// so reading a title costs a query.
		if (
			1 !== preg_match( '/^field-([1-9]\d*)$/', (string) $meta_key, $matches )
			|| self::TYPE !== get_post_meta( (int) $matches[1], 'type', true )
		) {
			return;
		}
		$key    = self::key( (int) $matches[1] );
		$stored = json_decode( (string) get_post_meta( (int) $post_id, $key, true ), true );
		if ( is_array( $stored ) && ( ! is_scalar( $meta_value ) || trim( (string) $meta_value ) !== ( $stored['url'] ?? null ) ) ) {
			delete_post_meta( (int) $post_id, $key );
		}
	}
}
